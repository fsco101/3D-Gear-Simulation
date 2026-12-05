/**
 * Kinematic simulation of the transaxle and of a manual gear shift.
 *
 * A shift runs through the same steps as in a real car:
 *   clutchOut → disengage (collar slides to neutral) → [brake] →
 *   sync (synchronizer matches shaft speed) → engage (collar slides onto the
 *   new gear's dog teeth) → clutchIn → drive.
 * The car's speed carries through the shift, so the engine speed changes by
 * the ratio step (e.g. drops on an upshift), then the engine pulls toward
 * the requested RPM again.
 *
 * Speeds are rpm (signed, + = counter-clockwise looking along +X... i.e. the
 * same sign convention as the gear math). Angles are radians.
 * update(dt, timeScale): physics/shift timing in real seconds, rotation
 * angles advanced by dt·timeScale (slow motion).
 */
import { approach } from './motion';
import {
  type ForwardGear,
  type Gear,
  type SyncId,
  IDLE_RPM,
  LAYOUT,
  REDLINE_RPM,
  RING_PER_OUTPUT,
  idlerMeshAngle,
  outputPerInput,
  pairOf,
  reverseOutputMeshAngle,
  rpmToRadPerSec,
  wheelRpmToKmh,
  wrapPeriodic,
} from './transaxle';

export type Phase = 'drive' | 'clutchOut' | 'disengage' | 'brake' | 'sync' | 'engage' | 'clutchIn';

/** Durations (s) and time constants of the shift and the drivetrain. */
export const TIMING = {
  clutchOut: 0.25,
  collar: 0.22, // collar travel, neutral ↔ engaged
  sync: 0.35,
  clutchIn: 0.35,
  engineInGear: 1.2, // engine/car responding to the throttle in gear
  engineFree: 0.4, // free-revving engine (neutral or clutch out)
  syncTau: 0.07, // synchronizer friction bringing the shaft to speed
  brakeTau: 0.35,
  coastTau: 30, // car rolling with no drive
};

export const PHASE_TEXT: Record<Phase, string> = {
  drive: '',
  clutchOut: 'Clutch disengaging — engine disconnected from the gearbox',
  disengage: 'Shift fork slides the collar out of gear',
  brake: 'Slowing down first',
  sync: 'Synchronizer cone matching shaft speeds',
  engage: 'Collar slides over the dog teeth — gear locked to its shaft',
  clutchIn: 'Clutch re-engaging',
};

const SLEEVE_ENGAGED = 0.9; // collar position at which the dog teeth lock

export class TransaxleSim {
  /** Requested engine speed (the throttle). */
  targetRpm: number;
  engineRpm: number;
  inputRpm: number;
  outputRpm: number;
  /** Clutch engagement: 1 = engaged (pedal up), 0 = disengaged. */
  clutch = 1;
  /** Synchronizer collar positions: −1 / +1 = locked to a gear, 0 = neutral. */
  sleeves: Record<SyncId, number> = { '1-2': 0, '3-4': 0, '5-6': 0 };
  /** Reverse idler slide: 0 = out of mesh, 1 = in mesh. */
  reverseSlide = 0;
  /** Gear the driver has selected (the lever position). */
  selected: Gear;
  phase: Phase = 'drive';
  /** Why the car is braking during a shift, if it is. */
  brakeReason = '';
  /** Steering: wheel speed split for the differential, −1 … 1 (0 = straight). */
  cornering = 0;
  angles = { engine: 0, input: 0, output: 0, idlerFree: 0, wheelRelLeft: 0, wheelRelRight: 0 };

  private phaseTime = 0;
  private brakeGoal = 0;

  constructor(initial: Gear = 1, rpm = 2000) {
    this.selected = initial;
    this.targetRpm = rpm;
    this.engineRpm = rpm;
    this.inputRpm = rpm;
    this.placeMechanism(initial);
    this.outputRpm = rpm * outputPerInput(initial);
    if (initial === 'R') this.alignReverse(1);
  }

  /** Request a gear (as moving the lever). Can be called mid-shift. */
  shift(g: Gear) {
    if (g === this.selected) return;
    this.selected = g;
    this.setPhase('clutchOut');
  }

  /** The gear the mechanism actually has locked right now. */
  get engaged(): Gear {
    if (this.reverseSlide > SLEEVE_ENGAGED) return 'R';
    for (const s of LAYOUT.syncs) {
      const v = this.sleeves[s.id];
      if (v <= -SLEEVE_ENGAGED) return s.minus;
      if (v >= SLEEVE_ENGAGED) return s.plus;
    }
    return 'N';
  }

  get shifting() {
    return this.phase !== 'drive';
  }

  get ringRpm() {
    return this.outputRpm * RING_PER_OUTPUT;
  }

  get wheelRpm() {
    const k = this.cornering * 0.3;
    return { left: this.ringRpm * (1 - k), right: this.ringRpm * (1 + k) };
  }

