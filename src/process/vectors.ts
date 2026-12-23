// The row for the embeddings of the store on the process screen: when its service is asked
// about them, and what the row says.
import { fmt } from "../format";
import type { Act, ProcessState } from "./data";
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
  /** The store is searched without them. */
  | { kind: "off" }
  | {
      kind: "counts";
      repairing: boolean;
      fill: "disabled" | "running" | "queued" | "paused_backend" | "idle";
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

/** How long after an answer the next is asked for, while there is a reason to. */
export const ASK_AGAIN_MS = 5000;
/** How often in a row the service may put the question off before it counts as one that
 *  cannot be read. */
export const PUT_OFF_MAX = 6;

/**
 * Keeps what is known of a store's embeddings up to date for as long as the store is
 * shown. The question is use of the store's service, which has to read every vector for it.
 * So it is asked when the store is first shown, when its service was started or stopped,
 * when `page`, the window, gets the focus and after a press; and again and again only while
 * embeddings are being made, or while the service puts it off.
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
  // Until the press has ended the app's process may not have heard of it yet.
  let adding = false;
  let service: number | null | undefined;
  let looking: ReturnType<typeof looks> | null = null;

  const now = (): Answer | null =>
    answer && adding ? { ...answer, press: "doing" } : answer;
  const look = () =>
    ask().then(
      (heard) => {
        if (!live) return;
        putOff = heard.said.kind === "later" ? putOff + 1 : 0;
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
    return putOff > 0 || (known && working(known)) ? ASK_AGAIN_MS : null;
  };
  const focused = () => looking?.now();
  page.addEventListener("focus", focused);

  return {
    /** The store's service is the one started at `started`, null while none runs. */
    service(started: number | null) {
      if (looking && started === service) return;
      service = started;
      if (looking) looking.now();
      else looking = looks(look, again);
    },
    /** Has the missing embeddings made. */
    press() {
      if (adding) return;
      adding = true;
      tell(now());
      const over = () => {
        adding = false;
        looking?.now();
      };
      add().then(over, over);
      looking?.now();
    },
    end() {
      live = false;
      page.removeEventListener("focus", focused);
      looking?.stop();
    },
  };
}

export interface VectorsRow {
  /** The mark of a service's state that stands for this one, and the word beside it. */
  mark: ProcessState;
  word: string;
  description: string;
  /** What came of the last press, where that is a problem. */
  problem: string | null;
  /** Whether the missing embeddings can be made now. */
  canAdd: boolean;
}

function problem(press: Answer["press"]): string | null {
  switch (press) {
    case "failed":
      return "埋め込みの追加を完了できませんでした。完了した分は保存されています。";
    case "busy":
      return "ほかの修復が実行中のため、追加を開始できませんでした。後ほど再度お試しください。";
    default:
      return null;
  }
}

/** The filled mark is for what is in order or at work, the bars for what goes on by itself
 *  later, and the ring for the rest. */
function state(
  answer: Answer,
): Pick<VectorsRow, "mark" | "word" | "description"> {
  const { said, press } = answer;
  switch (said.kind) {
    case "stopped":
      return {
        mark: "paused",
        word: "不明",
        description: "CPersonaサービスが停止しているため、状態は不明です。",
      };
    case "off":
      return {
        mark: "paused",
        word: "無効",
        description:
          "この記録先では埋め込みが無効に設定されており、キーワード検索のみが使用されます。",
      };
    case "counts":
      break;
    default:
      return {
        mark: "paused",
        word: "読取不可",
        description:
          "CPersonaサービスは実行中ですが、状態を読み取れませんでした。",
      };
  }
  const left = fmt(said.remaining);
  if (said.repairing || press === "doing")
    return {
      mark: "running",
      word: "修復中",
      description: `記録先の修復が実行されています。進捗は不明で、残り${left}件です。`,
    };
  // Before what the fill does: one that waits for the embedding server says so until it
  // looks again, also when a repair made the last ones meanwhile.
  if (said.remaining === 0)
    return {
      mark: "running",
      word: "完了",
      description: "すべての記憶とエピソードに埋め込みがあります。",
    };
  switch (said.fill) {
    case "running":
      return {
        mark: "running",
        word: "追加中",
        description: `埋め込みが自動で追加されています。${fmt(said.total)}件のうち${fmt(said.done)}件が完了しています。`,
      };
    case "queued":
      return {
        mark: "stopped",
        word: "待機中",
        description: `埋め込みの追加を待機しています。残り${left}件です。`,
      };
    case "paused_backend":
      return {
        mark: "stopped",
        word: "中断中",
        description: `埋め込みサーバーを使用できないため、追加が中断されています。残り${left}件で、使用可能になると自動で再開されます。`,
      };
    default:
      return {
        mark: "paused",
        word: "未追加",
        description: `埋め込みのない記録が${left}件あります。自動追加は停止しており、これらの記録はキーワード検索でのみ見つかります。`,
      };
  }
}

/** The row, or null where the store's CPersona is not known to tell of its embeddings: one
 *  that does not has nothing to show, and one never read may be such a one. */
export function vectorsRow(answer: Answer | null): VectorsRow | null {
  if (!answer?.known) return null;
  const { said, press } = answer;
  const row = state(answer);
  const missing = said.kind === "counts" && said.remaining > 0;
  if (missing && said.failed > 0)
    row.description += `追加に失敗した記録が${fmt(said.failed)}件あります。`;
  return {
    ...row,
    problem: problem(press),
    canAdd: missing && !working(answer),
  };
}
