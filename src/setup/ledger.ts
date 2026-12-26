// The setup's ledger, from the design prototype: thin leaves on a base line, updated
// from the right end while the setup runs, then still. In a stage that has an amount a
// leaf stands for what came in (6 MB, or a package), so leaves come as fast as the work
// goes, and none comes while nothing is known. A stage without an amount adds a violet
// leaf each tenth of a second while it runs. The newest leaf rises as its share arrives,
// the two behind it stay lit while the setup runs, and a line under the leaves is drawn
// for each stage: mint for what is fetched and installed, violet for the others. A screen
// that waits for the store shows it too, as one stage without an amount.
import { currentRow, due, type RowId, type Run } from "./machine";

const LEAF_BYTES = 6e6;
/** Seconds between two leaves of a stage without an amount. */
const BEAT = 0.1;

const SLOTS = 60;
const PITCH = 7;
const BASE = 23;
const LINE = 27;
const INK = 0.62;
const LIT = 0.9;
/** Seconds the lit leaves take to settle once the setup stops. */
const SETTLE = 0.35;

type Kind = "mint" | "violet";
const KIND: Record<RowId, Kind> = {
  python: "mint",
  cpersona: "mint",
  model: "mint",
  check: "violet",
  apps: "violet",
  service: "violet",
};

/** The leaves a run has made so far, and how many of them are drawn yet. */
export class Ledger {
  /** The stages in the order they ran, each from the leaf it began at. */
  readonly stages: { row: RowId; from: number }[] = [];
  /** The leaves made, and those drawn, which follow smoothly. */
  made = 0;
  drawn = 0;
  live = false;
  private counted = 0;
  private stopped = 0;

  private get stage() {
    return this.stages[this.stages.length - 1];
  }

  /** A ledger of one stage that is under way and has no amount. Where nothing moves,
   * `leaves` are in it from the start. */
  static waiting(leaves = 0): Ledger {
    const ledger = new Ledger();
    ledger.made = ledger.drawn = leaves;
    ledger.stages.push({ row: "check", from: 0 });
    ledger.live = true;
    return ledger;
  }

  /** Take in where the run is. */
  feed(run: Run, now: number) {
    const live = due(run) !== null;
    if (this.live && !live) this.stopped = now;
    this.live = live;
    const row = currentRow(run);
    if (!row || !live) return;
    const at = run.rows[row];
    if (this.stage?.row !== row) {
      this.stages.push({ row, from: this.made });
      this.counted = 0;
    }
    if (at.at !== "run" || !at.amount) return;
    const { done, unit } = at.amount;
    const leaves = unit === "bytes" ? done / LEAF_BYTES : done;
    // A count that starts again after a failure is of what comes in once more.
    this.made += Math.max(0, leaves - this.counted);
    this.counted = leaves;
  }

  /** Go on by `dt` seconds. With `reduced` motion nothing moves but the amounts. */
  move(dt: number, reduced: boolean) {
    if (this.beats && !reduced) {
      this.made += dt / BEAT;
      this.drawn += dt / BEAT;
    }
    const left = this.made - this.drawn;
    this.drawn =
      reduced || left < 0.01
        ? this.made
        : this.drawn + left * Math.min(1, dt * 10);
  }

  /** How lit the newest leaves are, from 1 while the run goes on down to 0. */
  glow(now: number, reduced: boolean): number {
    if (this.live) return 1;
    return reduced ? 0 : Math.max(0, 1 - (now - this.stopped) / SETTLE);
  }

  /** Whether leaves come by themselves now. */
  private get beats() {
    return this.live && !!this.stage && KIND[this.stage.row] === "violet";
  }

  /** Whether nothing will change until the run does. */
  still(now: number, reduced: boolean): boolean {
    if (reduced) return true;
    if (this.beats || this.drawn !== this.made) return false;
    return this.live || this.glow(now, reduced) === 0;
  }

  /** The kind of leaf `k`, by the stage it was made in. */
  kind(k: number): Kind {
    const stages = this.stages.filter((s) => s.from <= k + 0.5);
    return stages.length ? KIND[stages[stages.length - 1].row] : "mint";
  }
}

const hash = (k: number) => {
  const x = Math.sin(k * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
/** A leaf's height, a pattern made from its number alone. */
const height = (k: number) =>
  (7 + 15 * (0.55 * hash(k) + 0.45 * (0.5 + 0.5 * Math.sin(k * 0.37)))) * 0.9;

type Rgb = readonly [number, number, number];
const COLOR: Record<Kind, Rgb> = {
  mint: [79, 158, 142],
  violet: [122, 104, 192],
};
const rgba = ([r, g, b]: Rgb, o: number) => `rgba(${r},${g},${b},${o})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

export function drawLedger(
  canvas: HTMLCanvasElement,
  ledger: Ledger,
  now: number,
  { dark, reduced }: { dark: boolean; reduced: boolean },
) {
  const x = canvas.getContext("2d");
  if (!x) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const k = Math.min(2, window.devicePixelRatio || 1);
  if (
    canvas.width !== Math.round(w * k) ||
    canvas.height !== Math.round(h * k)
  ) {
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
  }
  x.setTransform(k, 0, 0, k, 0, 0);
  const ink: Rgb = dark ? [229, 232, 236] : [26, 29, 33];
  const p = ledger.drawn;
  const glow = ledger.glow(now, reduced);
  /** Where a leaf's right edge is, `n` leaves in. */
  const at = (n: number) => w - PITCH / 2 - PITCH * (p - n);

  x.clearRect(0, 0, w, h);
  x.fillStyle = dark ? "rgb(43,48,54)" : "rgb(223,226,230)";
  x.fillRect(0, BASE, w, 1);
  const last = Math.floor(p);
  for (let n = Math.max(0, last - SLOTS - 1); n <= last; n++) {
    const cx = at(n + 1);
    if (cx < -1 || cx > w + 1) continue;
    const rising = n === last;
    const part = rising ? p - n : 1;
    const tall =
      2 + Math.max(0, height(n) - 2) * (reduced ? 1 : 1 - (1 - part) ** 3);
    const lit = rising
      ? glow
      : Math.max(0, Math.min(1, 1 - (p - (n + 1)) / 2.6)) * glow;
    x.fillStyle =
      lit > 0.02
        ? rgba(mix(ink, COLOR[ledger.kind(n)], lit), INK + (LIT - INK) * lit)
        : rgba(ink, INK);
    x.fillRect(cx - 0.75, BASE - tall, 1.5, tall);
  }
  // The leaves and the base line grow fainter over the last quarter. The stages' lines
  // are drawn after this, so each is as strong at its start as later.
  x.save();
  x.globalCompositeOperation = "destination-in";
  const fade = x.createLinearGradient(0, 0, w, 0);
  fade.addColorStop(0, "#000");
  fade.addColorStop(0.75, "#000");
  fade.addColorStop(1, "rgba(0,0,0,0.3)");
  x.fillStyle = fade;
  x.fillRect(0, 0, w, h);
  x.restore();
  ledger.stages.forEach(({ row, from }, i) => {
    const end = Math.min(p, ledger.stages[i + 1]?.from ?? p);
    if (end <= from) return;
    const x0 = Math.max(0, at(from + 0.5) + 1.5);
    const x1 = Math.min(w, at(end + 0.5) - 1.5);
    if (x1 <= x0) return;
    const now = ledger.live && i === ledger.stages.length - 1;
    x.fillStyle = rgba(COLOR[KIND[row]], now ? 0.82 : 0.48);
    x.fillRect(x0, LINE, x1 - x0, 1.5);
  });
}
