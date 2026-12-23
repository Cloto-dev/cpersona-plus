import { describe, expect, it } from "vitest";
import {
  amountText,
  canVerify,
  checkText,
  consentText,
  downloadLabel,
  type EmbeddingStatus,
  failureText,
  filled,
  missingText,
  modelName,
  modelSize,
  pressed,
  readMissing,
  sizeText,
} from "./embedding";

const OFFER = {
  host: "huggingface.co",
  total: 590_348_288,
  statement: "This fetches the embedding model bge-m3-int8.",
};
const status = (more: Partial<EmbeddingStatus>): EmbeddingStatus => ({
  state: "ready",
  model: "bge-m3-int8",
  dir: "/Users/a/.cembedding/models/bge-m3-int8",
  received: 590_608_566,
  offer: null,
  verified_at: null,
  running: null,
  failure: null,
  ...more,
});
const now = new Date("2026-12-23T09:30:00+09:00");
const text = (more: Partial<EmbeddingStatus>) => checkText(status(more), now);

describe("the model's state in words", () => {
  it("says a match and when it was found, and claims none that was not", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    expect(text({ verified_at: at("2026-12-23T09:12:40+09:00") }).text).toBe(
      "SHA-256一致(今日09:12)",
    );
    // The app can stay open for days.
    expect(text({ verified_at: at("2026-12-22T09:12:00+09:00") }).text).toBe(
      "SHA-256一致(12-22 09:12)",
    );
    // Since the app started only the sizes were compared, so no match is claimed.
    expect(text({})).toEqual({
      text: "サイズ一致・SHA-256未照合",
      warn: false,
    });
  });

  it("marks what is wrong with the files, and not what was never fetched", () => {
    const seen = (
      ["damaged", "incomplete", "outdated", "absent", "ready"] as const
    ).map((state) => text({ state, offer: OFFER, received: 0 }));
    expect(seen.map((s) => s.warn)).toEqual([true, true, true, false, false]);
    expect(new Set(seen.map((s) => s.text)).size).toBe(5);
    expect(seen[3].text).toBe("未ダウンロード");
    const [damaged, incomplete, outdated] = seen.map((s) => s.text);
    expect(damaged).toMatch(/^SHA-256不一致.*破損/);
    expect(incomplete).toContain("ファイル不足");
    expect(outdated).toContain("現在のCPersonaが使用するモデルと異なります");
  });

  it("says how much of a download that stopped is there", () => {
    const cut = { state: "absent", received: 120_900_000 } as const;
    expect(text({ ...cut, offer: OFFER }).text).toBe(
      "ダウンロード中断(120 / 590 MB)",
    );
    const unknown = { ...OFFER, total: null };
    expect(text({ ...cut, offer: unknown }).text).toBe(
      "ダウンロード中断(120 MB)",
    );
  });

  it("says what runs before anything else", () => {
    const run = { received: 1, total: null };
    expect(text({ running: { ...run, stage: "verify" } }).text).toBe("検証中");
    expect(
      text({ state: "damaged", running: { ...run, stage: "download" } }),
    ).toEqual({ text: "ダウンロード中", warn: false });
  });
});

describe("amounts", () => {
  it("never shows more than has come in", () => {
    expect(amountText(999_999, 590_348_288)).toBe("0 / 590 MB");
    expect(amountText(590_348_288, 590_348_288)).toBe("590 / 590 MB");
    expect(amountText(1_234_000_000, null)).toBe("1,234 MB");
  });

  it("fills the bar only where there is a total", () => {
    const p = { received: 50, stage: "download" } as const;
    expect(filled({ ...p, total: 200 })).toBe(25);
    expect(filled({ ...p, total: 40 })).toBe(100);
    expect(filled({ ...p, total: null })).toBeNull();
    expect(filled({ ...p, total: 0 })).toBeNull();
  });

  it("gives the size on disk once it is in place, else what would be fetched", () => {
    expect(modelSize(status({}))).toBe(590_608_566);
    const cut = status({ state: "absent", received: 5, offer: OFFER });
    expect(modelSize(cut)).toBe(OFFER.total);
    expect(modelSize({ ...cut, offer: null })).toBeNull();
    // What came in of a download is no size, whatever state the model was in before it,
    // nor is it when the command's sentence tells none.
    const again = status({ received: 5, offer: OFFER });
    expect(modelSize(again)).toBe(OFFER.total);
    expect(
      modelSize({ ...again, offer: { ...OFFER, total: null } }),
    ).toBeNull();
    expect(sizeText(590_608_566)).toBe("約590MB");
    expect(sizeText(OFFER.total)).toBe("約590MB");
  });

  it("writes the model's name as the prototype does", () => {
    expect(modelName("bge-m3-int8")).toBe("bge-m3 (int8)");
    expect(modelName("other-model")).toBe("other-model");
  });
});

