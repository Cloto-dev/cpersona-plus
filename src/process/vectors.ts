// The row for the embeddings of the store on the process screen: when its service is asked
// about them, and what the row says.
import { fmt } from "../format";
import { modelName } from "../settings/embedding";
import type { Act, Line, ProcessState } from "./data";
import { looks } from "./looks";

/** What the store's service said of its embeddings, or why it did not. */
export type Said =
  /** Its CPersona does not tell of them. */
  | { kind: "silent" }
  /** It does not run. */
  | { kind: "stopped" }
  /** It is to be asked again in a moment. */
  | { kind: "later" }
  | { kind: "unreadable" }
  /** The store is searched without them, as its settings say. */
  | { kind: "off" }
  /** The store is searched without them, as there is no model yet. */
  | { kind: "not_set_up" }
  /** The same although the model is there: the CPersona that runs the service, which an AI
   *  app started, has no embedding server beside it. */
  | { kind: "no_server" }
  /** The same while the user keeps the embedding server stopped. */
  | { kind: "held" }
  | {
      kind: "counts";
      repairing: boolean;
      fill: "disabled" | "running" | "queued" | "paused_backend" | "idle";
      /** Whether nothing is known to be wrong with the embedding server: it is in use, is
       *  starting, or is started by its next use, or it was not asked yet. */
      server_ok: boolean;
      done: number;
      total: number;
      remaining: number;
      failed: number;
    };

/** What the `vectors` command answers. */
export interface Answer {
  said: Said;
  /** Whether the store's CPersona told of them when it last could be read. */
  known: boolean;
  /** The model that makes them, as it was last told; null where none is known. */
  model: string | null;
  /** Whether another computer makes them; null where CPersona does not say. */
  remote?: boolean | null;
  /** What the button's last press does, or could not do. */
  press: Act["stage"] | null;
}

/** Whether something makes embeddings now. A fill waits in CPersona's queue between two
 *  stretches of its work, so one that waits there is under way too. */
function working({ said, press }: Answer): boolean {
  if (press === "doing") return true;
  if (said.kind !== "counts") return false;
  return said.repairing || said.fill === "running" || said.fill === "queued";
}

/** Whether the fill stopped for the embedding server, to look again by itself after a
 *  while. It does so too once a server that was kept stopped is started. */
function parked({ said }: Answer): boolean {
  return (
    said.kind === "held" ||
    (said.kind === "counts" &&
      said.fill === "paused_backend" &&
      said.remaining > 0)
  );
}

/** Whether it does so although nothing is wrong with the server: one that was starting, or
 *  busy with a search. The fill then only waits for its own next look. */
function resuming({ said }: Answer): boolean {
  return (
    said.kind === "counts" && said.fill === "paused_backend" && said.server_ok
  );
}

/** How long after an answer the next is asked for, while there is a reason to. */
export const ASK_AGAIN_MS = 5000;
/** The same while the fill waits for the embedding server: the waits CPersona has between
 *  its own looks at that server. They begin anew when something changed; after the last
 *  nothing is asked, as an outage can last and an idle service is to stop by itself. */
export const PARKED_MS = [30_000, 60_000, 120_000, 300_000];
/** For how long after the embedding server was started the first of the two holds for a fill
 *  that waits as well. CPersona looks every few seconds whether the user started it, and
 *  the fill then goes on once the server has read its model. */
export const JUST_STARTED_MS = 20_000;
/** How often in a row the service may put the question off before it counts as one that
 *  cannot be read. */
export const PUT_OFF_MAX = 6;

/** Whether records got their embedding, or the embedding server can be used again. */
function changed(before: Said | undefined, now: Said): boolean {
  return (
    before?.kind === "counts" &&
    now.kind === "counts" &&
    (before.remaining !== now.remaining || before.server_ok !== now.server_ok)
  );
}

