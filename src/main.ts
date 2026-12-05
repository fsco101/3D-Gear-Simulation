import GUI from 'lil-gui';
import {
  CAR_GEARBOX_MODULE_MM,
  GEARBOX_TEETH_MAX,
  GEARBOX_TEETH_MIN,
  SIX_SPEED_MANUAL,
} from './gears/carGearbox';
import { type GearSpec, minPartnerTeeth, profileShiftOf, tipRadius } from './gears/gearMath';
import { GearPair } from './gears/gearPair';
import { GearView } from './render/gearView';
import { Stage } from './render/stage';

/** Tooth size shared by both gears (scene units). Same module ⇒ they mesh. */
const MODULE = 0.1;
/** Scene units → millimetres, so the readout uses a real gearbox module (2.5 mm). */
const MM_PER_UNIT = CAR_GEARBOX_MODULE_MM / MODULE;
const FACE_WIDTH = 6 * MODULE;
/**
 * Gearbox-like range. Gears under 17 teeth get automatic profile shift, which
 * requires driver + driven ≥ 34 teeth (enforced below; verified in tests).
 */
const TEETH_MIN = GEARBOX_TEETH_MIN;
const TEETH_MAX = GEARBOX_TEETH_MAX;
const CUSTOM = 'Custom';

const params = {
  driverRpm: 30,
  gear: SIX_SPEED_MANUAL[0].name, // start in 1st gear
  driverTeeth: SIX_SPEED_MANUAL[0].input,
  drivenTeeth: SIX_SPEED_MANUAL[0].output,
  paused: false,
};

// Optional URL overrides, e.g. ?driver=18&driven=80&rpm=60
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
params.driverRpm = clampInt(url.get('rpm'), 0, 120, params.driverRpm);

/** Name of the preset matching the current tooth counts, or "Custom". */
const matchingGear = () =>
  SIX_SPEED_MANUAL.find((g) => g.input === params.driverTeeth && g.output === params.drivenTeeth)?.name ?? CUSTOM;
params.gear = matchingGear();

const spec = (teeth: number): GearSpec => ({ teeth, module: MODULE });
const pair = new GearPair(spec(params.driverTeeth), spec(params.drivenTeeth), params.driverRpm);

const stage = new Stage(document.getElementById('app')!);
let driverView: GearView | null = null;
let drivenView: GearView | null = null;

/** (Re)create both gears and place them at the correct centre distance. */
function rebuild() {
  pair.setTeeth(params.driverTeeth, params.drivenTeeth);
  driverView?.dispose();
  drivenView?.dispose();

  const common = {
    faceWidth: FACE_WIDTH,
    shaftRadius: 1.5 * MODULE,
    shaftLength: FACE_WIDTH * 3.2,
  };
  driverView = new GearView(pair.driver, { ...common, color: 0x3d7bd9, markerColor: 0xffc23d });
  drivenView = new GearView(pair.driven, { ...common, color: 0xd9673d, markerColor: 0x4dffb8 });

  // Driver at x = 0 and driven at x = a (the math layer's frame), then centre
  // the pair's overall extent on the origin.
  const a = pair.centerDistance;
  const ra1 = tipRadius(pair.driver);
  const ra2 = tipRadius(pair.driven);
  const offset = -(a + ra2 - ra1) / 2;
  driverView.group.position.x = offset;
  drivenView.group.position.x = offset + a;
  stage.scene.add(driverView.group, drivenView.group);

  stage.layout((ra1 + a + ra2) / 2, Math.max(ra1, ra2), -FACE_WIDTH * 0.9, 0.3);
  updateReadout();
}

// ---------- readout ----------
const readout = document.getElementById('readout')!;
const fmt = (n: number, d = 2) => n.toFixed(d);
const dir = (rpm: number) => (rpm === 0 ? 'stopped' : rpm > 0 ? '⟲ CCW' : '⟳ CW');

function updateReadout() {
  const s = pair.stats();
  const kind =
    Math.abs(s.ratio - 1) < 1e-9
      ? 'direct (1 : 1)'
      : s.ratio > 1
        ? 'reduction — like a low gear: less speed, more torque'
        : 'overdrive — like a top gear: more speed, less torque';
  readout.innerHTML = `
    <h1>${params.gear === CUSTOM ? 'Custom gear pair' : `${params.gear} gear`} <small>· typical 6-speed manual</small></h1>
    <dl>
      <dt><span class="sw driver"></span>Driver</dt>
      <dd>${pair.driver.teeth} teeth · <b>${fmt(s.inputRpm, 1)}</b> rpm ${dir(s.inputRpm)}</dd>
      <dt><span class="sw driven"></span>Driven</dt>
      <dd>${pair.driven.teeth} teeth · <b>${fmt(Math.abs(s.outputRpm), 1)}</b> rpm ${dir(s.outputRpm)}</dd>
      <dt>Gear ratio</dt>
      <dd><b>${fmt(s.ratio)} : 1</b> <small>(${pair.driven.teeth} ÷ ${pair.driver.teeth})</small></dd>
      <dt>Output RPM</dt>
      <dd><b>${fmt(Math.abs(s.outputRpm), 1)}</b> <small>= ${fmt(s.inputRpm, 1)} × ${pair.driver.teeth}/${pair.driven.teeth}</small></dd>
      <dt>Output torque</dt>
      <dd><b>${fmt(s.torqueMultiplier)} ×</b> input <small>(ideal, no friction)</small></dd>
    </dl>
    <p class="kind">${kind}</p>
    <p class="meta">module ${CAR_GEARBOX_MODULE_MM} mm · centre distance ${fmt(s.centerDistance * MM_PER_UNIT, 1)} mm · contact ratio ${fmt(s.contactRatio)}${shiftNote()}${
      params.paused ? ' · <b>paused</b>' : ''
    }</p>`;
}

function shiftNote() {
  const x1 = profileShiftOf(pair.driver), x2 = profileShiftOf(pair.driven);
  if (x1 === 0 && x2 === 0) return '';
  const sgn = (x: number) => (x > 0 ? '+' : '−') + fmt(Math.abs(x));
  return ` · profile shift ${sgn(x1)} / ${sgn(x2)} (small pinion, avoids undercut)`;
}

// ---------- controls ----------
const gui = new GUI({ title: 'Controls' });
gui
  .add(params, 'driverRpm', 0, 120, 1)
  .name('Driver RPM')
  .onChange((v: number) => {
    pair.inputRpm = v;
    updateReadout();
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
  .name('Driver teeth')
  .onChange(() => onTeethChange('driverTeeth'));
const drivenCtrl = gui
  .add(params, 'drivenTeeth', TEETH_MIN, TEETH_MAX, 1)
  .name('Driven teeth')
  .onChange(() => onTeethChange('drivenTeeth'));
const actions = { togglePause };
const pauseBtn = gui.add(actions, 'togglePause').name('⏸ Pause');

function togglePause() {
  params.paused = !params.paused;
  pauseBtn.name(params.paused ? '▶ Play' : '⏸ Pause');
  updateReadout();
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
  // Frame delta time, clamped so a backgrounded tab doesn't cause a huge jump.
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (!params.paused) pair.update(dt);
  driverView?.setAngle(pair.driverAngle);
  drivenView?.setAngle(pair.drivenAngle);
  stage.render();
});

rebuild();
