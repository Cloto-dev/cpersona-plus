# When something does not work

This page covers what the app says when it cannot show your memories or cannot start or stop CPersona,
what helps, and where to look next.

[Words used in these pages](setup.md#words-used-in-these-pages) explains *store* and *service*.

## When no service answers

The memory screens say 「CPersonaサービスに接続できません」 (Cannot connect to the CPersona service). They
also say why, as far as the app can tell, and offer what helps.

| Why | What to do |
| --- | --- |
| The service is stopped or paused, and the app can start it | Press 「起動」 (Start) |
| You stopped the service, and the app's CPersona is not set up or no longer starts | Press 「セットアップを開く」 (Open the setup), then start the service |
| The AI apps start a CPersona of another install that has no service | Set the app's CPersona up if you have not, then press 「AIアプリとの接続を開く」 (Open the connections) and [switch the install](connecting.md#switching-from-another-install) |
| The AI apps use [a CPersona on a server](connecting.md#a-cpersona-on-a-server), and none here | Press 「リモートを追加」 (Add a remote) and [register the server](connecting.md#registering-a-server). The AI apps go on using it as they did |
| The app's CPersona is not set up, and there is no other | Press 「セットアップを開く」, and use memory in an AI app after the setup |
| The app's CPersona no longer starts, and there is no other | Press 「セットアップを開く」. The setup also repairs it |
| None of these is known | Use memory in a connected AI app, which starts the service. Then press 「再読み込み」 (Reload) |

- **"Has no service"** means that the AI apps' settings name a CPersona before 2.7, or that no service
  was ever noted for their store. A version that is not known is not called old.
- **Only one store counts.** The memory screens read from the service of the store you
  [chose in the setup](setup.md#choosing-the-store) and no other. If you have not chosen one, they
  read from the service that was started last, and stay with it while it runs.
- **The app looks for the reason** when the screen opens and after a start, and once more when the
  CPersona it set up had not yet said what it can do. Looking does not count as use of a service.

When a service does answer, but with an error, the title is 「データの読み込みに失敗しました」 (Reading the
data failed), and the error is shown under it.

## Messages on the process screen

「プロセス」 (Processes) in the side bar shows each store's service, and in its row what is wrong.
[Stopping and starting](using.md#stopping-and-starting) explains the states and the buttons.

| Message | What it means | What to do |
| --- | --- | --- |
| 「バージョンが古いため一部機能を使用できません」 | The service runs an older CPersona than the app has | Press the button in the row: 「アップデート」 (Update), or the setup or the connections where that is what helps |
| 「CPersonaのバージョンが古いため起動と停止ができません」 | The CPersona the app set up is too old to start and stop services | Press 「アップデート」 |
| 「セットアップが未完了のため起動できません」 | There is no CPersona of the app's to start the service with | Press 「セットアップを開く」 |
| 「インストールしたCPersonaの起動に失敗しました」 | The CPersona the app set up no longer starts | Press 「セットアップを開く」, which repairs it |
| 「AIアプリのCPersonaが2.7未満のため自動で起動しません」 | The AI apps that use the store have a CPersona without a service | Press 「AIアプリとの接続を開く」 and switch them |
| 「停止の設定が残っているため一部のAIアプリで使用できません」 | You stopped the service, and an AI app with an older CPersona started it all the same. Those with a newer one are still refused | Press 「起動」 to end the stop for all |
| 「アップデートに失敗しました」 | A newer service was to take the place of an older one, and did not start. The older one still runs | Press 「アップデート」 again, and look at [the log](#the-services-log) |
| 「一時停止に失敗しました」, 「停止に失敗しました」, 「起動に失敗しました」 | The last pause, stop or start did not work | Try again, and look at [the log](#the-services-log) |
| 「埋め込みの追加中のため一時停止できませんでした」 | The embedding server was not paused, as a service is having embeddings made | Wait until they are made |
| 「埋め込みモデルが使用不可のため中断中」 or 「埋め込みモデルが使用不可のため、検索はキーワード検索のみです」 | The embedding server does not start or does not answer, so memories are searched by keyword | Look at its log, `~/.cembedding/service.log`. |
| 「別の方法でインストールしたCPersonaがCEmbeddingに非対応のため、検索はキーワード検索のみです」 | The model is downloaded, but an AI app with a CPersona of another install started the service, and that one has no `cembedding` package beside it | Press the button and switch that AI app to the app's CPersona. Then pause the service and start it again, as the one that runs does not change |

## When a part of the app is missing or disabled

Some parts need a newer CPersona than the one an AI app started, or than the app's own before
[its update](setup.md#updating-cpersona).

| What you see | Why |
| --- | --- |
| The search button is disabled | The service cannot order its results as the search needs, which is in the order an AI app gets them |
| The history says 「実行中のCPersonaのバージョンが古いため表示できません」 (The running CPersona is too old to show it) | The service does not record what was written |
| No row for the list of tools or the recording of recalls in the settings | The store's CPersona does not have the choice |
| No row for the embeddings under a store's service | The store's CPersona does not tell of them |
| No 「停止」 or 「起動」 on the process screen | The app's CPersona does not have the commands, or CPersona noted no settings for the store |

## Other cases

- **The check of the store fails each time.** CPersona gives a check up after two minutes, and a large
  store can take longer. See [the state of the store](using.md#the-state-of-the-store).
- **A setup stopped.** The part that failed shows its reason and can be tried again. See
  [Setting CPersona up](setup.md#while-the-installation-runs).
- **An AI app cannot be connected or switched.** Its row says why. See
  [when an AI app cannot be connected](connecting.md#when-an-ai-app-cannot-be-connected).
- **An AI app does not use its memory.** In Codex, CPersona's hooks do nothing
  [until you approve them](connecting.md#approving-the-hooks-in-codex).

## The service's log

CPersona's services write a log each, in `~/.cpersona/services/`, as a file that ends in `.log`. The
item 「ログを表示」 (Show the log) in the app's menus cannot be used yet, so open the file yourself. Read
it before you share it: it can hold paths with your user name in them.

## Reporting a problem

「設定」 (Settings) → 「不具合報告」 (Report a problem) makes a summary of versions and states. Press
「要約をコピー」 (Copy the summary), then 「報告ページを開く」 (Open the page to report on), and paste it
there. The summary has no text of a memory in it, and nothing is sent by the app.
[Support](../SUPPORT.md) says which problem goes where.
