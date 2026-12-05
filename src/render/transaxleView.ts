/**
 * 3D model of the FWD 6-speed transaxle, built from the pure layout in
 * gears/transaxle.ts. Every mesh is tagged with a part id (for click-to-
 * inspect). update(sim) poses everything from the simulation state.
 *
 * Each shaft has an "axis frame": a group whose local Z is world X and whose
 * local (x, y) equals the gear math's 2D frame (u, v) = (−z, y). Parts that
 * turn with a shaft live in its rotor; free-wheeling gears turn on their own.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type GearSpec } from '../gears/gearMath';
import { gearOutline } from '../gears/involute';
import {
  type Gear,
  type GearPairDef,
  type SyncId,
  type YZ,
  FACE_WIDTH,
  FD_WIDTH,
  HELIX_ANGLE,
  LAYOUT,
  pairAngles,
  ringAngle,
} from '../gears/transaxle';
import type { TransaxleSim } from '../gears/transaxleSim';
import { buildBevelGeometry } from './gearGeometry';
import { GearView } from './gearView';

const L = LAYOUT;
const INPUT_PAINT = 0xffc23d;
const OUTPUT_PAINT = 0x35d6a0;
const ENGINE_PAINT = 0xff7a45;

// ---------- geometry helpers (axis = local Z) ----------

/** Thick-walled tube between radii rIn..rOut, from z0 to z1. */
function tube(rIn: number, rOut: number, z0: number, z1: number, seg = 48) {
  const h = z1 - z0;
  const parts = [
    new THREE.CylinderGeometry(rOut, rOut, h, seg, 1, true),
    new THREE.CylinderGeometry(rIn, rIn, h, seg, 1, true),
    new THREE.RingGeometry(rIn, rOut, seg, 1).rotateX(-Math.PI / 2).translate(0, h / 2, 0),
    new THREE.RingGeometry(rIn, rOut, seg, 1).rotateX(Math.PI / 2).translate(0, -h / 2, 0),
  ];
  const g = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return g.rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2);
}

const rod = (r: number, z0: number, z1: number, seg = 32) =>
  new THREE.CylinderGeometry(r, r, z1 - z0, seg).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2);

/** Straight spur ring (dog teeth / engagement teeth) between z0 and z1. */
function toothRing(rIn: number, rOut: number, teeth: number, z0: number, z1: number) {
  const m = (2 * rOut) / (teeth + 2);
  const shape = new THREE.Shape(gearOutline({ teeth, module: m }, { flankSegments: 3, arcSegments: 2, backlash: 0 }).map((p) => new THREE.Vector2(p.x, p.y)));
  const hole = new THREE.Path();
  hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, z0);
}

/** Point (world y, z) in an axis frame's local (x, y). */
const local = (axis: YZ, p: YZ) => ({ x: -(p.z - axis.z), y: p.y - axis.y });

function axisFrame(p: YZ) {
  const g = new THREE.Group();
  g.position.set(0, p.y, p.z);
  g.rotation.y = Math.PI / 2; // local Z → world X
  return g;
}

// ---------- materials (one instance per part, so parts highlight alone) ----------

const steel = (color = 0xc6cbd1, roughness = 0.22) =>
  new THREE.MeshStandardMaterial({ color, metalness: 1, roughness, side: THREE.DoubleSide });
const brass = () => new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 1, roughness: 0.35, side: THREE.DoubleSide });
const paint = (color: number) =>
  new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.3, roughness: 0.6 });

export type Highlight = 'hover' | 'select';

export class TransaxleView {
  readonly root = new THREE.Group();
  readonly pickables: THREE.Mesh[] = [];
  readonly bounds = new THREE.Box3();
  onLabelClick?: (partId: string) => void;

  private readonly parts = new Map<string, THREE.Mesh[]>();
  private readonly gearLabels: { el: HTMLElement; gear: Gear }[] = [];
  private readonly labelObjects: CSS2DObject[] = [];
  private readonly inputRotor = new THREE.Group();
  private readonly outputRotor = new THREE.Group();
  private readonly engineRotor = new THREE.Group();
  private readonly loose: { pair: GearPairDef; view: GearView; on: 'drive' | 'driven' }[] = [];
  private readonly syncMovers: { id: SyncId; x: number; travel: number; sleeve: THREE.Group; fork: THREE.Group }[] = [];
  private readonly idlerMover = new THREE.Group();
  private idlerView!: GearView;
  private readonly carrier = new THREE.Group();
  private readonly sideRotors: THREE.Group[] = [];
  private readonly spiderRotors: THREE.Group[] = [];
  private readonly clutchDisc = new THREE.Group();
  private readonly pressurePlate = new THREE.Group();
  private readonly releaseBearing = new THREE.Group();
  private readonly housing = new THREE.Group();
  private hoverId: string | null = null;
  private selectedId: string | null = null;

