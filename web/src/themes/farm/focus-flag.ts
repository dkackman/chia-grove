import * as THREE from "three";
import { FIELD, rowZ } from "./layout.js";

/**
 * A deep-linked block's marker on the farm: a red pennant on a post at the
 * left end of the block's row (just past the headland), swaying in the wind.
 * It rises out of the ground and sinks back as the shared FocusTimer level
 * comes and goes; under reduced motion it stands still.
 */
const SCALE = 1.9;

export class FocusFlag {
  private readonly group = new THREE.Group();
  private readonly pennant: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.06, 2.6, 8),
      new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.9 })
    );
    post.position.y = 1.3;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(1.1, -0.28);
    shape.lineTo(0, -0.56);
    shape.closePath();
    this.pennant = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshStandardMaterial({
        color: 0xe8453c,
        emissive: 0x5a0d08,
        roughness: 0.6,
        side: THREE.DoubleSide,
      })
    );
    this.pennant.position.y = 2.55;
    this.group.add(post, this.pennant);
    this.group.scale.setScalar(SCALE); // reads from the far rows too
    this.group.visible = false;
    scene.add(this.group);
  }

  placeAtRow(row: number): void {
    this.group.position.set(-FIELD.rowLength / 2 - 1.2, 0, rowZ(row));
  }

  update(level: number, t: number, reducedMotion: boolean): void {
    this.group.visible = level > 0;
    if (!this.group.visible) return;
    // rise out of the ground over the first moments, sink as it fades
    this.group.position.y = -2.6 * SCALE * (1 - Math.min(1, level * 1.2));
    this.pennant.rotation.y = reducedMotion ? 0.3 : 0.3 + Math.sin(t * 2.3) * 0.25;
  }
}
