import { describe, expect, it } from 'vitest';
import {
  centerDistance,
  contactRatio,
  drivenAngle,
  gearRatio,
  hasInterference,
  outputRpm,
  balancedProfileShift,
  minPartnerTeeth,
  pitchRadius,
  posePeriod,
  tipRadius,
  torqueMultiplier,
  type GearSpec,
} from '../src/gears/gearMath';
import { GearPair } from '../src/gears/gearPair';
import { toothHalfAngle } from '../src/gears/involute';
import {
  GEARBOX_TEETH_MAX,
  GEARBOX_TEETH_MIN,
  SIX_SPEED_MANUAL,
} from '../src/gears/carGearbox';

const g = (teeth: number, module = 1): GearSpec => ({ teeth, module });
const shifted = (teeth: number, profileShift: number): GearSpec => ({ teeth, module: 1, profileShift });

describe('gear formulas', () => {
  it('pitch radius and center distance', () => {
    expect(pitchRadius(g(20, 2))).toBe(20);
    expect(centerDistance(g(20, 2), g(40, 2))).toBe(60); // 2·(20+40)/2
  });

  it('refuses to mesh different modules', () => {
    expect(() => centerDistance(g(20, 1), g(20, 2))).toThrow();
  });

  it('ratio, output rpm (opposite sign), torque', () => {
    expect(gearRatio(g(20), g(40))).toBe(2);
    expect(outputRpm(100, g(20), g(40))).toBe(-50); // 100 × 20/40, reversed
    expect(outputRpm(30, g(40), g(20))).toBe(-60); // overdrive
    expect(torqueMultiplier(g(20), g(40))).toBe(2);
    expect(torqueMultiplier(g(40), g(20))).toBe(0.5);
  });

  it('power is conserved (T·ω constant) in the ideal case', () => {
    const a = g(17), b = g(53), rpm = 123;
    expect(1 * rpm).toBeCloseTo(torqueMultiplier(a, b) * Math.abs(outputRpm(rpm, a, b)), 10);
  });

  it('pitch circles roll without slipping', () => {
    const a = g(18), b = g(45), d = 0.7;
    const arcA = pitchRadius(a) * d;
    const arcB = pitchRadius(b) * (drivenAngle(0, a, b) - drivenAngle(d, a, b));
    expect(arcB).toBeCloseTo(arcA, 12);
  });

  it('contact ratio > 1.2, no interference, no pointed teeth across the UI range', () => {
    for (let z1 = GEARBOX_TEETH_MIN; z1 <= GEARBOX_TEETH_MAX; z1++)
      for (let z2 = GEARBOX_TEETH_MIN; z2 <= GEARBOX_TEETH_MAX; z2++) {
        if (z2 < minPartnerTeeth(z1) || z1 < minPartnerTeeth(z2)) continue;
        const [x1, x2] = balancedProfileShift(z1, z2);
        const a = shifted(z1, x1), b = shifted(z2, x2);
        expect(contactRatio(a, b)).toBeGreaterThan(1.2);
        expect(hasInterference(a, b)).toBe(false);
        // Tip land at least 0.25·m wide (common design rule).
        for (const s of [a, b]) expect(2 * toothHalfAngle(s, tipRadius(s)) * tipRadius(s)).toBeGreaterThan(0.25);
      }
  });

  it('profile shift: small pinions get +x, partner gets −x, standard gears none', () => {
    expect(balancedProfileShift(13, 47)[0]).toBeCloseTo(4 / 17, 12);
    expect(balancedProfileShift(13, 47)[1]).toBeCloseTo(-4 / 17, 12);
    expect(balancedProfileShift(47, 13)[1]).toBeCloseTo(4 / 17, 12);
    expect(balancedProfileShift(20, 40)).toEqual([0, 0]);
    expect(minPartnerTeeth(12)).toBe(22);
    expect(minPartnerTeeth(17)).toBe(1);
  });

  it('zero-sum shift keeps the standard centre distance', () => {
    expect(centerDistance(shifted(13, 0.2), shifted(47, -0.2))).toBe(30);
    expect(() => centerDistance(shifted(13, 0.2), shifted(47, 0))).toThrow();
  });

  it('detects interference for very small pinions', () => {
    expect(hasInterference(g(10), g(80))).toBe(true);
  });
});

describe('GearPair (frame-time integration)', () => {
  it('driver turns rpm/60 revolutions per second', () => {
    const p = new GearPair(g(20), g(40), 30);
    for (let i = 0; i < 60; i++) p.update(1 / 60); // 1 s at 60 fps
    // 30 rpm → 0.5 rev in 1 s = π rad
    expect(p.driverAngle).toBeCloseTo(Math.PI, 9);
  });

  it('driven angle moves opposite at z1/z2 the speed', () => {
    const p = new GearPair(g(20), g(40), 60);
    const before = p.drivenAngle;
    p.update(0.1);
    const dDriver = p.driverAngle;
    expect(p.drivenAngle - before).toBeCloseTo(-dDriver * 0.5, 12);
  });

  it('wrapping by the pose period causes no visible jump', () => {
    const a = g(18), b = g(45);
    const period = posePeriod(a, b);
    const mod = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    expect(mod(drivenAngle(period, a, b))).toBeCloseTo(mod(drivenAngle(0, a, b)), 9);
    expect(mod(period)).toBeCloseTo(0, 9);
  });

  it('stats are consistent', () => {
    const s = new GearPair(g(15, 0.1), g(45, 0.1), 90).stats();
    expect(s.ratio).toBe(3);
    expect(s.outputRpm).toBe(-30);
    expect(s.torqueMultiplier).toBe(3);
    expect(s.centerDistance).toBeCloseTo(3, 12);
  });
});

describe('car gearbox presets', () => {
  it('ratios match a typical modern 6-speed manual', () => {
    const ratios = SIX_SPEED_MANUAL.map((x) => x.output / x.input);
    const typical = [[3.3, 4.0], [1.9, 2.3], [1.25, 1.55], [0.95, 1.15], [0.75, 0.95], [0.6, 0.8]];
    ratios.forEach((r, i) => {
      expect(r).toBeGreaterThan(typical[i][0]);
      expect(r).toBeLessThan(typical[i][1]);
    });
    // Strictly falling from 1st to 6th.
    for (let i = 1; i < ratios.length; i++) expect(ratios[i]).toBeLessThan(ratios[i - 1]);
  });

  it('all pairs share one centre distance (two-shaft gearbox) and fit the UI range', () => {
    const sums = new Set(SIX_SPEED_MANUAL.map((x) => x.input + x.output));
    expect(sums.size).toBe(1);
    for (const x of SIX_SPEED_MANUAL) {
      expect(Math.min(x.input, x.output)).toBeGreaterThanOrEqual(GEARBOX_TEETH_MIN);
      expect(Math.max(x.input, x.output)).toBeLessThanOrEqual(GEARBOX_TEETH_MAX);
    }
  });
});