  constructor() {
    const inF = axisFrame(L.input);
    const outF = axisFrame(L.output);
    inF.add(this.inputRotor, this.engineRotor);
    outF.add(this.outputRotor);
    this.root.add(inF, outF);

    this.buildShafts(inF, outF);
    this.buildGearPairs(inF, outF);
    this.buildSynchronizers(inF, outF);
    this.buildReverse();
    this.buildFinalDriveAndDiff();
    this.buildClutch(inF);
    this.buildHousing();
    this.buildLabels();

    this.root.updateMatrixWorld(true);
    this.bounds.setFromObject(this.root);
  }

  // ======================================================================
  // Building
  // ======================================================================

  private tag(id: string, mesh: THREE.Mesh) {
    mesh.userData.part = id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.pickables.push(mesh);
    if (!this.parts.has(id)) this.parts.set(id, []);
    this.parts.get(id)!.push(mesh);
    return mesh;
  }

  private mesh(parent: THREE.Object3D, id: string, geo: THREE.BufferGeometry, mat: THREE.Material) {
    const m = this.tag(id, new THREE.Mesh(geo, mat));
    parent.add(m);
    return m;
  }

  private tagGear(id: string, view: GearView) {
    for (const m of view.meshes) this.tag(id, m);
  }

  private buildShafts(inF: THREE.Group, outF: THREE.Group) {
    const C = L.clutch;
    const inMat = steel();
    this.mesh(this.inputRotor, 'input-shaft', rod(L.shaftR.input, C.discX - 0.2, L.rightWall + 0.45), inMat);
    // Splines where the clutch disc slides, and paint stripes to show rotation.
    this.mesh(this.inputRotor, 'input-shaft', toothRing(L.shaftR.input - 0.02, L.shaftR.input + 0.03, 18, C.discX - 0.15, C.releaseX), steel(0xaab0b7, 0.3));
    this.mesh(this.inputRotor, 'input-shaft', new THREE.BoxGeometry(0.06, 0.06, 0.5).translate(L.shaftR.input, 0, L.rightWall + 0.15), paint(INPUT_PAINT));
    this.mesh(this.outputRotor, 'output-shaft', rod(L.shaftR.output, L.leftWall - 0.2, L.rightWall + 0.45), steel());
    this.mesh(this.outputRotor, 'output-shaft', new THREE.BoxGeometry(0.06, 0.06, 0.5).translate(L.shaftR.output, 0, L.rightWall + 0.15), paint(OUTPUT_PAINT));

    // Ball bearings in the case walls (outer race static).
    for (const [frame, r] of [[inF, L.shaftR.input], [outF, L.shaftR.output]] as const)
      for (const z of [L.leftWall, L.rightWall]) {
        this.mesh(frame, 'bearings', tube(r + 0.01, r + 0.32, z - 0.13, z + 0.13), steel(0x50555c, 0.35));
      }
  }

  private buildGearPairs(inF: THREE.Group, outF: THREE.Group) {
    for (const p of L.pairs) {
      const drive = new GearView(p.drive, { faceWidth: FACE_WIDTH, helixAngle: HELIX_ANGLE, hand: 1, shaftRadius: L.shaftR.input });
      const driven = new GearView(p.driven, { faceWidth: FACE_WIDTH, helixAngle: HELIX_ANGLE, hand: -1, shaftRadius: L.shaftR.output });
      drive.group.position.z = p.x;
      driven.group.position.z = p.x;
      (p.loose === 'input' ? inF : this.inputRotor).add(drive.group);
      (p.loose === 'output' ? outF : this.outputRotor).add(driven.group);
      this.tagGear(`g${p.gear}-drive`, drive);
      this.tagGear(`g${p.gear}-driven`, driven);
      const looseView = p.loose === 'input' ? drive : driven;
      this.loose.push({ pair: p, view: looseView, on: p.loose === 'input' ? 'drive' : 'driven' });

      // Dog (engagement) teeth on the side of the loose gear facing its synchro.
      const s = L.syncs.find((x) => x.id === p.sync)!;
      const d = s.dims.dog;
      // syncSide −1: the gear is left of its synchro, so its dog ring sits
      // at the synchro's −x side (between s.x − x1 and s.x − x0).
      const sgn = p.syncSide;
      const zA = s.x - p.x + sgn * d.x1;
      const zB = s.x - p.x + sgn * d.x0;
      const dog = new THREE.Mesh(toothRing(d.rIn, d.rOut, 26, Math.min(zA, zB), Math.max(zA, zB)), steel(0x9aa1a9, 0.3));
      looseView.attach(dog);
      this.tag(`dog-${p.gear}`, dog);
    }
  }

