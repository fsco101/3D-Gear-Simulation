/**
 * Layout of a typical front-wheel-drive 6-speed manual transaxle, as pure
 * data and math (no rendering):
 *
 *   - input shaft (from the clutch) and output shaft, parallel, with six
 *     constantly meshing helical gear pairs between them;
 *   - 1st/2nd driven gears free-wheel on the output shaft (1-2 synchronizer
 *     there); 3rd–6th drive gears free-wheel on the input shaft (3-4 and 5-6
 *     synchronizers there) — a common arrangement in transverse gearboxes;
 *   - reverse: straight-cut gears plus a sliding idler on a third shaft;
 *   - final drive: pinion on the output shaft turning the differential's
 *     ring gear; the differential feeds the two driveshafts.
 *
 * The tooth counts and arrangement are representative, not one specific car.
 *
 * Units: scene units, 1 unit = 25 mm. Shafts run along world X (clutch end at
 * low x). A cross-section point is (y, z); the gear math's 2D frame for a
 * gear turning about +X is (u, v) = (−z, y).
 */
import { CAR_HELIX_ANGLE, SIX_SPEED_MANUAL } from './carGearbox';
import { type GearSpec, balancedProfileShift, meshAngle, rpmToRadPerSec, tipRadius } from './gearMath';

export const MODULE = 0.1; // 2.5 mm
export const MM_PER_UNIT = 25;
export const FACE_WIDTH = 0.7; // 17.5 mm
export const HELIX_ANGLE = CAR_HELIX_ANGLE;
export const FD_MODULE = 0.12; // final drive teeth are larger (3 mm)
export const FD_WIDTH = 1.0;
export const SYNC_WIDTH = 1.1;
export const SLOT_GAP = 0.18;
export const IDLE_RPM = 800;
export const REDLINE_RPM = 6800;
export const TIRE_RADIUS_M = 0.31; // 205/55 R16-ish

export type ForwardGear = 1 | 2 | 3 | 4 | 5 | 6;
export type Gear = 'N' | 'R' | ForwardGear;
export type SyncId = '1-2' | '3-4' | '5-6';
export type ShaftId = 'input' | 'output';
export const FORWARD_GEARS: ForwardGear[] = [1, 2, 3, 4, 5, 6];
export const ALL_GEARS: Gear[] = ['R', 'N', 1, 2, 3, 4, 5, 6];
export const gearLabel = (g: Gear) =>
  g === 'N' ? 'Neutral' : g === 'R' ? 'Reverse' : ['1st', '2nd', '3rd', '4th', '5th', '6th'][g - 1];

export interface YZ {
  y: number;
  z: number;
}

export interface GearPairDef {
  gear: ForwardGear;
  /** Gear on the input shaft. */
  drive: GearSpec;
  /** Gear on the output shaft. */
  driven: GearSpec;
  /** Which of the two free-wheels on its shaft (the other is fixed). */
  loose: ShaftId;
  sync: SyncId;
  /** Which way the synchronizer sleeve moves to select this gear. */
  syncSide: -1 | 1;
  x: number;
}

export interface SyncDims {
  shaftR: number;
  hub: { r: number; width: number };
  sleeve: { rIn: number; rOut: number; width: number; travel: number };
  blocker: { rIn: number; rOut: number; width: number; offset: number };
  dog: { rIn: number; rOut: number; x0: number; x1: number }; // offsets from sync centre
}

export interface SyncDef {
  id: SyncId;
  shaft: ShaftId;
  x: number;
  minus: ForwardGear;
  plus: ForwardGear;
  dims: SyncDims;
  /** Shift rail position in the cross-section. */
  rail: YZ;
}

const spec = (teeth: number, module = MODULE, profileShift = 0): GearSpec => ({ teeth, module, profileShift });
const dist = (a: YZ, b: YZ) => Math.hypot(a.y - b.y, a.z - b.z);
/** Direction from A to B in the gear math's 2D frame (u, v) = (−z, y). */
export const meshDirection = (from: YZ, to: YZ) => Math.atan2(to.y - from.y, -(to.z - from.z));

