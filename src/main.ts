import GUI from 'lil-gui';
import * as THREE from 'three';
import { SmoothValue } from './gears/motion';
import { type Gear, FINAL_DRIVE_RATIO, IDLE_RPM, REDLINE_RPM, gearLabel } from './gears/transaxle';
import { PHASE_TEXT, TransaxleSim } from './gears/transaxleSim';
import { Stage } from './render/stage';
import { TransaxleView } from './render/transaxleView';
import { InfoPanel } from './ui/infoPanel';
import { overall } from './ui/partsInfo';
import { Shifter } from './ui/shifter';

/**
 * Real engine speeds would strobe on a 60 Hz screen, so rotation plays in
 * slow motion; shifting and all readouts run in real time and real rpm.
 */
const SLOW_MOTION: Record<string, number> = { '1/20': 1 / 20, '1/50': 1 / 50, '1/100': 1 / 100, '1/200': 1 / 200, '1/500': 1 / 500 };
const slowLabel = (v: number) => Object.keys(SLOW_MOTION).find((k) => SLOW_MOTION[k] === v) ?? '';

// ---------- state ----------
const url = new URLSearchParams(location.search);
const parseGear = (s: string | null): Gear | null => {
  if (!s) return null;
  const u = s.toUpperCase();
  if (u === 'R' || u === 'N') return u;
  const n = Number(s);
  return n >= 1 && n <= 6 ? (n as Gear) : null;
};
const params = {
  engineRpm: Math.min(REDLINE_RPM, Math.max(IDLE_RPM, Number(url.get('rpm')) || 2000)),
  slowMotion: SLOW_MOTION['1/100'],
  cornering: 0,
  housing: true,
  labels: true,
  paused: false,
};
const sim = new TransaxleSim(parseGear(url.get('gear')) ?? 1, params.engineRpm);
const playback = new SmoothValue(params.slowMotion, 0.4);

// ---------- scene ----------
const stage = new Stage(document.getElementById('app')!);
const view = new TransaxleView();
stage.scene.add(view.root);
stage.frame(view.bounds);
view.update(sim);

// ---------- UI ----------
const hud = document.getElementById('hud')!;
const info = new InfoPanel(document.body);
const shifter = new Shifter(document.getElementById('shifter-slot')!, sim.selected);
shifter.onShift = (g) => sim.shift(g);

function selectPart(id: string | null) {
  view.setSelected(id);
  if (id) info.show(id, sim);
  else info.hide();
}
info.onClose = () => view.setSelected(null);
view.onLabelClick = (id) => selectPart(id);

const gui = new GUI({ title: 'Controls' });
gui
  .add(params, 'engineRpm', IDLE_RPM, REDLINE_RPM, 50)
  .name('Throttle (rpm)')
  .onChange((v: number) => (sim.targetRpm = v));
gui
  .add(params, 'slowMotion', SLOW_MOTION)
  .name('Slow motion')
  .onChange(() => !params.paused && (playback.target = params.slowMotion));
gui
  .add(params, 'cornering', -1, 1, 0.05)
  .name('Cornering')
  .onChange((v: number) => (sim.cornering = v));
gui.add(params, 'housing').name('Housing').onChange((v: boolean) => view.setHousingVisible(v));
gui.add(params, 'labels').name('Labels').onChange((v: boolean) => view.setLabelsVisible(v));
const actions = { togglePause, resetView: () => stage.resetView() };
const pauseBtn = gui.add(actions, 'togglePause').name('⏸ Pause');
gui.add(actions, 'resetView').name('Reset view');
if (window.innerWidth < 700) gui.close();

function togglePause() {
  params.paused = !params.paused;
  playback.target = params.paused ? 0 : params.slowMotion;
  pauseBtn.name(params.paused ? '▶ Play' : '⏸ Pause');
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  const k = e.key.toUpperCase();
  if (k >= '1' && k <= '6') shifter.select(Number(k) as Gear);
  else if (k === 'R') shifter.select('R');
  else if (k === 'N' || k === '0') shifter.select('N');
  else if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (k === 'ESCAPE') selectPart(null);
  else return;
});

// ---------- picking: hover tint + click for info ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const canvas = stage.renderer.domElement;
let down: { x: number; y: number } | null = null;
let hoverQueued: PointerEvent | null = null;