  /** Road speed (km/h), signed: + forward, − reversing. */
  get speedKmh() {
    return wheelRpmToKmh(this.ringRpm) * Math.sign(this.ringRpm);
  }

  /** Input-shaft speed the selected gear needs at the current road speed. */
  requiredInputRpm(g: Gear = this.selected) {
    return g === 'N' ? this.inputRpm : this.outputRpm / outputPerInput(g);
  }

  update(dt: number, timeScale = 1) {
    if (dt <= 0) return;
    this.phaseTime += dt;
    const prev = { e: this.engineRpm, i: this.inputRpm, o: this.outputRpm };
    this.stepPhase(dt);
    this.stepSpeeds(dt);

    // Angles (slow-motion time). Trapezoidal averages keep rigidly coupled
    // shafts exactly in their ratio.
    const s = dt * timeScale;
    const A = this.angles;
    A.engine += rpmToRadPerSec((prev.e + this.engineRpm) / 2) * s;
    A.input += rpmToRadPerSec((prev.i + this.inputRpm) / 2) * s;
    A.output += rpmToRadPerSec((prev.o + this.outputRpm) / 2) * s;
    const ringAvg = ((prev.o + this.outputRpm) / 2) * RING_PER_OUTPUT;
    const split = rpmToRadPerSec(ringAvg * this.cornering * 0.3) * s;
    A.wheelRelRight += split;
    A.wheelRelLeft -= split;

    // Line the reverse idler up before it slides in: gradually while the
    // synchronizing shafts slow down, exactly once they have stopped.
    if (this.selected === 'R' && this.engaged !== 'R') {
      if (this.phase === 'sync') this.alignReverse(1 - Math.exp(-dt / 0.06));
      else if (this.phase === 'engage') this.alignReverse(1);
    }
    // While the idler is in mesh its angle follows the input shaft.
    if (this.reverseSlide > 0) A.idlerFree = idlerMeshAngle(A.input);
  }

