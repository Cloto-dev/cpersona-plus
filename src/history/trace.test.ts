import { expect, it } from "vitest";
import { type RecallDetail, readTrace, scoreText, type Trace } from "./trace";
import { WORDS } from "./words";

const R = WORDS.reasons;
const judged = (ref: string, score: number, passed: boolean) => ({
  ref,
  signal: "cosine",
  score,
  passed,
  ...(passed ? {} : { reason: "below_gate" }),
});

/** Seven candidates: two fall at the gate, one at the drop, one at the count. */
const trace: Trace = {
  fusion: [],
  gate: {
    decisions: [
      judged("mem:1", 0.9, true),
      judged("mem:2", 0.8, true),
      judged("mem:3", 0.7, true),
      judged("ep:4", 0.6, true),
      judged("mem:5", 0.4498, false),
      { ...judged("mem:6", 0.0164, false), threshold: 0.0321 },
      { ref: "profile", signal: "profile", score: null, passed: true },
    ],
    thresholds: { cosine: 0.45, profile: 50 },
  },
  autocut: { kept: 4, dropped: ["ep:4"] },
  order: { cut_by_count: ["mem:3"] },
  reservation: [{ ref: "mem:9" }],
};
const recall = (rest: Partial<RecallDetail> = {}): RecallDetail => ({
  id: 1,
  at: "",
  tool: "recall",
  agent_id: "",
  deep: false,
  query: "",
  returned: ["mem:1", "mem:2", null, "mem:9"],
  ms: 1,
  trace,
  records: {},
  ...rest,
});
const stages = (e: RecallDetail) =>
  readTrace(e).stages.map((s) => [s.id, s.n, s.change]);

it("counts what is left after each stage", () => {
  expect(stages(recall())).toEqual([
    ["candidates", 7, null],
    ["passed", 5, -2],
    ["kept", 4, -1],
    ["returned", 4, 0],
  ]);
});

it("gives each candidate that was not returned its reason", () => {
  expect(readTrace(recall()).left).toEqual([
    { ref: "mem:3", note: R.count },
    { ref: "ep:4", note: R.drop },
    // Alike to three decimals, so they are written in full.
    { ref: "mem:5", note: R.score("0.4498", "0.45") },
    // Held to a threshold of its own.
    { ref: "mem:6", note: R.score("0.0164", "0.0321") },
  ]);
});

it("gives what was returned its score, and says what no gate let through", () => {
  expect(readTrace(recall()).returned).toEqual([
    { ref: "mem:1", note: WORDS.score("0.900") },
    { ref: "mem:2", note: WORDS.score("0.800") },
    { ref: "profile", note: "" },
    { ref: "mem:9", note: WORDS.reserved },
  ]);
  const below = readTrace(recall({ returned: ["mem:5"] })).returned[0].note;
  expect(below).toContain(WORDS.belowGate);
});

it("reads a reconstruct from the recall it was made from", () => {
  const e = recall({
    tool: "reconstruct",
    returned: ["mem:1"],
    trace: { recall: trace, clusters: [["mem:1", "mem:2"], ["mem:3"]] },
  });
  // Without the profile, which an item is never made of.
  expect(stages(e)).toEqual([
    ["candidates", 6, null],
    ["passed", 4, -2],
    ["kept", 3, -1],
    ["returned", 1, -2],
  ]);
  const notes = Object.fromEntries(
    readTrace(e).left.map((l) => [l.ref, l.note]),
  );
  expect(notes).toMatchObject({ "mem:2": R.bundled, "mem:3": R.count });
  expect(notes.profile).toBeUndefined();
});

it("counts an item left out by the number of items", () => {
  const { order: _, ...uncut } = trace;
  const e = recall({
    tool: "reconstruct",
    returned: ["mem:1"],
    trace: { recall: uncut, clusters: [["mem:1"], ["mem:3"]] },
  });
  expect(readTrace(e).left.find((l) => l.ref === "mem:3")?.note).toBe(R.count);
});

it("says why a row without a score was refused", () => {
  const refused = (reason: string) =>
    readTrace(
      recall({
        returned: [],
        trace: {
          gate: {
            decisions: [
              {
                ref: "mem:1",
                signal: null,
                score: null,
                passed: false,
                reason,
              },
            ],
          },
        },
      }),
    ).left[0].note;
  expect(refused("unscored_volume")).toBe(R.unscored);
  expect(refused("profile_small_pool")).toBe(R.smallProfile);
  expect(refused("something_new")).toBe(R.gate);
});

it("leaves out the stages a trace does not have", () => {
  const { autocut: _, ...rest } = trace;
  expect(
    stages(recall({ trace: { ...rest, autocut: {} } })).map(([id]) => id),
  ).toEqual(["candidates", "passed", "returned"]);
  for (const none of [null, {}]) {
    const told = readTrace(recall({ trace: none }));
    expect(told.stages.map((s) => s.id)).toEqual(["returned"]);
    expect(told.left).toEqual([]);
    expect(told.returned).toHaveLength(4);
  }
});

it("writes a score so that the small ones differ", () => {
  expect(scoreText(0.69)).toBe("0.690");
  expect(scoreText(0.01639)).toBe("0.0164");
  expect(scoreText(0)).toBe("0.000");
});
