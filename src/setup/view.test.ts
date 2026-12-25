import { describe, expect, it } from "vitest";
import type { AppRow, ModelAnswer } from "./commands";
import {
  advance,
  begun,
  initial,
  JOBS,
  type Job,
  type Run,
  type RunEvent,
  type Setup,
} from "./machine";
import {
  appNote,
  goesOnWith,
  lastUsed,
  modelStep,
  noModel,
  notShared,
  offerText,
  problemText,
  rowsOf,
  rowView,
  runHead,
  statusLine,
  steps,
} from "./view";

const play = (run: Run, ...events: RunEvent[]) => events.reduce(advance, run);
const at = (job: Job) =>
  play(
    begun({ apps: ["code"], agreed: true }),
    ...JOBS.slice(0, JOBS.indexOf(job)).flatMap((j): RunEvent[] => [
      { type: "begin", job: j },
      { type: "done", job: j },
    ]),
    { type: "begin", job },
  );
const HOME = "/Users/someone";
const model: ModelAnswer = {
  state: "absent",
  model: "bge-m3-int8",
  dir: `${HOME}/.cembedding/models/bge-m3-int8`,
  offer: { host: "huggingface.co", total: 590348288, statement: "It fetches." },
};

const store = {
  home: HOME,
  path: "/s.db",
  exists: true,
  last_used: null,
  search: "vectors" as const,
  embeds: false,
  existing: { path: "/s.db", last_used: null, apart: [] },
  new: { path: "/new.db", made: false, apart: [] },
};
const knew = {
  versions: { python: "3.13.18", cpersona: "2.7.0b1" },
  store,
};
/** What is said of a store that gets no model. */
const SAID = {
  words: "使用するCPersonaが非対応のため、検索はキーワード検索のみです",
  /** Where the store is not there yet, not known, or set by another install. */
  fresh:
    "使用するCPersonaが非対応のため、新規の記録先の検索はキーワード検索のみです",
  /** Where a new store would be searched by meaning. */
  elsewhere: "検索の設定が別のAIアプリで指定済みのため、ダウンロードは不要です",
};
const knows = (more: Partial<Setup>): Setup => ({
  ...initial(null),
  store,
  ...more,
});

