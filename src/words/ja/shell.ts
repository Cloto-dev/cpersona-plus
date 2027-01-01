// What the window's frame and the pieces all the screens share say, in Japanese.
import type { Filter } from "../../connections/apps";
import type { MemoryScreen, SettingsSection, View } from "../../screens";
import { update } from "./update";

const views: Record<View, string> = {
  mem: "記憶",
  conn: "接続",
  proc: "プロセス",
  set: "設定",
};

/** The names of the screens in a side list, which are their titles too. */
const screens: Record<MemoryScreen, string> = {
  overview: "概要",
  list: "記憶",
  episodes: "エピソード",
  profiles: "プロフィール",
  entities: "エンティティ",
  network: "グラフビュー",
  health: "記録先の状態",
  history: "履歴",
};

const sections: Record<SettingsSection, string> = {
  general: "一般",
  graph: "グラフビュー",
  network: "外部通信",
  cpersona: "CPersona",
  model: "埋め込みモデル",
  update: update.section,
  report: "不具合報告",
  about: "このアプリについて",
};

const filters: Record<Filter, string> = {
  all: "すべて",
  on: "接続済み",
  off: "未接続",
};

export const shell = {
  /** The rail at the window's left. */
  rail: "表示",
  views,
  connectionsMeans: "AIアプリとの接続",
  search: "検索",
  searchWith: (keys: string) => `検索(${keys})`,
  searchRefused:
    "実行中のCPersonaのバージョンが古いため、検索を使用できません。",

  screens,
  /** The small headings between them. */
  screenGroups: { records: "記録", links: "つながり", manage: "管理" },
  sections,
  sectionGroups: { app: "アプリ", memory: "記憶", support: "サポート" },
  filters,

  /** The button that reads again what could not be read. */
  again: "再読み込み",
  asking: "確認中…",
  noService: "CPersonaサービスに接続できません",
  appOnly: "この画面はCPersona+アプリでのみ使用できます",
  /** The end of a list whose next page could not be read. */
  cut: "続きの読み込みに失敗しました",
  openConnections: "AIアプリとの接続を開く",
  /** The menu of the row called `of`. */
  moreOf: (of: string) => `${of}のその他の操作`,
};