  private buildSynchronizers(inF: THREE.Group, outF: THREE.Group) {
    for (const s of L.syncs) {
      const frame = s.shaft === 'input' ? inF : outF;
      const rotor = s.shaft === 'input' ? this.inputRotor : this.outputRotor;
      const axis = s.shaft === 'input' ? L.input : L.output;
      const d = s.dims;
      const id = `sync-${s.id}`;

      // Hub: splined to the shaft, always turns with it.
      this.mesh(rotor, id, tube(d.shaftR, d.hub.r, s.x - d.hub.width / 2, s.x + d.hub.width / 2), steel(0xb0b6bd, 0.3));
      // Sleeve (collar) with the groove the shift fork runs in.
      const sleeve = new THREE.Group();
      sleeve.position.z = s.x;
      rotor.add(sleeve);
      const w = d.sleeve.width, g = 0.14;
      const sleeveGeo = mergeGeometries([
        tube(d.sleeve.rIn, d.sleeve.rOut, -w / 2, -g / 2),
        tube(d.sleeve.rIn, d.sleeve.rOut - 0.08, -g / 2, g / 2),
        tube(d.sleeve.rIn, d.sleeve.rOut, g / 2, w / 2),
      ])!;
      this.mesh(sleeve, id, sleeveGeo, steel(0xd0d5db, 0.18));
      // Brass blocker (synchronizer) rings, one per gear.
      for (const sg of [-1, 1]) {
        const c = s.x + sg * d.blocker.offset;
        this.mesh(rotor, `blocker-${s.id}`, tube(d.blocker.rIn, d.blocker.rOut, c - d.blocker.width / 2, c + d.blocker.width / 2), brass());
      }

      // Shift fork (does not turn) and its rail; both slide with the sleeve.
      const fork = new THREE.Group();
      fork.position.z = s.x;
      frame.add(fork);
      this.buildFork(fork, `fork-${s.id}`, d.sleeve.rOut - 0.04, local(axis, s.rail), 0, L.rightWall + 0.8 - s.x);
      this.syncMovers.push({ id: s.id, x: s.x, travel: d.sleeve.travel, sleeve, fork });
    }
  }

  /** Fork arc around radius R (centred at local z = 0), stem to the rail, rail along Z. */
  private buildFork(parent: THREE.Group, id: string, R: number, rail: { x: number; y: number }, zArc: number, railEnd: number) {
    const mat = steel(0x8d949c, 0.4);
    const phi = Math.atan2(rail.y, rail.x);
    this.mesh(parent, id, new THREE.TorusGeometry(R, 0.05, 8, 40, Math.PI).rotateZ(phi - Math.PI / 2).translate(0, 0, zArc), mat);
    const len = Math.hypot(rail.x, rail.y) - R;
    const stem = new THREE.BoxGeometry(len, 0.14, 0.1)
      .translate(R + len / 2, 0, 0)
      .rotateZ(phi)
      .translate(0, 0, zArc);
    this.mesh(parent, id, stem, mat);
    this.mesh(parent, id, new THREE.BoxGeometry(0.26, 0.26, 0.34).translate(rail.x, rail.y, zArc), mat);
    this.mesh(parent, id, rod(0.07, zArc - 0.7, railEnd, 16).translate(rail.x, rail.y, 0), steel(0xbfc5cc, 0.25));
  }

