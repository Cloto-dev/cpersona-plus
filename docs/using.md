# Using CPersona+

This page covers what you can do once CPersona is [set up](setup.md) and
[connected](connecting.md): reading what is remembered, writing and locking memories, stopping
and starting CPersona, checking the state of your store, choosing the tools AI apps are shown, recording
recalls, the icon in the menu bar, and updating the app.

[Words used in these pages](setup.md#words-used-in-these-pages) explains *store*, *service* and
*embedding*, and says which version of CPersona the app installs now.

## Reading a memory or an episode

The lists show the start of each record. Press one to read all of it on a page of its own: a memory in
**Memories**, **Overview** or the results of a search, or an episode in **Episodes**. On the graph,
choose a point and press **Open details**. The link at the top left, or the Escape key, goes back to
where you were.

- **The text** can be selected, and **Copy text** copies all of it.
- **Under it** are the facts CPersona keeps, such as how often a memory was recalled, whether it is
  locked, and its number after `mem:` or `ep:`, by which an AI app can name it too.
- **Similar memories** lists up to three memories closest in meaning, nearest first. They are found by
  the embeddings, so a memory without one has no such list.
- **Show in graph view** goes to the graph with that memory in the middle. Episodes are not on the
  graph.

The app cannot change the text of a memory, or delete one, except to
[undo saving](#writing-a-memory) one you just wrote.

## Writing a memory

**Memories** begins with a line to write in. Press it, write what is to be remembered, choose the agent
the memory is for, and press **Save**. The memory comes first in the list, and the AI apps that use that
agent's memories can recall it like any other.

- **Undo saving**, under the new memory, deletes it again and puts what you wrote back in the field. It
  is there until you write the next one or open another screen.
- **What you typed stays** when you close the field or open another screen, but not when you quit the
  app.
- **The same text is kept once.** Where the store has it already, nothing is saved, and
  **Show the saved memory** opens the one that is there.
- **A very long text is cut.** CPersona keeps up to 16,000 characters unless it was set otherwise. The
  app then says that the end was not saved, and the whole text stays in the field.

## Locking a memory

A locked memory cannot be changed or deleted by itself until it is unlocked. The lock guards against a
mistake: AI apps have a tool that unlocks a memory, and one that deletes everything of an agent, its
locked memories too.

In a list, the lock is at the right end of the row, and shows when you point at the row or reach it with
the keyboard. It always shows on a memory that is locked. The same button is at the top of the memory's
page.

Writing and locking work on the store on this computer, and once it has a memory. They need a newer
CPersona than 2.7.0b2; with an older one the app says that it has to be updated.

## Memories on another computer

You can also look at the memories of a CPersona server on another computer, once it is registered under
**Connections**. A frame at the top of the side list of **Memories** then says whose memories are shown,
and lets you choose between **This computer** and the servers. The search goes with that choice. All
other screens stay with this computer, but **Processes** has a row for the server while you look at it:
whether it answers, and whether its records have their embeddings.

- **The app only reads from a server.** It cannot repair, stop or start anything there. A line over the
  screen says that you are looking at another computer, with a button that goes back to this one.
- **The server needs CPersona 2.7 with `CPERSONA_DASHBOARD_REMOTE` set to `true`.** That setting is off
  unless whoever runs the server turned it on. The memories of an older server cannot be shown here, nor
  those of one that keeps the records of each user apart. AI apps can use all of them. After the server
  was updated or its setting changed, press **Reload** on the screen that says so.
- **When the sign-in has ended**, the screen says that too, and leads to where you sign in again.
- **A server is asked when you open a screen, search or press a button**, and for the overview also when
  the window gets the focus. It is not asked again and again while a screen is open.
- When a server is no longer registered, the screens go back to this computer.

[Privacy and files](privacy.md) says what is sent to a server, and where the sign-in is kept.

## Stopping and starting

**Processes** in the side bar shows each store with the state of its service.

| State | What it means |
| --- | --- |
| **Running** | The service runs. |
| **Starting** | The app is starting it. |
| **Idle** | It does not run, and starts when an AI app next uses memory. |
| **Stopped** | You stopped it. AI apps cannot use memory until you start it. |
| **Not started** | It does not run, and only AI apps with a CPersona before 2.7 use the store. Those versions have no service to start. |

When the app does not know which CPersona one of the AI apps has, it says **Idle**, not **Not started**.

There are three things you can do to a service. The one wanted most is a button, and the others are in
the **…** menu beside it.

| Button | What it does |
| --- | --- |
| **Pause** | Stops the service until an AI app next uses memory. |
| **Stop** | Stops it until you start it. |
| **Start** | Starts it, and ends a stop. |

A service also stops by itself when nothing has used it for a while, 30 minutes unless CPersona is
set otherwise. Looking at its state in the app does not count as use.

### Which stores are listed

- the store you [chose in the setup](setup.md#choosing-the-store), which comes first;
- those whose service runs;
- those the AI apps' settings name, unless the entry is turned off there; and
- those that are stopped, and those you stopped or started from the app since you opened it.

### When a button is missing or a stop does not hold

- **A pause is a request that the service itself carries out.** The app does not end its process.
- **A service starts with the settings CPersona noted for its store**, never with the app's. A store
  that does not run and has no such settings can be neither started nor stopped from the app.
- **When a service cannot be started**, the screen says why, and opens the setup if that helps.
- **An AI app with an older CPersona can start a service you stopped**, because that version does not
  know of the stop. AI apps with a newer one are still refused it. The screen says so, and **Start**
  ends the stop for all of them.

[When something does not work](troubleshooting.md#messages-on-the-process-screen) explains the messages
a service's row can show.

### How much memory a service takes

While a service or the embedding server runs, its row shows how much of the computer's memory it
takes. That is the number the system's own monitor has for it, or the nearest the system tells
without further rights. It is read from the system, and the service is not asked.

## The embedding server

One embedding server on this computer serves all of your stores. It has a row of its own,
**CEmbedding**, once it has run or while it is stopped, with the same three buttons.

- **Pause** lasts until something next needs an embedding. The server is not paused while a service is
  having embeddings made, or runs and does not say whether it is.
- **Stop** leaves every store searched by keyword alone, and new memories without their embedding, until
  you start the server. The app asks before it does that.

### Whether the records have their embeddings

Under a store's service a row named after the embedding model says how many records lack an embedding,
and whether CPersona is making them. **Add now** has the missing ones made at once. The service finishes
that also when you quit the app.

- The row is there once the store's CPersona has told of its embeddings.
- Before the model is downloaded the row says so, and its button opens the settings that offer it.
- When the embedding server does not work, or the service's CPersona has none, the row says so too, also
  where no record lacks its embedding.
  [Troubleshooting](troubleshooting.md#messages-on-the-process-screen) says what helps.
- The tag **Remote** beside the model's name says that another computer makes the embeddings, as the
  store's settings have it. The app neither stops nor starts a server there.

**The row can be out of date**, because asking counts as use of the service. The app asks

- when the store is shown, and when the window gets the focus;
- when the service starts or stops, or you stop or start the embedding server;
- after you press the button; and
- again and again only while embeddings are being made, while the service is too busy to answer, or
  for a short time while CPersona waits for the embedding server: for twenty seconds after that was
  started, and then up to four times within nine minutes.

After a longer outage of the embedding server, the row is right again once the window gets the focus.

## The state of the store

**Memories** → **Store status** shows what CPersona's own check finds wrong with the store, the worst
first. Below that are the facts: how many records there are, how many lack their embedding, the store's
files, and what a calibration, CPersona's measurement of how close a match has to be, found.

- **The check only reads.** Nothing is repaired from this screen. Where records lack their embedding,
  **Open Processes** leads to the screen that can add them.
- **It goes through the whole store**, so it runs once when you first open the screen after opening the
  window, and then when you press **Check again**. Until then the last answer stays, with its time.
  After a check that gave no answer, opening the screen again starts another.
- **CPersona gives a check up after two minutes.** The screen then says that it failed, and does so each
  time for a store that takes longer.
- Where CPersona does not say how many records a finding is about, neither does the screen. A finding of
  a newer CPersona that the app has no name for is shown by CPersona's own.

## The tools AI apps are shown

CPersona can show AI apps a short list of its tools instead of all of them. Which one a store begins
with depends on its age:

- **A new store has the short list**, from CPersona 2.7.0b1 on.
- **A store made by an older CPersona keeps the full one**, as instructions written for it may name any
  of the tools.

**Shorten the tool list**, under **Settings** → **CPersona**, shows which list the store has and changes
it. A change takes effect with an AI app's next session.

An AI app whose own settings name a list (`CPERSONA_TOOL_SURFACE`) gets that one instead.

**Instructions you wrote can stop working with the short list.** An AI app can call by name only the
tools its list shows. Where the settings have the row, the app looks for the names that are left out
before you change to the short list, and while it is in use. It looks in the instructions that
Claude Code, Codex, Antigravity and Grok Build load in every project, and says which AI app's file has
them.

The app takes the names from CPersona itself. It reads those files on this computer only, and keeps
and sends nothing of them. It does not look at

- files they import;
- further rules files; or
- a project's own instructions.

## Whether recalls are recorded

A recall is a question an AI app asks of its memory. **History** shows what was written to a store, and
also its recalls if the store records them. That is off at first, because the text of each question is
kept with them in the store's files.

**Record recalls**, under **Settings** → **CPersona**, turns it on and off for the store. The row says
that the questions are kept, and how many of the newest.

- Turning it off adds no more recalls, and leaves those that are there.
- Where `CPERSONA_RECALL_LOG` is set for CPersona, that decides. The row then shows whether recalls
  are recorded and that you cannot change it here, and not how many are kept.

### Deleting the recorded recalls

**Delete the recall log**, in the **…** menu of the same row, deletes all of them at once with the texts
of the questions, those of every AI app that uses the store. The app counts them, asks you with that
number, and deletes them once you agree. **They cannot be brought back.** The memories and the history
of what was written stay.

The menu has this while there are recalls to delete and the store's CPersona can delete them, also
when the recording is off or `CPERSONA_RECALL_LOG` decides it. If the row has no menu yet, open the
settings again.

## In the menu bar

The app stays in the menu bar (the tray on Windows and Linux) when you close its window. Its icon
stands for one store: the one you chose in the setup. If you have not chosen one, it is the first of
these that there is:

1. the store whose service runs, and of several the one started last;
2. one whose service the app is starting;
3. one you keep stopped;
4. the one used last.

| Icon | The service of that store |
| --- | --- |
| Full | runs |
| Faint | does not run |
| Faint and crossed out | is stopped until you start it |

Click the icon to open its menu. On Linux that takes a right click; a left click opens the window
where the desktop hands the click to the app. The menu has

- the state of the service in words;
- **Open CPersona+**, which opens the window;
- **Stop** or **Start** for the service, where the CPersona the app set up can do it;
- **Update to** and a version, while there is [a newer one of the app](#updating-the-app); and
- **Quit CPersona+**.

Starting the app again while it runs opens its window.

**Closing the window or quitting the app does not stop CPersona's service.** AI apps keep using memory
without the app. The icon asks the service only whether it runs, which does not count as use, so a
service that no one uses still stops by itself.

**On a Mac some services end a few seconds after you quit the app that started them**, this one or an AI
app. The next use of memory starts them again. It concerns a store

- in Desktop, Documents, Downloads or iCloud Drive, or on another volume; or
- whose settings name an embedding server on another computer, unless that is `api.openai.com` or a
  public IP address.

CPersona cannot have macOS keep such a service running apart from the app, because it would then lack the
app's permission for the folder or the local network.

### The language

The app is in Japanese where that is your system's first language, and in English everywhere else.
**Settings** → **General** → **Language** has you choose one of the two. The window is loaded again for
that, and the icon's menu changes with it. What CPersona and the AI apps write stays as it was written.

### Starting at login and hiding the icon

Both are under **Settings** → **General**.

- **Start at login** is off at first. The app then starts without opening its window. It starts the copy
  of the app you turned it on in. When that copy is gone, as after a move, the next copy you start takes
  its place.
  On Windows, installing a newer version by hand can remove the app from what starts at login. The app
  adds itself again when you next open it, unless you turned it off in Task Manager or in Windows'
  settings.
- **Show in the menu bar** (**Show in the system tray** on Windows and Linux) hides the icon when you
  turn it off.

The app runs without its window only while the desktop shows its icon. With the icon hidden, or on a
Linux desktop that shows no tray icons, closing the window ends the app, and a start at login opens
the window.

On macOS the app is also in the Dock while it runs, and macOS may bring it to the front as it starts,
at login too.

## Updating the app

The app looks for a newer version of itself once a day and tells you when there is one. It downloads
and installs that only when you say so: with **Update** in the side bar, in the icon's menu, or under
**Settings** → **Updates**. That section shows how far an update is and why one failed. It also has the
switch for the daily look, and **Check now** asks at any time. [Privacy and files](privacy.md) says what
is sent for it.

- **AI apps can use memory meanwhile.** CPersona and its services are not in the app's own folder, so
  they keep running while the app is replaced. An AI app that is connected to a server on another
  computer gets its sign-in from the app, and may have to wait or fail at that moment.
- **The update waits for what must not be cut off**: a setup, also while you are at its steps, a download
  of the embedding model, embeddings being added, a change of an AI app's settings, a sign-in, the start
  or stop of a service, and a memory that is being saved or that you have begun to write. If one of these
  goes on when you start the update, the app names it, and you start again once it is over. If it began
  during the download, the update goes in by itself afterwards. Where the memory you began cannot be
  shown, as its store cannot be read, the section shows its text, to be copied or cleared.
- **The app then starts again and opens its window**, also when it was started at login. When the new
  version did not go in, the one you had goes on, and says so.
- **CPersona is updated next**, when the new app comes with a newer one than you have. This is
  [the same update](setup.md#updating-cpersona) as with the button. It begins by itself this once, as you
  agreed to it with the app's.
- **The daily look begins once CPersona is set up, or a server on another computer is added.** What it found is offered after a new start too,
  without asking again. When it fails, the app tries again about an hour later. After three days of that
  the section says so.
- **A version that does not run on your system is not offered.** It may need a newer system, or not be
  made for your kind of computer. The section then names that version and says so.

The app cannot replace itself everywhere: not on the disk image it was downloaded as, nor where macOS
runs an app that was not moved out of the downloads yet. Move it to **Applications** first. On Linux the
AppImage has to be in a folder you can write to. Where it cannot, it still tells you of a newer version,
and has a button for the download page instead.