describe("what is offered", () => {
  it("asks to agree to a host, a size and that it can continue", () => {
    expect(consentText(OFFER)).toBe(
      "huggingface.coから約590MBの埋め込みモデルをダウンロードします。途中で中断しても、続きから再開できます。",
    );
    // What the app cannot read, it does not make up: the user reads the sentence itself.
    for (const missing of [{ host: null }, { total: null }])
      expect(consentText({ ...OFFER, ...missing })).toBe(
        "This fetches the embedding model bge-m3-int8. 途中で中断しても、続きから再開できます。",
      );
  });

  it("offers a download only where the command does", () => {
    const label = (more: Partial<EmbeddingStatus>) =>
      downloadLabel(status({ offer: OFFER, ...more }));
    expect(downloadLabel(status({}))).toBeNull();
    expect(
      downloadLabel(status({ state: "unavailable", model: null })),
    ).toBeNull();
    expect(label({ state: "absent", received: 0 })).toBe("ダウンロード");
    expect(label({ state: "absent", received: 1 })).toBe("ダウンロードを再開");
    for (const state of ["outdated", "incomplete", "damaged"] as const)
      expect(label({ state })).toBe("再ダウンロード");
  });

  it("starts a download only when the open question is agreed to", () => {
    const seen = (["download", "agree", "cancel"] as const).flatMap((button) =>
      [false, true].map((asking) => [button, asking, pressed(asking, button)]),
    );
    expect(seen).toEqual([
      ["download", false, { asking: true, start: false }],
      ["download", true, { asking: true, start: false }],
      ["agree", false, { asking: false, start: false }],
      ["agree", true, { asking: false, start: true }],
      ["cancel", false, { asking: false, start: false }],
      ["cancel", true, { asking: false, start: false }],
    ]);
  });

  it("offers a check only of whole files", () => {
    const states = [
      "not_set_up",
      "unavailable",
      "absent",
      "outdated",
      "incomplete",
      "damaged",
      "ready",
    ] as const;
    expect(states.filter((state) => canVerify(status({ state })))).toEqual([
      "damaged",
      "ready",
    ]);
  });

  it("tells the reasons the app knows apart, and any other as a failure", () => {
    const known = ["network", "hash_mismatch", "disk_full", "permission"];
    expect(new Set(known.map(failureText)).size).toBe(4);
    expect(known.map(failureText)).not.toContain(failureText("other"));
    expect(failureText("something new")).toBe(failureText("other"));
    // Each names its own cause, and what helps where something does.
    expect(failureText("network")).toContain("ネットワークの問題");
    expect(failureText("hash_mismatch")).toMatch(
      /SHA-256が一致しなかった.*再度ダウンロード/,
    );
    expect(failureText("disk_full")).toContain("空き容量が不足");
    expect(failureText("permission")).toContain("書き込めない");
    // Any other failure names no cause, as it is not known.
    expect(failureText("other")).toBe(
      "エラーが発生したため、ダウンロードできませんでした。",
    );
  });
});

describe("the records without a vector", () => {
  it("adds up memories and episodes", () => {
    const answer = {
      memories: { total: 9, without_embedding: 1200 },
      episodes: { total: 3, without_embedding: 2 },
      schema: 33,
    };
    const missing = readMissing(answer);
    expect(missing).toEqual({ memories: 1200, episodes: 2 });
    expect(missing && missingText(missing)).toBe(
      "1,202件(記憶1,200件、エピソード2件)",
    );
    expect(missingText({ memories: 0, episodes: 0 })).toBe("0件");
  });

  it("does not take an answer without the counts for none", () => {
    for (const answer of [
      null,
      {},
      { memories: { without_embedding: 0 } },
      { memories: { total: 1 }, episodes: { without_embedding: 0 } },
    ])
      expect(readMissing(answer)).toBeNull();
  });
});
