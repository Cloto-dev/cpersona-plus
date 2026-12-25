// The screens the window can show, in the order and with the names of the design prototype.
import type { ReactNode } from "react";

export type View = "mem" | "conn" | "proc" | "set";

export type MemoryScreen =
  | "overview"
  | "list"
  | "episodes"
  | "profiles"
  | "entities"
  | "network"
  | "health"
  | "history";

export type SettingsSection =
  "general" | "model" | "network" | "report" | "about";

type MemoryEntry =
  { heading: string } | { id: MemoryScreen; label: string; icon: ReactNode };

export const MEMORY_SCREENS: MemoryEntry[] = [
  {
    id: "overview",
    label: "概要",
    icon: (
      <>
        <rect x="3" y="3" width="6" height="6" rx="1" />
        <rect x="11" y="3" width="6" height="6" rx="1" />
        <rect x="3" y="11" width="6" height="6" rx="1" />
        <rect x="11" y="11" width="6" height="6" rx="1" />
      </>
    ),
  },
  { heading: "記録" },
  { id: "list", label: "記憶", icon: <path d="M4 5h12M4 10h12M4 15h8" /> },
  {
    id: "episodes",
    label: "エピソード",
    icon: (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M10 6v4l3 2" />
      </>
    ),
  },
  {
    id: "profiles",
    label: "プロフィール",
    icon: (
      <>
        <circle cx="10" cy="7" r="3" />
        <path d="M4 17c.8-3.2 3.2-5 6-5s5.2 1.8 6 5" />
      </>
    ),
  },
  { heading: "つながり" },
  {
    id: "entities",
    label: "エンティティ",
    icon: (
      <>
        <path d="M3 10.5V4h6.5l7.5 7.5-6.5 6.5z" />
        <circle cx="6.5" cy="7.5" r="1" />
      </>
    ),
  },
  {
    id: "network",
    label: "グラフビュー",
    icon: (
      <>
        <circle cx="5" cy="14" r="2" />
        <circle cx="15" cy="14" r="2" />
        <circle cx="10" cy="5" r="2" />
        <path d="M6.2 12.4 8.9 6.7M13.8 12.4 11.1 6.7M7 14h6" />
      </>
    ),
  },
  { heading: "管理" },
  {
    id: "health",
    label: "記録先の状態",
    icon: <path d="M2 10h3.5l2-5 4 10 2-5H18" />,
  },
  {
    id: "history",
    label: "履歴",
    icon: (
      <>
        <path d="M3.5 10a6.5 6.5 0 1 0 2-4.7" />
        <path d="M3 3.5v3h3" />
        <path d="M10 6.5V10l2.5 1.5" />
      </>
    ),
  },
];

export function memoryTitle(screen: MemoryScreen): string {
  for (const entry of MEMORY_SCREENS)
    if ("id" in entry && entry.id === screen) return entry.label;
  return "";
}

export const SETTINGS_SECTIONS: [SettingsSection, string][] = [
  ["general", "一般"],
  ["model", "埋め込みモデル"],
  ["network", "外部通信"],
  ["report", "不具合報告"],
  ["about", "このアプリについて"],
];

export const CONNECTION_FILTERS: ["all" | "on" | "off", string][] = [
  ["all", "すべて"],
  ["on", "接続済み"],
  ["off", "未接続"],
];
