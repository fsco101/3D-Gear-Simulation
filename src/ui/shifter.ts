/**
 * H-pattern gear lever (SVG). The knob can only move along the gate, like a
 * real lever: drag it into a slot and let go to select that gear; release it
 * near the middle for neutral. Keyboard shifts animate the knob through the
 * gate (out to neutral, across, into the slot).
 *
 *   R  1  3  5
 *   |  |  |  |
 *   +--+--N--+      (neutral rests in the 3-4 plane, as in real cars)
 *      |  |  |
 *      2  4  6
 */
import type { Gear } from '../gears/transaxle';

const COLS = { R: 30, 12: 75, 34: 120, 56: 165 };
const TOP = 28;
const MID = 88;
const BOT = 148;
const SPEED = 520; // knob animation speed, px/s

type Pt = { x: number; y: number };
const SLOT: Record<string, Pt> = {
  R: { x: COLS.R, y: TOP },
  1: { x: COLS[12], y: TOP },
  2: { x: COLS[12], y: BOT },
  3: { x: COLS[34], y: TOP },
  4: { x: COLS[34], y: BOT },
  5: { x: COLS[56], y: TOP },
  6: { x: COLS[56], y: BOT },
  N: { x: COLS[34], y: MID },
};
const SEGMENTS: [Pt, Pt][] = [
  [{ x: COLS.R, y: MID }, { x: COLS[56], y: MID }],
  [{ x: COLS.R, y: TOP }, { x: COLS.R, y: MID }],
  [{ x: COLS[12], y: TOP }, { x: COLS[12], y: BOT }],
  [{ x: COLS[34], y: TOP }, { x: COLS[34], y: BOT }],
  [{ x: COLS[56], y: TOP }, { x: COLS[56], y: BOT }],
];

function nearestOnGate(p: Pt): Pt {
  let best = p, bestD = Infinity;
  for (const [a, b] of SEGMENTS) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    const q = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** Gear for a knob position, or 'N' if it is not far enough into a slot. */
function gearAt(p: Pt): Gear {
  if (Math.abs(p.y - MID) < (MID - TOP) * 0.55) return 'N';
  const col = (Object.entries(COLS) as [string, number][]).find(([, x]) => Math.abs(p.x - x) < 2)?.[0];
  if (!col) return 'N';
  if (col === 'R') return 'R';
  const [a, b] = col.split('').map(Number) as [number, number];
  return (p.y < MID ? a : b) as Gear;
}

export class Shifter {
  readonly el: HTMLElement;
  onShift?: (g: Gear) => void;
  private knob: Pt = { ...SLOT.N };
  private path: Pt[] = [];
  private dragging = false;
  private readonly svg: SVGSVGElement;
  private readonly knobEl: SVGGElement;
  private readonly stickEl: SVGLineElement;
  private readonly labels = new Map<string, SVGTextElement>();
  private readonly clutchBar: HTMLElement;

  constructor(parent: HTMLElement, initial: Gear) {
    this.el = document.createElement('div');
    this.el.className = 'shifter';
    this.el.innerHTML = `
      <svg viewBox="0 0 195 176" role="group" aria-label="Gear lever (H-pattern)">
        <defs>
          <radialGradient id="knobGrad" cx="35%" cy="30%" r="75%">
            <stop offset="0" stop-color="#5b616b"/><stop offset="1" stop-color="#15181d"/>
          </radialGradient>
        </defs>
        <g class="gate">${SEGMENTS.map(([a, b]) => `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`).join('')}</g>
        <g class="gate-labels"></g>
        <line class="stick" x1="97" y1="${MID}" x2="97" y2="${MID}"/>
        <g class="knob"><circle r="14" fill="url(#knobGrad)"/><circle r="14" class="ring"/></g>
      </svg>
      <div class="clutch"><span>Clutch</span><div class="bar"><div></div></div></div>`;
    parent.appendChild(this.el);
    this.svg = this.el.querySelector('svg')!;
    this.knobEl = this.el.querySelector('.knob')!;
    this.stickEl = this.el.querySelector('.stick')!;
    this.clutchBar = this.el.querySelector('.clutch .bar > div')!;
    const lab = this.el.querySelector('.gate-labels')!;
    for (const [g, p] of Object.entries(SLOT)) {
      if (g === 'N') continue;
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', String(p.x));
      t.setAttribute('y', String(p.y < MID ? p.y - 12 : p.y + 21));
      t.textContent = g;
      t.addEventListener('click', () => this.select(g === 'R' ? 'R' : (Number(g) as Gear)));
      lab.appendChild(t);
      this.labels.set(g, t);
    }
    this.knob = { ...SLOT[String(initial)] };
    this.draw();

    this.svg.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.path = [];
      this.svg.setPointerCapture(e.pointerId);
      this.dragTo(e);
    });
    this.svg.addEventListener('pointermove', (e) => this.dragging && this.dragTo(e));
    const end = () => {
      if (!this.dragging) return;
      this.dragging = false;
      const g = gearAt(this.knob);
      if (g === 'N') this.animateTo('N');
      else this.path = [{ ...SLOT[String(g)] }]; // settle into the slot end
      this.onShift?.(g);
    };
    this.svg.addEventListener('pointerup', end);
    this.svg.addEventListener('pointercancel', end);
  }

  /** Select a gear from outside (keyboard / label): animate and notify. */
  select(g: Gear) {
    this.animateTo(g);
    this.onShift?.(g);
  }

  /** Move the knob through the gate to a gear's slot (no notification). */
  animateTo(g: Gear) {
    const target = SLOT[String(g)];
    const k = this.knob;
    if (Math.abs(k.x - target.x) < 0.5) {
      this.path = [{ ...target }];
    } else {
      this.path = [{ x: k.x, y: MID }, { x: target.x, y: MID }, { ...target }];
    }
  }

  /** Per-frame: animate the knob and show engaged / target gear and clutch. */
  tick(dt: number, engaged: Gear, selected: Gear, clutch: number) {
    let step = SPEED * dt;
    while (step > 0 && this.path.length) {
      const t = this.path[0];
      const d = Math.hypot(t.x - this.knob.x, t.y - this.knob.y);
      if (d <= step) {
        this.knob = { ...t };
        this.path.shift();
        step -= d;
      } else {
        this.knob.x += ((t.x - this.knob.x) / d) * step;
        this.knob.y += ((t.y - this.knob.y) / d) * step;
        step = 0;
      }
    }
    for (const [g, el] of this.labels) {
      el.classList.toggle('on', String(engaged) === g);
      el.classList.toggle('target', String(selected) === g && engaged !== selected);
    }
    this.clutchBar.style.width = `${Math.round(clutch * 100)}%`;
    this.draw();
  }

  private dragTo(e: PointerEvent) {
    const r = this.svg.getBoundingClientRect();
    const vb = this.svg.viewBox.baseVal;
    const p = { x: ((e.clientX - r.left) / r.width) * vb.width, y: ((e.clientY - r.top) / r.height) * vb.height };
    this.knob = nearestOnGate(p);
    this.draw();
  }

  private draw() {
    this.knobEl.setAttribute('transform', `translate(${this.knob.x} ${this.knob.y})`);
    // The stick leans toward the knob from the pivot below the gate centre.
    this.stickEl.setAttribute('x1', String(97 + (this.knob.x - 97) * 0.35));
    this.stickEl.setAttribute('y1', String(MID + (this.knob.y - MID) * 0.35));
    this.stickEl.setAttribute('x2', String(this.knob.x));
    this.stickEl.setAttribute('y2', String(this.knob.y));
  }
}