/** Synchronizer proportions for each shaft size (scene units). */
const syncDims = (shaftR: number, big: boolean): SyncDims => {
  const s = big ? 1.2 : 1;
  return {
    shaftR,
    hub: { r: shaftR + 0.27 * s, width: 0.36 },
    sleeve: { rIn: shaftR + 0.29 * s, rOut: shaftR + 0.57 * s, width: 0.46, travel: 0.26 },
    blocker: { rIn: shaftR + 0.12, rOut: shaftR + 0.25 * s, width: 0.08, offset: 0.3 },
    dog: { rIn: shaftR + 0.09, rOut: shaftR + 0.27 * s, x0: 0.36, x1: SYNC_WIDTH / 2 },
  };
};

function buildLayout() {
  // ---- cross-section (y, z) ----
  const input: YZ = { y: 1.6, z: 0 };
  const centre = MODULE * 30; // tooth sum 60 → 75 mm
  const output: YZ = { y: input.y - centre, z: 0 };

  const pinion = spec(17, FD_MODULE);
  const ring = spec(65, FD_MODULE);
  const fdCentre = (FD_MODULE * (17 + 65)) / 2;
  // Differential sits below and behind the output shaft, as in a transaxle.
  const diff: YZ = { y: output.y - fdCentre * 0.5, z: -fdCentre * Math.sqrt(0.75) };

  // Reverse: 12-tooth gear on the input shaft, 41-tooth gear on the output
  // shaft (they do not touch each other), joined by a 23-tooth idler.
  const xr = balancedProfileShift(12, 23)[0]; // +0.29 on the 12-tooth gear
  const revDrive = spec(12, MODULE, xr);
  const revIdler = spec(23, MODULE, -xr);
  const revDriven = spec(41, MODULE, xr);
  const dIn = (MODULE * (12 + 23)) / 2;
  const dOut = (MODULE * (23 + 41)) / 2;
  // Idler centre: intersection of two circles, on the front (+z) side.
  const along = (dIn * dIn - dOut * dOut + centre * centre) / (2 * centre);
  const side = Math.sqrt(dIn * dIn - along * along);
  const idler: YZ = { y: input.y - along, z: side };

  // ---- axial positions (x), from the clutch end ----
  let x = 0;
  const place = (w: number) => {
    const c = x + w / 2;
    x += w;
    return c;
  };
  const xs: Record<string, number> = {};
  xs.fd = place(FD_WIDTH);
  x += SLOT_GAP;
  xs.R = place(FACE_WIDTH);
  x += SLOT_GAP;
  xs[1] = place(FACE_WIDTH);
  xs['1-2'] = place(SYNC_WIDTH);
  xs[2] = place(FACE_WIDTH);
  x += SLOT_GAP;
  xs[3] = place(FACE_WIDTH);
  xs['3-4'] = place(SYNC_WIDTH);
  xs[4] = place(FACE_WIDTH);
  x += SLOT_GAP;
  xs[5] = place(FACE_WIDTH);
  xs['5-6'] = place(SYNC_WIDTH);
  xs[6] = place(FACE_WIDTH);
  const length = x;
  for (const k of Object.keys(xs)) xs[k] -= length / 2; // centre the cluster on x = 0
  const xMin = -length / 2;
  const xMax = length / 2;

  const shaftR = { input: 0.33, output: 0.45 };
  // Selector rails run along the top of the case, above the gear cluster.
  const railY = input.y + 2.35;
  const syncs: SyncDef[] = [
    { id: '1-2', shaft: 'output', x: xs['1-2'], minus: 1, plus: 2, dims: syncDims(shaftR.output, true), rail: { y: railY, z: 0.9 } },
    { id: '3-4', shaft: 'input', x: xs['3-4'], minus: 3, plus: 4, dims: syncDims(shaftR.input, false), rail: { y: railY, z: 0 } },
    { id: '5-6', shaft: 'input', x: xs['5-6'], minus: 5, plus: 6, dims: syncDims(shaftR.input, false), rail: { y: railY, z: -0.6 } },
  ];

  const pairs: GearPairDef[] = SIX_SPEED_MANUAL.map((g, i) => {
    const gear = (i + 1) as ForwardGear;
    const [x1, x2] = balancedProfileShift(g.input, g.output);
    const sync = syncs.find((s) => s.minus === gear || s.plus === gear)!;
    return {
      gear,
      drive: spec(g.input, MODULE, x1),
      driven: spec(g.output, MODULE, x2),
      loose: sync.shaft,
      sync: sync.id,
      syncSide: sync.minus === gear ? -1 : 1,
      x: xs[gear],
    };
  });

  const leftWall = xMin - 0.35;
  const rightWall = xMax + 0.35;
  const diffCase = { x: xs.fd + 0.85, halfLength: 0.75, r: 0.8 };
  // Clutch, engaged: flywheel | disc | pressure plate clamped together.
  const clutch = {
    flywheelX: leftWall - 1.35,
    discX: leftWall - 1.2,
    plateX: leftWall - 1.08,
    releaseX: leftWall - 0.6,
    flywheelR: 1.55,
    discR: 1.2,
  };

  return {
    input,
    output,
    idler,
    diff,
    centreDistance: centre,
    shaftR,
    pairs,
    syncs,
    reverse: {
      drive: revDrive,
      idler: revIdler,
      driven: revDriven,
      x: xs.R,
      /** Idler x when slid out of mesh (left of the reverse gears). */
      idlerOutX: xs.R - FACE_WIDTH - 0.1,
      idlerShaftR: 0.25,
      rail: { y: railY, z: 1.5 } as YZ,
    },
    finalDrive: { pinion, ring, x: xs.fd },
    diffCase,
    clutch,
    xMin,
    xMax,
    leftWall,
    rightWall,
    /** Mesh directions (radians) used to phase every meshing pair. */
    psi: {
      inToOut: meshDirection(input, output),
      outToIn: meshDirection(output, input),
      inToIdler: meshDirection(input, idler),
      idlerToOut: meshDirection(idler, output),
      outToDiff: meshDirection(output, diff),
    },
    dist,
  };
}

