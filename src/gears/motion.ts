/**
 * Smoothing helpers for motion. Exponential approach is frame-rate
 * independent: the result after 1 s is the same at 30 or 144 fps.
 */

/** Move `current` toward `target`, closing 63% of the gap every `tau` seconds. */
export function approach(current: number, target: number, dt: number, tau: number): number {
  if (tau <= 0) return target;
  return target + (current - target) * Math.exp(-dt / tau);
}

/** A value that eases toward its target over time. */
export class SmoothValue {
  target: number;

  constructor(
    public value: number,
    /** Time constant in seconds. */
    public tau: number,
  ) {
    this.target = value;
  }

  update(dt: number): number {
    this.value = approach(this.value, this.target, dt, this.tau);
    // Snap when visually indistinguishable, so it really settles.
    if (Math.abs(this.value - this.target) < 1e-9 * Math.max(1, Math.abs(this.target))) this.value = this.target;
    return this.value;
  }
}
