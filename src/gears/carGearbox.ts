/**
 * Representative tooth counts for a modern 6-speed manual gearbox of the
 * two-shaft (front-wheel-drive) type: every gear pair connects the same input
 * and output shafts, so with one module every pair has the same tooth sum
 * (here 60 → 75 mm centre distance at module 2.5 mm).
 *
 * Ratios fall in the range typical of current cars (1st ≈ 3.6 … 6th ≈ 0.7).
 * They are illustrative, not data for a specific make or model. Reverse
 * needs an idler gear (three gears), so it is not in this list.
 */
export interface GearboxGear {
  name: string;
  /** Teeth on the input-shaft (driver) gear. */
  input: number;
  /** Teeth on the output-shaft (driven) gear. */
  output: number;
}

/** Real gearbox gears are about 2–3 mm module; used for the mm readouts. */
export const CAR_GEARBOX_MODULE_MM = 2.5;

/** Passenger-car gearbox gears are helical, typically 20–35° helix angle. */
export const CAR_HELIX_ANGLE = (25 * Math.PI) / 180;

/** Face width in modules (≈ 17.5 mm at 2.5 mm module). */
export const CAR_FACE_WIDTH_MODULES = 7;

export const SIX_SPEED_MANUAL: readonly GearboxGear[] = [
  { name: '1st', input: 13, output: 47 }, // 3.62
  { name: '2nd', input: 19, output: 41 }, // 2.16
  { name: '3rd', input: 25, output: 35 }, // 1.40
  { name: '4th', input: 29, output: 31 }, // 1.07
  { name: '5th', input: 33, output: 27 }, // 0.82
  { name: '6th', input: 35, output: 25 }, // 0.71
];

/** Tooth-count range seen on gearbox gears (pinions with profile shift … large gears). */
export const GEARBOX_TEETH_MIN = 12;
export const GEARBOX_TEETH_MAX = 60;
