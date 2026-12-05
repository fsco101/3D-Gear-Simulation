/**
 * Pure spur-gear math. No rendering code here: this module is meant to be
 * reused when the simulation grows into a full transmission.
 *
 * Conventions
 * - Angles are radians, positive = counter-clockwise (CCW) when viewed from +Z.
 * - RPM sign follows the same convention: positive RPM = CCW.
 * - Full-depth involute teeth: addendum = (1 + x)·m, dedendum = (1.25 − x)·m,
 *   where x is the profile-shift coefficient (0 = standard tooth).
 * - Meshing pairs use "zero-sum" shift (x₁ = −x₂): centre distance and
 *   pressure angle stay standard, which is how small first-gear pinions in
 *   car gearboxes avoid undercut.
 */

export const DEG = Math.PI / 180;
export const DEFAULT_PRESSURE_ANGLE = 20 * DEG;

export interface GearSpec {
  /** Number of teeth (integer ≥ 1). */
  teeth: number;
  /** Module m = pitch diameter / teeth (tooth size). Meshing gears must share it. */
  module: number;
  /** Pressure angle in radians (defaults to 20°). */
  pressureAngle?: number;
  /** Profile-shift coefficient x (defaults to 0). Positive = thicker, taller tooth. */
  profileShift?: number;
}

/** Fewest teeth a standard 20° gear can have without undercut (rack-generated). */
export const MIN_TEETH_NO_UNDERCUT = 17;

export const pressureAngleOf = (g: GearSpec) => g.pressureAngle ?? DEFAULT_PRESSURE_ANGLE;
export const profileShiftOf = (g: GearSpec) => g.profileShift ?? 0;

/** Pitch radius r = m·z / 2 — the "rolling" circle of the gear. */
export const pitchRadius = (g: GearSpec) => (g.module * g.teeth) / 2;
/** Base radius r_b = r·cos α — the circle the involute is unwound from. */
export const baseRadius = (g: GearSpec) => pitchRadius(g) * Math.cos(pressureAngleOf(g));
/** Tip (addendum) radius r_a = r + (1 + x)·m. */
export const tipRadius = (g: GearSpec) => pitchRadius(g) + (1 + profileShiftOf(g)) * g.module;
/** Root (dedendum) radius r_f = r − (1.25 − x)·m. */
export const rootRadius = (g: GearSpec) => pitchRadius(g) - (1.25 - profileShiftOf(g)) * g.module;

/**
 * Zero-sum profile shift for a pair: the smaller gear gets
 * x = (17 − z)/17 if it has fewer than 17 teeth, its partner gets −x.
 * Returns [x_a, x_b].
 */
export function balancedProfileShift(teethA: number, teethB: number): [number, number] {
  const small = Math.min(teethA, teethB);
  const x = Math.max(0, (MIN_TEETH_NO_UNDERCUT - small) / MIN_TEETH_NO_UNDERCUT);
  if (x === 0) return [0, 0];
  return teethA <= teethB ? [x, -x] : [-x, x];
}

/**
 * Smallest partner tooth count for a gear with `teeth` teeth: with zero-sum
 * shift, the partner's negative shift must not undercut it either, which
 * works out to z₁ + z₂ ≥ 34.
 */
export const minPartnerTeeth = (teeth: number) =>
  teeth >= MIN_TEETH_NO_UNDERCUT ? 1 : 2 * MIN_TEETH_NO_UNDERCUT - teeth;
/** Angle between neighbouring teeth. */
export const toothPitchAngle = (g: GearSpec) => (2 * Math.PI) / g.teeth;

/** True if the two gears share tooth size and pressure angle (required to mesh). */
export function canMesh(a: GearSpec, b: GearSpec): boolean {
  return (
    Math.abs(a.module - b.module) < 1e-12 &&
    Math.abs(pressureAngleOf(a) - pressureAngleOf(b)) < 1e-12 &&
    // Only zero-sum shift is modelled (standard centre distance).
    Math.abs(profileShiftOf(a) + profileShiftOf(b)) < 1e-9
  );
}

function assertMesh(a: GearSpec, b: GearSpec) {
  if (!canMesh(a, b))
    throw new Error('Gears must share module and pressure angle (and use zero-sum profile shift) to mesh');
}

/** Distance between the two shafts for external meshing: a = m·(z1 + z2) / 2. */
export function centerDistance(a: GearSpec, b: GearSpec): number {
  assertMesh(a, b);
  return pitchRadius(a) + pitchRadius(b);
}

/** Gear ratio i = z_driven / z_driver (> 1 = reduction, < 1 = overdrive). */
export const gearRatio = (driver: GearSpec, driven: GearSpec) => driven.teeth / driver.teeth;

