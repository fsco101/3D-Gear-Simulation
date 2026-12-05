import { describe, expect, it } from 'vitest';
import {
  contactRatio,
  drivenAngle,
  hasInterference,
  meshAngle,
  tipRadius,
  toothPitchAngle,
  type GearSpec,
} from '../src/gears/gearMath';
import { gearOutline, isInsideGear, type Vec2 } from '../src/gears/involute';
import {
  ALL_GEARS,
  FINAL_DRIVE_RATIO,
  LAYOUT,
  envelopes,
  gearRatio,
  meshingPairs,
  outputPerInput,
  pairAngles,
  pairOf,
  pairSpeeds,
  reverseOutputMeshAngle,
  type Envelope,
  type MechanismState,
  type SyncId,
  wrapPeriodic,
} from '../src/gears/transaxle';
import { TransaxleSim } from '../src/gears/transaxleSim';

const L = LAYOUT;
const rot = (p: Vec2, a: number): Vec2 => ({
  x: p.x * Math.cos(a) - p.y * Math.sin(a),
  y: p.x * Math.sin(a) + p.y * Math.cos(a),
});

/** Sweep a pair through one tooth of A; count outline points inside the other gear. */
function overlapSweep(A: GearSpec, B: GearSpec, steps = 60) {
  const a = (A.module * (A.teeth + B.teeth)) / 2;
  const oA = gearOutline(A, { flankSegments: 30, arcSegments: 6 });
  const oB = gearOutline(B, { flankSegments: 30, arcSegments: 6 });
  let hits = 0;
  for (let s = 0; s < steps; s++) {
    const t1 = (toothPitchAngle(A) * s) / steps;
    const t2 = drivenAngle(t1, A, B);
    for (const p of oB) {
      const w = rot(p, t2);
      if (isInsideGear(A, rot({ x: w.x + a, y: w.y }, -t1))) hits++;
    }
    for (const p of oA) {
      const w = rot(p, t1);
      if (isInsideGear(B, rot({ x: w.x - a, y: w.y }, -t2))) hits++;
    }
  }
  return hits;
}

