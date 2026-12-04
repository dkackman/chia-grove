import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { SproutEvent } from "@grove/shared";
import { mulberry32, type XZ } from "../shared/util.js";
import { easeOutCubic, InstancedKind, type Pose } from "../shared/instanced.js";
import { catWidth, xchHeight } from "../shared/scales.js";
import { catColor } from "../shared/cat-color.js";
import { COLORS } from "./palette.js";
import { glowTexture } from "../shared/textures.js";
import { sproutOffset } from "./layout.js";

// caps are per geometry variant (3 variants per kind)
const CAPS = { grass: 1600, mushroom: 300, bloom: 80, wisp: 160 } as const;
const VARIANTS = 3;

// nominal height multiplier per grass variant (broad blades stay low)
const GRASS_VARIANT_HEIGHT = [1, 0.85, 0.6] as const;

interface Wisp {
  sprite: THREE.Sprite;
  meta: SproutEvent | null;
  bornAt: number;
  phase: number;
  baseScale: number;
}

/** Matches InstancedKind's grow animation, so a bloom's halo rises with its head. */
const BLOOM_GROW_SECONDS = 1.6;

interface BloomGlow {
  sprite: THREE.Sprite;
  /** a fainter flat pool of the same light on the ground, seating the bloom */
  pool: THREE.Mesh;
  /** settled glow level (mint starts hot, then decays toward the resting level) */
  base: number;
  /** when its bloom was planted, and how high its head ends up once grown */
  bornAt: number;
  topY: number;
  /** per-instance phase so blooms breathe out of sync, not as one throb */
  phase: number;
}

/** Tilt a grown-from-base geometry outward without lifting it off the ground. */
function lean(geometry: THREE.BufferGeometry, angleZ: number, shiftX = 0): THREE.BufferGeometry {
  geometry.rotateZ(angleZ);
  geometry.translate(shiftX, 0, 0);
  return geometry;
}

export function grassGeometries(): THREE.BufferGeometry[] {
  // single tall blade, slightly leaning
  const blade = new THREE.ConeGeometry(0.055, 1, 5);
  blade.translate(0, 0.5, 0);
  lean(blade, 0.08);

  // tuft of three blades splayed from a shared base
  const mid = new THREE.ConeGeometry(0.06, 1, 5);
  mid.translate(0, 0.5, 0);
  const left = new THREE.ConeGeometry(0.05, 0.8, 5);
  left.translate(0, 0.4, 0);
  lean(left, 0.32, -0.04);
  const right = new THREE.ConeGeometry(0.05, 0.7, 5);
  right.translate(0, 0.35, 0);
  lean(right, -0.38, 0.04);
  const tuft = mergeGeometries([mid, left, right]);

  // broad squat blade
  const broad = new THREE.ConeGeometry(0.11, 1, 4);
  broad.translate(0, 0.5, 0);

  return [blade, tuft, broad];
}