export const LAYOUT = buildLayout();
export type TransaxleLayout = typeof LAYOUT;

export const pairOf = (g: ForwardGear) => LAYOUT.pairs[g - 1];
export const syncOf = (id: SyncId) => LAYOUT.syncs.find((s) => s.id === id)!;

/**
 * Output-shaft speed per unit input-shaft speed in a gear (signed).
 * Forward gears reverse the direction (one mesh); reverse keeps it (two
 * meshes through the idler), so the car goes the other way.
 */
export function outputPerInput(g: Gear): number {
  if (g === 'N') return 0;
  if (g === 'R') return LAYOUT.reverse.drive.teeth / LAYOUT.reverse.driven.teeth;
  const p = pairOf(g);
  return -p.drive.teeth / p.driven.teeth;
}

/** Gear ratio as quoted for cars (input speed ÷ output speed, positive). */
export const gearRatio = (g: Gear) => (g === 'N' ? 0 : 1 / Math.abs(outputPerInput(g)));
/** Final drive ratio: ring teeth ÷ pinion teeth. */
export const FINAL_DRIVE_RATIO = LAYOUT.finalDrive.ring.teeth / LAYOUT.finalDrive.pinion.teeth;
/** Differential (ring gear) speed per unit output-shaft speed (signed). */
export const RING_PER_OUTPUT = -LAYOUT.finalDrive.pinion.teeth / LAYOUT.finalDrive.ring.teeth;

/** Road speed (km/h) for a wheel speed in rpm. */
export const wheelRpmToKmh = (rpm: number) => (Math.abs(rpm) * 2 * Math.PI * TIRE_RADIUS_M * 60) / 1000;

