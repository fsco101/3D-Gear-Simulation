/**
 * Kinematic state of one external gear mesh, advanced by frame delta time.
 * Rendering-agnostic: views only read `driverAngle` / `drivenAngle`.
 *
 * To build a transmission later, chain several GearPair stages where a
 * stage's driven gear shares a shaft (same angular speed) with the next
 * stage's driver, and multiply the ratios.
 */
import {
  type GearSpec,
  balancedProfileShift,
  centerDistance,
  contactRatio,
  drivenAngle,
  gearRatio,
  hasInterference,
  outputRpm,
  posePeriod,
  rpmToRadPerSec,
  torqueMultiplier,
} from './gearMath';
import { approach } from './motion';

export interface PairStats {
  ratio: number;
  inputRpm: number;
  outputRpm: number;
  torqueMultiplier: number;
  centerDistance: number;
  contactRatio: number;
  interference: boolean;
}

export class GearPair {
  /** Accumulated driver angle (radians), wrapped by the pose period. */
  private angle = 0;

  public driver: GearSpec;
  public driven: GearSpec;
  /** Actual input speed (rpm); eases toward targetRpm. */
  public inputRpm: number;
  /** Requested input speed (rpm). */
  public targetRpm: number;
  /** Time constant of the speed response, like flywheel inertia (s). 0 = instant. */
  public responseTime = 0.35;

  /** Profile shift is chosen automatically (see balancedProfileShift). */
  constructor(driver: GearSpec, driven: GearSpec, inputRpm = 0) {
    this.driver = driver;
    this.driven = driven;
    this.inputRpm = inputRpm;
    this.targetRpm = inputRpm;
    this.setTeeth(driver.teeth, driven.teeth);
  }

  /**
   * Change tooth counts. The driver angle is kept, so the driver keeps turning
   * without a jump; the driven gear is new and is placed meshed with it.
   */
  setTeeth(driverTeeth: number, drivenTeeth: number) {
    const [x1, x2] = balancedProfileShift(driverTeeth, drivenTeeth);
    this.driver = { ...this.driver, teeth: driverTeeth, profileShift: x1 };
    this.driven = { ...this.driven, teeth: drivenTeeth, profileShift: x2 };
    this.wrap();
  }

  /**
   * Advance by dt seconds of real time.
   * @param timeScale playback speed (e.g. 0.01 = 1/100 slow motion, 0 = frozen).
   *   Speed easing runs in real time so controls feel the same at any scale.
   */
  update(dt: number, timeScale = 1) {
    const before = this.inputRpm;
    this.inputRpm = approach(this.inputRpm, this.targetRpm, dt, this.responseTime);
    if (Math.abs(this.inputRpm - this.targetRpm) < 1e-6) this.inputRpm = this.targetRpm;
    // Trapezoidal integration: exact for the linear part of the ramp.
    const avgRpm = (before + this.inputRpm) / 2;
    this.angle += rpmToRadPerSec(avgRpm) * dt * timeScale;
    this.wrap();
  }

  private wrap() {
    const period = posePeriod(this.driver, this.driven);
    this.angle = ((this.angle % period) + period) % period;
  }

  /**
   * Shaft x-positions: centred on the midpoint between shafts. Pairs with the
   * same tooth sum (all gears of one gearbox) keep both shafts in place.
   */
  shaftPositions() {
    const a = this.centerDistance;
    return { driverX: -a / 2, drivenX: a / 2 };
  }

  get driverAngle() {
    return this.angle;
  }

  get drivenAngle() {
    return drivenAngle(this.angle, this.driver, this.driven);
  }

  get centerDistance() {
    return centerDistance(this.driver, this.driven);
  }

  stats(): PairStats {
    return {
      ratio: gearRatio(this.driver, this.driven),
      inputRpm: this.inputRpm,
      outputRpm: outputRpm(this.inputRpm, this.driver, this.driven),
      torqueMultiplier: torqueMultiplier(this.driver, this.driven),
      centerDistance: this.centerDistance,
      contactRatio: contactRatio(this.driver, this.driven),
      interference: hasInterference(this.driver, this.driven),
    };
  }
}
