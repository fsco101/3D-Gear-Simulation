/**
 * 2D involute tooth profile generation (pure math, no Three.js).
 * The gear outline is returned as a CCW polygon in the gear's local frame,
 * with tooth 0 centred on the +X axis.
 */
import {
  type GearSpec,
  baseRadius,
  pitchRadius,
  pressureAngleOf,
  profileShiftOf,
  rootRadius,
  tipRadius,
  toothPitchAngle,
} from './gearMath';

export type Vec2 = { x: number; y: number };

/** inv(α) = tan α − α : polar angle of the involute at pressure angle α. */
export const involute = (alpha: number) => Math.tan(alpha) - alpha;

/** Default total backlash, as a fraction of the module (split over both gears). */
export const DEFAULT_BACKLASH = 0.04;

/**
 * Half the angular thickness of a tooth at radius R.
 * At the pitch circle the tooth is m·(π/2 + 2x·tan α) thick (minus half the
 * backlash), where x is the profile shift;
 * moving along the involute, the half-angle changes by inv(α_p) − inv(α_R).
 * Below the base circle the flank is radial (constant angle).
 */
export function toothHalfAngle(g: GearSpec, R: number, backlash = DEFAULT_BACKLASH): number {
  const rb = baseRadius(g);
  const r = pitchRadius(g);
  const Rc = Math.max(R, rb);
  const alphaR = Math.acos(Math.min(1, rb / Rc));
  const alpha = pressureAngleOf(g);
  return (
    Math.PI / (2 * g.teeth) +
    (2 * profileShiftOf(g) * Math.tan(alpha)) / g.teeth -
    (backlash * g.module) / (4 * r) +
    involute(alpha) -
    involute(alphaR)
  );
}

export interface OutlineOptions {
  backlash?: number;
  /** Points along each flank (root → tip). */
  flankSegments?: number;
  /** Points along each tip land and root land. */
  arcSegments?: number;
}

/** Closed CCW outline of the full gear (last point ≠ first point). */
export function gearOutline(g: GearSpec, opts: OutlineOptions = {}): Vec2[] {
  const { backlash = DEFAULT_BACKLASH, flankSegments = 12, arcSegments = 4 } = opts;
  const rf = rootRadius(g);
  const ra = tipRadius(g);
  const rb = baseRadius(g);
  const pitch = toothPitchAngle(g);
  const psi = (R: number) => toothHalfAngle(g, R, backlash);

  // Radii along a flank: a radial segment from root to base circle (if the base
  // circle is above the root), then the involute from there to the tip.
  const radii: number[] = [rf];
  const start = Math.max(rf, rb);
  if (rb > rf) radii.push(rb);
  for (let i = 1; i <= flankSegments; i++) {
    // Quadratic spacing: denser near the base, where curvature is highest.
    const t = i / flankSegments;
    radii.push(start + (ra - start) * t * t);
  }

  const pts: Vec2[] = [];
  const polar = (R: number, a: number) => pts.push({ x: R * Math.cos(a), y: R * Math.sin(a) });

  for (let k = 0; k < g.teeth; k++) {
    const c = k * pitch;
    // Right flank (clockwise side), root → tip.
    for (const R of radii) polar(R, c - psi(R));
    // Tip land.
    const tipHalf = psi(ra);
    for (let i = 1; i < arcSegments; i++) polar(ra, c - tipHalf + (2 * tipHalf * i) / arcSegments);
    // Left flank, tip → root.
    for (let i = radii.length - 1; i >= 0; i--) polar(radii[i], c + psi(radii[i]));
    // Root land to the next tooth.
    const from = c + psi(rf);
    const to = c + pitch - psi(rf);
    for (let i = 1; i < arcSegments; i++) polar(rf, from + ((to - from) * i) / arcSegments);
  }
  return pts;
}

/**
 * Exact point-in-gear test against the ideal profile (local frame).
 * Used to verify meshing without relying on polygon approximations.
 */
export function isInsideGear(g: GearSpec, p: Vec2, backlash = DEFAULT_BACKLASH, eps = 1e-9): boolean {
  const R = Math.hypot(p.x, p.y);
  if (R > tipRadius(g) - eps) return false;
  if (R < rootRadius(g) + eps) return true;
  const pitch = toothPitchAngle(g);
  const phi = Math.atan2(p.y, p.x);
  const d = phi - Math.round(phi / pitch) * pitch;
  return Math.abs(d) < toothHalfAngle(g, R, backlash) - eps / R;
}

/**
 * Tooth-end chamfer: pull each outline point radially inward — by `amount`
 * at the tip, by nothing at the root. Points keep their angle and a tooth is
 * never narrower lower down, so the chamfered outline lies inside the
 * original tooth: chamfering only removes material and cannot cause overlap.
 */
export function chamferOutline(g: GearSpec, pts: Vec2[], amount: number): Vec2[] {
  const rf = rootRadius(g);
  const ra = tipRadius(g);
  return pts.map((p) => {
    const R = Math.hypot(p.x, p.y);
    const t = Math.min(1, Math.max(0, (R - rf) / (ra - rf)));
    const s = (R - amount * t) / R;
    return { x: p.x * s, y: p.y * s };
  });
}