/**
 * Keeps what is known of a store's embeddings up to date for as long as the store is
 * shown. The question is use of the store's service, which has to read every vector for it.
 * So it is asked when the store is first shown, when its service was started or stopped or
 * the embedding server was held or started, when `page`, the window, gets the focus and
 * after a press; and again and again only while
 * embeddings are being made, or while the service puts it off. While the fill waits for the
 * embedding server it is asked a few times more: at first as often, where that server was
 * started a moment ago, and then ever more rarely.
 */
export function followVectors(
  ask: () => Promise<Answer>,
  add: () => Promise<unknown>,
  tell: (answer: Answer | null) => void,
  page: EventTarget,
) {
  let live = true;
  let answer: Answer | null = null;
  let putOff = 0;
  // How often it was asked for a fill that waits, since something last changed.
  let waits = 0;
  // Until the press has ended the app's process may not have heard of it yet.
  let adding = false;
  let service: number | null | undefined;
  let without = false;
  // Until when the embedding server counts as just started, on the page's clock.
  let fresh = 0;
  let looking: ReturnType<typeof looks> | null = null;

  const now = (): Answer | null =>
    answer && adding ? { ...answer, press: "doing" } : answer;
  const look = () =>
    ask().then(
      (heard) => {
        if (!live) return;
        putOff = heard.said.kind === "later" ? putOff + 1 : 0;
        if (changed(answer?.said, heard.said)) waits = 0;
        if (putOff === 0) answer = heard;
        else if (putOff >= PUT_OFF_MAX) {
          putOff = 0;
          answer = { ...heard, said: { kind: "unreadable" } };
        }
        // What was known stands until then, but for the press, which the app knows itself.
        else if (answer) answer = { ...answer, press: heard.press };
        tell(now());
      },
      // The app's own process could not ask.
      () => {},
    );
  const again = () => {
    const known = now();
    if (putOff > 0 || (known && working(known))) return ASK_AGAIN_MS;
    if (!known || !parked(known)) return null;
    if (performance.now() < fresh) return ASK_AGAIN_MS;
    return PARKED_MS[waits++] ?? null;
  };
  const lookNow = () => {
    waits = 0;
    looking?.now();
  };
  page.addEventListener("focus", lookNow);

  return {
    /** The store's service is the one started at `started`, null while none runs. `off`:
     *  the user has the embedding server kept stopped, whether or not one runs all the same,
     *  or it is only being started. */
    service(started: number | null, off = false) {
      if (looking && started === service && off === without) return;
      if (off !== without)
        fresh = off ? 0 : performance.now() + JUST_STARTED_MS;
      service = started;
      without = off;
      if (looking) lookNow();
      else looking = looks(look, again);
    },
    /** Has the missing embeddings made. */
    press() {
      if (adding) return;
      adding = true;
      tell(now());
      const over = () => {
        adding = false;
        lookNow();
      };
      add().then(over, over);
      lookNow();
    },
    end() {
      live = false;
      page.removeEventListener("focus", lookNow);
      looking?.stop();
    },
  };
}

/** A word beside a row's name, and what it means. */
export interface Tag {
  label: string;
  title: string;
}

const REMOTE: Tag = {
  label: "リモート",
  title: "埋め込みの計算は別のコンピューター上で行われます",
};

export interface VectorsRow extends Line {
  /** What the row is called: the model, as each has its own embeddings. */
  name: string;
  /** What is said beside the name. */
  tag?: Tag;
  /** The mark of a service's state that stands for this one. */
  mark: ProcessState;
  /** What its button does: make the missing embeddings, or open the model's settings, or
   *  the connections, where an AI app can be switched to the app's CPersona. */
  main: "add" | "model" | "connections" | null;
}

/** The filled mark is for what is in order or at work, the bars for what goes on by itself
 *  later, and the ring for the rest. */
