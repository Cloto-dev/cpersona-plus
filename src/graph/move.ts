// How the graph's view goes to another place: at once where the user has motion reduced,
// else over a moment. One move goes on at a time, and the user's hand ends it.

export interface View {
  /** The scale. */
  k: number;
  x: number;
  y: number;
}

/** The part of the graph's core that a move needs. */
interface Core {
  view: View;
  W: number;
  H: number;
  alive: boolean;
  /** Whether the view follows the whole layout while it settles. */
  autoFit: boolean;
  /** The speed a pan goes on with. */
  panV: unknown;
  redraw: () => void;
}

/** The scale from which a point and those joined to it can be told apart. */
export const NEAR = 1.2;

/** The tallest a memory's card gets, the room it needs beside its point, and what is at
 * the pane's top and bottom. */
const CARD = 172;
const BESIDE = 328;
const TOP = 100;
const BOTTOM = 54;

/** The view with `point` in its middle, at the scale it has or as near as needed. Where a
 * card has no room beside the middle it goes under the point, so the middle is then that of
 * the height the card leaves: the points around it are not under the card. */
export function centred(
  point: { x: number; y: number },
  { view, W, H }: Pick<Core, "view" | "W" | "H">,
): View {
  const k = Math.max(view.k, NEAR);
  const y = W / 2 < BESIDE ? (TOP + H - BOTTOM - CARD) / 2 : H / 2;
  return { k, x: W / 2 - point.x * k, y: y - point.y * k };
}

export function mover(
  core: Core,
  /** Whether motion is reduced. */
  still: () => boolean,
  /** Whether the points still move on their own. */
  settling: () => boolean,
) {
  let turn = 0;
  let going = false;
  return {
    /** Whether the view is on its way. Once there it can still follow what moves. */
    get going() {
      return going;
    },
    /** Moves to where `to` says, which is asked in each frame, as what it follows may move. */
    go(to: () => View, ms: number) {
      const t = ++turn;
      core.autoFit = false;
      core.panV = null;
      going = !still();
      if (!going) {
        Object.assign(core.view, to());
        core.redraw();
        return;
      }
      const from = { ...core.view };
      const began = performance.now();
      const frame = (now: number) => {
        if (!core.alive || t !== turn) return;
        const u = Math.min(1, Math.max(0, (now - began) / ms));
        const e = 1 - (1 - u) ** 3;
        const end = to();
        core.view.k = from.k + (end.k - from.k) * e;
        core.view.x = from.x + (end.x - from.x) * e;
        core.view.y = from.y + (end.y - from.y) * e;
        going = u < 1;
        core.redraw();
        if (u < 1 || settling()) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    stop() {
      turn++;
      if (!going) return;
      going = false;
      core.redraw();
    },
  };
}