describe("a row", () => {
  it("shows an amount and a bar only where both ends are known", () => {
    const bytes = (done: number | null, total: number | null) =>
      rowView(
        "python",
        play(at("runtime"), {
          type: "runtime",
          progress: {
            stage: "python",
            done,
            total,
            unit: total === null ? null : "bytes",
          },
        }),
        knew,
      );
    expect(bytes(11e6, 22e6)).toMatchObject({
      label: "Python 3.13",
      status: "11 / 22 MB",
      bar: 0.5,
      ok: false,
    });
    expect(bytes(null, null)).toMatchObject({ status: "処理中", bar: null });
    const received = play(at("model"), {
      type: "model",
      progress: { received: 7e6, total: null, stage: "download" },
    });
    expect(rowView("model", received, knew)).toMatchObject({
      status: "7 MB",
      bar: null,
    });
    const packages = play(at("runtime"), {
      type: "runtime",
      progress: { stage: "packages", done: 13, total: 39, unit: "packages" },
    });
    expect(rowView("cpersona", packages, knew)).toMatchObject({
      label: "CPersona 2.7.0b1",
      status: "パッケージ13/39",
      bar: 13 / 39,
    });
  });

  it("says what is left to do in the AI apps that were connected", () => {
    const note = (...still: Run["still"]) =>
      rowView(
        "apps",
        { ...play(at("apps"), { type: "done", job: "apps" }), still },
        knew,
      ).note;
    expect(note()).toBeNull();
    expect(
      note(
        { app: "code", left: "plugin" },
        { app: "codex", left: "unapproved" },
      ),
    ).toEqual({
      text: "Claude Code: プラグインのインストールに失敗しました\nCodex: Codexで/hooksを開き、フックを承認してください",
      warn: true,
    });
  });

  it("names what it did by the prototype's words", () => {
    const run = play(at("service"), { type: "done", job: "service" });
    expect(rowsOf(run).map((id) => rowView(id, run, knew).status)).toEqual([
      "完了",
      "完了",
      "完了",
      "一致",
      "完了",
      "実行中",
    ]);
  });

  it("is not there for the AI apps when none was chosen", () => {
    expect(rowsOf(begun({ apps: [], agreed: true }))).toEqual([
      "python",
      "cpersona",
      "model",
      "check",
      "service",
    ]);
  });

  it("says that memory is searched by keyword when there is no model", () => {
    const run = play(at("model"), { type: "absent", job: "model" });
    for (const exists of [true, false])
      for (const search of ["words", "others"] as const)
        expect(
          rowView("model", run, {
            ...knew,
            store: { ...store, exists, search },
          }),
        ).toMatchObject({
          status: "対象外",
          note: {
            text: exists && search === "words" ? SAID.words : SAID.fresh,
            warn: false,
          },
        });
    expect(rowView("check", run, knew)).toMatchObject({
      status: "対象外",
      note: null,
    });
  });

  it("does not call a service that was not started running", () => {
    const run = play(at("service"), { type: "absent", job: "service" });
    expect(rowView("service", run, knew)).toMatchObject({
      status: "待機中",
      ok: false,
      note: { text: "次に記憶を使用する時に自動で起動します" },
    });
    // With no AI app connected, nothing starts it before one is.
    const alone = rowView(
      "service",
      play(at("service"), { type: "absent", job: "service", why: "no_app" }),
      knew,
    );
    expect(alone).toMatchObject({ status: "未起動", ok: false });
    expect(alone.note?.text).toBe(
      "AIアプリの接続後、記憶の使用時に自動で起動します",
    );
  });

  it("warns with the reason, and the AI app it is about", () => {
    const run = play(at("apps"), {
      type: "failed",
      job: "apps",
      row: "apps",
      problem: { reason: "no_command", detail: "", app: "codex" },
    });
    const view = rowView("apps", run, knew);
    expect(view.status).toBe("失敗");
    expect(view.note?.warn).toBe(true);
    expect(view.note?.text).toBe(
      "Codex: AIアプリのコマンドが見つからないため設定を変更していません",
    );
    // A reason this build has no words for is still a failure.
    expect(problemText({ reason: "new", detail: "" })).toBe(
      "処理が完了しませんでした",
    );
    const setup = ["hash_mismatch", "does_not_start", "newer_installed"];
    expect(setup.map((r) => problemText({ reason: r, detail: "" }))).toEqual([
      "ダウンロードしたファイルが破損しています",
      "インストールしたCPersonaの起動に失敗しました",
      "より新しいCPersonaがインストール済みのため中止しました",
    ]);
    // An app's settings can be busy too, which is not another setup.
    const busy = { reason: "busy", detail: "" };
    expect(problemText({ ...busy, app: "codex" })).toMatch(
      /^Codex: 設定の変更/,
    );
    expect(problemText(busy)).toContain("別のセットアップ");
  });
});

describe("the line under the table", () => {
  it("follows the run to its end", () => {
    expect(statusLine(at("runtime"))).toMatchObject({
      text: "Pythonを準備中",
      meta: "",
    });
    expect(statusLine(at("check"))).toEqual({
      text: "ダウンロードしたモデルを検証中",
      meta: "SHA-256",
      violet: true,
    });
    const connecting = play(at("apps"), { type: "connecting", app: "code" });
    expect(statusLine(connecting).meta).toBe("Claude Code");
    const done = play(at("service"), { type: "done", job: "service" });
    expect(statusLine(done).text).toBe("セットアップが完了しました");
  });

  it("does not say that work goes on while it waits or has stopped", () => {
    const stopped = play(at("model"), {
      type: "failed",
      job: "model",
      row: "model",
      problem: { reason: "network", detail: "" },
    });
    expect(statusLine(stopped).text).toBe("セットアップに失敗しました");
    const waiting = play(at("model"), { type: "offer", offer: model });
    expect(statusLine(waiting).text).toBe(
      "埋め込みモデルのダウンロード許可待ち",
    );
    expect(rowView("model", waiting, knew).status).toBe("許可待ち");
    // A step not yet begun is not given the word for a service that waits for its use.
    expect(rowView("check", waiting, knew).status).toBe("未実行");
  });
});

