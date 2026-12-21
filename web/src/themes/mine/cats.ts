import * as THREE from "three";
import type { SproutEvent } from "@grove/shared";
import type { XZ } from "../shared/util.js";
import { mulberry32 } from "../shared/util.js";
import { InstancedKind, plantedThings, type Pose } from "../shared/instanced.js";
import type { Things } from "../shared/tags.js";
import { resolveCatBlock, type CatFamily } from "./material.js";
import { cellLocal, chunkElevation, type Seat } from "./layout.js";
import { woolTexture, glassTexture, emissiveCellTexture } from "./textures.js";

// Seating (and the per-block SPECIAL_BUDGET) lives in layout.ts `SpecialSeats`,
// shared with villagers and paintings so they stack instead of overlapping.
const CAPS: Record<CatFamily, number> = { opaque: 2000, transparent: 600, emissive: 400 };

export function cubeGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.92, 0.92, 0.92);
  g.translate(0, 0.46, 0);
  return g;
}

function opaqueMaterial(): THREE.Material {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    flatShading: true,
    map: woolTexture(),
  });
}
function transparentMaterial(): THREE.Material {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.1,
    metalness: 0,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    flatShading: true,
    map: glassTexture(),
  });
}
function emissiveMaterial(): THREE.Material {
  const m = new THREE.MeshStandardMaterial({
    color: 0x000000,
    emissive: 0xffffff,
    emissiveIntensity: 1.5,
    emissiveMap: emissiveCellTexture(),
    roughness: 0.5,
  });
  // route per-instance color into the emissive term (same trick as grove mushrooms)
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= vColor.rgb;"
    );
  };
  return m;
}

export class CatBlocks {
  private readonly fam: Record<CatFamily, InstancedKind>;
  private readonly color = new THREE.Color();
  private chunk: XZ = { x: 0, z: 0 };

  constructor(scene: THREE.Scene) {
    this.fam = {
      opaque: new InstancedKind(scene, cubeGeometry(), opaqueMaterial(), CAPS.opaque, 0, 140, 1),
      transparent: new InstancedKind(
        scene,
        cubeGeometry(),
        transparentMaterial(),
        CAPS.transparent,
        0,
        140,
        1
      ),
      emissive: new InstancedKind(
        scene,
        cubeGeometry(),
        emissiveMaterial(),
        CAPS.emissive,
        0,
        140,
        1
      ),
    };
  }

  startBlock(chunk: XZ): void {
    this.chunk = chunk;
  }

  plant(event: SproutEvent, seat: Seat, t: number): void {
    const block = resolveCatBlock(event.assetId ?? "0".repeat(64));
    const rand = mulberry32(parseInt(event.coinId.slice(8, 16) || "0", 16));
    this.color.setHSL(block.color.h, block.color.s, block.color.l);
    const local = cellLocal({ col: seat.col, row: seat.row }, seat.layer);
    const pose: Pose = {
      height: 1,
      rotY: 0,
      tiltX: 0,
      tiltZ: 0,
      swayPhase: 0,
      y: chunkElevation(this.chunk) + local.y,
      color: this.color,
    };
    const jx = (rand() - 0.5) * 0.06;
    const jz = (rand() - 0.5) * 0.06;
    this.fam[block.family].plant(
      event,
      this.chunk.x + local.x + jx,
      this.chunk.z + local.z + jz,
      t,
      pose
    );
  }

  update(t: number): void {
    for (const k of Object.values(this.fam)) k.update(t, 1);
  }
  /** Remove every cube whose event matches (reorg, chunk revisit). */
  clearWhere(predicate: (meta: SproutEvent) => boolean): void {
    for (const k of Object.values(this.fam)) k.clearWhere(predicate);
  }
  clearAbove(forkHeight: number): void {
    this.clearWhere((m) => m.height >= forkHeight);
  }
  things(): Things<SproutEvent> {
    return plantedThings(Object.values(this.fam));
  }
  pickables(): THREE.Object3D[] {
    return Object.values(this.fam).map((k) => k.mesh);
  }
  metaFor(object: THREE.Object3D, instanceId: number | undefined): SproutEvent | null {
    const k = Object.values(this.fam).find((f) => f.mesh === object);
    return k ? k.metaAt(instanceId ?? -1) : null;
  }
  setHighlight(object: THREE.Object3D, instanceId: number, on: boolean): boolean {
    const k = Object.values(this.fam).find((f) => f.mesh === object);
    if (!k) return false;
    k.setHighlight(instanceId, on);
    return true;
  }
}
