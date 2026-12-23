import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { looks } from "./looks";

/** Looks that end when the test says so. */
function slow() {
  const ends: (() => void)[] = [];
  const look = vi.fn(() => new Promise<void>((end) => ends.push(end)));
  return { look, end: (i: number) => ends[i]() };
}

const settled = () => vi.advanceTimersByTimeAsync(0);

describe("looks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for a look to end before it counts the time to the next", async () => {
    const { look, end } = slow();
    looks(look, 5000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(look).toHaveBeenCalledTimes(1);
    end(0);
    await vi.advanceTimersByTimeAsync(4999);
    expect(look).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it("looks at once when asked, and counts the time from there", async () => {
    const { look, end } = slow();
    const l = looks(look, 5000);
    end(0);
    await vi.advanceTimersByTimeAsync(4000);
    l.now();
    expect(look).toHaveBeenCalledTimes(2);
    end(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(look).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(look).toHaveBeenCalledTimes(3);
  });

  it("answers with a look that began after it was asked, one for all who ask", async () => {
    const { look, end } = slow();
    const l = looks(look, 5000);
    const answered = vi.fn();
    l.now().then(answered);
    l.now().then(answered);
    expect(look).toHaveBeenCalledTimes(1);
    end(0);
    await settled();
    expect(look).toHaveBeenCalledTimes(2);
    expect(answered).not.toHaveBeenCalled();
    end(1);
    await settled();
    expect(answered).toHaveBeenCalledTimes(2);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it("looks again only while there is a time to wait, and when asked", async () => {
    const { look, end } = slow();
    let wait: number | null = 2000;
    const l = looks(look, () => wait);
    end(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(look).toHaveBeenCalledTimes(2);
    wait = null;
    end(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(look).toHaveBeenCalledTimes(2);
    l.now();
    expect(look).toHaveBeenCalledTimes(3);
  });

  it("does not look again once stopped, and leaves no one waiting", async () => {
    const { look, end } = slow();
    const l = looks(look, 5000);
    const answered = vi.fn();
    l.now().then(answered);
    l.stop();
    end(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(look).toHaveBeenCalledTimes(1);
    expect(answered).toHaveBeenCalledTimes(1);
  });
});