export function mushroomGeometries(): THREE.BufferGeometry[] {
  // classic toadstool
  const stem1 = new THREE.CylinderGeometry(0.05, 0.08, 0.5, 6);
  stem1.translate(0, 0.25, 0);
  const cap1 = new THREE.SphereGeometry(0.24, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  cap1.translate(0, 0.5, 0);

  // tall slender, small cap
  const stem2 = new THREE.CylinderGeometry(0.035, 0.06, 0.78, 6);
  stem2.translate(0, 0.39, 0);
  const cap2 = new THREE.SphereGeometry(0.14, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  cap2.translate(0, 0.78, 0);

  // squat button with a wide flattened cap
  const stem3 = new THREE.CylinderGeometry(0.07, 0.1, 0.26, 6);
  stem3.translate(0, 0.13, 0);
  const cap3 = new THREE.SphereGeometry(0.3, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  cap3.scale(1, 0.55, 1);
  cap3.translate(0, 0.26, 0);

  return [
    mergeGeometries([stem1, cap1]),
    mergeGeometries([stem2, cap2]),
    mergeGeometries([stem3, cap3]),
  ];
}

export function bloomGeometries(): THREE.BufferGeometry[] {
  // toNonIndexed: mergeGeometries returns null when inputs mix indexed and
  // non-indexed geometries (icosahedra are non-indexed), and a null geometry
  // crashes the render loop
  const stalk = () => {
    const s = new THREE.CylinderGeometry(0.025, 0.04, 0.7, 5).toNonIndexed();
    s.translate(0, 0.35, 0);
    return s;
  };

  // single orb on a stalk
  const core1 = new THREE.IcosahedronGeometry(0.18, 1);
  core1.translate(0, 0.85, 0);
  const orb = mergeGeometries([core1, stalk()]);

  // orb with a flat petal halo
  const core2 = new THREE.IcosahedronGeometry(0.15, 1);
  core2.translate(0, 0.85, 0);
  const halo = new THREE.TorusGeometry(0.27, 0.035, 6, 16).toNonIndexed();
  halo.rotateX(Math.PI / 2);
  halo.translate(0, 0.85, 0);
  const ringed = mergeGeometries([core2, halo, stalk()]);

  // twin orbs at staggered heights
  const small = new THREE.IcosahedronGeometry(0.11, 1);
  small.translate(0.13, 0.62, 0);
  const big = new THREE.IcosahedronGeometry(0.16, 1);
  big.translate(-0.07, 0.92, 0);
  const tallStalk = new THREE.CylinderGeometry(0.025, 0.04, 0.78, 5).toNonIndexed();
  tallStalk.translate(-0.02, 0.39, 0);
  const twin = mergeGeometries([small, big, tallStalk]);

  return [orb, ringed, twin];
}

export class FloraSystem {
  private readonly grass: InstancedKind[];
  private readonly mushroom: InstancedKind[];
  private readonly bloom: InstancedKind[];
  private readonly wisps: Wisp[];
  private readonly bloomGlows: BloomGlow[][];
  private nextWisp = 0;
  private gustUntil = 0;
  private readonly color = new THREE.Color();

  constructor(
    scene: THREE.Scene,
    private readonly reducedMotion = false
  ) {
    const grassMaterial = new THREE.MeshStandardMaterial({
      color: COLORS.grass,
      emissive: COLORS.grassEmissive,
      roughness: 0.8,
    });
    this.grass = grassGeometries().map(
      (geometry) => new InstancedKind(scene, geometry, grassMaterial, CAPS.grass, 0.09)
    );

    const mushroomMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff, // tinted per-instance from assetId
      // grey glow strength; multiplied by the per-instance color in the shader
      // below so each mushroom self-illuminates in its own CAT hue
      emissive: 0x4d4d4d,
      roughness: 0.6,
    });
    // The CAT hue lives in instanceColor (-> vColor). three.js already tints the
    // diffuse by it, but in the dark meadow only the emissive is really visible,
    // and a single global emissive flattens every mushroom to one colour. Route
    // vColor into the emissive too so the colony hues survive the night lighting.
    mushroomMaterial.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= vColor.rgb;"
      );
    };
    this.mushroom = mushroomGeometries().map(
      (geometry) => new InstancedKind(scene, geometry, mushroomMaterial, CAPS.mushroom, 0.022)
    );

    const bloomMaterial = new THREE.MeshStandardMaterial({
      color: COLORS.bloom,
      emissive: COLORS.bloomEmissive,
      emissiveIntensity: 1.3,
      roughness: 0.4,
    });
    this.bloom = bloomGeometries().map(
      (geometry) => new InstancedKind(scene, geometry, bloomMaterial, CAPS.bloom, 0.04)
    );

    const glowMap = glowTexture();
    this.bloomGlows = this.bloom.map(() =>
      Array.from({ length: CAPS.bloom }, () => {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowMap,
            color: COLORS.bloomEmissive,
            transparent: true,
            opacity: 0,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        // hidden until a bloom claims the slot: three draws (and sorts) every
        // visible sprite even at opacity 0, which was ~480 dead draw calls
        sprite.visible = false;
        scene.add(sprite);
        const pool = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial({
            map: glowMap,
            color: COLORS.bloomEmissive,
            transparent: true,
            opacity: 0,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        pool.rotation.x = -Math.PI / 2;
        pool.visible = false;
        scene.add(pool);
        return { sprite, pool, base: 0, bornAt: 0, topY: 0, phase: Math.random() * Math.PI * 2 };
      })
    );

    this.wisps = Array.from({ length: CAPS.wisp }, () => {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowMap,
          color: COLORS.wisp,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      sprite.scale.setScalar(0.9);
      sprite.visible = false; // until a DID claims it
      scene.add(sprite);
      return { sprite, meta: null, bornAt: 0, phase: Math.random() * 10, baseScale: 0.9 };
    });
  }

  private allKinds(): InstancedKind[] {
    return [...this.grass, ...this.mushroom, ...this.bloom];
  }

  plant(event: SproutEvent, blockPos: XZ, t: number): void {
    const offset = sproutOffset(event.coinId);
    const x = blockPos.x + offset.x;
    const z = blockPos.z + offset.z;

    // separate hash slice from sproutOffset's so pose doesn't correlate with
    // position within the cluster
    const rand = mulberry32(parseInt(event.coinId.slice(8, 16), 16));
    const variant = Math.floor(rand() * VARIANTS);
    const pose: Pose = {
      height: 1,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.2,
      tiltZ: (rand() - 0.5) * 0.2,
      swayPhase: rand() * Math.PI * 2,
    };

    switch (event.kind) {
      case "xch": {
        const jitter = rand();
        this.color.setHSL(0.33 + jitter * 0.09, 0.45 + rand() * 0.25, 0.34 + rand() * 0.18);
        pose.color = this.color;
        pose.height =
          xchHeight(event.amount) * GRASS_VARIANT_HEIGHT[variant] * (0.85 + rand() * 0.35);
        this.grass[variant].plant(event, x, z, t, pose);
        break;
      }
      case "cat": {
        // hue keyed to the asset (colony identity); shade varies per coin
        const { h } = catColor(event.assetId ?? "0".repeat(64));
        this.color.setHSL(h, 0.58 + rand() * 0.25, 0.5 + rand() * 0.2);
        pose.color = this.color;
        pose.height = 0.8 + rand() * 0.5;
        pose.width = catWidth(event.amount);
        pose.tiltX *= 0.6;
        pose.tiltZ *= 0.6;
        this.mushroom[variant].plant(event, x, z, t, pose);
        break;
      }
      case "nft": {
        // slight warm tint variation so blooms aren't all the same amber
        this.color.setHSL(0.07 + rand() * 0.07, 0.5, 0.78 + rand() * 0.1);
        pose.color = this.color;
        pose.height = (event.mint ? 1.35 : 1) * (0.9 + rand() * 0.3);
        const index = this.bloom[variant].plant(event, x, z, t, pose);
        const glow = this.bloomGlows[variant][index];
        glow.topY = 0.85 * pose.height;
        glow.bornAt = t;
        glow.sprite.position.set(x, 0, z);
        glow.base = event.mint ? 0.5 : 0.3;
        glow.sprite.material.opacity = 0; // update() rises it with the bloom
        glow.sprite.visible = true;
        glow.pool.visible = true;
        glow.sprite.scale.setScalar(event.mint ? 1.7 : 1.15);
        glow.pool.position.set(x, 0.05, z);
        glow.pool.scale.setScalar(event.mint ? 2.6 : 1.8);
        break;
      }
      case "did": {
        const wisp = this.wisps[this.nextWisp];
        this.nextWisp = (this.nextWisp + 1) % CAPS.wisp;
        wisp.meta = event;
        wisp.bornAt = t;
        wisp.baseScale = 0.65 + rand() * 0.5;
        wisp.sprite.scale.setScalar(wisp.baseScale);
        wisp.sprite.position.set(x, 0, z);
        wisp.sprite.visible = true;
        break;
      }
    }
  }

  gust(t: number): void {
    this.gustUntil = t + 2;
  }

  update(t: number, dt: number): void {
    const remaining = Math.max(0, this.gustUntil - t);
    const gustDip =
      remaining > 0 ? 1 - 0.18 * Math.min(1, remaining / 2) * Math.abs(Math.sin(remaining * 6)) : 1;
    for (const kind of this.allKinds()) {
      kind.update(t, gustDip);
    }

    const breatheAmp = this.reducedMotion ? 0 : 0.16;
    for (const glows of this.bloomGlows) {
      for (const g of glows) {
        if (g.base <= 0) continue;
        // mint blooms cool from their bright birth glow toward the resting level
        if (g.base > 0.3) g.base = Math.max(0.3, g.base - dt * 0.12);
        // gentle out-of-sync breathing on top of the settled level
        const breathe = 1 + breatheAmp * Math.sin(t * 0.7 + g.phase);
        // the halo rides up with the bloom as it grows instead of hanging at
        // full height in mid-air for the first 1.6 s
        const grown = easeOutCubic(Math.min(1, (t - g.bornAt) / BLOOM_GROW_SECONDS));
        g.sprite.position.y = g.topY * grown;
        g.sprite.material.opacity = g.base * breathe * grown;
        // a fainter ground pool of the same light seats the bloom
        (g.pool.material as THREE.MeshBasicMaterial).opacity = g.base * 0.5 * breathe * grown;
      }
    }
    for (const wisp of this.wisps) {
      if (!wisp.meta) continue;
      const progress = Math.min((t - wisp.bornAt) / 2, 1);
      wisp.sprite.material.opacity = easeOutCubic(progress) * 0.85;
      wisp.sprite.position.y = easeOutCubic(progress) * 1.4 + Math.sin(t * 1.3 + wisp.phase) * 0.25;
    }
  }

  /** Objects the picker may raycast, with metadata lookup. */
  pickables(): THREE.Object3D[] {
    return [
      ...this.allKinds().map((kind) => kind.mesh),
      ...this.wisps.filter((w) => w.meta).map((w) => w.sprite),
    ];
  }

  metaFor(object: THREE.Object3D, instanceId: number | undefined): SproutEvent | null {
    const kind = this.allKinds().find((k) => k.mesh === object);
    if (kind) return kind.metaAt(instanceId ?? -1);
    const wisp = this.wisps.find((w) => w.sprite === object);
    return wisp?.meta ?? null;
  }

  private hovered: { kind: InstancedKind; index: number } | { wisp: Wisp } | null = null;

  /** Brighten the plant under the pointer; pass null to clear. */
  setHovered(object: THREE.Object3D | null, instanceId: number | undefined): void {
    if (this.hovered) {
      if ("kind" in this.hovered) {
        this.hovered.kind.setHighlight(this.hovered.index, false);
      } else {
        this.hovered.wisp.sprite.scale.setScalar(this.hovered.wisp.baseScale);
      }
      this.hovered = null;
    }
    if (!object) return;

    const kind = this.allKinds().find((k) => k.mesh === object) ?? null;
    if (kind && instanceId !== undefined) {
      kind.setHighlight(instanceId, true);
      this.hovered = { kind, index: instanceId };
      return;
    }
    const wisp = this.wisps.find((w) => w.sprite === object);
    if (wisp?.meta) {
      wisp.sprite.scale.setScalar(wisp.baseScale * 1.35);
      this.hovered = { wisp };
    }
  }
}
