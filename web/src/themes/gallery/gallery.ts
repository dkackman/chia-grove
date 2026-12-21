import * as THREE from "three";
import type { GroveEvent, MomentEvent, SproutEvent } from "@grove/shared";
import type { GroveFeed } from "../../net/feed.js";
import { fetchCollection } from "../../net/collection.js";
import type { VisualizationHandle } from "../types.js";
import { createPostFx } from "../shared/postfx.js";
import { createRenderLoop } from "../shared/render-loop.js";
import { glowTexture } from "../shared/textures.js";
import { GALLERY } from "./palette.js";
import { WALL } from "./layout.js";
import { createWall } from "./wall.js";
import { PricePlaque } from "./price-plaque.js";
import { createRoom } from "./room.js";
import { Pieces } from "./pieces.js";
import { Placard$ } from "./label.js";
import { PlayButton$ } from "./play-button.js";
import { SpendDust } from "./dust.js";
import { netspaceLight } from "./ambience.js";
import { shouldHang } from "./select.js";
import { discardArt, loadArtTexture } from "./media.js";
import { resolveMedia, thumbnailSrc } from "../../ui/media.js";
import { sensitivePlaceholderTexture } from "../shared/textures.js";
import { framePiece } from "./camera.js";
import { FlingTracker } from "./swipe.js";
import { LoadPool } from "../shared/load-pool.js";
import { isFormFieldTarget } from "../../ui/shortcuts.js";
import { InFlightArt, shouldHangLoaded } from "./art-loads.js";
import { EmptyWall } from "./empty-state.js";
import { docentX, shouldStartDocent, type DocentTour } from "./docent.js";
import { cancelOnInput, FocusTimer } from "../shared/focus.js";
import { locateFrom, tagFinder } from "../shared/tags.js";
import { noteBeat, noteFocus } from "../shared/test-hook.js";
import { beatInputs, CameraBeat } from "../shared/camera-beat.js";

const FOV = 45;

// Cap concurrent /img fetches. A snapshot replay pours hundreds of NFT mints
// through the wall in ~3 s; loading every one bursts past the proxy's per-IP
// rate limit (429s). A small cap paces the fetches, and the generation guard
// below drops loads for NFTs that newer arrivals would wrap straight off the
// wall — collapsing the flood to the pieces that actually stay hung.
const ART_LOAD_CONCURRENCY = 10;
// Safety net for a load that never settles (a stalled fetch, a video whose
// loadedmetadata/seeked/error never fires) — without it, the job would hold
// its LoadPool slot forever, silently shrinking effective concurrency.
const ART_LOAD_TIMEOUT_MS = 20_000;
/** Pieces asked of the permanent collection (six columns of three). */
const COLLECTION_PIECES = 18;
/** Longest the live feed is held back while the collection hangs. */
const COLLECTION_HOLD_MS = 3500;
const REST_Y = 4.2; // vertical center of the 3-row grid
const REST_Z = 12; // pulled back so ~10–15 pieces are in frame at once
const VIEW_AHEAD = 5; // keep the newest column right-of-center while auto-following
const IDLE_RESUME_S = 4; // resume auto-follow this long after the last manual pan
const PAN_LEFT_LIMIT = -2; // how far left of the first column the view may pan

