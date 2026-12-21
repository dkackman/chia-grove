import type { BlockWin } from "@grove/shared";
import { winnersLine } from "../shared/winners.js";
import * as THREE from "three";
import type { SproutEvent } from "@grove/shared";
import { mulberry32 } from "../shared/util.js";
import type { Things } from "../shared/tags.js";
import { GALLERY, FRAME_FINISHES } from "./palette.js";
import { WALL, hangSlot, frameSize } from "./layout.js";
import { LAMP_RAMP_S, PictureLights } from "./lights.js";
import { artVideoTexture, discardArt } from "./media.js";
import { hangTag } from "./select.js";
import { wallTextTexture } from "./wall-text.js";

export interface Piece {
  index: number; // hangSlot index (position on the wall)
  hungHeight: number; // block height of the event that hung it (reorg removal key)
  group: THREE.Group;
  image: THREE.Mesh;
  frame: THREE.Mesh;
  frameKey: string; // shared-geometry cache key, released on retire
  mat: THREE.Mesh;
  outerHalfW: number; // outer half-extents of the moulding (framing, labels)
  outerHalfH: number;
  soldDot: THREE.Mesh | null;
  /** the wall tag it hung with (a later sold dot goes left of a tag) */
  tag: ReturnType<typeof hangTag>;
  plaque: THREE.Mesh | null; // per-piece block-height plaque (own texture)
  permanent: boolean; // hung from the permanent collection, not the live feed
  event: SproutEvent; // latest event seen for this NFT
  eventCount: number; // how many events this NFT has had while on the wall
  bornAt: number; // set on first update() frame, drives the arrival bloom
  heat: number; // activity energy: spikes on a repeat event, cools over time
}

// the art is inset inside a passe-partout and a bevelled moulding; scaling it
// down keeps each framed piece's outer size close to the layout's frameSize so
// the salon grid still breathes
const ART_SCALE = 0.8;
const MOULD_DEPTH = 0.05; // extrusion depth before the bevel
const BEVEL = 0.045; // bevel size (and thickness) of the moulding's edges
const ART_Z = 0.02; // art sits recessed behind the moulding's front face
// frame geometry is shared per size bucket: the moulding's inner edge is
// rounded *up* to this grid (the passe-partout absorbs the difference, so the
// art is never overlapped) and the moulding width to MOULD_STEP
const FRAME_STEP = 0.05;
const MOULD_STEP = 0.01;
// a flag for an NFT that never lands is forgotten by the caller; this cap is
// the backstop so the map can't grow without bound regardless
const PENDING_SENSITIVE_CAP = 512;

// ── shared resources (never disposed with a piece) ─────────────────────────

let ivoryMat: THREE.MeshStandardMaterial | null = null;
let charcoalMat: THREE.MeshStandardMaterial | null = null;
function matMaterial(pale: boolean): THREE.MeshStandardMaterial {
  if (pale) {
    // the lamp overhead lights the mat: emissive tracks the lamp level
    ivoryMat ??= new THREE.MeshStandardMaterial({
      color: GALLERY.matIvory,
      roughness: 1,
      emissive: GALLERY.matIvory,
      emissiveIntensity: 0.3,
    });
    return ivoryMat;
  }
  charcoalMat ??= new THREE.MeshStandardMaterial({ color: GALLERY.matCharcoal, roughness: 0.9 });
  return charcoalMat;
}

// one moulding material per finish; hover/heat glow is carried by the lamp
// overhead (PictureLights), so no frame needs a material of its own
const finishMats = new Map<number, THREE.MeshStandardMaterial>();
function finishMaterial(finish: (typeof FRAME_FINISHES)[number]): THREE.MeshStandardMaterial {
  const i = FRAME_FINISHES.indexOf(finish);
  let m = finishMats.get(i);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: finish.color,
      roughness: finish.roughness,
      metalness: finish.metalness,
    });
    finishMats.set(i, m);
  }
  return m;
}

