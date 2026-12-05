/**
 * Three.js view of one gear: extrudes the 2D involute outline from the math
 * layer and adds a shaft, hub and a rotation marker. Knows nothing about
 * speeds or ratios — call setAngle() each frame.
 */
import * as THREE from 'three';
import { type GearSpec, rootRadius } from '../gears/gearMath';
import { gearOutline } from '../gears/involute';

export interface GearViewOptions {
  color: THREE.ColorRepresentation;
  markerColor: THREE.ColorRepresentation;
  faceWidth: number;
  shaftRadius: number;
  shaftLength: number;
}

export class GearView {
  /** Positioned at the shaft centre; does not rotate. */
  readonly group = new THREE.Group();
  /** Rotates about Z with the gear. */
  private readonly rotor = new THREE.Group();
  private readonly disposables: { dispose(): void }[] = [];

  constructor(spec: GearSpec, opts: GearViewOptions) {
    this.group.add(this.rotor);
    const { faceWidth: w, shaftRadius } = opts;
    const rf = rootRadius(spec);

    // Gear body: outline with a bore hole, extruded along Z (centred on z = 0).
    // No bevel: a bevel would grow the outline and break the verified mesh.
    const shape = new THREE.Shape(gearOutline(spec).map((p) => new THREE.Vector2(p.x, p.y)));
    const bore = new THREE.Path();
    bore.absarc(0, 0, shaftRadius, 0, Math.PI * 2, true);
    shape.holes.push(bore);
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false, curveSegments: 32 });
    bodyGeo.translate(0, 0, -w / 2);
    const bodyMat = new THREE.MeshStandardMaterial({ color: opts.color, metalness: 0.55, roughness: 0.38 });
    this.add(new THREE.Mesh(bodyGeo, bodyMat), bodyGeo, bodyMat);

    // Hub (slightly proud of both faces) and shaft.
    const steel = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.85, roughness: 0.25 });
    const hubR = Math.min(shaftRadius * 2.2, rf * 0.6);
    const hubGeo = new THREE.CylinderGeometry(hubR, hubR, w * 1.3, 40).rotateX(Math.PI / 2);
    const shaftGeo = new THREE.CylinderGeometry(shaftRadius, shaftRadius, opts.shaftLength, 32).rotateX(Math.PI / 2);
    shaftGeo.translate(0, 0, -opts.shaftLength / 2 + w);
    this.add(new THREE.Mesh(hubGeo, steel), hubGeo, steel);
    this.add(new THREE.Mesh(shaftGeo, steel), shaftGeo);

    // Rotation marker on the front face: a radial stripe ending in a dot,
    // pointing along local +X (the centre of tooth 0).
    const markerMat = new THREE.MeshStandardMaterial({
      color: opts.markerColor,
      emissive: opts.markerColor,
      emissiveIntensity: 0.45,
      roughness: 0.4,
    });
    const tipR = rf - spec.module * 0.8;
    const stripeLen = Math.max(tipR - hubR, spec.module);
    const stripeGeo = new THREE.BoxGeometry(stripeLen, spec.module * 0.9, spec.module * 0.3);
    stripeGeo.translate(hubR + stripeLen / 2, 0, w / 2 + spec.module * 0.15);
    const dotR = spec.module * 1.1;
    const dotGeo = new THREE.SphereGeometry(dotR, 24, 16);
    dotGeo.translate(tipR, 0, w / 2 + dotR * 0.35);
    this.add(new THREE.Mesh(stripeGeo, markerMat), stripeGeo, markerMat);
    this.add(new THREE.Mesh(dotGeo, markerMat), dotGeo);
  }

  private add(mesh: THREE.Mesh, ...res: { dispose(): void }[]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.rotor.add(mesh);
    this.disposables.push(...res);
  }

  setAngle(radians: number) {
    this.rotor.rotation.z = radians;
  }

  dispose() {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose();
  }
}
