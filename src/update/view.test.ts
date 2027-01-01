import { describe, expect, it } from "vitest";
import type { Reason, Stage, UpdateState, Work } from "./commands";
import { at, idle, offers } from "./testState";
import { rowView, versionOf } from "./view";

const NOW = new Date(2026, 11, 27, 18, 0);
const TODAY = new Date(2026, 11, 27, 9, 12).getTime() / 1000;
const EARLIER = new Date(2026, 11, 20, 9, 12).getTime() / 1000;
const view = (
  now: UpdateState,
  after: Parameters<typeof rowView>[1] = null,
) => {
  const { line, warn, control } = rowView(now, after, NOW);
  return [line, warn, control];
};
const CHECK = { is: "check", busy: false };
const TO = { is: "press", version: "2.7.1" };
const NEWEST = "お使いのバージョンは最新です。(最終確認: 今日09:12)";

describe("the row of the app's own version", () => {
  it("does not call a version the newest that was never compared", () => {
    expect(view(idle())).toEqual([
      "アップデートは未確認です",
      undefined,
      CHECK,
    ]);
    expect(view(idle({ auto: false }))).toEqual([
      "自動確認は無効です。「今すぐ確認」から手動で確認できます。",
      undefined,
      CHECK,
    ]);
  });

  it("says when it last was the newest, whether the app looks by itself or not", () => {
    for (const auto of [true, false])
      expect(view(idle({ auto, checked_at: TODAY }))).toEqual([
        NEWEST,
        undefined,
        CHECK,
      ]);
    expect(view(idle({ checked_at: EARLIER }))[0]).toBe(
      "お使いのバージョンは最新です。(最終確認: 12-20 09:12)",
    );
  });

  it("tells of looks that fail from the third day on", () => {
    expect(view(idle({ checked_at: TODAY, stale_days: 2 }))[0]).toBe(NEWEST);
    expect(view(idle({ checked_at: EARLIER, stale_days: 3 }))).toEqual([
      "アップデートの自動確認が3日連続で失敗しました(最終確認: 12-20 09:12)",
      true,
      CHECK,
    ]);
    expect(view(idle({ stale_days: 12 }))[0]).toBe(
      "アップデートの自動確認が12日連続で失敗しました",
    );
  });

  it("does not call the version the newest where this system cannot take a newer one", () => {
    const now = idle({ checked_at: TODAY, unfit: "2.8.0" });
    expect(view(now)).toEqual([
      "新しいバージョン2.8.0は、このPCのOSに対応していません",
      undefined,
      CHECK,
    ]);
    expect(view({ ...now, stale_days: 3 })[1]).toBe(true);
  });

  it("keeps its button while it checks", () => {
    expect(view(at({ kind: "checking" }))).toEqual([
      "確認中…",
      undefined,
      { is: "check", busy: true },
    ]);
  });

  it("offers a newer version", () => {
    expect(view(offers({ stale_days: 9 }))).toEqual([
      "新しいバージョンがあります。アップデート中も記憶を使用できます。",
      undefined,
      TO,
    ]);
  });

  it("names what a press waits for, and can be pressed again", () => {
    const blocked = (...waits: Work[]) =>
      view(at({ kind: "available", version: "2.7.1", waits }));
    expect(blocked("model")).toEqual([
      "埋め込みモデルのダウンロードの完了後にアップデートできます",
      undefined,
      TO,
    ]);
    expect(blocked("sign_in", "draft")[0]).toBe(
      "サーバーへのログイン、入力中の記憶の保存の完了後にアップデートできます",
    );
    // Only the user can end this one.
    expect(blocked("draft")[0]).toBe(
      "入力中の記憶を保存するか入力内容を消去すると、アップデートできます",
    );
  });

  it("shows how much is there, and a bar once it is known of how much", () => {
    const loads = (done: number, total: number | null) =>
      view(at({ kind: "downloading", version: "2.7.1", done, total }));
    expect(loads(12_300_000, 49_200_000)).toEqual([
      "ダウンロード中(12 / 49 MB)",
      undefined,
      { is: "bar", share: 25 },
    ]);
    expect(loads(12_300_000, null)).toEqual([
      "ダウンロード中(12 MB)",
      undefined,
      null,
    ]);
  });

  it("has nothing to press once the version is there", () => {
    const there = { version: "2.7.1" };
    expect(view(at({ kind: "waiting", ...there, waits: ["setup"] }))).toEqual([
      "ダウンロード済みです。CPersonaのセットアップの完了後に自動で再起動します。",
      undefined,
      null,
    ]);
    expect(view(at({ kind: "installing", ...there }))).toEqual([
      "新しいバージョンを適用中です。完了後にCPersona+が自動で再起動します。",
      undefined,
      null,
    ]);
  });

  it("says why it failed, and has the same tried again", () => {
    const failed = (reason: Reason, version: string | null) =>
      view(at({ kind: "failed", version, reason }));
    const reasons: Reason[] = [
      "offline",
      "answer",
      "signature",
      "space",
      "write",
      "other",
    ];
    const lines = reasons.map((reason) => failed(reason, "2.7.1"));
    expect(new Set(lines.map(([line]) => line)).size).toBe(reasons.length);
    for (const [, warn, control] of lines)
      expect([warn, control]).toEqual(["failed", TO]);
    expect(failed("offline", null)).toEqual([lines[0][0], "failed", CHECK]);
    // Where there is no version, it was only looked for.
    expect(failed("other", null)[0]).toBe("アップデートの確認に失敗しました");
    expect(failed("other", "2.7.1")[0]).toBe(
      "アップデートに失敗しました。原因は不明です。",
    );
  });

  it("says that the last update did not go in, whatever the app has found since", () => {
    const after = { to: "2.7.1", went_in: false };
    const said =
      "2.7.1へのアップデートに失敗しました。現在のバージョンは引き続き使用できます。";
    const now = idle({ checked_at: TODAY, stale_days: 4 });
    expect(view(now, after)).toEqual([said, "failed", CHECK]);
    // It is offered again beside that, as at each start.
    expect(view(offers(), after)).toEqual([said, "failed", TO]);
    expect(view(at({ kind: "checking" }), after)).toEqual([
      said,
      "failed",
      { is: "check", busy: true },
    ]);
    const others: Stage[] = [
      { kind: "downloading", version: "2.7.1", done: 0, total: null },
      { kind: "installing", version: "2.7.1" },
      { kind: "failed", version: "2.7.1", reason: "offline" },
    ];
    for (const stage of others)
      expect(view(at(stage), after)).toEqual(view(at(stage)));
    expect(
      view(idle({ checked_at: TODAY }), { ...after, went_in: true }),
    ).toEqual(view(idle({ checked_at: TODAY })));
  });

  it("leads to the download page where the app cannot replace itself", () => {
    const here = { place: "read_only" } as const;
    expect(view(offers(here))).toEqual([
      "CPersona+の保存場所に書き込めないため、2.7.1にアップデートできません",
      undefined,
      { is: "page" },
    ]);
    const failed: Stage = {
      kind: "failed",
      version: "2.7.1",
      reason: "offline",
    };
    expect(view(at(failed, here))[2]).toEqual({ is: "page" });
    // It can still look for one.
    expect(view(idle(here))[2]).toEqual(CHECK);
  });

  it("has a development build do nothing", () => {
    expect(view(idle({ place: "development", checked_at: TODAY }))).toEqual([
      "開発用のビルドのため、アップデートを確認できません",
      undefined,
      null,
    ]);
  });
});

it("knows the version that is offered or on its way", () => {
  const version = "2.7.1";
  const on: Stage[] = [
    { kind: "available", version, waits: ["draft"] },
    { kind: "downloading", version, done: 0, total: null },
    { kind: "waiting", version, waits: [] },
    { kind: "installing", version },
    { kind: "failed", version, reason: "space" },
  ];
  expect(on.map(versionOf)).toEqual(on.map(() => version));
  const off: Stage[] = [
    { kind: "idle" },
    { kind: "checking" },
    { kind: "failed", version: null, reason: "offline" },
  ];
  expect(off.map(versionOf)).toEqual([null, null, null]);
});