  private buildReverse() {
    const R = L.reverse;
    const spur = { faceWidth: FACE_WIDTH, helixAngle: 0, hand: 1 as const };
    const drive = new GearView(R.drive, { ...spur, shaftRadius: L.shaftR.input });
    drive.group.position.z = R.x;
    this.inputRotor.add(drive.group);
    this.tagGear('rev-drive', drive);
    const driven = new GearView(R.driven, { ...spur, shaftRadius: L.shaftR.output });
    driven.group.position.z = R.x;
    this.outputRotor.add(driven.group);
    this.tagGear('rev-driven', driven);

    const idF = axisFrame(L.idler);
    this.root.add(idF);
    idF.add(this.idlerMover);
    this.idlerView = new GearView(R.idler, { ...spur, shaftRadius: R.idlerShaftR, finish: 'gear' });
    this.idlerMover.add(this.idlerView.group);
    // Hub extension with the groove for the reverse fork.
    this.idlerView.attach(new THREE.Mesh(tube(R.idlerShaftR, 0.4, -FACE_WIDTH / 2 - 0.42, -FACE_WIDTH / 2), steel(0xa0a7af, 0.4)));
    this.tagGear('rev-idler', this.idlerView);
    // Idler shaft (fixed in the case) — the gear slides along it.
    this.mesh(idF, 'rev-idler', rod(R.idlerShaftR - 0.01, R.idlerOutX - 1.0, R.x + 0.5), steel(0xb8bec5, 0.25));
    this.buildFork(this.idlerMover, 'fork-R', 0.44, local(L.idler, R.rail), -FACE_WIDTH / 2 - 0.22, L.rightWall + 0.8 - R.x);
  }