/** Speeds (rpm) of both gears of a pair, given the two shaft speeds. */
export function pairSpeeds(p: GearPairDef, inputRpm: number, outputRpm: number) {
  // The fixed gear turns with its shaft; the loose one is driven by its mate.
  return p.loose === 'output'
    ? { drive: inputRpm, driven: (-inputRpm * p.drive.teeth) / p.driven.teeth }
    : { drive: (-outputRpm * p.driven.teeth) / p.drive.teeth, driven: outputRpm };
}

/** Angles of both gears of a pair, given the two shaft angles (always meshed). */
export function pairAngles(p: GearPairDef, inputAngle: number, outputAngle: number) {
  return p.loose === 'output'
    ? { drive: inputAngle, driven: meshAngle(inputAngle, p.drive, p.driven, LAYOUT.psi.inToOut) }
    : { drive: meshAngle(outputAngle, p.driven, p.drive, LAYOUT.psi.outToIn), driven: outputAngle };
}

/** Angle the idler must have to mesh with the reverse gear on the input shaft. */
export const idlerMeshAngle = (inputAngle: number) =>
  meshAngle(inputAngle, LAYOUT.reverse.drive, LAYOUT.reverse.idler, LAYOUT.psi.inToIdler);

/** Output-shaft angle that would mesh with the idler (mod one tooth). */
export const reverseOutputMeshAngle = (inputAngle: number) =>
  meshAngle(idlerMeshAngle(inputAngle), LAYOUT.reverse.idler, LAYOUT.reverse.driven, LAYOUT.psi.idlerToOut);

/** Ring gear (differential carrier) angle from the output shaft angle. */
export const ringAngle = (outputAngle: number) =>
  meshAngle(outputAngle, LAYOUT.finalDrive.pinion, LAYOUT.finalDrive.ring, LAYOUT.psi.outToDiff);

/** Wrap an angle to (−p/2, p/2] around 0, for periodic (tooth-pitch) errors. */
export const wrapPeriodic = (a: number, p: number) => a - p * Math.round(a / p);

export { rpmToRadPerSec };

// ---------------------------------------------------------------------------
// Clearance envelopes: every rotating part as a cylinder/tube along X.
// ---------------------------------------------------------------------------

export interface Envelope {
  id: string;
  /** Parts in the same group are attached to each other (allowed to touch). */
  group: string;
  axis: YZ;
  x0: number;
  x1: number;
  r0: number;
  r1: number;
}

export interface MechanismState {
  sleeves: Record<SyncId, number>;
  reverseSlide: number;
}

/** Pairs whose teeth are meant to interlock (checked by the tooth-mesh tests). */
export function meshingPairs(state: MechanismState): [string, string][] {
  const m: [string, string][] = LAYOUT.pairs.map((p) => [`g${p.gear}-drive`, `g${p.gear}-driven`]);
  m.push(['fd-pinion', 'ring-gear']);
  if (state.reverseSlide > 0) m.push(['rev-drive', 'rev-idler'], ['rev-idler', 'rev-driven']);
  return m;
}