describe("the heading of the step that runs", () => {
  it("says that the setup goes on only while it does", () => {
    expect(runHead(at("model"))).toEqual({
      title: "セットアップ中",
      lead: "完了まで数分かかりますが、画面を閉じても継続します",
    });
    const waiting = play(at("model"), { type: "offer", offer: model });
    expect(runHead(waiting)).toEqual({
      title: "セットアップ中",
      lead: expect.stringContaining("次回CPersona+を開いたときに再開できます"),
    });
    const problem = { reason: "network", detail: "" };
    const stopped = play(at("model"), {
      type: "failed",
      job: "model",
      row: "model",
      problem,
    });
    expect(runHead(stopped)).toEqual({
      title: "セットアップ失敗",
      lead: expect.stringContaining("次回CPersona+を開いたときに再開できます"),
    });
  });

  it("says at the end what is left to do", () => {
    const done = play(at("service"), { type: "done", job: "service" });
    expect(runHead(done)).toEqual({
      title: "セットアップ完了",
      lead: "接続したAIアプリの再起動後にCPersonaを使用できます",
    });
    const alone = play(at("service"), {
      type: "absent",
      job: "service",
      why: "no_app",
    });
    expect(runHead(alone)).toEqual({
      title: "セットアップ完了",
      lead: "左メニューの「接続」でAIアプリを接続後にCPersonaを使用できます",
    });
    // One that starts at its next use has an app to start it.
    const later = play(at("service"), { type: "absent", job: "service" });
    expect(runHead(later).lead).toContain("再起動後に");
  });

  it("does not speak of a connected app where there is none", () => {
    // Another install's app has the service running, or will start it.
    const nobody = { ...at("service"), connected: [] };
    const app = (ours: boolean) => [{ ours }] as Setup["apps"];
    for (const run of [
      play(nobody, { type: "done", job: "service" }),
      play(nobody, {
        type: "absent",
        job: "service",
        why: "starts_on_use",
      }),
    ]) {
      expect(runHead(run, app(false)).lead).toContain("「接続」で");
      // One that was connected before the run is there.
      expect(runHead(run, app(true)).lead).toContain("再起動後に");
      const connected: Run = { ...run, connected: ["code"] };
      expect(runHead(connected, app(false)).lead).toContain("再起動後に");
    }
  });

  it("leaves a service that the user keeps stopped as it is, and says so", () => {
    const run = play(at("service"), {
      type: "absent",
      job: "service",
      why: "held",
    });
    expect(rowView("service", run, knew)).toMatchObject({
      status: "停止中",
      ok: false,
      note: { text: "サービスは停止中で、プロセス画面で起動できます" },
    });
  });

  it("shows what was left to do after a restart, with no app left to connect", () => {
    const run: Run = {
      ...at("service"),
      plan: { apps: [], agreed: false },
      connected: ["code"],
      still: [{ app: "code", left: "plugin" }],
    };
    expect(rowsOf(run)).toContain("apps");
    expect(rowView("apps", run, knew).note?.text).toContain("Claude Code");
  });
});

