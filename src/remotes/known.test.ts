import { expect, it, vi } from "vitest";
import type { Listed, Remote } from "./api";
import { knownRemotes } from "./known";

vi.mock("../platform", () => ({ inApp: false }));

const server = (id: string) => ({ id }) as Remote;
const listed = (id: string, ...unread: string[]): Listed => ({
  servers: [server(id)],
  unread,
});

it("tells every screen of the list, and keeps it while it is asked for again", async () => {
  const ask = vi.fn<() => Promise<Listed>>();
  ask.mockResolvedValueOnce(listed("r_00000001", "r_0000000d"));
  const known = knownRemotes(ask);
  const heard = vi.fn();
  const leave = known.follow(heard);
  expect(known.now()).toEqual({ state: "loading" });
  await known.renew();
  const first = {
    state: "ready",
    list: [server("r_00000001")],
    unread: ["r_0000000d"],
  };
  expect(known.now()).toEqual(first);
  expect(heard).toHaveBeenCalledTimes(1);

  ask.mockRejectedValueOnce({ kind: "list_unusable", message: "no" });
  leave();
  const again = known.renew();
  expect(known.now()).toEqual(first);
  await again;
  expect(known.now()).toEqual({
    state: "failed",
    error: { kind: "list_unusable", message: "no" },
  });
  expect(heard).toHaveBeenCalledTimes(1);
});

it("has the later of two answers, whichever comes last", async () => {
  const answers: ((list: Listed) => void)[] = [];
  const known = knownRemotes(() => new Promise((tell) => answers.push(tell)));
  const asked = [known.renew(), known.renew()];
  answers[1](listed("r_00000002"));
  answers[0](listed("r_00000001"));
  await Promise.all(asked);
  expect(known.now()).toEqual({
    state: "ready",
    list: [server("r_00000002")],
    unread: [],
  });
});