// refcounted moulding geometry per size bucket
const frameGeos = new Map<string, { geo: THREE.ExtrudeGeometry; refs: number }>();
function acquireFrameGeometry(
  ax: number,
  ay: number,
  mould: number
): {
  key: string;
  geo: THREE.ExtrudeGeometry;
} {
  const key = `${ax.toFixed(2)}:${ay.toFixed(2)}:${mould.toFixed(2)}`;
  let entry = frameGeos.get(key);
  if (!entry) {
    // bevelled moulding: a rectangular ring extruded with rounded bevels on
    // both edges, so the picture-light catches a highlight along the top rail.
    // The bevel grows the ring outward on both contours; inset them to match.
    const ox = ax + mould;
    const oy = ay + mould;
    const shape = rect(ox - BEVEL, oy - BEVEL) as THREE.Shape;
    shape.holes.push(rect(ax + BEVEL, ay + BEVEL, true));
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: MOULD_DEPTH,
      bevelEnabled: true,
      bevelThickness: BEVEL,
      bevelSize: BEVEL,
      bevelSegments: 2,
      curveSegments: 1,
    });
    entry = { geo, refs: 0 };
    frameGeos.set(key, entry);
  }
  entry.refs++;
  return { key, geo: entry.geo };
}
function releaseFrameGeometry(key: string): void {
  const entry = frameGeos.get(key);
  if (!entry) return;
  if (--entry.refs <= 0) {
    entry.geo.dispose();
    frameGeos.delete(key);
  }
}

// the art plane is a shared unit quad, scaled per piece
let unitPlane: THREE.PlaneGeometry | null = null;
const artPlane = (): THREE.PlaneGeometry => (unitPlane ??= new THREE.PlaneGeometry(1, 1));

// wall labels: the red "sold" dot, the "new acquisition" card, the brass plaque
const LABEL_Y = 0.16; // how far below the moulding's bottom edge labels sit
let dotGeo: THREE.CircleGeometry | null = null;
let dotMat: THREE.MeshStandardMaterial | null = null;
let tagGeo: THREE.PlaneGeometry | null = null;
let tagMat: THREE.MeshStandardMaterial | null = null;
let plaqueGeo: THREE.PlaneGeometry | null = null;
let plaqueGeo2: THREE.PlaneGeometry | null = null;

function soldDot(): THREE.Mesh {
  dotGeo ??= new THREE.CircleGeometry(0.045, 20);
  dotMat ??= new THREE.MeshStandardMaterial({
    color: 0xc0262b,
    roughness: 0.6,
    emissive: 0x6a0c0f,
    emissiveIntensity: 0.4,
  });
  return new THREE.Mesh(dotGeo, dotMat);
}

function acquisitionTag(): THREE.Mesh {
  tagGeo ??= new THREE.PlaneGeometry(0.46, 0.1);
  if (!tagMat) {
    const map = wallTextTexture(["NEW ACQUISITION"], {
      width: 256,
      height: 56,
      background: "#e6dfcf",
      color: "#3a3226",
      font: "600 22px Georgia, 'Times New Roman', serif",
    });
    tagMat = new THREE.MeshStandardMaterial({
      color: map ? 0xffffff : 0xe6dfcf,
      map,
      roughness: 1,
    });
  }
  return new THREE.Mesh(tagGeo, tagMat);
}

/**
 * Where a sold dot added after hanging goes: left of the acquisition card or
 * collection tag (they span `ox - 0.46` and `ox - 0.62` to `ox`), or where a
 * dot hung with the piece sits when there is no tag. Pure.
 */
export function soldDotX(tag: "collection" | "acquisition" | "sold" | "none", ox: number): number {
  return tag === "acquisition" || tag === "collection" ? ox - 0.7 : ox - 0.05;
}

let collectionGeo: THREE.PlaneGeometry | null = null;
let collectionMat: THREE.MeshStandardMaterial | null = null;

function collectionTag(): THREE.Mesh {
  collectionGeo ??= new THREE.PlaneGeometry(0.62, 0.1);
  if (!collectionMat) {
    const map = wallTextTexture(["PERMANENT COLLECTION"], {
      width: 344,
      height: 56,
      background: "#2b2f33",
      color: "#d9d2c1",
      font: "600 21px Georgia, 'Times New Roman', serif",
    });
    collectionMat = new THREE.MeshStandardMaterial({
      color: map ? 0xffffff : 0x2b2f33,
      map,
      roughness: 1,
    });
  }
  return new THREE.Mesh(collectionGeo, collectionMat);
}

/** A block plaque's text: the height, and who won the block when known. Pure. */
export function plaqueLines(height: number, rewards: readonly BlockWin[] | undefined): string[] {
  const won = winnersLine(rewards);
  const head = `BLOCK ${height.toLocaleString("en-US")}`;
  return won ? [head, won] : [head];
}

