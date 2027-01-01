# When something does not work

This page covers what the app says when it cannot show your memories or cannot start or stop CPersona,
what helps, and where to look next.

[Words used in these pages](setup.md#words-used-in-these-pages) explains *store* and *service*.

## When no service answers

The memory screens say **Cannot connect to the CPersona service**. They also say why, as far as the app
can tell, and offer what helps.

| Why | What to do |
| --- | --- |
| The service is stopped or paused, and the app can start it | Press **Start** |
| You stopped the service, and the app's CPersona is not set up or no longer starts | Press **Open Setup**, then start the service |
| The AI apps start a CPersona of another install that has no service | Set the app's CPersona up if you have not, then press **Open Connections** and [switch the install](connecting.md#switching-from-another-install) |
| The AI apps use [a CPersona on a server](connecting.md#a-cpersona-on-a-server), and none here | Press **Add remote server** and [register the server](connecting.md#registering-a-server). The AI apps go on using it as they did |
| The app's CPersona is not set up, and there is no other | Press **Open Setup**, and use memory in an AI app after the setup |
| The app's CPersona no longer starts, and there is no other | Press **Open Setup**. The setup also repairs it |
| None of these is known | Use memory in a connected AI app, which starts the service. Then press **Reload** |

- **"Has no service"** means that the AI apps' settings name a CPersona before 2.7, or that no service
  was ever noted for their store. A version that is not known is not called old.
- **Only one store counts.** The memory screens read from the service of the store you
  [chose in the setup](setup.md#choosing-the-store) and no other. If you have not chosen one, they
  read from the service that was started last, and stay with it while it runs.
- **The app looks for the reason** when the screen opens and after a start, and once more when the
  CPersona it set up had not yet said what it can do. Looking does not count as use of a service.

When a service does answer, but with an error, the title is **Could not load the data**, and the error
is shown under it.

## Messages on the process screen

**Processes** in the side bar shows each store's service, and in its row what is wrong. [Stopping and
starting](using.md#stopping-and-starting) explains the states and the buttons.

| Message | What it means | What to do |
| --- | --- | --- |
| **Some features are unavailable because the version is too old** | The service runs an older CPersona than the app has | Press the button in the row: **Update**, or the setup or the connections where that is what helps |
| **Cannot be started or stopped because the CPersona version is too old** | The CPersona the app set up is too old to start and stop services | Press **Update** |
| **Cannot be started until setup is complete** | There is no CPersona of the app's to start the service with | Press **Open Setup** |
| **The installed CPersona could not be started** | The CPersona the app set up no longer starts | Press **Open Setup**, which repairs it |
| **Does not start automatically because CPersona in the AI apps is older than 2.7** | The AI apps that use the store have a CPersona without a service | Press **Open Connections** and switch them |
| **Some AI apps cannot use it because it is still set to be stopped** | You stopped the service, and an AI app with an older CPersona started it all the same. Those with a newer one are still refused | Press **Start** to end the stop for all |
| **Could not update** | A newer service was to take the place of an older one, and did not start. The older one still runs | Press **Update** again, and look at [the log](#the-services-log) |
| **Could not pause**, **Could not stop**, **Could not start** | The last pause, stop or start did not work | Try again, and look at [the log](#the-services-log) |
| **Could not pause because embeddings were being added** | The embedding server was not paused, as a service is having embeddings made | Wait until they are made |
| **Interrupted because the embedding model is unavailable** or **Keyword search only because the embedding model is unavailable** | The embedding server does not start or does not answer, so memories are searched by keyword | Look at its log, `~/.cembedding/service.log`. |
| **Keyword search only because a CPersona installed in another way does not support CEmbedding** | The model is downloaded, but an AI app with a CPersona of another install started the service, and that one has no `cembedding` package beside it | Press the button and switch that AI app to the app's CPersona. Then pause the service and start it again, as the one that runs does not change |

## When a part of the app is missing or disabled

Some parts need a newer CPersona than the one an AI app started, or than the app's own before
[its update](setup.md#updating-cpersona).

| What you see | Why |
| --- | --- |
| The search button is disabled | The service cannot order its results as the search needs, which is in the order an AI app gets them |
| The history says **The running version of CPersona is too old to show the history** | The service does not record what was written |
| No row for the list of tools or the recording of recalls in the settings | The store's CPersona does not have the choice |
| No row for the embeddings under a store's service | The store's CPersona does not tell of them |
| No **Stop** or **Start** on the process screen | The app's CPersona does not have the commands, or CPersona noted no settings for the store |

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
item **Show log** in the app's menus cannot be used yet, so open the file yourself. Read it before you
share it: it can hold paths with your user name in them.

## Reporting a problem

**Settings** → **Report a problem** makes a summary of versions and states. Press **Copy summary**, then
**Open report page**, and paste it there. The summary has no text of a memory in it, and nothing is sent
by the app. [Support](../SUPPORT.md) says which problem goes where.