describe("the step for the model", () => {
  it("offers a download only with what it fetches in view", () => {
    expect(modelStep(knows({ model }))).toEqual({
      state: "offer",
      rows: [
        ["モデル", "bge-m3 (int8)"],
        ["サイズ", "約590MB"],
        ["ダウンロード元", "huggingface.co(ダウンロード後にSHA-256で検証)"],
      ],
      dir: "~/.cembedding/models/bge-m3-int8",
      said: "",
    });
    // Without the size the command's own sentence is shown.
    const vague = { host: null, total: null, statement: "It fetches." };
    expect(
      modelStep(knows({ model: { ...model, offer: vague } })),
    ).toMatchObject({ state: "offer", said: "It fetches." });
    expect(modelStep(knows({ model: { ...model, offer: null } })).state).toBe(
      "later",
    );
  });

  it("tells what is there, what is not yet known and what cannot be done apart", () => {
    const state = (m: Setup["model"]) => modelStep(knows({ model: m })).state;
    expect(state("asking")).toBe("asking");
    expect(state("missing")).toBe("absent");
    expect(state({ state: "unavailable" })).toBe("absent");
    expect(state("failed")).toBe("later");
    expect(state({ state: "not_set_up" })).toBe("later");
    expect(state({ ...model, state: "ready", offer: null })).toBe("ready");
    expect(state({ ...model, state: "damaged" })).toBe("offer");
  });

  it("offers no model that nothing would use", () => {
    const ready: ModelAnswer = { ...model, state: "ready", offer: null };
    const cases = (["words", "others"] as const).flatMap((search) =>
      ([model, ready, "asking"] as const).map((m) => [search, m] as const),
    );
    for (const [search, m] of cases) {
      const state = knows({ store: { ...store, search }, model: m });
      expect(modelStep(state)).toEqual({ state: "absent" });
      expect(steps(state).map((s) => s.sub)).toEqual([
        "既存の記録先を使用",
        "対象外",
        "AIアプリを選択",
        "Python・CPersona",
      ]);
    }
    const offered = steps(knows({ model })).map((s) => [s.label, s.sub]);
    expect(offered[3]).toEqual(["インストール", "Python・CPersona・モデル"]);
    // Until the store is known, nothing is said either way.
    expect(modelStep(knows({ store: "asking", model })).state).toBe("asking");
    expect(modelStep(knows({ store: "failed", model })).state).toBe("offer");
    // Nor of the store before, while the choice of another one is being kept.
    expect(modelStep(knows({ keeping: "/new.db", model })).state).toBe(
      "asking",
    );
    expect(modelStep(knows({ keeping: "/s.db", model })).state).toBe("offer");
    // With a CPersona that cannot use the model, none of them has it: nothing turns round.
    const words = { ...store, search: "words" as const };
    const without = knows({ store: words, keeping: "/new.db", model });
    expect(modelStep(without)).toEqual({ state: "absent" });
    expect(noModel(goesOnWith(without))).toBe(SAID.fresh);
    const can = { ...words, search: "others" as const, embeds: true };
    const turning = knows({ store: can, keeping: "/new.db", model });
    expect(modelStep(turning).state).toBe("asking");
  });

  it("says why it gets none", () => {
    for (const exists of [true, false]) {
      expect(noModel({ ...store, exists, search: "words" })).toBe(
        exists ? SAID.words : SAID.fresh,
      );
      // Another install's settings decide it, so only a new store is told of.
      expect(noModel({ ...store, exists, search: "others" })).toBe(SAID.fresh);
    }
    // The app's settings have it searched by meaning, but there is no model to do it.
    expect(noModel(store)).toBe(SAID.words);
    expect(noModel("failed")).toBe(SAID.fresh);
    // With a CPersona that can use the model, it is the store's settings that leave it out.
    const embeds = { ...store, embeds: true };
    expect(noModel({ ...embeds, search: "others" })).toBe(SAID.elsewhere);
    expect(noModel(embeds)).toBe(SAID.words);
  });

  it("asks in a sentence once the run is at the download", () => {
    expect(offerText(model, store)).toBe(
      "huggingface.coから約590MBをダウンロードします。保存先は~/.cembedding/models/bge-m3-int8です。",
    );
    expect(offerText({ state: "absent" }, store)).toBe(
      "埋め込みモデルをダウンロードします。",
    );
  });
});

