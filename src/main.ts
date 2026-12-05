import GUI from 'lil-gui';
import {
  CAR_FACE_WIDTH_MODULES,
  CAR_GEARBOX_MODULE_MM,
  CAR_HELIX_ANGLE,
  GEARBOX_TEETH_MAX,
  GEARBOX_TEETH_MIN,
  SIX_SPEED_MANUAL,
} from './gears/carGearbox';
import { type GearSpec, minPartnerTeeth, overlapRatio, profileShiftOf, tipRadius } from './gears/gearMath';
import { GearPair } from './gears/gearPair';
import { SmoothValue } from './gears/motion';
import { GearView } from './render/gearView';
import { Stage } from './render/stage';

/** Tooth size shared by both gears (scene units). Same module ⇒ they mesh. */
const MODULE = 0.1;
/** Scene units → millimetres, so the readout uses a real gearbox module (2.5 mm). */
const MM_PER_UNIT = CAR_GEARBOX_MODULE_MM / MODULE;
const FACE_WIDTH = CAR_FACE_WIDTH_MODULES * MODULE;
/**
 * Gearbox-like range. Gears under 17 teeth get automatic profile shift, which
 * requires driver + driven ≥ 34 teeth (enforced below; verified in tests).
 */
const TEETH_MIN = GEARBOX_TEETH_MIN;
const TEETH_MAX = GEARBOX_TEETH_MAX;
const RPM_MAX = 7000;
const CUSTOM = 'Custom';
const DRIVER_PAINT = 0xffc23d;
const DRIVEN_PAINT = 0x35d6a0;

/**
 * Real engine speeds turn gears far faster than a 60 Hz screen can show
 * (they would strobe), so the animation plays in slow motion; the readout
 * always shows the real speeds.
 */
const SLOW_MOTION: Record<string, number> = {
  '1/20': 1 / 20,
  '1/50': 1 / 50,
  '1/100': 1 / 100,
  '1/200': 1 / 200,
  '1/500': 1 / 500,
};
const slowMotionLabel = (v: number) => Object.keys(SLOW_MOTION).find((k) => SLOW_MOTION[k] === v) ?? '';

const params = {
  engineRpm: 2000,
  slowMotion: SLOW_MOTION['1/100'],
  gear: SIX_SPEED_MANUAL[0].name,
  driverTeeth: SIX_SPEED_MANUAL[0].input,
  drivenTeeth: SIX_SPEED_MANUAL[0].output,
  helical: true,
  paused: false,
};

// Optional URL overrides, e.g. ?gear=3&rpm=4000 or ?driver=13&driven=47
const url = new URLSearchParams(location.search);
const clampInt = (v: string | null, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v));
  return v !== null && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const urlGear = SIX_SPEED_MANUAL[clampInt(url.get('gear'), 1, SIX_SPEED_MANUAL.length, 1) - 1];
params.driverTeeth = clampInt(url.get('driver'), TEETH_MIN, TEETH_MAX, urlGear.input);
params.drivenTeeth = clampInt(url.get('driven'), TEETH_MIN, TEETH_MAX, urlGear.output);
params.drivenTeeth = Math.max(params.drivenTeeth, minPartnerTeeth(params.driverTeeth));
params.driverTeeth = Math.max(params.driverTeeth, minPartnerTeeth(params.drivenTeeth));
params.engineRpm = clampInt(url.get('rpm'), 0, RPM_MAX, params.engineRpm);
if (url.get('spur') !== null) params.helical = false;

/** Name of the preset matching the current tooth counts, or "Custom". */
const matchingGear = () =>
  SIX_SPEED_MANUAL.find((g) => g.input === params.driverTeeth && g.output === params.drivenTeeth)?.name ?? CUSTOM;
params.gear = matchingGear();

const spec = (teeth: number): GearSpec => ({ teeth, module: MODULE });
const pair = new GearPair(spec(params.driverTeeth), spec(params.drivenTeeth), params.engineRpm);
/** Effective playback speed: slow-motion factor × (paused ? 0 : 1), eased. */
const playback = new SmoothValue(params.slowMotion, 0.4);

const stage = new Stage(document.getElementById('app')!);
let driverView: GearView | null = null;
let drivenView: GearView | null = null;