  // -------------------------------------------------------------------------

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseTime = 0;
  }

  private placeMechanism(g: Gear) {
    for (const s of LAYOUT.syncs) this.sleeves[s.id] = 0;
    this.reverseSlide = g === 'R' ? 1 : 0;
    if (typeof g === 'number') {
      const p = pairOf(g);
      this.sleeves[p.sync] = p.syncSide;
    }
  }

  /** Where the selected gear wants each collar to be. */
  private collarGoal(id: SyncId): number {
    const g = this.selected;
    if (typeof g !== 'number') return 0;
    const p = pairOf(g);
    return p.sync === id ? p.syncSide : 0;
  }

  private moveToward(v: number, goal: number, dt: number) {
    const step = dt / TIMING.collar;
    return Math.abs(goal - v) <= step ? goal : v + Math.sign(goal - v) * step;
  }

  private stepPhase(dt: number) {
    const g = this.selected;
    switch (this.phase) {
      case 'clutchOut':
        this.clutch = Math.max(0, this.clutch - dt / TIMING.clutchOut);
        if (this.clutch === 0) this.setPhase('disengage');
        break;

      case 'disengage': {
        // Every collar not needed for the new gear goes to neutral; the reverse
        // idler slides out unless reverse is wanted.
        let done = true;
        for (const s of LAYOUT.syncs) {
          const goal = this.collarGoal(s.id) === this.sleeves[s.id] ? this.sleeves[s.id] : 0;
          this.sleeves[s.id] = this.moveToward(this.sleeves[s.id], goal, dt);
          if (this.sleeves[s.id] !== goal) done = false;
        }
        const rGoal = g === 'R' && this.reverseSlide === 1 ? 1 : 0;
        this.reverseSlide = this.moveToward(this.reverseSlide, rGoal, dt);
        if (this.reverseSlide !== rGoal) done = false;
        if (done) this.afterDisengage();
        break;
      }

      case 'brake':
        if (Math.abs(this.outputRpm - this.brakeGoal) < 1) {
          this.outputRpm = this.brakeGoal;
          this.setPhase('sync');
        }
        break;

      case 'sync':
        if (this.phaseTime >= TIMING.sync) {
          this.inputRpm = this.requiredInputRpm();
          this.setPhase('engage');
        }
        break;

      case 'engage': {
        let done = true;
        for (const s of LAYOUT.syncs) {
          const goal = this.collarGoal(s.id);
          this.sleeves[s.id] = this.moveToward(this.sleeves[s.id], goal, dt);
          if (this.sleeves[s.id] !== goal) done = false;
        }
        const rGoal = g === 'R' ? 1 : 0;
        this.reverseSlide = this.moveToward(this.reverseSlide, rGoal, dt);
        if (this.reverseSlide !== rGoal) done = false;
        if (done) this.setPhase('clutchIn');
        break;
      }

      case 'clutchIn':
        this.clutch = Math.min(1, this.clutch + dt / TIMING.clutchIn);
        if (this.clutch === 1) {
          this.inputRpm = this.engineRpm; // fully engaged: no more slip
          this.setPhase('drive');
        }
        break;

      case 'drive':
        break;
    }
  }

  private afterDisengage() {
    const g = this.selected;
    if (g === 'N') {
      this.setPhase('clutchIn');
      return;
    }
    const opi = outputPerInput(g);
    const required = this.outputRpm / opi;
    this.brakeReason = '';
    if (g === 'R' && Math.abs(this.outputRpm) > 1) {
      this.brakeGoal = 0;
      this.brakeReason = 'Stopping the car — reverse can only be selected at a standstill';
    } else if (g !== 'R' && required < -1) {
      this.brakeGoal = 0;
      this.brakeReason = 'Stopping the car — it is rolling backwards';
    } else if (required > REDLINE_RPM) {
      this.brakeGoal = REDLINE_RPM * 0.95 * opi;
      this.brakeReason = `Slowing down — ${Math.round(required).toLocaleString('en-US')} rpm would over-rev the engine`;
    }
    this.setPhase(this.brakeReason ? 'brake' : 'sync');
  }

  private stepSpeeds(dt: number) {
    const engaged = this.engaged;
    const opi = outputPerInput(engaged);
    const target = Math.max(IDLE_RPM, Math.min(REDLINE_RPM, this.targetRpm));

    if (this.phase === 'clutchIn') {
      // The clutch is biting and slipping: engine and input shaft are pulled
      // to the same speed. Pulling away from a standstill works this way too.
      if (engaged === 'N') {
        this.engineRpm = approach(this.engineRpm, target, dt, TIMING.engineFree);
        this.inputRpm = approach(this.inputRpm, this.engineRpm, dt, 0.08);
        this.outputRpm = approach(this.outputRpm, 0, dt, TIMING.coastTau);
      } else {
        this.engineRpm = approach(this.engineRpm, Math.max(IDLE_RPM, this.inputRpm), dt, 0.1);
        this.inputRpm = approach(this.inputRpm, this.engineRpm, dt, 0.12);
        this.outputRpm = this.inputRpm * opi;
      }
      return;
    }
    const coupled = this.clutch > 0.5;

    // The engine: follows the throttle when it drives; during a shift a good
    // driver blips/lifts so it is already near the speed of the new gear.
    if (coupled) {
      const tau = engaged === 'N' ? TIMING.engineFree : TIMING.engineInGear;
      this.engineRpm = approach(this.engineRpm, target, dt, tau);
    } else {
      const goal =
        this.selected === 'N'
          ? IDLE_RPM
          : Math.max(IDLE_RPM, Math.min(REDLINE_RPM, Math.abs(this.requiredInputRpm())));
      this.engineRpm = approach(this.engineRpm, goal, dt, TIMING.engineFree);
    }

    if (engaged !== 'N') {
      if (coupled) {
        // Engine drives the car through the gear.
        this.inputRpm = this.engineRpm;
        this.outputRpm = this.inputRpm * opi;
      } else {
        // Clutch out but still in gear: the rolling car turns the input shaft.
        this.outputRpm = approach(this.outputRpm, 0, dt, TIMING.coastTau);
        this.inputRpm = this.outputRpm / opi;
      }
      return;
    }

    // Neutral: the car rolls on by itself (or is braked).
    this.outputRpm =
      this.phase === 'brake'
        ? approach(this.outputRpm, this.brakeGoal, dt, TIMING.brakeTau)
        : approach(this.outputRpm, 0, dt, TIMING.coastTau);
    if (coupled) {
      this.inputRpm = this.engineRpm;
    } else if (this.phase === 'sync') {
      this.inputRpm = approach(this.inputRpm, this.requiredInputRpm(), dt, TIMING.syncTau);
    } else {
      this.inputRpm = approach(this.inputRpm, 0, dt, 1.5); // free input shaft slowly runs down
    }
  }

  /**
   * Sliding the reverse idler in needs its teeth to line up with both reverse
   * gears. With the clutch out and the car stopped, the input shaft is turned
   * slightly (by under one tooth) until they do — what the chamfered teeth of
   * a real sliding idler do. `k` = fraction of the remaining error removed.
   */
  private alignReverse(k: number) {
    const R = LAYOUT.reverse;
    const A = this.angles;
    const pitchOut = (2 * Math.PI) / R.driven.teeth;
    const err = wrapPeriodic(A.output - reverseOutputMeshAngle(A.input), pitchOut);
    A.input += err * (R.driven.teeth / R.drive.teeth) * k;
    const pitchIdler = (2 * Math.PI) / R.idler.teeth;
    A.idlerFree += wrapPeriodic(idlerMeshAngle(A.input) - A.idlerFree, pitchIdler) * k;
  }
}

export type { ForwardGear, Gear, SyncId };
