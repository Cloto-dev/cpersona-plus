// The list of tools a store shows AI apps, as `/api/v1/tool-surface` answers it.

export type ToolChoice = "default" | "full";

export interface ToolSurface {
  /** The list an AI app that connects next is shown: the short one is "default". */
  surface: ToolChoice;
  /** What decided it, first asked first. */
  decided_by: "connection" | "server" | "store_choice" | "store_age";
  /** The store's own choice, whether or not it is what decided. */
  store_choice: ToolChoice | null;
}

const LISTS = ["default", "full"];
const DECIDERS = ["connection", "server", "store_choice", "store_age"];

/** Reads the answer; null when it is not one this app knows, about which nothing true
 *  could be said. */
export function readToolSurface(answer: unknown): ToolSurface | null {
  const a = answer as Partial<ToolSurface> | null;
  if (typeof a !== "object" || a === null) return null;
  const known =
    LISTS.includes(a.surface as string) &&
    DECIDERS.includes(a.decided_by as string) &&
    (a.store_choice === null || LISTS.includes(a.store_choice as string));
  return known ? (a as ToolSurface) : null;
}

/** The list the switch turns to. */
export const otherList = (s: ToolSurface): ToolChoice =>
  s.surface === "default" ? "full" : "default";

/** Whether the store has a say: neither the connection's setting nor the server's
 *  decided. */
export const storeDecides = (s: ToolSurface) =>
  s.decided_by === "store_choice" || s.decided_by === "store_age";

/** What decided the list, in words. When the store did, the sentence is about the store
 *  and follows its path. */
export function decidedText(by: ToolSurface["decided_by"]): string {
  switch (by) {
    case "connection":
      return "接続の設定(CPERSONA_TOOL_SURFACE)で指定されているため、ここでは変更できません。";
    case "server":
      return "CPersonaサービスの設定(CPERSONA_TOOL_SURFACE)で指定されているため、ここでは変更できません。";
    case "store_choice":
      return "の設定です。AIアプリ側の設定で一覧が指定されている場合は、その指定が優先されます。";
    case "store_age":
      return "の初期設定です。AIアプリ側の設定で一覧が指定されている場合は、その指定が優先されます。";
  }
}