  private buildFinalDriveAndDiff() {
    const F = L.finalDrive;
    const pinion = new GearView(F.pinion, { faceWidth: FD_WIDTH, helixAngle: HELIX_ANGLE, hand: 1, shaftRadius: L.shaftR.output });
    pinion.group.position.z = F.x;
    this.outputRotor.add(pinion.group);
    this.tagGear('fd-pinion', pinion);

    const dF = axisFrame(L.diff);
    this.root.add(dF);
    dF.add(this.carrier);
    const C = L.diffCase;
    const ring = new GearView(F.ring, { faceWidth: FD_WIDTH, helixAngle: HELIX_ANGLE, hand: -1, shaftRadius: C.r, markerColor: OUTPUT_PAINT });
    ring.group.position.z = F.x;
    this.carrier.add(ring.group);
    this.tagGear('ring-gear', ring);

    // Differential case (see-through so the bevel gears are visible).
    const caseMat = new THREE.MeshStandardMaterial({
      color: 0x8a9097,
      metalness: 0.6,
      roughness: 0.5,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const caseMesh = this.mesh(this.carrier, 'diff-case', new THREE.SphereGeometry(0.84, 40, 24).scale(1, 1, 1.05).translate(0, 0, C.x), caseMat);
    caseMesh.userData.seeThrough = true;
    caseMesh.castShadow = false;
    this.mesh(this.carrier, 'diff-case', tube(C.r - 0.12, C.r + 0.02, F.x + 0.3, C.x - 0.45), steel(0x7b828a, 0.45));

    // Bevel gears: cones sharing their apex at the case centre.
    const Lc = 0.62, b = 0.2;
    const side: GearSpec = { teeth: 16, module: 0.0657 };
    const spider: GearSpec = { teeth: 10, module: 0.0657 };
    const gSide = Math.atan(16 / 10), gSpider = Math.atan(10 / 16);
    const wSide = b * Math.cos(gSide), wSpider = b * Math.cos(gSpider);
    const dSide = (Lc - b / 2) * Math.cos(gSide), dSpider = (Lc - b / 2) * Math.cos(gSpider);

    // Cross pin carrying the spider gears.
    this.mesh(this.carrier, 'spider-gears', new THREE.CylinderGeometry(0.07, 0.07, 2 * (dSpider + 0.15), 16).translate(0, 0, C.x), steel(0x9aa1a9, 0.3));
    for (const sg of [1, -1]) {
      const holder = new THREE.Group();
      holder.position.set(0, sg * dSpider, C.x);
      holder.rotation.x = (sg * Math.PI) / 2; // small end toward the centre
      const rotor = new THREE.Group();
      holder.add(rotor);
      this.carrier.add(holder);
      this.mesh(rotor, 'spider-gears', buildBevelGeometry(spider, wSpider, b / Lc, 0.075), steel(0xb4bac1, 0.3));
      this.spiderRotors.push(rotor);
    }
    // Side gears, splined to the driveshafts.
    const leftEnd = L.leftWall - 3.2, rightEnd = L.rightWall + 1.6;
    for (const sg of [-1, 1]) {
      const holder = new THREE.Group();
      holder.position.z = C.x + sg * dSide;
      if (sg > 0) holder.rotation.y = Math.PI; // small end toward the centre
      const rotor = new THREE.Group();
      holder.add(rotor);
      this.carrier.add(holder);
      this.mesh(rotor, 'side-gears', buildBevelGeometry(side, wSide, b / Lc, 0.2), steel(0xb4bac1, 0.3));
      const id = sg < 0 ? 'axle-left' : 'axle-right';
      const reach = sg < 0 ? C.x + sg * dSide - leftEnd : rightEnd - (C.x + sg * dSide);
      this.mesh(rotor, id, rod(0.22, -reach, -wSide / 2), steel(0x9ea5ad, 0.3));
      this.mesh(rotor, id, new THREE.SphereGeometry(0.42, 24, 16).translate(0, 0, -reach), steel(0x3b3f45, 0.6));
      this.mesh(rotor, id, new THREE.BoxGeometry(0.05, 0.05, 0.8).translate(0.22, 0, -reach + 1.0), paint(OUTPUT_PAINT));
      this.sideRotors.push(rotor);
    }
  }

  private buildClutch(inF: THREE.Group) {
    const C = L.clutch;
    // Engine side: crankshaft flange + flywheel with starter ring teeth.
    this.mesh(this.engineRotor, 'flywheel', rod(0.55, C.flywheelX - 0.7, C.flywheelX - 0.11), steel(0x4f545b, 0.4));
    const fly = new GearView({ teeth: 110, module: (2 * C.flywheelR) / 112 }, { faceWidth: 0.22, helixAngle: 0, hand: 1, shaftRadius: L.shaftR.input + 0.04, finish: 'dark' });
    fly.group.position.z = C.flywheelX;
    this.engineRotor.add(fly.group);
    this.tagGear('flywheel', fly);
    this.mesh(this.engineRotor, 'flywheel', new THREE.BoxGeometry(0.5, 0.08, 0.02).translate(1.1, 0, C.flywheelX - 0.12), paint(ENGINE_PAINT));

    // Pressure plate (turns with the engine) with diaphragm spring fingers.
    this.pressurePlate.position.z = C.plateX;
    this.engineRotor.add(this.pressurePlate);
    this.mesh(this.pressurePlate, 'pressure-plate', tube(0.62, 1.32, -0.04, 0.04), steel(0x9aa1a9, 0.35));
    this.mesh(this.pressurePlate, 'pressure-plate', tube(1.32, 1.42, -0.04, 0.32), steel(0x5c6168, 0.45));
    for (let i = 0; i < 14; i++) {
      const finger = new THREE.BoxGeometry(0.62, 0.12, 0.025).translate(0.72, 0, 0.12).rotateZ((i / 14) * Math.PI * 2);
      this.mesh(this.pressurePlate, 'pressure-plate', finger, steel(0x7f868e, 0.35));
    }

    // Clutch disc (splined to the input shaft) with friction facings and damper springs.
    this.clutchDisc.position.z = C.discX;
    this.inputRotor.add(this.clutchDisc);
    this.mesh(this.clutchDisc, 'clutch-disc', tube(0.7, L.clutch.discR, -0.04, 0.04), new THREE.MeshStandardMaterial({ color: 0x6b4c36, roughness: 0.95, side: THREE.DoubleSide }));
    this.mesh(this.clutchDisc, 'clutch-disc', tube(L.shaftR.input, 0.7, -0.02, 0.02), steel(0x9aa1a9, 0.35));
    this.mesh(this.clutchDisc, 'clutch-disc', tube(L.shaftR.input, 0.42, -0.02, 0.18), steel(0x9aa1a9, 0.35));
    for (let i = 0; i < 6; i++) {
      const spring = new THREE.CylinderGeometry(0.06, 0.06, 0.24, 10).translate(0.55, 0, 0).rotateZ((i / 6) * Math.PI * 2);
      this.mesh(this.clutchDisc, 'clutch-disc', spring, steel(0x3f444a, 0.4));
    }

    // Release (throw-out) bearing: does not turn with the shaft; slides.
    this.releaseBearing.position.z = C.releaseX;
    inF.add(this.releaseBearing);
    this.mesh(this.releaseBearing, 'release-bearing', tube(L.shaftR.input + 0.08, 0.66, -0.12, 0.12), steel(0x5a6067, 0.35));
  }

  private buildHousing() {
    this.root.add(this.housing);
    // Cut-away: the front (z > 0) and the top are removed so the inside shows.
    const alu = (planes: THREE.Plane[]) =>
      new THREE.MeshStandardMaterial({
        color: 0x5d636a,
        metalness: 0.3,
        roughness: 0.72,
        side: THREE.DoubleSide,
        clippingPlanes: planes,
        shadowSide: THREE.DoubleSide,
      });
    const cutFront = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0.05);
    const topCut = new THREE.Plane(new THREE.Vector3(0, -1, 0), L.input.y + 0.35);
    const yTop = L.input.y + 2.25, yBot = L.output.y - 2.8;
    const zBack = -2.9;
    const box = new RoundedBoxGeometry(L.rightWall - L.leftWall, yTop - yBot, 2 * -zBack, 4, 0.5);
    box.translate((L.leftWall + L.rightWall) / 2, (yTop + yBot) / 2, 0);
    this.mesh(this.housing, 'housing', box, alu([cutFront, topCut])).userData.clip = true;

    // Bellhousing around the clutch.
    const bell = new THREE.CylinderGeometry(1.75, 2.15, L.leftWall - (L.clutch.flywheelX - 0.45), 64, 1, true)
      .rotateZ(-Math.PI / 2)
      .translate((L.leftWall + L.clutch.flywheelX - 0.45) / 2, L.input.y, L.input.z);
    this.mesh(this.housing, 'housing', bell, alu([cutFront, topCut])).userData.clip = true;

    // Differential housing.
    const D = L.diff;
    const x0 = L.finalDrive.x - 0.75, x1 = L.diffCase.x + 1.0;
    const diffHousing = new THREE.CylinderGeometry(4.45, 4.45, x1 - x0, 72, 1, false).rotateZ(-Math.PI / 2).translate((x0 + x1) / 2, D.y, D.z);
    const diffCut = new THREE.Plane(new THREE.Vector3(0, -1, 0), D.y + 0.4);
    this.mesh(this.housing, 'housing', diffHousing, alu([cutFront, diffCut])).userData.clip = true;
    for (const m of this.parts.get('housing')!) m.castShadow = false;
  }

  private buildLabels() {
    const add = (text: string, pos: THREE.Vector3, partId: string, cls = '') => {
      const el = document.createElement('div');
      el.className = `part-label ${cls}`;
      el.textContent = text;
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onLabelClick?.(partId);
      });
      const obj = new CSS2DObject(el);
      obj.position.copy(pos);
      this.root.add(obj);
      this.labelObjects.push(obj);
      return el;
    };
    const names = ['1st', '2nd', '3rd', '4th', '5th', '6th'];
    for (const p of L.pairs) {
      const id = `g${p.gear}-${p.loose === 'input' ? 'drive' : 'driven'}`;
      const el = add(names[p.gear - 1], new THREE.Vector3(p.x, L.input.y + 0.2, 2.3), id, 'gear');
      this.gearLabels.push({ el, gear: p.gear });
    }
    const R = L.reverse;
    this.gearLabels.push({ el: add('R', new THREE.Vector3(R.x, L.idler.y - 0.2, L.idler.z + 1.4), 'rev-idler', 'gear'), gear: 'R' });
    for (const s of L.syncs) add(`${s.id} synchro`, new THREE.Vector3(s.x, s.rail.y + 0.45, s.rail.z), `sync-${s.id}`);
    add('Clutch', new THREE.Vector3(L.clutch.discX, L.input.y + 1.9, 0.3), 'clutch-disc');
    add('Final drive', new THREE.Vector3(L.finalDrive.x, L.output.y - 1.5, 1.2), 'fd-pinion');
    add('Differential', new THREE.Vector3(L.diffCase.x + 0.6, L.diff.y - 1.6, L.diff.z + 2.2), 'diff-case');
    add('Input shaft', new THREE.Vector3(L.rightWall + 0.9, L.input.y + 0.55, 0), 'input-shaft');
    add('Output shaft', new THREE.Vector3(L.rightWall + 0.9, L.output.y - 0.6, 0), 'output-shaft');
    add('To left wheel', new THREE.Vector3(L.leftWall - 3.2, L.diff.y - 0.75, L.diff.z), 'axle-left');
    add('To right wheel', new THREE.Vector3(L.rightWall + 1.6, L.diff.y - 0.75, L.diff.z), 'axle-right');
  }

  // ======================================================================
  // Runtime
  // ======================================================================

  update(sim: TransaxleSim) {
    const A = sim.angles;
    this.inputRotor.rotation.z = A.input;
    this.outputRotor.rotation.z = A.output;
    this.engineRotor.rotation.z = A.engine;
    for (const l of this.loose) {
      const a = pairAngles(l.pair, A.input, A.output);
      l.view.setAngle(a[l.on]);
    }
    for (const m of this.syncMovers) {
      const z = m.x + sim.sleeves[m.id] * m.travel;
      m.sleeve.position.z = z;
      m.fork.position.z = z;
    }
    const R = L.reverse;
    this.idlerMover.position.z = R.idlerOutX + (R.x - R.idlerOutX) * sim.reverseSlide;
    this.idlerView.setAngle(A.idlerFree);

    this.carrier.rotation.z = ringAngle(A.output);
    this.sideRotors[0].rotation.z = A.wheelRelLeft;
    this.sideRotors[1].rotation.z = -A.wheelRelRight; // this holder is flipped
    const spin = ((A.wheelRelRight - A.wheelRelLeft) / 2) * (16 / 10);
    this.spiderRotors[0].rotation.z = spin;
    this.spiderRotors[1].rotation.z = spin;

    // Clutch: the release bearing pushes the diaphragm fingers, the pressure
    // plate backs off and the disc is no longer clamped.
    const open = 1 - sim.clutch;
    this.releaseBearing.position.z = L.clutch.releaseX - 0.16 * open;
    this.pressurePlate.position.z = L.clutch.plateX + 0.07 * open;
    this.clutchDisc.position.z = L.clutch.discX + 0.03 * open;

    for (const g of this.gearLabels) {
      g.el.classList.toggle('on', sim.engaged === g.gear);
      g.el.classList.toggle('target', sim.shifting && sim.selected === g.gear);
    }
  }

  setHousingVisible(v: boolean) {
    this.housing.visible = v;
  }

  setLabelsVisible(v: boolean) {
    for (const o of this.labelObjects) o.visible = v;
  }

  /** Part id of a picked mesh. */
  partOf(mesh: THREE.Object3D): string | undefined {
    return mesh.userData.part;
  }

  centreOf(id: string): THREE.Vector3 {
    const box = new THREE.Box3();
    for (const m of this.parts.get(id) ?? []) box.expandByObject(m);
    return box.getCenter(new THREE.Vector3());
  }

  /** Part under the pointer (light tint), or null. */
  setHover(id: string | null) {
    if (id === this.hoverId) return;
    const prev = this.hoverId;
    this.hoverId = id;
    this.refreshTint(prev);
    this.refreshTint(id);
  }

  /** Part shown in the info panel (strong tint), or null. */
  setSelected(id: string | null) {
    if (id === this.selectedId) return;
    const prev = this.selectedId;
    this.selectedId = id;
    this.refreshTint(prev);
    this.refreshTint(id);
  }

  private refreshTint(id: string | null) {
    if (id) this.tint(id, id === this.selectedId ? 'select' : id === this.hoverId ? 'hover' : null);
  }

  private tint(id: string, kind: Highlight | null) {
    for (const m of this.parts.get(id) ?? []) {
      const mat = m.material as THREE.MeshStandardMaterial;
      if (!mat.userData.base) mat.userData.base = { e: mat.emissive.getHex(), i: mat.emissiveIntensity };
      const base = mat.userData.base as { e: number; i: number };
      if (kind === null) {
        mat.emissive.setHex(base.e);
        mat.emissiveIntensity = base.i;
      } else {
        mat.emissive.setHex(0x2f7bff);
        mat.emissiveIntensity = kind === 'select' ? 0.6 : 0.3;
      }
    }
  }
}