function visible(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

function pick(e: MouseEvent): string | null {
  const r = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, stage.camera);
  const hits = raycaster.intersectObjects(view.pickables, false).filter((h) => {
    if (!visible(h.object)) return false;
    // Ignore the cut-away parts of the housing.
    const planes = ((h.object as THREE.Mesh).material as THREE.Material).clippingPlanes;
    return !planes || planes.every((p) => p.distanceToPoint(h.point) >= 0);
  });
  if (!hits.length) return null;
  // Prefer what is inside a see-through part (the differential case).
  const first = hits[0];
  if (first.object.userData.seeThrough) {
    const inside = hits.find((h) => !h.object.userData.seeThrough && h.distance - first.distance < 2);
    if (inside) return view.partOf(inside.object) ?? null;
  }
  return view.partOf(first.object) ?? null;
}

canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
canvas.addEventListener('pointerup', (e) => {
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) selectPart(pick(e));
  down = null;
});
canvas.addEventListener('dblclick', (e) => {
  const id = pick(e);
  if (id) stage.focus(view.centreOf(id), 9);
});
canvas.addEventListener('pointermove', (e) => (hoverQueued = e));
canvas.addEventListener('pointerleave', () => {
  hoverQueued = null;
  view.setHover(null);
  canvas.style.cursor = '';
});

// ---------- readout ----------
const fmt = (n: number, d = 0) => Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
let lastHud = '';
function updateHud() {
  const o = overall(sim);
  const rpmFrac = Math.min(1, sim.engineRpm / 7500);
  const phase = sim.shifting ? (sim.phase === 'brake' ? sim.brakeReason : PHASE_TEXT[sim.phase]) : '';
  const html = `
    <div class="gear-big">${sim.engaged === 'N' ? 'N' : sim.engaged}</div>
    <div class="hud-main">
      <div class="gear-name">${gearLabel(sim.engaged)}${sim.shifting && sim.selected !== sim.engaged ? ` → ${gearLabel(sim.selected)}` : ''}</div>
      <div class="tach"><div style="width:${(rpmFrac * 100).toFixed(1)}%"></div><span class="red" style="left:${((REDLINE_RPM / 7500) * 100).toFixed(1)}%"></span></div>
      <dl>
        <dt>Engine</dt><dd><b>${fmt(sim.engineRpm)}</b> rpm</dd>
        <dt>Road speed</dt><dd><b>${fmt(sim.speedKmh)}</b> km/h${sim.speedKmh < -0.5 ? ' (reversing)' : ''}</dd>
        <dt>Input shaft</dt><dd>${fmt(sim.inputRpm)} rpm</dd>
        <dt>Output shaft</dt><dd>${fmt(sim.outputRpm)} rpm</dd>
        <dt>Wheels</dt><dd>${fmt((sim.wheelRpm.left + sim.wheelRpm.right) / 2)} rpm</dd>
        <dt>Gear ratio</dt><dd>${o.ratio ? `${o.ratio.toFixed(2)} : 1` : '—'}</dd>
        <dt>× Final drive</dt><dd>${FINAL_DRIVE_RATIO.toFixed(2)} : 1</dd>
        <dt>Overall</dt><dd><b>${o.overallRatio ? `${o.overallRatio.toFixed(2)} : 1` : '—'}</b></dd>
        <dt>Wheel torque</dt><dd>${o.overallRatio ? `${o.overallRatio.toFixed(1)} × engine <small>(ideal)</small>` : 'none (neutral)'}</dd>
      </dl>
      <p class="phase">${phase || (params.paused ? '⏸ Paused' : `▶ Rotation shown at ${slowLabel(params.slowMotion)} speed`)}</p>
    </div>`;
  if (html !== lastHud) {
    hud.innerHTML = html;
    lastHud = html;
  }
}

// ---------- loop ----------
let last = performance.now();
let uiTimer = 0;
stage.renderer.setAnimationLoop((now: number) => {
  const dt = Math.min(Math.max((now - last) / 1000, 0), 0.1);
  last = now;
  sim.update(dt, playback.update(dt));
  view.update(sim);
  shifter.tick(dt, sim.engaged, sim.selected, sim.clutch);
  if (hoverQueued) {
    const id = pick(hoverQueued);
    hoverQueued = null;
    view.setHover(id);
    canvas.style.cursor = id ? 'pointer' : '';
  }
  uiTimer += dt;
  if (uiTimer > 0.1) {
    uiTimer = 0;
    updateHud();
    info.refresh(sim);
  }
  stage.render(dt);
});
updateHud();
// Optional: open a part's info from the URL, e.g. ?part=sync-1-2
const urlPart = url.get('part');
if (urlPart) selectPart(urlPart);