export function envelopes(state: MechanismState): Envelope[] {
  const L = LAYOUT;
  const out: Envelope[] = [];
  const add = (id: string, group: string, axis: YZ, xc: number, w: number, r0: number, r1: number) =>
    out.push({ id, group, axis, x0: xc - w / 2, x1: xc + w / 2, r0, r1 });

  add('input-shaft', 'input', L.input, (L.clutch.discX + L.rightWall + 0.3) / 2, L.rightWall + 0.3 - L.clutch.discX, 0, L.shaftR.input);
  add('output-shaft', 'output', L.output, (L.leftWall - 0.1 + L.rightWall + 0.3) / 2, L.rightWall + 0.4 - L.leftWall, 0, L.shaftR.output);

  for (const p of L.pairs) {
    const inLoose = p.loose === 'input';
    add(`g${p.gear}-drive`, inLoose ? `g${p.gear}-drive` : 'input', L.input, p.x, FACE_WIDTH * 1.15, L.shaftR.input, tipRadius(p.drive));
    add(`g${p.gear}-driven`, inLoose ? 'output' : `g${p.gear}-driven`, L.output, p.x, FACE_WIDTH * 1.15, L.shaftR.output, tipRadius(p.driven));
  }
  for (const s of L.syncs) {
    const axis = s.shaft === 'input' ? L.input : L.output;
    const d = s.dims;
    const shaftGroup = s.shaft;
    add(`sync-${s.id}-hub`, shaftGroup, axis, s.x, d.hub.width, d.shaftR, d.hub.r);
    const sx = s.x + state.sleeves[s.id] * d.sleeve.travel;
    add(`sync-${s.id}-sleeve`, shaftGroup, axis, sx, d.sleeve.width, d.sleeve.rIn, d.sleeve.rOut);
    for (const sgn of [-1, 1] as const) {
      const gear = sgn < 0 ? s.minus : s.plus;
      const looseId = `g${gear}-${s.shaft === 'input' ? 'drive' : 'driven'}`;
      add(`sync-${s.id}-blocker${sgn}`, shaftGroup, axis, s.x + sgn * d.blocker.offset, d.blocker.width, d.blocker.rIn, d.blocker.rOut);
      const dogC = s.x + (sgn * (d.dog.x0 + d.dog.x1)) / 2;
      add(`dog-g${gear}`, looseId, axis, dogC, d.dog.x1 - d.dog.x0, d.dog.rIn, d.dog.rOut);
    }
    // Shift rail (moves with the fork).
    const railX0 = s.x - 0.7 + state.sleeves[s.id] * d.sleeve.travel;
    const railX1 = L.rightWall + 0.8 + state.sleeves[s.id] * d.sleeve.travel;
    add(`rail-${s.id}`, `rail-${s.id}`, s.rail, (railX0 + railX1) / 2, railX1 - railX0, 0, 0.07);
  }

  const R = L.reverse;
  add('rev-drive', 'input', L.input, R.x, FACE_WIDTH, L.shaftR.input, tipRadius(R.drive));
  add('rev-driven', 'output', L.output, R.x, FACE_WIDTH, L.shaftR.output, tipRadius(R.driven));
  const idlerX = R.idlerOutX + (R.x - R.idlerOutX) * state.reverseSlide;
  add('rev-idler', 'rev-idler', L.idler, idlerX, FACE_WIDTH, R.idlerShaftR, tipRadius(R.idler));
  add('rev-idler-shaft', 'rev-idler', L.idler, (R.idlerOutX + R.x) / 2 - 0.2, FACE_WIDTH * 2.6, 0, R.idlerShaftR);

  const FD = L.finalDrive;
  add('fd-pinion', 'output', L.output, FD.x, FD_WIDTH, L.shaftR.output, tipRadius(FD.pinion));
  add('ring-gear', 'diff', L.diff, FD.x, FD_WIDTH * 1.15, L.diffCase.r, tipRadius(FD.ring));
  add('diff-case', 'diff', L.diff, L.diffCase.x, L.diffCase.halfLength * 2, 0, L.diffCase.r);
  add('axle-left', 'diff', L.diff, (L.leftWall - 3.2 + L.diffCase.x) / 2, L.diffCase.x - (L.leftWall - 3.2), 0, 0.22);
  add('axle-right', 'diff', L.diff, (L.diffCase.x + L.rightWall + 1.6) / 2, L.rightWall + 1.6 - L.diffCase.x, 0, 0.22);

  const C = L.clutch;
  add('flywheel', 'engine', L.input, C.flywheelX, 0.22, 0, C.flywheelR);
  add('clutch-disc', 'input', L.input, C.discX, 0.08, L.shaftR.input, C.discR); // clamped face to face
  return out;
}
