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

  /** Profile shift is chosen automatically (see balancedProfileShift). */
  constructor(driver: GearSpec, driven: GearSpec, public inputRpm = 0) {
    this.driver = driver;
    this.driven = driven;
    this.setTeeth(driver.teeth, driven.teeth);
  }

  setTeeth(driverTeeth: number, drivenTeeth: number) {
    const [x1, x2] = balancedProfileShift(driverTeeth, drivenTeeth);
    this.driver = { ...this.driver, teeth: driverTeeth, profileShift: x1 };
    this.driven = { ...this.driven, teeth: drivenTeeth, profileShift: x2 };
    this.angle = 0; // restart from the meshed reference pose
  }

  /** Advance by dt seconds. */
  update(dt: number) {
    this.angle += rpmToRadPerSec(this.inputRpm) * dt;
    const period = posePeriod(this.driver, this.driven);
    this.angle = ((this.angle % period) + period) % period;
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
