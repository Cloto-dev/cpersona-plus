// What the profile screen and the picker of an agent's mark say, in Japanese.
import type { Fig } from "../../agentIcons";

/** The patterns' names, as the picker labels them. */
const figs: Record<Fig, string> = {
  stripes: "縞",
  crescent: "三日月",
  ring: "輪",
  diamond: "菱形",
  quarters: "四分割",
};

export const profiles = {
  agents: (n: number) => `エージェント${n}件`,
  pictures: "アイコンの画像(PNG・JPEG・WebP)はこのPCのみに保存されます。",
  none: "エージェントはありません",
  memories: (n: number) => `記憶${n}件`,
  latest: (date: string) => `最新: ${date}`,

  icon: "アイコン",
  auto: "自動",
  autoMeans: "名前から自動設定",
  figs,
  choosePicture: "画像を選択",
  changePicture: "画像を変更",

  /** Why a picture could not be put in. */
  refused: {
    type: "この形式の画像は使用できません。PNG・JPEG・WebPの画像を選択してください。",
    size: "画像が大きすぎます。10MB以下の画像を選択してください。",
    unreadable: "画像を読み込めませんでした。",
  },
};