describe('transaxle layout', () => {
  it('ratios are typical of a modern FWD 6-speed manual', () => {
    expect(gearRatio(1)).toBeCloseTo(47 / 13, 12);
    expect(gearRatio(6)).toBeCloseTo(25 / 35, 12);
    expect(gearRatio('R')).toBeGreaterThan(3.2);
    expect(gearRatio('R')).toBeLessThan(3.8);
    expect(FINAL_DRIVE_RATIO).toBeGreaterThan(3.5);
    expect(FINAL_DRIVE_RATIO).toBeLessThan(4.3);
  });

  it('forward gears reverse direction once; reverse turns the output the other way', () => {
    for (const g of [1, 2, 3, 4, 5, 6] as const) expect(outputPerInput(g)).toBeLessThan(0);
    expect(outputPerInput('R')).toBeGreaterThan(0);
  });

  it('every meshing pair sits exactly at its centre distance', () => {
    const d = L.dist;
    for (const p of L.pairs) expect((p.drive.module * (p.drive.teeth + p.driven.teeth)) / 2).toBeCloseTo(d(L.input, L.output), 12);
    const R = L.reverse;
    expect(d(L.input, L.idler)).toBeCloseTo((R.drive.module * (R.drive.teeth + R.idler.teeth)) / 2, 12);
    expect(d(L.idler, L.output)).toBeCloseTo((R.idler.module * (R.idler.teeth + R.driven.teeth)) / 2, 12);
    const F = L.finalDrive;
    expect(d(L.output, L.diff)).toBeCloseTo((F.pinion.module * (F.pinion.teeth + F.ring.teeth)) / 2, 12);
  });

  it('the two reverse gears do not touch each other (only through the idler)', () => {
    expect(tipRadius(L.reverse.drive) + tipRadius(L.reverse.driven)).toBeLessThan(L.dist(L.input, L.output) - 0.05);
  });

  it('all meshes: no interference, contact ratio > 1.1, teeth never overlap', () => {
    const meshes: [GearSpec, GearSpec][] = [
      ...L.pairs.map((p) => [p.drive, p.driven] as [GearSpec, GearSpec]),
      [L.reverse.drive, L.reverse.idler],
      [L.reverse.idler, L.reverse.driven],
      [L.finalDrive.pinion, L.finalDrive.ring],
    ];
    for (const [A, B] of meshes) {
      expect(hasInterference(A, B)).toBe(false);
      expect(contactRatio(A, B)).toBeGreaterThan(1.1);
      expect(overlapSweep(A, B)).toBe(0);
    }
  });

  it('meshAngle in any direction ψ is the ψ = 0 mesh rotated by ψ', () => {
    const A = L.pairs[0].drive, B = L.pairs[0].driven;
    for (const psi of [0, 0.7, -2.1, Math.PI])
      for (const th of [0, 1.3, -0.4])
        expect(meshAngle(th, A, B, psi) - psi).toBeCloseTo(drivenAngle(th - psi, A, B), 12);
  });

  it('nothing collides, in every collar / idler position', () => {
    const overlap = (a: Envelope, b: Envelope) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-9;
    const states: MechanismState[] = [];
    for (const s12 of [-1, 0, 1]) for (const s34 of [-1, 0, 1]) for (const s56 of [-1, 0, 1]) for (const r of [0, 1])
      states.push({ sleeves: { '1-2': s12, '3-4': s34, '5-6': s56 } as Record<SyncId, number>, reverseSlide: r });
    for (const st of states) {
      const env = envelopes(st);
      const meshes = meshingPairs(st).map(([a, b]) => `${a}|${b}`);
      for (let i = 0; i < env.length; i++)
        for (let j = i + 1; j < env.length; j++) {
          const a = env[i], b = env[j];
          if (a.group === b.group || !overlap(a, b)) continue;
          if (meshes.includes(`${a.id}|${b.id}`) || meshes.includes(`${b.id}|${a.id}`)) continue;
          const sameAxis = L.dist(a.axis, b.axis) < 1e-9;
          const clash = sameAxis
            ? Math.min(a.r1, b.r1) - Math.max(a.r0, b.r0) > 1e-9 // radial ranges overlap
            : L.dist(a.axis, b.axis) < a.r1 + b.r1 + 0.03; // 0.75 mm minimum clearance
          if (clash) throw new Error(`${a.id} hits ${b.id} in state ${JSON.stringify(st)}`);
        }
    }
  });

  it('loose gears are driven by their mate; the engaged one turns with its shaft', () => {
    const p3 = pairOf(3); // drive gear free on the input shaft
    const out = -1000 * (p3.drive.teeth / p3.driven.teeth);
    expect(pairSpeeds(p3, 1000, out).drive).toBeCloseTo(1000, 9);
    const p1 = pairOf(1); // driven gear free on the output shaft, 3rd engaged
    expect(pairSpeeds(p1, 1000, out).driven).toBeCloseTo(-1000 * (13 / 47), 9);
  });

  it('pairAngles keep every pair meshed for any shaft angles', () => {
    for (const p of L.pairs) {
      const a = pairAngles(p, 0.4, -1.1);
      // Drive → driven mesh relation holds regardless of which gear is loose.
      const want = meshAngle(a.drive, p.drive, p.driven, L.psi.inToOut);
      expect(wrapPeriodic(a.driven - want, toothPitchAngle(p.driven))).toBeCloseTo(0, 9);
    }
  });
});

/** Run the sim until the shift has finished. */
function settle(sim: TransaxleSim, dt = 1 / 60, max = 20) {
  for (let t = 0; t < max && sim.shifting; t += dt) sim.update(dt, 0.01);
}

