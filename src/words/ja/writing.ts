// What the app says about a memory the user writes and about a memory's lock, in Japanese.
export const writing = {
  create: "記憶を作成",
  text: "記憶の内容",
  placeholder: "記憶の内容を入力してください",
  agent: "使用するエージェント",
  lockToo: "作成時のロック",
  lockMeans: "ロック中の記憶は変更・削除できません",
  save: "保存",
  saving: "保存中…",
  leave: "保存せず閉じる",

  saved: "記憶を保存しました",
  savedUnlocked: "記憶を保存しましたが、ロックに失敗しました",
  savedShortened:
    "記憶を保存しましたが、上限を超えた末尾の文章は保存されませんでした",
  open: "記憶を表示",
  undo: "保存を取り消す",
  same: "同じ内容の記憶が保存済みのため保存しませんでした",
  openSame: "保存済みの記憶を表示",

  lock: "ロック",
  unlock: "ロック解除",

  failed: {
    save: "記憶の保存に失敗しました",
    undo: "保存の取り消しに失敗しました",
    lock: "記憶のロックに失敗しました",
    unlock: "記憶のロック解除に失敗しました",
  },
  /** Why it failed. */
  old: "実行中のCPersonaのバージョンが古く、この操作に非対応です。CPersonaを更新してください。",
  unreachable: "CPersonaサービスからの応答がありません。",
};
