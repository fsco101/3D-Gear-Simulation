/**
 * Three.js view of one gear: helical rim + hub/web from gearGeometry, and
 * optionally its own shaft/circlip and paint marks. Gear axis = local Z.
 * Knows nothing about speeds or ratios — call setAngle() each frame.
 */
import * as THREE from 'three';
import { type GearSpec, rootRadius } from '../gears/gearMath';
import { buildGearGeometry, type GearDims } from './gearGeometry';

export type SteelFinish = 'gear' | 'dark' | 'brass';

export interface GearViewOptions {
  faceWidth: number;
  helixAngle: number;
  hand: 1 | -1;
  /** Bore / shaft radius (defaults to a size suited to the gear). */
  shaftRadius?: number;
  /** Paint-mark colour; omit for no marks. */
  markerColor?: THREE.ColorRepresentation;
  /** z where the gear's own shaft ends; omit for no shaft (gear on a shared shaft). */
  shaftBackZ?: number;
  finish?: SteelFinish;
}

const FINISH: Record<SteelFinish, { tooth: number; body: number }> = {
  gear: { tooth: 0xb4bac1, body: 0x7f8790 },
  dark: { tooth: 0x6e737a, body: 0x4f545b },
  brass: { tooth: 0xc9a24a, body: 0xa9853a },
};

export class GearView {
  /** Positioned at the gear centre; does not rotate. */
  readonly group = new THREE.Group();
  readonly dims: GearDims;
  readonly meshes: THREE.Mesh[] = [];
  /** Rotates about Z with the gear. */
  private readonly rotor = new THREE.Group();
  private readonly disposables: { dispose(): void }[] = [];

  constructor(spec: GearSpec, opts: GearViewOptions) {
    this.group.add(this.rotor);
    const m = spec.module;
    const w = opts.faceWidth;
    const { rim, body, dims } = buildGearGeometry(spec, opts);
    this.dims = dims;
    const finish = FINISH[opts.finish ?? 'gear'];

    // Ground, lightly oiled tooth faces; turned (rougher) web and hub.
    const toothSteel = new THREE.MeshPhysicalMaterial({
      color: finish.tooth,
      metalness: 1,
      roughness: 0.32,
      clearcoat: 0.25,
      clearcoatRoughness: 0.4,
    });
    const bodySteel = new THREE.MeshStandardMaterial({ color: finish.body, metalness: 0.95, roughness: 0.52 });
    this.disposables.push(toothSteel, bodySteel);
    this.add(rim, toothSteel);
    if (body) this.add(body, bodySteel);

    const frontZ = dims.hubLength / 2 + 1.6 * m;
    if (opts.shaftBackZ !== undefined) {
      const shaftSteel = new THREE.MeshStandardMaterial({ color: 0xc6cbd1, metalness: 1, roughness: 0.2 });
      const springSteel = new THREE.MeshStandardMaterial({ color: 0x2e3136, metalness: 0.9, roughness: 0.4 });
      this.disposables.push(shaftSteel, springSteel);
      const len = frontZ - opts.shaftBackZ;
      const shaft = new THREE.CylinderGeometry(dims.shaftRadius, dims.shaftRadius, len, 48)
        .rotateX(Math.PI / 2)
        .translate(0, 0, (frontZ + opts.shaftBackZ) / 2);
      this.add(shaft, shaftSteel);
      const clip = new THREE.TorusGeometry(dims.shaftRadius + 0.08 * m, 0.16 * m, 10, 48).translate(
        0,
        0,
        dims.hubLength / 2 + 0.4 * m,
      );
      this.add(clip, springSteel);
    }

    if (opts.markerColor !== undefined) {
      // Paint marks: a stripe across the face and a dot on the rim face,
      // aligned with tooth 0 at the front face.
      const paint = new THREE.MeshStandardMaterial({
        color: opts.markerColor,
        emissive: opts.markerColor,
        emissiveIntensity: 0.3,
        roughness: 0.6,
      });
      this.disposables.push(paint);
      const rf = rootRadius(spec);
      const faceZ = dims.hasWeb ? dims.webThickness / 2 : w / 2;
      const r0 = dims.hasWeb ? dims.hubRadius + 0.4 * m : dims.shaftRadius + 0.5 * m;
      const r1 = dims.hasWeb ? dims.rimInnerRadius - 0.4 * m : rf - 1.0 * m;
      const stripe = new THREE.BoxGeometry(Math.max(r1 - r0, m), 0.7 * m, 0.03 * m)
        .translate((r0 + r1) / 2, 0, faceZ + 0.015 * m)
        .rotateZ(dims.frontAngle);
      this.add(stripe, paint);
      const dotR = dims.hasWeb ? (dims.rimInnerRadius + rf) / 2 : r1;
      const dot = new THREE.CylinderGeometry(0.75 * m, 0.75 * m, 0.04 * m, 24)
        .rotateX(Math.PI / 2)
        .translate(dotR, 0, w / 2 + 0.02 * m)
        .rotateZ(dims.frontAngle);
      this.add(dot, paint);
      if (opts.shaftBackZ !== undefined) {
        // Line across the shaft end: visible even on small solid pinions.
        const endLine = new THREE.BoxGeometry(dims.shaftRadius * 0.85, 0.5 * m, 0.03 * m)
          .translate(dims.shaftRadius * 0.45, 0, frontZ + 0.015 * m)
          .rotateZ(dims.frontAngle);
        this.add(endLine, paint);
      }
    }
  }

  /** Extra mesh that turns with the gear (e.g. dog teeth). */
  attach(mesh: THREE.Mesh) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.rotor.add(mesh);
    this.meshes.push(mesh);
    this.disposables.push(mesh.geometry);
  }

  private add(geo: THREE.BufferGeometry, mat: THREE.Material) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.rotor.add(mesh);
    this.meshes.push(mesh);
    this.disposables.push(geo);
  }

  setAngle(radians: number) {
    this.rotor.rotation.z = radians;
  }

  dispose() {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose();
  }
}