function blockPlaque(height: number, rewards: readonly BlockWin[] | undefined): THREE.Mesh {
  const lines = plaqueLines(height, rewards);
  const two = lines.length > 1;
  // a winners line makes the plaque a little taller, in a smaller type
  plaqueGeo ??= new THREE.PlaneGeometry(0.5, 0.13);
  plaqueGeo2 ??= new THREE.PlaneGeometry(0.5, 0.19);
  const map = wallTextTexture(lines, {
    width: 256,
    height: two ? 96 : 66,
    background: "#8a6a36",
    color: "#2a1d0c",
    border: "#c9a865",
    font: two
      ? "700 19px Georgia, 'Times New Roman', serif"
      : "700 24px Georgia, 'Times New Roman', serif",
  });
  // own material (its texture is per plaque); disposed with the piece
  const material = new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : GALLERY.brass,
    map,
    metalness: 0.5,
    roughness: 0.4,
  });
  return new THREE.Mesh(two ? plaqueGeo2 : plaqueGeo, material);
}

function rect(hx: number, hy: number, hole = false): THREE.Path {
  const path = hole ? new THREE.Path() : new THREE.Shape();
  path.moveTo(-hx, -hy);
  if (hole) {
    path.lineTo(-hx, hy);
    path.lineTo(hx, hy);
    path.lineTo(hx, -hy);
  } else {
    path.lineTo(hx, -hy);
    path.lineTo(hx, hy);
    path.lineTo(-hx, hy);
  }
  path.closePath();
  return path;
}

/** Per-piece frame style: moulding finish and width, mat colour and width. */
export function frameStyle(index: number): {
  finish: (typeof FRAME_FINISHES)[number];
  mould: number;
  mat: number;
  paleMat: boolean;
} {
  const rng = mulberry32((index * 2246822519 + 13) >>> 0);
  const total = FRAME_FINISHES.reduce((n, f) => n + f.weight, 0);
  let pick = rng() * total;
  let finish: (typeof FRAME_FINISHES)[number] = FRAME_FINISHES[0];
  for (const f of FRAME_FINISHES) {
    pick -= f.weight;
    if (pick < 0) {
      finish = f;
      break;
    }
  }
  const paleMat = rng() < 0.75;
  return {
    finish,
    mould: 0.1 + rng() * 0.07,
    mat: paleMat ? 0.13 + rng() * 0.1 : 0.04 + rng() * 0.03,
    paleMat,
  };
}

/** Round a moulding's inner half-extent up to the shared-geometry grid. */
export function frameBucket(v: number, step = FRAME_STEP): number {
  return Math.ceil(v / step - 1e-9) * step;
}

// activity "heat": each repeat event adds energy (stacking, capped) that decays
// over a few seconds, driving the lamp's glow + a scale pop so busy NFTs stand out
const HEAT_PER_EVENT = 0.6;
const HEAT_MAX = 1.5;
const HEAT_COOL = 0.5; // per second
const HEAT_POP = 0.1; // extra scale per unit of heat
// the lamp carries what used to be the frame's emissive glow too, so it
// brightens a little more than it did when the frame lit alongside it
const HEAT_LAMP = 0.7; // extra lamp glow per unit of heat
const HOVER_LAMP = 0.42; // extra lamp glow on the hovered piece

/**
 * Pool of framed art pieces hung along the wall; slots wrap at `cap`. Each NFT
 * appears once (deduped by launcherId); a repeat event re-uses its frame and
 * adds activity heat rather than hanging a duplicate.
 */
export class Pieces {
  private slots: Array<Piece | null>;
  private byObject = new Map<THREE.Object3D, number>();
  private byLauncher = new Map<string, number>();
  // launcherId -> placeholder for a content-flag that arrived while the art was
  // still loading (nothing hung yet to blur) — applied when add() lands it.
  // The caller forgets an entry once that load is dropped/fails/times out.
  private pendingSensitive = new Map<string, THREE.Texture>();
  /** a spend that settled an offer, seen while its NFT's art was loading */
  private pendingTrade = new Map<string, SproutEvent>();
  private next = 0; // next hangSlot index (rewinds when a reorg empties the tail)
  // indexes below this were overwritten by the pool wrap: a rewind never
  // re-opens them, so the wall can't jump back over pieces long gone
  private floor = 0;
  private lastHeight: number | null = null; // block of the newest hung piece (plaques)
  // who won each recent block, for its plaque (a block's event precedes its pieces)
  private winners = new Map<number, BlockWin[]>();
  private hovered: number | null = null;
  private focused: number | null = null;
  private lights: PictureLights;
  private reducedMotion = false;
  // the art planes, cached for hover/tap raycasts; rebuilt lazily after add/retire
  private picks: THREE.Object3D[] | null = null;
  // Lazily-held video elements for thumbnail-poster pieces. When a video NFT
  // is displayed as a static thumbnail, the <video> lives here (preload=none)
  // until the user clicks play, at which point swapToVideo() replaces the
  // static texture with a VideoTexture and removes the entry from this map.
  private videoBySlot = new Map<number, HTMLVideoElement>();