/** (Re)create both gears on their shafts at the correct centre distance. */
function rebuild() {
  pair.setTeeth(params.driverTeeth, params.drivenTeeth);
  driverView?.dispose();
  drivenView?.dispose();

  const hubHalf = (FACE_WIDTH * 1.15) / 2;
  const plateZ = -hubHalf - 0.5; // front face of the housing wall
  const common = {
    faceWidth: FACE_WIDTH,
    helixAngle: params.helical ? CAR_HELIX_ANGLE : 0,
    shaftBackZ: plateZ - 0.15,
  };
  // Opposite helix hands, as required for parallel-shaft helical gears.
  driverView = new GearView(pair.driver, { ...common, hand: 1, markerColor: DRIVER_PAINT });
  drivenView = new GearView(pair.driven, { ...common, hand: -1, markerColor: DRIVEN_PAINT });

  // Shafts sit symmetric about x = 0. All presets share one centre distance,
  // so shifting gears swaps the gears while the shafts stay put.
  const { driverX, drivenX } = pair.shaftPositions();
  driverView.group.position.x = driverX;
  drivenView.group.position.x = drivenX;
  stage.scene.add(driverView.group, drivenView.group);
  applyAngles();

  const ra1 = tipRadius(pair.driver);
  const ra2 = tipRadius(pair.driven);
  stage.layout(Math.max(ra1 - driverX, drivenX + ra2), Math.max(ra1, ra2), plateZ, 0.3);
  stage.setShafts(
    [
      { x: driverX, radius: driverView.dims.shaftRadius },
      { x: drivenX, radius: drivenView.dims.shaftRadius },
    ],
    plateZ,
  );
  updateReadout(true);
}

function applyAngles() {
  driverView?.setAngle(pair.driverAngle);
  drivenView?.setAngle(pair.drivenAngle);
}

// ---------- readout ----------
const readout = document.getElementById('readout')!;
const fmt = (n: number, d = 2) => n.toFixed(d);
const rpmText = (n: number) => Math.round(Math.abs(n)).toLocaleString('en-US');
const dir = (rpm: number) => (Math.abs(rpm) < 0.5 ? 'stopped' : rpm > 0 ? '⟲ CCW' : '⟳ CW');
let lastHtml = '';
let lastReadoutTime = 0;

function updateReadout(force = false) {
  const now = performance.now();
  if (!force && now - lastReadoutTime < 100) return; // ~10 Hz is plenty for text
  lastReadoutTime = now;

  const s = pair.stats();
  const kind =
    Math.abs(s.ratio - 1) < 1e-9
      ? 'direct (1 : 1)'
      : s.ratio > 1
        ? 'reduction — like a low gear: less speed, more torque'
        : 'overdrive — like a top gear: more speed, less torque';
  const x1 = profileShiftOf(pair.driver), x2 = profileShiftOf(pair.driven);
  const sgn = (x: number) => (x > 0 ? '+' : '−') + fmt(Math.abs(x));
  const shift = x1 === 0 && x2 === 0 ? '' : ` · profile shift ${sgn(x1)} / ${sgn(x2)}`;
  const helix = params.helical
    ? `helical ${Math.round((CAR_HELIX_ANGLE * 180) / Math.PI)}° (opposite hands)`
    : 'straight-cut (spur)';
  const eBeta = params.helical ? overlapRatio(FACE_WIDTH, CAR_HELIX_ANGLE, MODULE) : 0;
  const contact = params.helical
    ? `contact ratio ${fmt(s.contactRatio)} + ${fmt(eBeta)} = ${fmt(s.contactRatio + eBeta)}`
    : `contact ratio ${fmt(s.contactRatio)}`;

  const html = `
    <h1>${params.gear === CUSTOM ? 'Custom gear pair' : `${params.gear} gear`} <small>· typical 6-speed manual</small></h1>
    <dl>
      <dt><span class="sw driver"></span>Input</dt>
      <dd>${pair.driver.teeth} teeth · <b>${rpmText(s.inputRpm)}</b> rpm ${dir(s.inputRpm)}</dd>
      <dt><span class="sw driven"></span>Output</dt>
      <dd>${pair.driven.teeth} teeth · <b>${rpmText(s.outputRpm)}</b> rpm ${dir(s.outputRpm)}</dd>
      <dt>Gear ratio</dt>
      <dd><b>${fmt(s.ratio)} : 1</b> <small>(${pair.driven.teeth} ÷ ${pair.driver.teeth})</small></dd>
      <dt>Output RPM</dt>
      <dd><b>${rpmText(s.outputRpm)}</b> <small>= ${rpmText(s.inputRpm)} × ${pair.driver.teeth}/${pair.driven.teeth}</small></dd>
      <dt>Output torque</dt>
      <dd><b>${fmt(s.torqueMultiplier)} ×</b> input <small>(ideal, no friction)</small></dd>
    </dl>
    <p class="kind">${kind}</p>
    <p class="anim">${params.paused ? '⏸ paused' : `▶ shown at ${slowMotionLabel(params.slowMotion)} speed`}</p>
    <p class="meta">${helix} · module ${CAR_GEARBOX_MODULE_MM} mm · centre distance ${fmt(
      s.centerDistance * MM_PER_UNIT,
      1,
    )} mm · ${contact}${shift}</p>`;
  if (html !== lastHtml) {
    readout.innerHTML = html;
    lastHtml = html;
  }
}