describe('gear shifting', () => {
  it('starts in 1st with the right speeds', () => {
    const sim = new TransaxleSim(1, 2000);
    expect(sim.engaged).toBe(1);
    expect(sim.outputRpm).toBeCloseTo(-2000 * (13 / 47), 9);
  });

  it('1st → 2nd: clutch, collar, synchronizer, collar, clutch — in that order', () => {
    const sim = new TransaxleSim(1, 3000);
    sim.shift(2);
    const seen: string[] = [];
    for (let t = 0; t < 5 && (sim.shifting || seen.length === 0); t += 1 / 60) {
      if (seen[seen.length - 1] !== sim.phase) seen.push(sim.phase);
      sim.update(1 / 60, 0.01);
    }
    expect(seen).toEqual(['clutchOut', 'disengage', 'sync', 'engage', 'clutchIn']);
    expect(sim.engaged).toBe(2);
    expect(sim.sleeves['1-2']).toBe(1);
    expect(sim.clutch).toBe(1);
  });

  it('upshift drops the engine speed by the ratio step, as in a real car', () => {
    const sim = new TransaxleSim(1, 3000);
    const before = sim.engineRpm;
    sim.shift(2);
    settle(sim);
    // Road speed is (almost) kept, so rpm ≈ 3000 × (2nd ratio / 1st ratio).
    expect(sim.engineRpm / before).toBeCloseTo(gearRatio(2) / gearRatio(1), 1);
    expect(sim.engineRpm).toBeLessThan(2000);
    // …then the engine pulls back up toward the requested rpm.
    for (let i = 0; i < 600; i++) sim.update(1 / 60, 0.01);
    expect(sim.engineRpm).toBeCloseTo(3000, 0);
  });

  it('pulls away smoothly from a standstill (clutch slip), no stall', () => {
    const sim = new TransaxleSim('N', 1500);
    for (let i = 0; i < 1200; i++) sim.update(1 / 60, 0.01); // car rolls to a stop
    sim.shift(1);
    let minEngine = Infinity;
    for (let t = 0; t < 6; t += 1 / 60) {
      sim.update(1 / 60, 0.01);
      minEngine = Math.min(minEngine, sim.engineRpm);
    }
    expect(minEngine).toBeGreaterThanOrEqual(799);
    expect(sim.speedKmh).toBeGreaterThan(5);
  });

  it('reverse: the car stops first, the idler slides in meshed, and the car backs up', () => {
    const sim = new TransaxleSim(3, 2500);
    sim.shift('R');
    let braked = false;
    for (let t = 0; t < 10 && sim.shifting; t += 1 / 60) {
      if (sim.phase === 'brake') braked = true;
      sim.update(1 / 60, 0.01);
    }
    expect(braked).toBe(true);
    expect(sim.engaged).toBe('R');
    expect(sim.reverseSlide).toBe(1);
    for (let i = 0; i < 300; i++) sim.update(1 / 60, 0.01);
    expect(sim.speedKmh).toBeLessThan(-1); // moving backwards
    // Idler teeth line up with the output reverse gear (within a micro-radian).
    const pitch = (2 * Math.PI) / L.reverse.driven.teeth;
    expect(Math.abs(wrapPeriodic(sim.angles.output - reverseOutputMeshAngle(sim.angles.input), pitch))).toBeLessThan(1e-6);
  });

  it('a downshift that would over-rev slows the car first', () => {
    const sim = new TransaxleSim(6, 6000);
    sim.shift(1);
    settle(sim);
    expect(sim.engaged).toBe(1);
    expect(sim.engineRpm).toBeLessThanOrEqual(6800);
  });

  it('changing your mind mid-shift ends in the last gear chosen', () => {
    const sim = new TransaxleSim(1, 2500);
    sim.shift(2);
    for (let i = 0; i < 20; i++) sim.update(1 / 60, 0.01);
    sim.shift(3);
    settle(sim);
    expect(sim.engaged).toBe(3);
    expect(sim.sleeves).toEqual({ '1-2': 0, '3-4': -1, '5-6': 0 });
  });

  it('neutral: all collars centred, the car coasts, the engine revs freely', () => {
    const sim = new TransaxleSim(4, 2500);
    sim.shift('N');
    settle(sim);
    expect(sim.engaged).toBe('N');
    expect(Object.values(sim.sleeves)).toEqual([0, 0, 0]);
    sim.targetRpm = 4000;
    for (let i = 0; i < 180; i++) sim.update(1 / 60, 0.01);
    expect(sim.engineRpm).toBeGreaterThan(3500);
    expect(Math.abs(sim.outputRpm)).toBeGreaterThan(0); // still rolling
  });

  it('every gear can be reached from every gear', () => {
    for (const from of ALL_GEARS)
      for (const to of ALL_GEARS) {
        const sim = new TransaxleSim(from, 2000);
        sim.shift(to);
        settle(sim);
        expect(sim.engaged).toBe(to);
        expect(Number.isFinite(sim.engineRpm + sim.inputRpm + sim.outputRpm)).toBe(true);
      }
  });

  it('when in gear, the shafts stay in exact ratio (no drift)', () => {
    const sim = new TransaxleSim(2, 2000);
    const o0 = sim.angles.output, i0 = sim.angles.input;
    for (let i = 0; i < 3000; i++) sim.update(1 / 60, 0.5);
    expect(sim.angles.output - o0).toBeCloseTo((sim.angles.input - i0) * outputPerInput(2), 6);
  });
});