  /** Note who won block `height`, for the plaque of its first piece. */
  noteWinners(height: number, rewards: BlockWin[] | undefined): void {
    if (!rewards?.length) return;
    this.winners.set(height, rewards);
    if (this.winners.size > 512) this.winners.delete(this.winners.keys().next().value!);
  }

  constructor(
    private scene: THREE.Scene,
    private cap = 56
  ) {
    this.slots = new Array(cap).fill(null);
    this.lights = new PictureLights(scene, cap);
  }

  /**
   * Hang a piece in the next slot. `permanent` marks one from the permanent
   * collection (its own wall tag instead of the acquisition card / sold dot).
   */
  add(
    event: SproutEvent,
    texture: THREE.Texture,
    video?: HTMLVideoElement,
    permanent = false
  ): void {
    // a content-flag beat the art to the wall (common for slower-loading video
    // NFTs) — hang the remembered placeholder instead of the now-stale art
    const flagged = event.launcherId ? this.pendingSensitive.get(event.launcherId) : undefined;
    if (flagged) {
      this.pendingSensitive.delete(event.launcherId!);
      discardArt(texture, video);
      event = { ...event, mediaFilter: "sensitive" };
      texture = flagged;
      video = undefined;
    }
    const index = this.next++;
    const slotId = index % this.cap;
    const evicted = this.slots[slotId];
    if (evicted) this.floor = Math.max(this.floor, evicted.index + 1);
    this.retire(slotId);

    // a still image exposes width/height; a video element exposes
    // videoWidth/videoHeight (its width/height attributes are usually 0)
    const media = texture.image as
      { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | undefined;
    const mw = media?.videoWidth || media?.width;
    const mh = media?.videoHeight || media?.height;
    const aspect = mw && mh ? mw / mh : 1;
    const size = frameSize(index, aspect);
    const w = size.w * ART_SCALE;
    const h = size.h * ART_SCALE;
    const pos = hangSlot(index);
    const style = frameStyle(index);
    const ax = frameBucket(w / 2 + style.mat); // inner edge of the moulding
    const ay = frameBucket(h / 2 + style.mat);
    const mould = Math.round(style.mould / MOULD_STEP) * MOULD_STEP;
    const ox = ax + mould; // outer edge
    const oy = ay + mould;

    const group = new THREE.Group();
    group.position.set(pos.x, pos.y, pos.z);

    const { key: frameKey, geo: frameGeo } = acquireFrameGeometry(ax, ay, mould);
    const frame = new THREE.Mesh(frameGeo, finishMaterial(style.finish));
    frame.position.z = -MOULD_DEPTH / 2;

    // passe-partout: a flat ring between the moulding and the art
    const matShape = rect(ax + 0.01, ay + 0.01) as THREE.Shape;
    matShape.holes.push(rect(w / 2, h / 2, true));
    const mat = new THREE.Mesh(new THREE.ShapeGeometry(matShape), matMaterial(style.paleMat));
    mat.position.z = ART_Z - 0.004;

    const image = new THREE.Mesh(
      artPlane(),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
    );
    image.scale.set(w, h, 1);
    image.position.z = ART_Z;
    group.add(frame, mat, image);

    // wall labels on a line under the frame: the block plaque at the left where
    // a new block's pieces start, the acquisition card / sold dot at the right
    const labelY = -oy - LABEL_Y;
    let plaque: THREE.Mesh | null = null;
    // (a permanent-collection piece is not part of the block flow: no plaque,
    // and it leaves the "new block" marker alone)
    if (!permanent && event.height !== this.lastHeight) {
      plaque = blockPlaque(event.height, this.winners.get(event.height));
      // a narrow frame can't fit plaque and tag side by side: drop the plaque a line
      plaque.position.set(-ox + 0.25, ox < 0.55 ? labelY - 0.16 : labelY, -0.02);
      group.add(plaque);
    }
    if (!permanent) this.lastHeight = event.height;
    let dot: THREE.Mesh | null = null;
    const tagKind = hangTag(event, permanent);
    if (tagKind === "collection") {
      const tag = collectionTag();
      tag.position.set(ox - 0.31, labelY, -0.02);
      group.add(tag);
    } else if (tagKind === "acquisition") {
      const tag = acquisitionTag();
      tag.position.set(ox - 0.23, labelY, -0.02);
      group.add(tag);
    } else if (tagKind === "sold") {
      dot = soldDot();
      dot.position.set(ox - 0.05, labelY, -0.02);
      group.add(dot);
    }

    this.scene.add(group);
    this.lights.place(slotId, pos.x, pos.y, ox, oy);

    const piece: Piece = {
      index,
      hungHeight: event.height,
      group,
      image,
      frame,
      frameKey,
      mat,
      outerHalfW: ox,
      outerHalfH: oy,
      soldDot: dot,
      tag: tagKind,
      permanent,
      plaque,
      event,
      eventCount: 1,
      bornAt: -1,
      heat: 0,
    };
    this.slots[slotId] = piece;
    this.byObject.set(frame, slotId);
    this.byObject.set(mat, slotId);
    this.byObject.set(image, slotId);
    this.picks = null;
    if (event.launcherId) this.byLauncher.set(event.launcherId, slotId);
    if (video) this.videoBySlot.set(slotId, video);
    // the offer's flagged spend arrived while this art was loading
    const trade = event.launcherId ? this.pendingTrade.get(event.launcherId) : undefined;
    if (trade) {
      this.pendingTrade.delete(event.launcherId!);
      this.ping(trade);
    }
  }

  /**
   * A spend of an NFT whose art is still loading. An offered NFT is usually
   * spent twice in a block and only the second spend carries `trade`, so
   * that one is remembered and applied when the piece hangs (`add`).
   */
  noteInFlight(event: SproutEvent): void {
    if (!event.trade || !event.launcherId) return;
    this.pendingTrade.set(event.launcherId, event);
    while (this.pendingTrade.size > PENDING_SENSITIVE_CAP) {
      this.pendingTrade.delete(this.pendingTrade.keys().next().value as string);
    }
  }

  /** Slot count: at most this many pieces hang before the oldest wraps off. */
  get capacity(): number {
    return this.cap;
  }

  /** True if a content-flag is being remembered for this (still loading) NFT. */
  isPendingSensitive(launcherId: string): boolean {
    return this.pendingSensitive.has(launcherId);
  }

  /** True if the NFT with this launcherId is currently hung. */
  hasLauncher(launcherId: string): boolean {
    return this.byLauncher.has(launcherId);
  }

  /**
   * Record a repeat event for an already-hung NFT: refresh its latest event,
   * bump its count, and add activity heat. A later spend that settled an offer
   * earns it the red "sold" dot. Returns false if it isn't on the wall.
   */
  ping(event: SproutEvent): boolean {
    const launcher = event.launcherId;
    if (!launcher) return false;
    const slotId = this.byLauncher.get(launcher);
    if (slotId === undefined) return false;
    const piece = this.slots[slotId];
    if (!piece) return false;
    piece.event = event;
    piece.eventCount += 1;
    piece.heat = Math.min(HEAT_MAX, piece.heat + HEAT_PER_EVENT);
    if (!piece.soldDot && hangTag(event) === "sold") {
      const dot = soldDot();
      // a sold dot goes just left of the acquisition card, or where a dot hung
      // with the piece would sit
      dot.position.set(soldDotX(piece.tag, piece.outerHalfW), -piece.outerHalfH - LABEL_Y, -0.02);
      piece.group.add(dot);
      piece.soldDot = dot;
    }
    return true;
  }

  /** Whether the piece under this object wears the red "sold" dot. */
  isSold(object: THREE.Object3D): boolean {
    const slotId = this.byObject.get(object);
    return slotId !== undefined && !!this.slots[slotId]?.soldDot;
  }

  /** Whether the piece under this object carries a block-height plaque. */
  hasPlaque(object: THREE.Object3D): boolean {
    const slotId = this.byObject.get(object);
    return slotId !== undefined && !!this.slots[slotId]?.plaque;
  }

  /**
   * Stop and release whichever video is backing this slot — the lazily-held
   * pre-play element (thumbnail-poster path), or (after swapToVideo) the one
   * the current texture wraps (VideoTexture after a swap, or the legacy seek
   * path). A slot can only ever have one or the other live at a time, but a
   * caller may not know which.
   */
  private releaseVideo(slotId: number, mat: THREE.MeshBasicMaterial): void {
    const lazyVideo = this.videoBySlot.get(slotId);
    if (lazyVideo) {
      lazyVideo.pause();
      lazyVideo.removeAttribute("src");
      lazyVideo.load();
      this.videoBySlot.delete(slotId);
    }
    const media = mat.map?.image as
      | { pause?: () => void; removeAttribute?: (name: string) => void; load?: () => void }
      | undefined;
    if (media && typeof media.pause === "function") {
      media.pause();
      media.removeAttribute?.("src");
      media.load?.();
    }
  }

  private retire(slotId: number): void {
    const old = this.slots[slotId];
    if (!old) return;
    this.byObject.delete(old.frame);
    this.byObject.delete(old.mat);
    this.byObject.delete(old.image);
    this.picks = null;
    this.lights.clear(slotId);
    if (old.event.launcherId && this.byLauncher.get(old.event.launcherId) === slotId) {
      this.byLauncher.delete(old.event.launcherId);
    }
    this.scene.remove(old.group);
    releaseFrameGeometry(old.frameKey); // its material is shared per finish
    old.mat.geometry.dispose(); // its material is shared
    // the art plane's geometry is shared; its material + texture are its own
    const mat = old.image.material as THREE.MeshBasicMaterial;
    this.releaseVideo(slotId, mat);
    mat.map?.dispose();
    mat.dispose();
    if (old.plaque) {
      const pm = old.plaque.material as THREE.MeshStandardMaterial;
      pm.map?.dispose();
      pm.dispose();
    }
    // drop a stale hover pointer so the next piece to occupy this slot isn't
    // mistakenly shown as hovered
    if (this.hovered === slotId) this.hovered = null;
    if (this.focused === slotId) this.focused = null;
    this.slots[slotId] = null;
  }

  /**
   * Take a permanent-collection piece off the wall altogether (it was flagged
   * after hanging): the collection shows nothing filtered, not even as a
   * placeholder. Returns false — and does nothing — for a live piece or an NFT
   * that isn't hung; those keep the usual blurred-placeholder treatment.
   */
  takeDownPermanent(launcherId: string): boolean {
    const slotId = this.byLauncher.get(launcherId);
    if (slotId === undefined || !this.slots[slotId]?.permanent) return false;
    this.retire(slotId);
    return true;
  }

  /**
   * Remove pieces hung from blocks at or above the fork height (those spends
   * were undone), then rewind the hang cursor over the emptied tail of the
   * wall so the next pieces fill the gap instead of leaving it permanently.
   */
  removeRecent(forkHeight: number): number {
    let removed = 0;
    for (let i = 0; i < this.cap; i++) {
      const piece = this.slots[i];
      if (piece && piece.hungHeight >= forkHeight) {
        this.retire(i);
        removed++;
      }
    }
    if (removed > 0) {
      // only indexes never overwritten by the wrap can be rewound over
      while (this.next > this.floor) {
        const tail = this.slots[(this.next - 1) % this.cap];
        if (tail && tail.index === this.next - 1) break;
        this.next--;
      }
      const tail = this.next > 0 ? this.slots[(this.next - 1) % this.cap] : null;
      this.lastHeight = tail && tail.index === this.next - 1 ? tail.hungHeight : null;
    }
    return removed;
  }

  /**
   * The art plane of a piece showing block `height`'s activity — hung by that
   * block, or an NFT already on the wall that traded again in it — or null.
   */
  imageOfHeight(height: number): THREE.Object3D | null {
    for (const piece of this.slots) {
      if (piece && (piece.hungHeight === height || piece.event.height === height))
        return piece.image;
    }
    return null;
  }

  count(): number {
    return this.slots.reduce((n, s) => n + (s ? 1 : 0), 0);
  }

  /** The hang cursor: index the next added piece takes on the wall. */
  get nextIndex(): number {
    return this.next;
  }

  newestX(): number {
    if (this.next === 0) return 0;
    const rows = WALL.rows;
    const lastIdx = this.next - 1;
    const rowInCol = lastIdx % rows;
    // snap to the last *complete* column so the camera doesn't trail an
    // incomplete column and show empty row slots on the right edge
    const completedThrough = rowInCol === rows - 1 ? lastIdx : lastIdx - rowInCol - 1;
    return hangSlot(Math.max(0, completedThrough)).x;
  }

  /** x of the oldest piece still hung (the far end of a docent tour), or null if empty. */
  oldestX(): number | null {
    let oldest: number | null = null;
    for (const piece of this.slots) {
      if (piece && (oldest === null || piece.index < oldest)) oldest = piece.index;
    }
    return oldest === null ? null : hangSlot(oldest).x;
  }

  /**
   * The art planes, for hover/tap raycasts. Only the flat art quads are hit-
   * tested (not the bevelled mouldings), and the list is cached between
   * adds/removals rather than rebuilt per pointermove.
   */
  pickables(): THREE.Object3D[] {
    if (!this.picks) {
      this.picks = [];
      for (const piece of this.slots) if (piece) this.picks.push(piece.image);
    }
    return this.picks;
  }

  metaFor(object: THREE.Object3D): SproutEvent | null {
    const slotId = this.byObject.get(object);
    return slotId === undefined ? null : (this.slots[slotId]?.event ?? null);
  }

  /**
   * The <video> element backing the piece under this object, or null when the
   * piece is image- or placeholder-backed. Checks the explicit videoBySlot map
   * first (thumbnail-poster path where the video is held lazily) then falls back
   * to duck-typing the texture image (VideoTexture seek path). Blocked/sensitive
   * pieces hang a placeholder texture and return null.
   */
  videoFor(object: THREE.Object3D): HTMLVideoElement | null {
    const slotId = this.byObject.get(object);
    if (slotId === undefined) return null;
    // Explicit video registered by add() for the thumbnail-poster case
    const explicit = this.videoBySlot.get(slotId);
    if (explicit) return explicit;
    // Legacy: VideoTexture whose image IS the video element
    const piece = this.slots[slotId];
    if (!piece) return null;
    const img = (piece.image.material as THREE.MeshBasicMaterial).map?.image as
      { play?: unknown } | undefined;
    return img && typeof img.play === "function" ? (img as HTMLVideoElement) : null;
  }

  /**
   * Replace the static thumbnail texture with a live VideoTexture so playback
   * becomes visible on the gallery wall. Called the first time the user clicks
   * play on a thumbnail-poster piece. The entry is removed from videoBySlot so
   * retire() finds the video via the VideoTexture duck-type path instead.
   */
  swapToVideo(object: THREE.Object3D, video: HTMLVideoElement): void {
    const slotId = this.byObject.get(object);
    if (slotId === undefined) return;
    const piece = this.slots[slotId];
    if (!piece) return;
    const mat = piece.image.material as THREE.MeshBasicMaterial;
    if (mat.map instanceof THREE.VideoTexture) return; // already swapped
    const old = mat.map;
    mat.map = artVideoTexture(video);
    mat.needsUpdate = true;
    old?.dispose();
    // Remove from explicit map — retire() will now find the video via duck-type
    this.videoBySlot.delete(slotId);
  }

  /** How many events the NFT under this object has accumulated on the wall. */
  eventCountFor(object: THREE.Object3D): number {
    const slotId = this.byObject.get(object);
    if (slotId === undefined) return 0;
    return this.slots[slotId]?.eventCount ?? 0;
  }

  /** The hung pieces, for the guide's tags: by the art, the lamp above, the card below or the sold dot. */
  things(part: "art" | "lamp" | "card" | "dot"): Things<Piece> {
    return {
      count: this.cap,
      at: (i) => this.slots[i],
      place: (i, out) => {
        const { group, outerHalfW, outerHalfH, soldDot } = this.slots[i]!;
        out.copy(group.position);
        if (part === "lamp") out.y += outerHalfH + 0.28;
        else if (part === "dot" && soldDot) out.add(soldDot.position);
        else if (part === "card") {
          out.x += outerHalfW - 0.1;
          out.y -= outerHalfH + LABEL_Y;
        }
        return outerHalfH;
      },
    };
  }

  /** Where to fly the camera to frame a clicked piece. */
  focusOf(object: THREE.Object3D): { center: THREE.Vector3; height: number } | null {
    const slotId = this.byObject.get(object);
    if (slotId === undefined) return null;
    const piece = this.slots[slotId];
    if (!piece) return null;
    // frame the whole piece — moulding included — not just the art
    return { center: piece.group.position.clone(), height: piece.outerHalfH * 2 };
  }

  /**
   * Blur an already-hung NFT after a late content-flag: hang the neutral
   * placeholder. If the NFT isn't hung yet and `remember` is set (its art is
   * still loading), the placeholder is remembered and applied by add() once
   * the art lands; otherwise it is disposed. Returns true if a hung piece was
   * blurred.
   */
  markSensitive(launcherId: string, placeholder: THREE.Texture, remember = true): boolean {
    const slotId = this.byLauncher.get(launcherId);
    const piece = slotId === undefined ? null : this.slots[slotId];
    if (slotId === undefined || !piece) {
      if (!remember) {
        placeholder.dispose();
        return false;
      }
      this.forgetSensitive(launcherId); // drop a stale earlier flag
      this.pendingSensitive.set(launcherId, placeholder);
      // backstop: evict the oldest remembered flags past the cap
      while (this.pendingSensitive.size > PENDING_SENSITIVE_CAP) {
        const oldest = this.pendingSensitive.keys().next().value as string;
        this.forgetSensitive(oldest);
      }
      return false;
    }
    piece.event = { ...piece.event, mediaFilter: "sensitive" };
    const mat = piece.image.material as THREE.MeshBasicMaterial;
    // Release whichever video is backing this slot so it can't keep playing
    // (or be resumed) after flagging, whether it's still the lazy pre-play
    // element or has already been swapped to a live VideoTexture.
    this.releaseVideo(slotId, mat);
    (mat.map as THREE.Texture | null)?.dispose();
    mat.map = placeholder;
    mat.color.set(0xffffff);
    mat.needsUpdate = true;
    return true;
  }

  /**
   * Drop a remembered content-flag (and dispose its placeholder) for an NFT
   * whose load will never land: dropped, failed, timed out, orphaned, or one
   * that never hangs at all.
   */
  forgetSensitive(launcherId: string): void {
    this.pendingTrade.delete(launcherId); // whatever was remembered for the load goes with it
    const tex = this.pendingSensitive.get(launcherId);
    if (!tex) return;
    tex.dispose();
    this.pendingSensitive.delete(launcherId);
  }

  /** Remembered content-flags awaiting their art (diagnostics/tests). */
  get pendingSensitiveCount(): number {
    return this.pendingSensitive.size;
  }

  setHovered(object: THREE.Object3D | null): void {
    this.hovered = object ? (this.byObject.get(object) ?? null) : null;
  }

  /** The piece the camera is framing: its picture-light stays up while the room dims. */
  setFocused(object: THREE.Object3D | null): void {
    this.focused = object ? (this.byObject.get(object) ?? null) : null;
  }

  /** Reduced motion: lamps fade on without the flicker. */
  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /** Room-level picture-light brightness (live level, and the undimmed rest level). */
  setLightLevel(intensity: number, rest: number): void {
    this.lights.setLevel(intensity, rest);
    matMaterial(true).emissiveIntensity = 0.1 + intensity * 0.3;
  }

  /** Extra glow on the lamp over the piece under this object (heat/hover). */
  lampGlowFor(object: THREE.Object3D): number {
    const slotId = this.byObject.get(object);
    return slotId === undefined ? 0 : this.lights.glowAt(slotId);
  }

  /** Switch-on level of the lamp over the piece under this object. */
  lampOnFor(object: THREE.Object3D): number {
    const slotId = this.byObject.get(object);
    return slotId === undefined ? 0 : this.lights.onLevel(slotId);
  }

  /** Per-frame: lamp switch-on, arrival bloom, decaying activity heat, hover glow. */
  update(t: number, dt: number): void {
    this.lights.update(dt, this.reducedMotion);
    for (let i = 0; i < this.cap; i++) {
      const piece = this.slots[i];
      if (!piece) continue;
      if (piece.bornAt < 0) piece.bornAt = t;

      piece.heat = Math.max(0, piece.heat - dt * HEAT_COOL);

      // the scale bloom waits for the lamp to finish switching on
      const age = t - piece.bornAt - LAMP_RAMP_S;
      const bloom = age >= 0 && age < 1 ? (1 - age) * 0.12 : 0;
      piece.group.scale.setScalar(1 + bloom + piece.heat * HEAT_POP);

      // the lamp over a busy or hovered piece brightens with it
      this.lights.setGlow(
        i,
        piece.heat * HEAT_LAMP + (this.hovered === i ? HOVER_LAMP : 0),
        this.focused === i
      );
    }
  }
}
