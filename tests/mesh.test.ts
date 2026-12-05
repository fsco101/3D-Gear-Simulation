/**
 * Geometric verification that the generated teeth mesh:
 *  1. no point of either outline ever lies inside the other gear (no overlap),
 *  2. the teeth stay engaged: the gap between flanks equals the designed
 *     backlash (constant through the rotation — the involute property).
 * The driver is swept through one full tooth pitch; after that the pose repeats.
 */
import { describe, expect, it } from 'vitest';
import {
  balancedProfileShift,
  centerDistance,
  drivenAngle,
  tipRadius,
  type GearSpec,
} from '../src/gears/gearMath';
import { SIX_SPEED_MANUAL } from '../src/gears/carGearbox';
import { DEFAULT_BACKLASH, gearOutline, isInsideGear, type Vec2 } from '../src/gears/involute';

const STEPS = 120;

const rot = (p: Vec2, a: number): Vec2 => ({
  x: p.x * Math.cos(a) - p.y * Math.sin(a),
  y: p.x * Math.sin(a) + p.y * Math.cos(a),
});

function segDist(p: Vec2, a: Vec2, b: Vec2) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function checkPair(z1: number, z2: number, backlash = DEFAULT_BACKLASH, shift = true) {
  const [x1, x2] = shift ? balancedProfileShift(z1, z2) : [0, 0];
  const A: GearSpec = { teeth: z1, module: 1, profileShift: x1 };
  const B: GearSpec = { teeth: z2, module: 1, profileShift: x2 };
  const a = centerDistance(A, B);
  const outA = gearOutline(A, { backlash, flankSegments: 40, arcSegments: 8 });
  const outB = gearOutline(B, { backlash, flankSegments: 40, arcSegments: 8 });
  // Only points in the mesh zone (world space, around the line of centres) matter.
  const inZone = (w: Vec2) => w.x > a - tipRadius(B) - 0.5 && w.x < tipRadius(A) + 0.5 && Math.abs(w.y) < 4;

  let overlaps = 0;
  let minGap = Infinity, maxGap = 0;
  for (let s = 0; s < STEPS; s++) {
    const t1 = ((2 * Math.PI) / z1) * (s / STEPS);
    const t2 = drivenAngle(t1, A, B);
    const wA = outA.map((p) => rot(p, t1)).filter(inZone);
    const wB = outB
      .map((p) => {
        const r = rot(p, t2);
        return { x: r.x + a, y: r.y };
      })
      .filter(inZone);
    // 1. Overlap: B points inside A, and A points inside B.
    for (const w of wB) if (isInsideGear(A, rot(w, -t1), backlash)) overlaps++;
    for (const w of wA) if (isInsideGear(B, rot({ x: w.x - a, y: w.y }, -t2), backlash)) overlaps++;
    // 2. Engagement: smallest flank-to-flank distance this frame.
    // (consecutive zone points of A are flank segments; skip pairs that jump across a gap)
    let frameMin = Infinity;
    for (const w of wB)
      for (let i = 0; i + 1 < wA.length; i++)
        if (Math.hypot(wA[i + 1].x - wA[i].x, wA[i + 1].y - wA[i].y) < 0.5)
          frameMin = Math.min(frameMin, segDist(w, wA[i], wA[i + 1]));
    minGap = Math.min(minGap, frameMin);
    maxGap = Math.max(maxGap, frameMin);
  }
  return { overlaps, minGap, maxGap };
}

// Each side gets half the total backlash, measured along the line of action.
const expectedGap = (DEFAULT_BACKLASH / 2) * Math.cos((20 * Math.PI) / 180);

describe('teeth mesh without overlapping', () => {
  const pairs: [number, number][] = [
    // Extremes of the UI range (12–60, z1 + z2 ≥ 34 when shifted) plus odd pairs.
    [12, 22], [22, 12], [12, 60], [60, 12], [16, 18], [17, 17], [20, 40], [31, 53], [60, 60],
    // The car gearbox presets.
    ...SIX_SPEED_MANUAL.map((g) => [g.input, g.output] as [number, number]),
  ];
  for (const [z1, z2] of pairs) {
    it(`${z1} x ${z2} teeth`, () => {
      const r = checkPair(z1, z2);
      console.log(`${z1}x${z2}: overlaps=${r.overlaps} gap ${r.minGap.toFixed(4)}..${r.maxGap.toFixed(4)} (designed ${expectedGap.toFixed(4)})`);
      expect(r.overlaps).toBe(0);
      // Always engaged, with the designed backlash (within polygon sampling error).
      expect(r.minGap).toBeGreaterThan(expectedGap * 0.8);
      expect(r.maxGap).toBeLessThan(expectedGap * 1.5);
    });
  }

  it('sanity check: an unshifted 10-tooth pinion interferes (zero backlash) …', () => {
    expect(checkPair(10, 60, 0, false).overlaps).toBeGreaterThan(0);
  });

  it('… and profile shift removes the interference', () => {
    expect(checkPair(10, 60, 0, true).overlaps).toBe(0);
  });

  it('sanity check: the test detects overlap if teeth are mis-phased', () => {
    const A: GearSpec = { teeth: 20, module: 1 };
    const B: GearSpec = { teeth: 30, module: 1 };
    const a = centerDistance(A, B);
    // Rotate driven by half a pitch: tooth hits tooth.
    const t2 = drivenAngle(0, A, B) + Math.PI / 30;
    const hits = gearOutline(B).filter((p) => {
      const r = rot(p, t2);
      return isInsideGear(A, { x: r.x + a, y: r.y });
    });
    expect(hits.length).toBeGreaterThan(0);
  });
});