export function startGallery(canvas: HTMLCanvasElement, feed: GroveFeed): VisualizationHandle {
  const loop = createRenderLoop(canvas);
  const { renderer } = loop;
  let reducedMotion = loop.reducedMotion;
  loop.onReducedMotionChange((reduced) => {
    reducedMotion = reduced;
    pieces.setReducedMotion(reduced);
    if (reduced) docent = null;
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(GALLERY.backdrop);

  const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.1, 1000);
  camera.position.set(0, REST_Y, REST_Z);

  const fill = new THREE.HemisphereLight(GALLERY.fill, 0x05060a, 0.5);
  scene.add(fill);
  const spot = new THREE.DirectionalLight(GALLERY.spot, 0.9);
  spot.position.set(0, 30, 18);
  scene.add(spot);

  // threshold sits at 1.0 so flat (LDR) art — most NFTs are near-white — never
  // blooms and washes out the wall; only the hot frame glow (emissive >1.0 on an
  // active piece) and additive dust cross it
  const postfx = createPostFx(renderer, scene, camera, {
    bloomStrength: 0.18,
    bloomRadius: 0.5,
    bloomThreshold: 1.0,
    grade: { vignette: 0.28 },
  });

  const wall = createWall(scene);
  const plaque = new PricePlaque(scene);
  const room = createRoom(scene);
  const pieces = new Pieces(scene, reducedMotion ? 24 : 60);
  pieces.setReducedMotion(reducedMotion);
  // bare wall before the first NFT: empty hooks + an "installation" placard,
  // centred where the resting camera looks (newestX() - VIEW_AHEAD)
  const emptyWall = new EmptyWall(scene, -VIEW_AHEAD + 1, REST_Y);
  const dust = new SpendDust(scene, glowTexture(), reducedMotion ? 80 : 220);
  const placard = new Placard$();
  const playButton = new PlayButton$();

  // camera state machine
  let focused: { eye: THREE.Vector3; target: THREE.Vector3 } | null = null;
  // the picked mesh of the focused piece, so we can drop focus if that piece is
  // later removed (reorg) or overwritten when the slot pool wraps
  let focusedObject: THREE.Object3D | null = null;
  let lightTarget = 0.9;
  let breath = 0;
  const panTarget = new THREE.Vector3(0, REST_Y, REST_Z);
  const lookTarget = new THREE.Vector3(0, REST_Y, WALL.z);
  const tmpLook = new THREE.Vector3();

  // horizontal browsing: the camera auto-follows the newest column, but a drag or
  // ←/→ takes manual control (manualX) until IDLE_RESUME_S of quiet, after which it
  // eases back to "live". The camera's own lerp is the single smoother.
  let manualX = 0;
  let manualUntil = 0;
  let nowT = 0; // latest frame time, so input handlers share the render clock
  // quiet-gallery docent tour: drives manualX/manualUntil while running; any
  // user input or a new piece cancels it (and restarts the quiet clock)
  let docent: DocentTour | null = null;
  let lastActivity = 0;
  const noteActivity = (): void => {
    lastActivity = nowT;
    docent = null;
  };

  const clampPan = (x: number): number => Math.max(PAN_LEFT_LIMIT, Math.min(pieces.newestX(), x));
  const worldPerPixel = (): number =>
    (2 * (REST_Z - WALL.z) * Math.tan((FOV * Math.PI) / 180 / 2) * camera.aspect) / innerWidth;

  // launchers whose art is queued or mid-load — guards the async window so a
  // burst of events for the same brand-new NFT doesn't hang duplicate frames,
  // and lets a timed-out or reorg-orphaned load be discarded when it lands
  const inflight = new InFlightArt();
  // a load that will never hang: forget any content-flag remembered for it
  // (unless another load for the NFT is under way, or it hung meanwhile)
  const releaseLauncher = (launcher: string): void => {
    if (!inflight.has(launcher) && !pieces.hasLauncher(launcher)) pieces.forgetSensitive(launcher);
  };
  // paces and coalesces art fetches so a snapshot flood can't 429 the proxy
  const artLoads = new LoadPool(ART_LOAD_CONCURRENCY, ART_LOAD_TIMEOUT_MS);
  let nftSeq = 0; // monotonic order of NFTs queued for hanging

  function refreshPlacardIf(launcher: string): void {
    if (focusedObject && pieces.metaFor(focusedObject)?.launcherId === launcher) {
      placard.show(pieces.metaFor(focusedObject)!, pieces.eventCountFor(focusedObject));
    }
  }

  // A flag can land while its piece is focused with the play button armed
  // (paused, or already playing). Either way the button's bound <video> and
  // onFirstPlay closure are now stale — hide() unbinds them so a click can't
  // resurrect playback or corrupt the placeholder markSensitive just hung.
  function hidePlayButtonIf(launcher: string): void {
    if (focusedObject && pieces.metaFor(focusedObject)?.launcherId === launcher) {
      playButton.hide();
    }
  }

  let dustThrottle = 0;

  /**
   * Queue an NFT for the wall: placeholder straight away if it is filtered,
   * otherwise fetch its art through the paced load pool and hang it when it
   * lands. `permanent` marks a piece from the permanent collection. `settled`
   * fires exactly once, when the NFT has hung or definitely won't.
   */
  function hangNft(event: SproutEvent, permanent = false, settled: () => void = () => {}): void {
    const launcher = event.launcherId;
    if (!launcher || pieces.hasLauncher(launcher) || !shouldHang(event) || inflight.has(launcher)) {
      settled();
      return;
    }
    const media = resolveMedia(event);
    if (media.render === "none") {
      releaseLauncher(launcher); // audio etc. never hangs
      settled();
      return;
    }
    if (media.render !== "art") {
      // blocked/sensitive → hang a neutral placeholder; never fetch the art.
      // The permanent collection shows nothing filtered at all (the server
      // withholds such pieces; this is the belt to that pair of braces).
      // Clone the singleton because pieces disposes mat.map on slot eviction;
      // a clone keeps the shared source intact so future filtered frames render.
      if (!permanent) {
        pieces.add(event, sensitivePlaceholderTexture().clone());
        noteActivity();
      }
      settled();
      return;
    }
    const src = media.src;
    const kind = media.kind;
    const poster = thumbnailSrc(event) ?? undefined;
    const job = inflight.begin(launcher, event.height);
    const mySeq = nftSeq++;
    const abandon = (): void => {
      inflight.settle(job);
      releaseLauncher(launcher);
      settled();
    };
    artLoads.submit({
      // if this many newer NFTs have queued behind it, this one would be
      // wrapped straight off the wall — skip the fetch (and free its guard);
      // a reorg may also have orphaned it while it queued
      stillWanted: () => job.live && nftSeq - mySeq < pieces.capacity,
      onDrop: abandon,
      onTimeout: abandon,
      start: (done) => {
        loadArtTexture(
          src,
          kind,
          (texture, video) => {
            done(); // release the pool slot regardless of dedup outcome
            // a load that outlived its timeout, was orphaned by a reorg, or
            // whose NFT reached the wall another way meanwhile is dropped
            const live = inflight.settle(job);
            if (!shouldHangLoaded(live, pieces.hasLauncher(launcher))) {
              discardArt(texture, video);
              releaseLauncher(launcher);
              return; // (a timed-out job already settled via onTimeout)
            }
            // flagged while its art was loading: a collection piece is simply
            // not hung, rather than hung as a placeholder
            if (permanent && pieces.isPendingSensitive(launcher)) {
              discardArt(texture, video);
              pieces.forgetSensitive(launcher);
              settled();
              return;
            }
            pieces.add(event, texture, video, permanent);
            if (linkPending === event.height && !permanent) {
              const art = pieces.imageOfHeight(event.height);
              linkPending = null;
              if (art) focusLinked(event.height, art);
            }
            noteActivity();
            settled();
          },
          () => {
            done();
            abandon();
          },
          poster
        );
      },
    });
  }

  function handleEvent(event: GroveEvent): void {
    switch (event.type) {
      case "sprout": {
        if (event.kind !== "nft") {
          // non-NFT spends are ambient filler; subsample so big blocks stay calm
          if (dustThrottle++ % 3 === 0) dust.emit(event, camera.position.x);
          break;
        }
        if (!event.launcherId) break;
        if (pieces.hasLauncher(event.launcherId)) {
          // already hung → register activity on the existing frame, no duplicate
          if (pieces.ping(event)) refreshPlacardIf(event.launcherId);
          break;
        }
        // its art may be loading from an earlier spend: keep a trade for when it hangs
        if (inflight.has(event.launcherId)) pieces.noteInFlight(event);
        hangNft(event);
        break;
      }
      case "ambient":
        lightTarget = netspaceLight(event.netspace);
        break;
      case "block":
        breath = 1; // soft light pulse, decays in update()
        pieces.noteWinners(event.height, event.rewards);
        break;
      case "reorg":
        linkFocus.cancelIfAtOrAbove(event.forkHeight);
        if (linkPending !== null && linkPending >= event.forkHeight) linkPending = null;
        pieces.removeRecent(event.forkHeight);
        // loads still in flight for orphaned blocks must not land afterwards
        for (const job of inflight.cancelFrom(event.forkHeight)) releaseLauncher(job.launcher);
        break;
      case "content-flag": {
        // remember the flag only while this NFT's art is loading (add() applies
        // it when it lands); with nothing hung or loading, later events for it
        // arrive already stamped by the server's persisted verdict
        if (pieces.takeDownPermanent(event.launcherId)) break; // (update() drops a stale focus)
        const remember = inflight.has(event.launcherId);
        if (
          pieces.markSensitive(event.launcherId, sensitivePlaceholderTexture().clone(), remember)
        ) {
          refreshPlacardIf(event.launcherId);
          hidePlayButtonIf(event.launcherId);
        }
        break;
      }
    }
  }

  // The permanent collection hangs first, so it reads as the older, standing
  // part of the exhibition with the live chain's pieces arriving after it.
  // Feed events are held (not dropped) until every collection piece has hung
  // or given up — bounded by COLLECTION_HOLD_MS so a slow /collection or slow
  // art can never stall the wall. Demo mode has no server to ask.
  let held: GroveEvent[] | null = [];
  const release = (): void => {
    if (!held) return;
    const queue = held;
    held = null;
    for (const event of queue) handleEvent(event);
  };
  feed.onEvent((event) => {
    if (held) held.push(event);
    else handleEvent(event);
  });
  if (new URLSearchParams(location.search).get("demo") === "1") {
    release();
  } else {
    setTimeout(release, COLLECTION_HOLD_MS);
    void fetchCollection(reducedMotion ? 9 : COLLECTION_PIECES).then((collection) => {
      if (!held) return; // the hold already timed out: live pieces own the wall
      let pending = collection.length;
      if (pending === 0) return release();
      const settled = (): void => {
        if (--pending === 0) release();
      };
      // the list is newest-first; hang oldest-first so the newest ends up
      // nearest the live end of the wall
      for (const piece of collection.reverse()) hangNft(piece, true, settled);
    });
  }

  function focus(object: THREE.Object3D): void {
    const f = pieces.focusOf(object);
    if (!f) return;
    focused = framePiece(f.center, f.height, FOV);
    focusedObject = object;
    pieces.setFocused(object);
    const meta = pieces.metaFor(object);
    if (meta) placard.show(meta, pieces.eventCountFor(object));
    // a video piece gets a manual ▶ overlay (never autoplayed); images do not
    const video = pieces.videoFor(object);
    if (video) {
      playButton.show(video, () => pieces.swapToVideo(object, video));
    } else {
      playButton.hide();
    }
  }

  // a deep-linked block (focusHeight): zoom into its piece, as a tap would, and
  // let go after FOCUS_SECONDS; a piece still loading is focused when it hangs
  const linkFocus = new FocusTimer();
  let linkPending: number | null = null;
  let linkObject: THREE.Object3D | null = null;
  // Input ends the link's hold, but the zoom it made is now an ordinary one:
  // the tap / Escape handlers own it. (The shared cancelOnInput would let the
  // timer unfocus between press and release, so the tap would zoom back in.)
  cancelOnInput(canvas, {
    cancel: () => {
      linkFocus.cancel();
      linkObject = null;
      linkPending = null;
    },
  });
  function focusLinked(height: number, art: THREE.Object3D): void {
    focus(art);
    linkObject = art;
    linkFocus.start(height, nowT);
  }
  function focusHeight(height: number): boolean {
    const art = pieces.imageOfHeight(height);
    if (art) {
      linkPending = null;
      focusLinked(height, art);
      return true;
    }
    if (inflight.hasHeight(height)) {
      linkPending = height;
      return true;
    }
    return false;
  }

  // a moment's beat: step back for the whole wall while the lamps flare
  const beat = new CameraBeat();
  beatInputs(canvas, beat);
  function playMoment(moment: MomentEvent): boolean {
    if (reducedMotion || focused !== null || linkFocus.height !== null) return false;
    if (!beat.request(moment.kind, moment.height, nowT)) return false;
    breath += 1;
    return true;
  }

  function unfocus(): void {
    focused = null;
    focusedObject = null;
    pieces.setFocused(null);
    placard.hide();
    playButton.hide(); // pauses + resets the video to its poster still
  }

  // own pointer input (the shared picker is skipped via selfManagedInput)
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function pick(x: number, y: number): THREE.Object3D | null {
    pointer.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects(pieces.pickables(), false)[0]?.object ?? null;
  }
  // a pointer drag pans the wall; a tap (no real movement) focuses/unfocuses
  const DRAG_THRESHOLD = 6; // px before a press counts as a pan, not a tap
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let dragging = false;
  // release velocity → a decaying momentum glide; the camera lerp is the decelerator
  const fling = new FlingTracker();

  canvas.addEventListener("pointerdown", (e) => {
    noteActivity();
    downX = lastX = e.clientX;
    downY = e.clientY;
    dragging = false;
    fling.reset(e.timeStamp);
    // Panning has no effect while zoomed into a piece (frame()'s focused
    // branch ignores manual/manualX entirely) — don't seed it from the
    // close-up camera position, which uses a different framing distance than
    // worldPerPixel() assumes and would corrupt the pan resumed on unfocus.
    if (!focused) manualX = camera.position.x;
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    noteActivity();
    if (e.buttons & 1) {
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      if (!dragging && Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY) > DRAG_THRESHOLD) {
        dragging = true;
      }
      if (dragging) {
        const step = -dx * worldPerPixel();
        if (!focused) {
          manualX = clampPan(manualX + step);
          manualUntil = nowT + IDLE_RESUME_S;
        }
        fling.sample(step, e.timeStamp);
        canvas.style.cursor = "grabbing";
      }
      return;
    }
    const hit = pick(e.clientX, e.clientY);
    pieces.setHovered(hit);
    canvas.style.cursor = hit ? "pointer" : "default";
  });
  canvas.addEventListener("pointerup", (e) => {
    canvas.releasePointerCapture?.(e.pointerId);
    if (dragging) {
      dragging = false;
      // carry the release velocity into a momentum glide; the camera's lerp
      // decelerates into the projected landing (reduced-motion users skip it)
      const glide = reducedMotion ? 0 : fling.release(e.timeStamp);
      if (glide !== 0 && !focused) {
        manualX = clampPan(manualX + glide);
        manualUntil = nowT + IDLE_RESUME_S;
      }
      return; // a drag, not a tap
    }
    const hit = pick(e.clientX, e.clientY);
    if (hit && hit !== focusedObject) focus(hit);
    else unfocus();
  });
  addEventListener("keydown", (e) => {
    // leave typing and browser/OS chords alone
    if (isFormFieldTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") {
      // only a focused piece consumes Escape; with nothing focused it falls
      // through to whatever else listens (the app shell)
      if (focused) {
        noteActivity();
        unfocus();
      }
    } else if (!focused && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      noteActivity();
      // Same reasoning as the pointer handlers above: panning has no effect
      // while zoomed into a piece, so don't touch manualX/manualUntil then —
      // camera.position.x is a close-up framing position, not a wall-pan one.
      const from = nowT < manualUntil ? manualX : camera.position.x;
      manualX = clampPan(from + (e.key === "ArrowLeft" ? -1 : 1) * WALL.colStep * 2);
      manualUntil = nowT + IDLE_RESUME_S;
      e.preventDefault();
    }
  });

  function update(dt: number, t: number): void {
    nowT = t;
    // a linked piece's zoom ends with its timer (unless the viewer took over)
    if (linkObject && linkFocus.level(t) === 0) {
      if (focusedObject === linkObject) unfocus();
      linkObject = null;
    }
    noteFocus(linkFocus.height);
    if (focused) beat.cancel(); // a piece in close-up wins over the wide view
    const beatW = beat.update(t, true);
    noteBeat(beat.kind);

    pieces.update(t, dt);
    emptyWall.setVisible(pieces.count() === 0);
    dust.setFocused(focused !== null);
    dust.update(dt);

    // drop focus if the focused piece is gone (reorg removal, or slot-pool wrap
    // overwriting it) — otherwise the camera stays locked on an empty wall and
    // the placard keeps showing a piece that no longer exists
    if (focused && focusedObject && !pieces.metaFor(focusedObject)) unfocus();

    // lighting eases toward the netspace target, with a decaying block "breath";
    // while a piece is focused the room dims so the rest of the wall recedes
    // (the art planes use an unlit basic material, so the focused piece stays lit)
    breath = Math.max(0, breath - dt * 1.5);
    const litTarget = focused ? lightTarget * 0.4 : lightTarget;
    spot.intensity += (litTarget - spot.intensity) * Math.min(dt * 2, 1) + breath * dt * 2;
    fill.intensity += (0.4 + litTarget * 0.2 - fill.intensity) * Math.min(dt * 2, 1);
    // the wall, floor and picture-light pools are shader-lit from the same levels;
    // the focused piece's lamp holds the undimmed netspace level
    wall.setLight(fill.intensity * 0.085 + spot.intensity * 0.06, spot.intensity);
    pieces.setLightLevel(spot.intensity, lightTarget + breath * 0.3);

    let ease: number;
    if (focused) {
      panTarget.copy(focused.eye);
      lookTarget.copy(focused.target);
      ease = reducedMotion ? 1 : Math.min(dt * 1.6, 1);
    } else {
      // quiet room → the docent strolls back through older pieces, then hands
      // back to auto-follow (never under reduced motion, never while browsing)
      const oldest = pieces.oldestX();
      if (
        !docent &&
        !reducedMotion &&
        oldest !== null &&
        nowT >= manualUntil &&
        shouldStartDocent(nowT, lastActivity, camera.position.x, oldest)
      ) {
        docent = {
          fromX: camera.position.x,
          toX: Math.max(PAN_LEFT_LIMIT, oldest),
          startedAt: nowT,
        };
      }
      if (docent) {
        const x = docentX(docent, nowT);
        if (x === null) {
          docent = null;
          lastActivity = nowT; // the next tour waits another quiet spell
          manualUntil = 0;
        } else {
          manualX = clampPan(x);
          manualUntil = nowT + 0.5;
        }
      }
      const manual = nowT < manualUntil;
      // auto target keeps the newest column right-of-center; a slow ease means a
      // mint burst fills the visible area instead of whipping past, while manual
      // panning eases quickly so a drag feels responsive
      const targetX = manual ? manualX : pieces.newestX() - VIEW_AHEAD;
      panTarget.set(targetX, REST_Y + 0.6 * beatW, REST_Z + 3 * beatW);
      lookTarget.set(targetX, REST_Y, WALL.z);
      ease = reducedMotion ? 1 : Math.min(dt * (manual ? 6 : 0.9), 1);
    }
    camera.position.lerp(panTarget, ease);
    plaque.follow(camera.position.x, dt, reducedMotion);
    tmpLook.lerp(lookTarget, ease);
    camera.lookAt(tmpLook);
    wall.follow(camera.position.x);
    room.update(camera.position.x, spot.intensity);
  }
  tmpLook.copy(lookTarget);
  loop.start({ camera, postfx, update });

  const find = tagFinder(camera, () => nowT);
  const cards = pieces.things("card");
  const locateTag = locateFrom({
    piece: find.hold(pieces.things("art"), [0, 0]),
    light: find.hold(pieces.things("lamp"), [-0.45, 0.45]),
    mint: find.hold(cards, [0.4, -0.1], (p) => p.tag === "acquisition"),
    sold: find.hold(pieces.things("dot"), [-0.35, -0.5], (p) => p.soldDot !== null),
    collection: find.hold(cards, [-0.5, 0], (p) => p.permanent),
  });

  return {
    camera,
    locateTag,
    selfManagedInput: true,
    focusHeight,
    playMoment,
    onFrame: loop.onFrame,
  };
}