// ---------- controls ----------
const gui = new GUI({ title: 'Controls' });
gui
  .add(params, 'engineRpm', 0, RPM_MAX, 50)
  .name('Engine RPM')
  .onChange((v: number) => (pair.targetRpm = v)); // eases like a flywheel
gui
  .add(params, 'slowMotion', SLOW_MOTION)
  .name('Slow motion')
  .onChange(() => {
    if (!params.paused) playback.target = params.slowMotion;
    updateReadout(true);
  });
const gearCtrl = gui
  .add(params, 'gear', [...SIX_SPEED_MANUAL.map((g) => g.name), CUSTOM])
  .name('Car gear')
  .onChange((name: string) => {
    const g = SIX_SPEED_MANUAL.find((x) => x.name === name);
    if (!g) return; // "Custom": keep current tooth counts
    params.driverTeeth = g.input;
    params.drivenTeeth = g.output;
    driverCtrl.updateDisplay();
    drivenCtrl.updateDisplay();
    rebuild();
  });

/** Tooth slider changed: keep the pair valid (z1 + z2 ≥ 34 for shifted pinions). */
function onTeethChange(changed: 'driverTeeth' | 'drivenTeeth') {
  const other = changed === 'driverTeeth' ? 'drivenTeeth' : 'driverTeeth';
  const min = minPartnerTeeth(params[changed]);
  if (params[other] < min) {
    params[other] = min;
    (other === 'driverTeeth' ? driverCtrl : drivenCtrl).updateDisplay();
  }
  params.gear = matchingGear();
  gearCtrl.updateDisplay();
  rebuild();
}
const driverCtrl = gui
  .add(params, 'driverTeeth', TEETH_MIN, TEETH_MAX, 1)
  .name('Input teeth')
  .onChange(() => onTeethChange('driverTeeth'));
const drivenCtrl = gui
  .add(params, 'drivenTeeth', TEETH_MIN, TEETH_MAX, 1)
  .name('Output teeth')
  .onChange(() => onTeethChange('drivenTeeth'));
gui.add(params, 'helical').name('Helical teeth').onChange(rebuild);
const actions = { togglePause, resetView: () => stage.resetView() };
const pauseBtn = gui.add(actions, 'togglePause').name('⏸ Pause');
gui.add(actions, 'resetView').name('Reset view');

/** Pause/play ease the motion out and in instead of stopping dead. */
function togglePause() {
  params.paused = !params.paused;
  playback.target = params.paused ? 0 : params.slowMotion;
  pauseBtn.name(params.paused ? '▶ Play' : '⏸ Pause');
  updateReadout(true);
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) {
    e.preventDefault();
    togglePause();
  }
});
if (window.innerWidth < 640) gui.close();

// ---------- loop ----------
let last = performance.now();
stage.renderer.setAnimationLoop((now: number) => {
  // Frame delta time, clamped so a backgrounded tab doesn't cause a jump.
  const dt = Math.min(Math.max((now - last) / 1000, 0), 0.1);
  last = now;
  pair.update(dt, playback.update(dt));
  applyAngles();
  stage.render(dt);
  updateReadout();
});

rebuild();