function state(answer: Answer): Pick<VectorsRow, "mark" | "line" | "warn"> {
  const { said, press } = answer;
  switch (said.kind) {
    case "stopped":
      return {
        mark: "paused",
        line: "サービスが実行中でないため埋め込みの状態を確認できません",
        warn: false,
      };
    case "off":
      return {
        mark: "paused",
        line: "この記録先の埋め込みは無効で、検索はキーワード検索のみです",
        warn: false,
      };
    case "not_set_up":
      return {
        mark: "paused",
        line: "埋め込みモデルが未ダウンロードで、検索はキーワード検索のみです",
        warn: true,
      };
    case "no_server":
      return {
        mark: "paused",
        line: "別の方法でインストールしたCPersonaがCEmbeddingに非対応のため、検索はキーワード検索のみです",
        warn: true,
      };
    case "held":
      return {
        mark: "paused",
        line: "CEmbeddingが停止中のため、検索はキーワード検索のみです",
        warn: false,
      };
    case "counts":
      break;
    default:
      return {
        mark: "paused",
        line: "埋め込みの状態の取得に失敗しました",
        warn: true,
      };
  }
  const left = fmt(said.remaining);
  if (said.repairing || press === "doing")
    return {
      mark: "running",
      line: `修復・追加中、残り${left}件です`,
      warn: false,
    };
  // Before what the fill does: one that waits for the embedding server says so until it
  // looks again, also when a repair made the last ones meanwhile. That server then worked;
  // with one that does not, a search is by keyword although no record lacks its embedding.
  if (said.remaining === 0)
    return said.server_ok
      ? { mark: "running", line: "埋め込み追加済み", warn: false }
      : {
          mark: "stopped",
          line: "埋め込みモデルが使用不可のため、検索はキーワード検索のみです",
          warn: true,
        };
  switch (resuming(answer) ? "queued" : said.fill) {
    case "running":
      return {
        mark: "running",
        line: `追加中、${fmt(said.total)}件中${fmt(said.done)}件完了`,
        warn: false,
      };
    case "queued":
      return {
        mark: "stopped",
        line: `追加待ち、残り${left}件です`,
        warn: false,
      };
    case "paused_backend":
      return {
        mark: "stopped",
        line: `埋め込みモデルが使用不可のため中断中、残り${left}件です`,
        warn: true,
      };
    default:
      // Those that failed are told of only here, where nothing is to make them any more.
      return said.failed > 0
        ? {
            mark: "paused",
            line: `${fmt(said.failed)}件の追加に失敗、未追加は合計${left}件です`,
            warn: true,
          }
        : {
            mark: "paused",
            line: `埋め込みのない記録が${left}件、自動追加は停止中です`,
            warn: false,
          };
  }
}

/** Where the user is sent by a row that says what is missing. */
const LEADS: Partial<Record<Said["kind"], "model" | "connections">> = {
  not_set_up: "model",
  no_server: "connections",
};

/** What came of the last press, where that is a problem. It takes the state's place in the
 *  line for as long as nothing makes the missing ones, as it stays until the next press. */
const PROBLEM: Partial<Record<Act["stage"], string>> = {
  failed: "追加が途中で失敗しましたが、追加済みの分は保存済みです",
  busy: "記録先の修復中のため埋め込みを追加できませんでした",
};

/** The row, or null where the store's CPersona is not known to tell of its embeddings: one
 *  that does not has nothing to show, and one never read may be such a one. */
export function vectorsRow(answer: Answer | null): VectorsRow | null {
  if (!answer?.known) return null;
  const { said, press } = answer;
  const problem = press && PROBLEM[press];
  const missing = said.kind === "counts" && said.remaining > 0;
  const canAdd = missing && !working(answer) && !resuming(answer);
  return {
    name: answer.model ? modelName(answer.model) : "埋め込みモデル",
    ...(answer.remote && { tag: REMOTE }),
    ...state(answer),
    ...(canAdd && problem && { line: problem, warn: true }),
    main: canAdd ? "add" : (LEADS[said.kind] ?? null),
  };
}
