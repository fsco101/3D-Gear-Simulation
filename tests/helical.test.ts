/**
 * Helical geometry, chamfers and smooth motion.
 * The rendered-geometry test builds the real Three.js gear meshes, places
 * them exactly as the app does and checks every vertex against the partner
 * gear's exact (twisted) tooth solid.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAR_FACE_WIDTH_MODULES, CAR_HELIX_ANGLE, SIX_SPEED_MANUAL } from '../src/gears/carGearbox';
import {
  balancedProfileShift,
  drivenAngle,
  helixTwistPerLength,
  overlapRatio,
  rootRadius,
  tipRadius,
  toothPitchAngle,
  type GearSpec,
} from '../src/gears/gearMath';
import { GearPair } from '../src/gears/gearPair';
import { chamferOutline, gearOutline, isInsideGear, toothHalfAngle, type Vec2 } from '../src/gears/involute';
import { approach, SmoothValue } from '../src/gears/motion';
import { buildGearGeometry, cornerIndices } from '../src/render/gearGeometry';

const rot = (p: Vec2, a: number): Vec2 => ({
  x: p.x * Math.cos(a) - p.y * Math.sin(a),
  y: p.x * Math.sin(a) + p.y * Math.cos(a),
});
const pairSpecs = (z1: number, z2: number): [GearSpec, GearSpec] => {
  const [x1, x2] = balancedProfileShift(z1, z2);
  return [
    { teeth: z1, module: 1, profileShift: x1 },
    { teeth: z2, module: 1, profileShift: x2 },
  ];
};

describe('helix math', () => {
  it('opposite-hand twist keeps every slice meshed', () => {
    const [A, B] = pairSpecs(13, 47);
    const t1 = helixTwistPerLength(A, CAR_HELIX_ANGLE, 1);
    const t2 = helixTwistPerLength(B, CAR_HELIX_ANGLE, -1);
    for (const z of [-3.5, -1, 0, 0.7, 3.5])
      for (const th of [0, 0.3, 2]) {
        // Driver slice turned by t1·z ⇒ meshing needs the driven slice turned by t2·z.
        expect(drivenAngle(th + t1 * z, A, B)).toBeCloseTo(drivenAngle(th, A, B) + t2 * z, 12);
      }
  });

  it('overlap ratio ε_β = b·tanβ/(π·m)', () => {
    expect(overlapRatio(7, Math.PI / 4, 1)).toBeCloseTo(7 / Math.PI, 12);
    expect(overlapRatio(7, CAR_HELIX_ANGLE, 1)).toBeGreaterThan(1); // car gears: > 1
  });
});

describe('chamfer', () => {
  it('only removes material (chamfered points stay inside the tooth)', () => {
    for (const [z1, z2] of [[13, 47], [60, 12], [25, 35]]) {
      const [A] = pairSpecs(z1, z2);
      const out = chamferOutline(A, gearOutline(A), 0.4);
      for (const p of out) {
        const R = Math.hypot(p.x, p.y);
        expect(R).toBeLessThanOrEqual(tipRadius(A) - 0.4 + 1e-9);
        if (R <= rootRadius(A) + 1e-9) continue;
        const pitch = toothPitchAngle(A);
        const phi = Math.atan2(p.y, p.x);
        const d = Math.abs(phi - Math.round(phi / pitch) * pitch);
        expect(d).toBeLessThanOrEqual(toothHalfAngle(A, R) + 1e-9);
      }
    }
  });
});

describe('rendered helical gears', () => {
  const W = CAR_FACE_WIDTH_MODULES;

  for (const [z1, z2] of [[13, 47], [35, 25], [12, 60], [29, 31]] as const) {
    it(`${z1} x ${z2}: no vertex of either gear enters the other, at any slice`, () => {
      const [A, B] = pairSpecs(z1, z2);
      const gA = buildGearGeometry(A, { faceWidth: W, helixAngle: CAR_HELIX_ANGLE, hand: 1 });
      const gB = buildGearGeometry(B, { faceWidth: W, helixAngle: CAR_HELIX_ANGLE, hand: -1 });
      const pair = new GearPair(A, B);
      const { driverX, drivenX } = pair.shaftPositions();
      const twA = gA.dims.twistPerLength, twB = gB.dims.twistPerLength;
      const verts = (g: THREE.BufferGeometry) => {
        const p = g.getAttribute('position');
        return Array.from({ length: p.count }, (_, i) => ({ x: p.getX(i), y: p.getY(i), z: p.getZ(i) }));
      };
      const vA = verts(gA.rim), vB = verts(gB.rim);
      let hits = 0;
      for (let s = 0; s < 30; s++) {
        const th1 = (toothPitchAngle(A) * s) / 30;
        const th2 = drivenAngle(th1, A, B);
        for (const v of vA) {
          const w = rot(v, th1);
          const local = rot({ x: w.x + driverX - drivenX, y: w.y }, -th2); // into B's frame
          if (isInsideGear(B, rot(local, -twB * v.z))) hits++; // B's slice at this z
        }
        for (const v of vB) {
          const w = rot(v, th2);
          const local = rot({ x: w.x + drivenX - driverX, y: w.y }, -th1);
          if (isInsideGear(A, rot(local, -twA * v.z))) hits++;
        }
      }
      expect(hits).toBe(0);
    });
  }

  it('wrong (same) hand would collide — the test can fail', () => {
    const [A, B] = pairSpecs(20, 40);
    const gA = buildGearGeometry(A, { faceWidth: W, helixAngle: CAR_HELIX_ANGLE, hand: 1 });
    const twBWrong = helixTwistPerLength(B, CAR_HELIX_ANGLE, 1);
    const a = 30;
    const p = gA.rim.getAttribute('position');
    let hits = 0;
    for (let i = 0; i < p.count; i++) {
      const local = rot({ x: p.getX(i) - a, y: p.getY(i) }, -drivenAngle(0, A, B));
      if (isInsideGear(B, rot(local, -twBWrong * p.getZ(i)))) hits++;
    }
    expect(hits).toBeGreaterThan(0);
  });

  it('geometry is well-formed: 4 corners per tooth, unit normals, within tip radius', () => {
    for (const [z1, z2] of [[13, 47], [60, 12]]) {
      const [A] = pairSpecs(z1, z2);
      expect(cornerIndices(gearOutline(A, { flankSegments: 14, arcSegments: 5 }))).toHaveLength(4 * z1);
      const { rim, body } = buildGearGeometry(A, { faceWidth: W, helixAngle: CAR_HELIX_ANGLE, hand: 1 });
      for (const g of [rim, body].filter(Boolean) as THREE.BufferGeometry[]) {
        const pos = g.getAttribute('position'), nrm = g.getAttribute('normal');
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
          expect(Math.hypot(pos.getX(i), pos.getY(i))).toBeLessThanOrEqual(tipRadius(A) * (1 + 1e-6)); // Float32 positions
          expect(Math.hypot(nrm.getX(i), nrm.getY(i), nrm.getZ(i))).toBeCloseTo(1, 5);
        }
      }
    }
  });

  it('end faces point outward (front +z, back −z)', () => {
    const [A] = pairSpecs(25, 35);
    const { rim } = buildGearGeometry(A, { faceWidth: W, helixAngle: CAR_HELIX_ANGLE, hand: 1 });
    const pos = rim.getAttribute('position'), idx = rim.getIndex()!;
    const v = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    let checked = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [v(idx.getX(t)), v(idx.getX(t + 1)), v(idx.getX(t + 2))];
      if (Math.abs(a.z - b.z) > 1e-9 || Math.abs(a.z - c.z) > 1e-9 || Math.abs(Math.abs(a.z) - W / 2) > 1e-9) continue;
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      expect(Math.sign(n.z)).toBe(Math.sign(a.z));
      checked++;
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('a large gear has a recessed web; a 13-tooth pinion is solid', () => {
    const [P, G] = pairSpecs(13, 47);
    expect(buildGearGeometry(P, { faceWidth: W, helixAngle: 0, hand: 1 }).dims.hasWeb).toBe(false);
    const d = buildGearGeometry(G, { faceWidth: W, helixAngle: 0, hand: -1 }).dims;
    expect(d.hasWeb).toBe(true);
    expect(d.webThickness).toBeLessThan(W);
  });

  it('all six presets use the same shaft positions (gear changes keep shafts still)', () => {
    const xs = SIX_SPEED_MANUAL.map((g) => new GearPair(...pairSpecs(g.input, g.output)).shaftPositions());
    for (const x of xs) expect(x).toEqual(xs[0]);
  });
});

describe('smooth motion', () => {
  it('exponential easing is frame-rate independent', () => {
    let a = 0, b = 0;
    for (let i = 0; i < 30; i++) a = approach(a, 100, 1 / 30, 0.35);
    for (let i = 0; i < 144; i++) b = approach(b, 100, 1 / 144, 0.35);
    expect(a).toBeCloseTo(b, 9);
    expect(a).toBeCloseTo(100 * (1 - Math.exp(-1 / 0.35)), 9);
  });

  it('SmoothValue settles exactly on its target', () => {
    const v = new SmoothValue(0, 0.2);
    v.target = 1;
    for (let i = 0; i < 600; i++) v.update(1 / 60);
    expect(v.value).toBe(1);
  });

  it('engine speed eases (no jump) and settles at the target', () => {
    const p = new GearPair({ teeth: 13, module: 1 }, { teeth: 47, module: 1 }, 1000);
    p.targetRpm = 3000;
    p.update(1 / 60);
    expect(p.inputRpm).toBeGreaterThan(1000);
    expect(p.inputRpm).toBeLessThan(1200); // eased, not instant
    for (let i = 0; i < 600; i++) p.update(1 / 60);
    expect(p.inputRpm).toBe(3000);
  });

  it('time scale slows the animation but not the speed easing', () => {
    const a = new GearPair({ teeth: 20, module: 1 }, { teeth: 40, module: 1 }, 600);
    const b = new GearPair({ teeth: 20, module: 1 }, { teeth: 40, module: 1 }, 600);
    a.update(0.05, 1);
    b.update(0.05, 0.01);
    expect(b.driverAngle).toBeCloseTo(a.driverAngle * 0.01, 12);
    b.update(0.05, 0); // frozen
    expect(b.driverAngle).toBeCloseTo(a.driverAngle * 0.01, 12);
  });

  it('changing gears keeps the driver angle (no snap) and the new pair meshed', () => {
    const p = new GearPair({ teeth: 13, module: 1 }, { teeth: 47, module: 1 }, 600);
    p.update(0.37);
    const before = p.driverAngle;
    p.setTeeth(19, 41);
    expect(p.driverAngle).toBeCloseTo(before, 12);
    expect(p.drivenAngle).toBeCloseTo(drivenAngle(before, p.driver, p.driven), 12);
  });
});