describe("the other steps", () => {
  it("name the store that is used, and only what is known of it", () => {
    const first = (more: Partial<Setup>) => {
      const { label, sub } = steps(knows(more))[0];
      return [label, sub];
    };
    expect(first({})).toEqual(["記録先の選択", "既存の記録先を使用"]);
    expect(first({ pickedStore: "new" })).toEqual(["記録先の選択", "新規作成"]);
    // The new one was chosen before the app was started again.
    const chosen = { ...store, path: "/new.db", exists: false };
    expect(first({ store: chosen })).toEqual(["記録先の選択", "新規作成"]);
    // With none there is nothing to choose.
    const none = { ...chosen, existing: null };
    expect(first({ store: none, pickedStore: "existing" })).toEqual([
      "記録先",
      "新規作成",
    ]);
    expect(first({ store: "failed" })).toEqual(["記録先", ""]);
    expect(lastUsed("2026-12-20T20:00:00+00:00")).toBe(
      "最終使用日は2026-12-21です",
    );
    expect(lastUsed(null)).toBe("");
  });

  it("name the AI apps that keep another store, where they are known", () => {
    for (const choice of ["existing", "new"] as const)
      expect(notShared(choice, ["cursor", "code"])).toBe(
        "別の記録先を使用中のAIアプリ(Claude Code、Cursor)とは記憶を共有しません",
      );
    expect(notShared("new", [])).toBe(
      "別の記録先を使用中のAIアプリとは記憶を共有しません",
    );
    // With the store that is there, memories are shared unless an app is known to be apart.
    expect(notShared("existing", [])).toBe("");
  });

  it("say why an AI app cannot be connected", () => {
    const app = {
      id: "code",
      present: true,
      ours: false,
      other: false,
      unreadable: false,
    } as AppRow;
    const rows = [
      app,
      { ...app, blocked: "not_set_up" },
      { ...app, present: false },
      { ...app, ours: true },
      { ...app, other: true },
      { ...app, unreadable: true },
      { ...app, blocked: "store_settings" },
      { ...app, blocked: "store_settings_last" },
      { ...app, blocked: "something new" },
    ];
    const notes = (rows as AppRow[]).map(appNote);
    expect(notes[1]).toBe(notes[0]);
    expect(new Set(notes).size).toBe(8);
    expect(notes[2]).toBe("このPCでは検出されませんでした");
    expect(notes[3]).toBe("MCPの設定を1行追加済みです");
    expect(notes[4]).toBe(
      "CPersona+以外でインストールしたCPersonaを使用中です",
    );
    // Both send the user to the first step, each for its own reason.
    expect(notes.slice(6, 8)).toEqual([
      "同じ記録先の設定が異なるため、手順1で別の記録先を選択してください",
      "記録先の前回の設定と異なるため、手順1で別の記録先を選択してください",
    ]);
  });

  it("say of CPersona's plugin what connecting does, and what it removes", () => {
    const note = (plugin: AppRow["plugin"], ours = false) =>
      appNote({
        id: "code",
        present: true,
        ours,
        other: false,
        unreadable: false,
        blocked: null,
        plugin,
      } as AppRow);
    const OFF = "MCPの設定1行とプラグインをインストールします";
    expect(note(null)).toBe("MCPの設定を1行追加します");
    expect(note("absent")).toBe(OFF);
    expect(note("other")).toBe(
      "別の配布元のCPersonaプラグインを削除し、CPersona+のプラグインをインストールします",
    );
    // Its plugin alone, left by a connection that was taken away.
    expect(note("installed")).toBe(
      "MCPの設定はなく、CPersona+のプラグインのみインストール済みです",
    );
    const ON = "MCPの設定1行とプラグインをインストール済みです";
    expect(note("unapproved", true)).toBe(ON);
    // What the setup has no button for is left to the screen that connects the apps.
    expect(note("absent", true)).toBe("MCPの設定を1行追加済みです");
  });
});
