// What the settings screen's "embedding model" section shows, worked out from what the
// app's process found out about the model (the `embedding_status` command).
import { fmt, hm, when, ymd } from "../format";

/** How far a download is, or that the whole files are being read, which has no amount. */
export interface EmbeddingProgress {
  received: number;
  total: number | null;
  stage: "download" | "verify";
}

/** What the `embedding_status` command answers. */
export interface EmbeddingStatus {
  state:
    | "not_set_up"
    | "unavailable"
    | "absent"
    | "outdated"
    | "incomplete"
    | "damaged"
    | "ready";
  model: string | null;
  /** The folder the model is kept in. */
  dir: string | null;
  /** The model's bytes in that folder now: all of it when it is ready, else what a
   *  download does not have to fetch again. */
  received: number;
  /** What a download would fetch; the host and the size are null when CPersona words
   *  its sentence in a way the app does not know. */
  offer: {
    host: string | null;
    total: number | null;
    statement: string;
  } | null;
  /** When the whole files were last found to match, in seconds since 1970; null when
   *  they were not read since the app started. */
  verified_at: number | null;
  running: EmbeddingProgress | null;
  failure: { reason: string; detail: string } | null;
}

const MB = 1_000_000;

/** A model's name as the prototype writes it: `bge-m3-int8` as `bge-m3 (int8)`. */
export const modelName = (model: string) =>
  model.replace(/-(int\d+)$/, " ($1)");

/** A size to the nearest 10 MB, as CPersona says it to the nearest MiB. */
export const sizeText = (bytes: number) =>
  `約${fmt(Math.round(bytes / (10 * MB)) * 10)}MB`;

/** What came in so far, of how much where that is known. */
export function amountText(received: number, total: number | null): string {
  const mb = (bytes: number) => fmt(Math.floor(bytes / MB));
  return total === null
    ? `${mb(received)} MB`
    : `${mb(received)} / ${mb(total)} MB`;
}

/** The share of a progress bar that is filled, in percent; null where there is no total
 *  to measure against. */
export function filled(p: EmbeddingProgress): number | null {
  return p.total ? Math.min(100, (p.received / p.total) * 100) : null;
}

/** The model's size: what a download fetches while one is offered or runs, else what is
 *  there once it is in place. */
export function modelSize(s: EmbeddingStatus): number | null {
  if (s.offer) return s.offer.total;
  return s.state === "ready" ? s.received : null;
}

/** The state in words, and whether it is a problem. */
export function checkText(
  s: EmbeddingStatus,
  now: Date,
): { text: string; warn: boolean } {
  const plain = (text: string) => ({ text, warn: false });
  const problem = (text: string) => ({ text, warn: true });
  if (s.running)
    return plain(s.running.stage === "verify" ? "検証中" : "ダウンロード中");
  switch (s.state) {
    case "ready": {
      // CPersona calls a model ready by its files' sizes. They matched when it was
      // installed, but a file can have been damaged since.
      if (s.verified_at === null)
        return plain("SHA-256未検証(ファイルサイズは一致)");
      const at = new Date(s.verified_at * 1000);
      const day = ymd(at) === ymd(now) ? `今日${hm(at)}` : when(at);
      return plain(`SHA-256一致(${day})`);
    }
    case "damaged":
      return problem("SHA-256不一致(ファイルが破損しています)");
    case "incomplete":
      return problem("不足しているファイルがあります");
    case "outdated":
      return problem("現在のCPersonaが使用するモデルと異なります");
    default:
      return plain(
        s.received > 0
          ? `ダウンロードが完了していません(${amountText(s.received, s.offer?.total ?? null)})`
          : "未ダウンロード",
      );
  }
}

/** Whether there are whole files to check again. */
export const canVerify = (s: EmbeddingStatus) =>
  s.state === "ready" || s.state === "damaged";

/** The button that asks to download; null when there is nothing to offer. */
export function downloadLabel(s: EmbeddingStatus): string | null {
  if (!s.offer) return null;
  if (s.state !== "absent") return "もう一度ダウンロード";
  return s.received > 0 ? "ダウンロードを再開" : "ダウンロード";
}

/** What a press of one of the download's buttons does: whether the question whether to
 *  download is open after it, and whether a download starts. Only agreeing starts one, and
 *  only while the question is open. */
export type Press = "download" | "agree" | "cancel";
export function pressed(
  asking: boolean,
  button: Press,
): { asking: boolean; start: boolean } {
  return { asking: button === "download", start: asking && button === "agree" };
}

/** What the user is asked to agree to: from where, how much, and that a download that
 *  stops is continued. CPersona's own sentence stands in when the app cannot read the
 *  host and the size from it. */
export function consentText(
  offer: NonNullable<EmbeddingStatus["offer"]>,
): string {
  const what =
    offer.host !== null && offer.total !== null
      ? `${offer.host}から${sizeText(offer.total)}をダウンロードします。`
      : `${offer.statement} `;
  return `${what}中断した場合も、続きから再開できます。`;
}

/** Why a download stopped, and what helps. */
export function failureText(reason: string): string {
  switch (reason) {
    case "network":
      return "ダウンロードが中断されました。ネットワーク接続を確認してください。ダウンロード済みの部分は保持されています。";
    case "hash_mismatch":
      return "ダウンロードしたファイルのSHA-256が一致しなかったため、ファイルを削除しました。もう一度ダウンロードしてください。";
    case "disk_full":
      return "ディスクの空き容量が不足しているため、ダウンロードできませんでした。";
    case "permission":
      return "保存先に書き込めないため、ダウンロードできませんでした。";
    default:
      return "ダウンロードできませんでした。";
  }
}

/** The records a store holds without a vector, by kind. */
export interface Missing {
  memories: number;
  episodes: number;
}

/** Reads the counts from what `/api/v1/state` answers; null when they are not there. */
export function readMissing(answer: unknown): Missing | null {
  const count = (kind: string) => {
    const part = (answer as Record<string, unknown> | null)?.[kind];
    const n = (part as Record<string, unknown> | null | undefined)
      ?.without_embedding;
    return typeof n === "number" ? n : null;
  };
  const memories = count("memories");
  const episodes = count("episodes");
  return memories === null || episodes === null ? null : { memories, episodes };
}

export function missingText({ memories, episodes }: Missing): string {
  const all = `${fmt(memories + episodes)}件`;
  return memories + episodes
    ? `${all}(記憶${fmt(memories)}件、エピソード${fmt(episodes)}件)`
    : all;
}
