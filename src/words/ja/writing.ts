// What the app says about a memory the user writes and about a memory's lock, in Japanese.
export const writing = {
  create: "記憶を作成",
  text: "記憶の内容",
  placeholder: "記憶の内容を入力してください",
  agent: "エージェント",
  lockMeans: "ロック中の記憶は変更・削除できません",
  save: "保存",
  saving: "保存中…",
  leave: "保存せず閉じる",

  saved: "記憶を保存しました",
  savedElsewhere:
    "保存の途中で記録先が切り替わったため、切り替え前に表示していた記録先に保存されました",
  savedUnlocked: "記憶を保存しましたが、ロックに失敗しました",
  savedShortened:
    "記憶を保存しましたが、上限を超えた末尾の文章は保存されませんでした",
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
  old: "実行中のCPersonaのバージョンが古く、この操作に非対応です。CPersonaをアップデートしてください。",
  paused:
    "AIアプリなどからの指定により、記録先への書き込みを一時停止しています。停止の終了後に再試行してください。",
  denied: "CPersonaのアクセス権の設定により許可されませんでした。",
  gone: "対象の記憶が見つかりません。すでに削除されている可能性があります。",
  empty:
    "見出し「[Memory from …]」以外の本文がありません。この見出しは保存の対象外です。",
  long: "CPersonaに送信できる長さを超えています。",
  busy: "別のプログラムが記録先に書き込んでいます。再試行してください。",
  full: "ディスクの空き容量が不足しています。",
  /** Before what went wrong, which is in English. */
  refused: "CPersonaサービスの処理エラー:",
  unreachable: "CPersonaサービスからの応答がありません。",
};
