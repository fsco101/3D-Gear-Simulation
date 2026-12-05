/** Side panel (bottom sheet on phones) describing the selected part. */
import type { TransaxleSim } from '../gears/transaxleSim';
import { partInfo, type PartInfo } from './partsInfo';

export class InfoPanel {
  onClose?: () => void;
  private info: PartInfo | null = null;
  private readonly el: HTMLElement;
  private readonly detailsEl: HTMLElement;
  private lastDetails = '';

  constructor(parent: HTMLElement) {
    this.el = document.createElement('aside');
    this.el.className = 'info';
    this.el.hidden = true;
    this.el.setAttribute('aria-live', 'polite');
    parent.appendChild(this.el);
    this.detailsEl = document.createElement('dl');
  }

  get openId() {
    return this.el.hidden ? null : this.el.dataset.part ?? null;
  }

  show(id: string, sim: TransaxleSim) {
    const info = partInfo(id);
    if (!info) return;
    this.info = info;
    this.el.dataset.part = id;
    this.el.innerHTML = `
      <button class="close" aria-label="Close">×</button>
      <p class="kind"></p>
      <h2></h2>
      <h3>What it does</h3><p class="role"></p>
      <h3>How it works</h3><p class="how"></p>
      <h3>Right now</h3>`;
    this.el.querySelector('.kind')!.textContent = info.kind;
    this.el.querySelector('h2')!.textContent = info.name;
    this.el.querySelector('.role')!.textContent = info.role;
    this.el.querySelector('.how')!.textContent = info.how;
    this.el.appendChild(this.detailsEl);
    this.el.querySelector('.close')!.addEventListener('click', () => {
      this.hide();
      this.onClose?.();
    });
    this.lastDetails = '';
    this.refresh(sim);
    this.el.hidden = false;
  }

  hide() {
    this.el.hidden = true;
    this.info = null;
  }

  /** Update the live readings (cheap; only touches the DOM when they change). */
  refresh(sim: TransaxleSim) {
    if (!this.info) return;
    const rows = this.info.details(sim);
    const key = JSON.stringify(rows);
    if (key === this.lastDetails) return;
    this.lastDetails = key;
    this.detailsEl.replaceChildren(
      ...rows.flatMap(([k, v]) => {
        const dt = document.createElement('dt');
        dt.textContent = k;
        const dd = document.createElement('dd');
        dd.textContent = v;
        return [dt, dd];
      }),
    );
  }
}