/**
 * Output speed of an external mesh. The sign flips because the driven gear
 * turns the opposite way: n_out = −n_in · z_driver / z_driven.
 */
export const outputRpm = (inputRpm: number, driver: GearSpec, driven: GearSpec) =>
  -inputRpm * (driver.teeth / driven.teeth);

/**
 * Ideal (lossless) torque multiplication: power is conserved, so
 * T_out / T_in = ω_in / ω_out = z_driven / z_driver.
 */
export const torqueMultiplier = (driver: GearSpec, driven: GearSpec) => driven.teeth / driver.teeth;

export const rpmToRadPerSec = (rpm: number) => (rpm * 2 * Math.PI) / 60;

/**
 * Mesh phase. Driver sits at the origin with tooth 0 pointing at +X (towards
 * the driven gear), driven sits at (+a, 0). For the teeth to interlock, a
 * driven *gap* must face −X, so the driven gear starts rotated by π − π/z₂.
 */
export const meshPhaseOffset = (driven: GearSpec) => Math.PI - Math.PI / driven.teeth;

/**
 * Driven-gear angle for a given driver angle. Pitch circles roll without
 * slipping: r1·Δθ1 = −r2·Δθ2  ⇒  θ2 = phase − θ1·z1/z2.
 */
export const drivenAngle = (driverAngle: number, driver: GearSpec, driven: GearSpec) =>
  meshAngle(driverAngle, driver, driven, 0);

/**
 * General mesh angle: gear B sits in direction ψ from gear A (in A's 2D
 * frame). Rotating the whole ψ = 0 configuration by ψ gives
 * θB = ψ + π − π/z_B − (θA − ψ)·z_A/z_B.
 */
export const meshAngle = (thetaA: number, a: GearSpec, b: GearSpec, psi = 0) =>
  psi + meshPhaseOffset(b) - (thetaA - psi) * (a.teeth / b.teeth);

export function gcd(a: number, b: number): number {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * Driver angle after which BOTH gears are back in their starting pose
 * (driver made z2/gcd turns, driven made z1/gcd turns). Wrapping the
 * driver angle by this period keeps numbers small without visible jumps.
 */
export const posePeriod = (driver: GearSpec, driven: GearSpec) =>
  (2 * Math.PI * driven.teeth) / gcd(driver.teeth, driven.teeth);

/**
 * Contact ratio: average number of tooth pairs in contact. Must be > 1 for
 * smooth, continuous meshing.
 */
export function contactRatio(a: GearSpec, b: GearSpec): number {
  assertMesh(a, b);
  const alpha = pressureAngleOf(a);
  const ra1 = tipRadius(a), rb1 = baseRadius(a);
  const ra2 = tipRadius(b), rb2 = baseRadius(b);
  const pathOfContact =
    Math.sqrt(ra1 * ra1 - rb1 * rb1) +
    Math.sqrt(ra2 * ra2 - rb2 * rb2) -
    centerDistance(a, b) * Math.sin(alpha);
  return pathOfContact / (Math.PI * a.module * Math.cos(alpha));
}

/**
 * Involute interference: the tip of one gear reaches below the other gear's
 * base circle (where there is no involute), i.e. the teeth would collide.
 * Condition for gear A's tip: sqrt(ra_A² − rb_A²) > a·sin α.
 */
export function hasInterference(a: GearSpec, b: GearSpec): boolean {
  const limit = centerDistance(a, b) * Math.sin(pressureAngleOf(a));
  const reach = (g: GearSpec) => Math.sqrt(tipRadius(g) ** 2 - baseRadius(g) ** 2);
  return reach(a) > limit + 1e-12 || reach(b) > limit + 1e-12;
}

/**
 * Helical gears: the transverse profile modelled above is twisted along the
 * face width — the slice at axial position z is rotated by z·tan β / r.
 * Meshing helical gears on parallel shafts need opposite hands (+1 / −1).
 * Then every slice is itself a correctly meshing spur pair, because
 * z·tan β / r₂ = (z·tan β / r₁)·(z₁ / z₂) is exactly the driven rotation
 * that the driver's slice rotation demands.
 */
export const helixTwistPerLength = (g: GearSpec, helixAngle: number, hand: 1 | -1) =>
  (hand * Math.tan(helixAngle)) / pitchRadius(g);

/**
 * Overlap (face) contact ratio of helical gears: ε_β = b·tan β / (π·m).
 * Added to the transverse contact ratio — why helical gears run quieter.
 */
export const overlapRatio = (faceWidth: number, helixAngle: number, module: number) =>
  (faceWidth * Math.tan(helixAngle)) / (Math.PI * module);
