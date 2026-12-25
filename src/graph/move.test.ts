import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { centred, mover } from "./move";

const POINT = { x: 100, y: -40 };
/** Where `view` draws the point. */
const at = (view: { k: number; x: number; y: number }) => [
  POINT.x * view.k + view.x,
  POINT.y * view.k + view.y,
];

describe("the view with a point in its middle", () => {
  it("comes near enough to tell the points apart, and never goes farther away", () => {
    const wide = { W: 732, H: 643 };
    const far = centred(POINT, { ...wide, view: { k: 0.4, x: 7, y: 7 } });
    expect(far.k).toBe(1.2);
    expect(at(far)).toEqual([366, 321.5]);
    const near = centred(POINT, { ...wide, view: { k: 3, x: 7, y: 7 } });
    expect(near.k).toBe(3);
    expect(at(near)).toEqual([366, 321.5]);
  });

  it("leaves a card its place under the point where there is none beside it", () => {
    const [x, y] = at(
      centred(POINT, { W: 492, H: 563, view: { k: 1, x: 0, y: 0 } }),
    );
    expect(x).toBe(246);
    // The card is 172 tall and ends 54 above the pane's end. As much of the graph is to
    // be seen between the point and the card as between it and what is at the top.
    expect(y - 100).toBe(563 - 54 - 172 - y);
  });
});

describe("a move of the view", () => {
  let frames: ((now: number) => void)[] = [];
  let now = 0;
  beforeEach(() => {
    frames = [];
    now = 1000;
    vi.stubGlobal("performance", { now: () => now });
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
  });
  afterEach(() => vi.unstubAllGlobals());
  /** Draws a frame after `ms` more. */
  const frame = (ms: number) => {
    now += ms;
    for (const f of frames.splice(0)) f(now);
  };
  const graph = (still = false) => {
    const core = {
      view: { k: 1, x: 0, y: 0 },
      W: 0,
      H: 0,
      alive: true,
      autoFit: true,
      panV: { x: 1 } as unknown,
      redraw: vi.fn(),
    };
    const settling = { on: false };
    const move = mover(
      core,
      () => still,
      () => settling.on,
    );
    return { core, move, settling };
  };

  it("takes a moment, and ends where it was to go", () => {
    const { core, move } = graph();
    move.go(() => ({ k: 2, x: 100, y: -10 }), 400);
    expect(core).toMatchObject({ autoFit: false, panV: null });
    expect(core.view.x).toBe(0);
    frame(200);
    expect(core.view.x).toBeGreaterThan(0);
    expect(core.view.x).toBeLessThan(100);
    frame(200);
    expect(core.view).toEqual({ k: 2, x: 100, y: -10 });
    expect(frames).toEqual([]);
  });

  it("is there at once where motion is reduced", () => {
    const { core, move } = graph(true);
    move.go(() => ({ k: 2, x: 100, y: -10 }), 400);
    expect(move.going).toBe(false);
    expect(core.view).toEqual({ k: 2, x: 100, y: -10 });
    expect(core.redraw).toHaveBeenCalledTimes(1);
    expect(frames).toEqual([]);
  });

  it("follows what still moves, until the user takes the view", () => {
    const { core, move, settling } = graph();
    let x = 100;
    settling.on = true;
    move.go(() => ({ k: 1, x, y: 0 }), 400);
    frame(400);
    x = 130;
    frame(16);
    expect(core.view.x).toBe(130);
    move.stop();
    x = 160;
    frame(16);
    expect(core.view.x).toBe(130);
    expect(frames).toEqual([]);
  });

  it("says that it goes on until it is there or is stopped, which is drawn", () => {
    const { core, move, settling } = graph();
    const to = () => ({ k: 1, x: 100, y: 0 });
    settling.on = true;
    expect(move.going).toBe(false);
    move.go(to, 400);
    expect(move.going).toBe(true);
    frame(399);
    expect(move.going).toBe(true);
    // From here on it only follows.
    frame(1);
    expect(move.going).toBe(false);
    core.redraw.mockClear();
    move.stop();
    expect(core.redraw).not.toHaveBeenCalled();
    move.go(to, 400);
    move.stop();
    expect(move.going).toBe(false);
    expect(core.redraw).toHaveBeenCalledTimes(1);
  });

  it("gives way to the next one, and ends with the graph", () => {
    const { core, move } = graph();
    move.go(() => ({ k: 1, x: 100, y: 0 }), 400);
    move.go(() => ({ k: 1, x: -50, y: 0 }), 200);
    frame(200);
    frame(200);
    expect(core.view.x).toBe(-50);
    move.go(() => ({ k: 1, x: 7, y: 0 }), 200);
    core.alive = false;
    frame(200);
    expect(core.view.x).toBe(-50);
  });
});
