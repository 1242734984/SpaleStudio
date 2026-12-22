# Rules for agents working on SpaleStudio

The owner's rules for anyone, person or agent, who changes this code. They are few on purpose.

## A change to one agent GUI goes into every agent GUI

"GUI" in this rule does **not** mean the whole interface of the app. It means the **chat face of an agent**: the
place where a person reads an agent's conversation and writes to it, as opposed to that agent's terminal.
SpaleStudio shows an agent this way in several places, and all of them must behave the same.

The places, every time:

| Where the person sees it | Code (under `src/renderer/components/`) |
| --- | --- |
| A tile's chat in a SpaleSpace | `terminal/TileChat.tsx`, questions in `terminal/TileAsk.tsx` |
| "All in chat": the chat tabs and their group room | `terminal/ChatDeck.tsx`, `terminal/GroupChat.tsx` |
| SpaleChat | `chat/ChatPane.tsx` |
| Swarm: an agent's tile (the same tile chat), the message bar, the choice dialog | `swarm/SwarmCommandBar.tsx`, `swarm/SwarmChatPane.tsx`, `swarm/SwarmChoiceDialog.tsx` |
| The separate agent GUI screen | `terminal/AgentSessionGui.tsx` |
| Approvals outside a chat: the notification card and Focus | `notifications/PermissionActions.tsx`, `right-panel/FocusApprovals.tsx` |
| The web page of the web link (SpaleStudio in a browser) | `src/web/Conversation.tsx`, `src/web/AgentFace.tsx`, SpaleChat and Swarm in `src/web/ThreadView.tsx` (outside `src/renderer/components/`) |

What is "the same thing" in those places:

- the composer and what typing `/` offers in it;
- the model, effort, agent and account chips, their lists, and the keyboard in those lists;
- an agent's questions and approvals;
- how messages, tool calls and attachments are drawn.

What the rule does not cover: the terminal itself, the file explorer, Git, settings, the Board, Memory, the
browser panel. A change there is a change there only.

How to follow it:

1. Before finishing, search for every component that shows the same data or the same control, and change them
   together. The shared parts reach several places at once, so fix there first: `terminal/chat-composer.tsx`,
   `terminal/effort-dial.tsx`, `terminal/tile-model.tsx`, `chat/ComposerMenu.tsx`, `chat/slash-menu.tsx`,
   `common/Popover.tsx`. The conversation itself is one part everywhere, `chat/ChatTranscript.tsx`: tools used one after
   another are one line that opens (its words in `chat/tool-runs.ts`), what the agent does now stands in a bar over the
   message box with the time, the tokens and Interrupt, and a message of the person says how far it got
   (`chat/MessageState.tsx`). SPX, the phone app, draws the same: keep the two alike.
   Whether an agent works, waits or is idle, and what it does now, never depends on hooks alone: they can be off.
   `lib/agent-turns.ts` takes it from the CLI itself (Claude Code's session file, the state Codex and OpenCode send
   the terminal) or from the screen, and `terminal/use-live-work.ts` gives a chat the thinking, the words and the
   tool that its conversation file does not hold yet. The bar is `chat/WorkBar.tsx`, in the group room too.
   A Swarm keeps whether its agents show as terminals or as chats (`lib/swarm/agent-view.ts`).
2. If one place is left out, say so plainly in the final message, with the reason. Leaving it unsaid is the
   mistake this rule exists for.

The web page draws a conversation with the window's own parts (`chat/ChatTranscript.tsx`,
`terminal/chat-composer.tsx`, `terminal/tile-model-chips.tsx`, `chat/slash-menu.tsx`, `chat/HeldMessages.tsx`,
`notifications/PromptAnswers.tsx`), so a change to those reaches it by itself. It knows an agent only through the
protocol. Its model, effort and account chips and its `/` list come from `agent.chips`, `agent.pick` and
`agent.commands` (`src/renderer/lib/remote-agent.ts`), which answer from the tile's own code (`terminal/tile-model.tsx`,
`lib/cli-slash-commands.ts`, `stores/cli-accounts-store.ts`): a change to what a chip shows or picks, or to the `/`
list, made there reaches both. Files go with `agent.attach`, kept in the project and named in the message as a file
dropped on the terminal is. Not on the page: the agent chip (another CLI for the agent), SpaleChat's own chips,
files and questions, and the `/` list and images of the Swarm message bar; the protocol carries none of them. Its own
code maps protocol items to chat items (`src/web/model.ts`, SpaleChat's and a Swarm's too) and draws the question
card's header and the account chip's list (`src/web/AgentFace.tsx`). A change to a message's shape, to a question
or to the account chip goes there too. Run `npm run check:web-client` after a change to any part it shares.

## A model or effort control shows what the agent is really on

Never a guess, and never the first row of a list. In this order: what was picked here and is still on its way
to the agent; what the agent's last answer says it ran on; what the agent shows on its own screen; what its own
command line named for this run; what the CLI has saved as its own default (`src-tauri/src/clidefaults.rs`); the
level its model list marks as the default. With none of those the control names no level at all.

The agent's own screen is read in `src/renderer/lib/agent-screen.ts`, from the terminal the person already sees:
which CLI started there (the mark each CLI sends when it starts and when it leaves), and the model and effort its
own frame shows (Codex's status line under its input, Claude Code's header and effort hint, the line under
OpenCode's input). It is the CLI's own word after its profile, settings and command line were applied, and it
needs no visit to the computer the agent is on, so it also serves an agent reached with a one-time code, an
agent a second hop away, and an agent started by an alias nobody can read. Only the frame is read, never the
conversation, and each pattern there names the CLI version and screen it was taken from: a new pattern needs a
real capture, not a guess. Claude Code names its model once, at its start: after keys that open its model list
went to its terminal (`modelKeysAt` in `src/renderer/lib/setting-keys.ts`) that word is no longer taken.

The last answer counts only when the agent's process now running gave it. For an agent on this computer the
native side says when that process started (`started` in its launch, `terminal_runtime.rs`), and each row of its
conversation says when the CLI wrote it (`time`, `src-tauri/src/provider_history.rs`). An answer written before
the start was another run's: a conversation continued with `codex resume -m other` shows `other`, not the model
of its last answer. A row with no time counts unless a row after it was written before the start. When the start
is not known, every answer counts.

The command line is read in two places that must stay in step: `command_agent` and `launch_of` in
`src-tauri/src/terminal_runtime.rs` (an agent's own process on this computer, and the command given to an ssh
itself, `ssh lab-pc -t codex -p work`), and `agentOfCommand` in `src/renderer/lib/agent-launch.ts` (a command typed
over ssh). Both walk the same table of command lines, `scripts/agent-command-cases.json`; a case added there is
checked on both sides. They read a line as people type it: a chain (`cd proj && codex -p work`, PowerShell and cmd
forms too), where the last agent of the line counts; words before the program (`A=b`, `env`, `sudo`, `command`,
`exec`, `nohup`, `time`, `nice`, `winpty`); and the package runners (`npx`, `bunx`, `pnpm dlx`, `pnpm exec`,
`yarn dlx`) with the real package names of the CLIs. Only three things are taken from it: a Codex profile
(`codex -p work`), which is where that agent's saved defaults are then read from, and a model or an effort given
for the run.

Over ssh a command is read at the prompts `src/renderer/lib/terminal-remote.ts` knows. At any other prompt it is
read only when the terminal's own ssh is connected, no agent is known to run there, and the line was begun after
text that looks like a shell's prompt: what was typed after the place the cursor stood at the first key of the
line is the command (`menu/cwd-tracker.ts`). Output, a program's question (ending in `?` or `:`), a REPL (`>>>`,
`>`, `In [1]:`) and an agent's own input line are never read as commands. That prompt shown again ends the agent;
a clock or a Git mark in it may have changed.

An agent that is not where its terminal's ssh went has no saved default anyone can read. The first prompt read
under an ssh shows where it went (`stores/terminal-remote-store.ts`); a later prompt that shows another host or
user, or names neither where the first named them (an unknown prompt included), means the person went on from
there (another `ssh`, `su`, a container): such a prompt cannot show the agent is where the ssh went. So does a
command started through `sudo`, or with `HOME`, `CODEX_HOME` or another folder of saved settings set for it. Then
the controls show only what was picked here, what the agent's own screen says and what its command line named,
and nothing is read over ssh. Back at a prompt like the first one, reading starts again.

A change made in the agent's own terminal is told without waiting for its next answer: by the CLI's reply to the
command where its conversation keeps one (Claude Code), and elsewhere by what the CLI saves right after a command
typed in that terminal (`src/renderer/lib/setting-keys.ts`). The saved default is read from where that agent
keeps it: the folder of the account it runs on, or the computer it runs on. A computer that is not saved in the
app is visited the way the ssh typed in that terminal got there (`Terminals::ssh_cli_defaults`).

Such a visit never asks the person anything. Where their own ssh asked for a password or a key's passphrase,
the line typed to that question is kept for that ssh process alone (`src-tauri/src/sshtyped.rs`) and handed to
the app's ssh only for the same question. It is never written to a log, never put on a command line and never
sent to the interface, and it is dropped when that ssh ends or the other computer refuses it once. A question
with no typed answer ends the visit before anything is tried (`sshupload::answer_askpass`).

It stays in memory, with one exception the person turns on themselves (Settings > SSH, `sshKeepTyped`, off by
default): the password of the computer an ssh was started for. Once that ssh is seen to have taken it
(`keep_taken_answers` in `term.rs`: still running after `sshtyped::SETTLE` with no question on show) it is kept
in the app's protected store (`secrets::typed_ssh_keep`), under the question as ssh spelled it, and dropped
when that question comes back after the app answered it. A key's passphrase, a jump host's password, a password
typed on the other side and a one-time code are never kept there: only `sshtyped::own_password` is.

The native side notices ssh's question itself, from what the terminal shows (`sshtyped::Shown`), so an Enter
pressed before the interface saw the question still counts. A password question counts only when it names the
host or address that ssh was started for, a passphrase question only when its key file is on this computer. When
the terminal's ssh is not known yet, the line waits on the terminal for a few seconds and is wiped unless the
next look at its processes shows that ssh. Every visit made the way a terminal's ssh got there goes through one
place, `visit_as_typed` in `src-tauri/src/term.rs`: reading the saved defaults and sending a file to the agent's
computer (`Terminals::ssh_upload`: a file dropped or pasted on its terminal, or attached on the web page). A new
visit of that kind goes through it too, and never builds its own ssh.

One step further is followed in one case: an `ssh` typed at the prompt of the place the terminal's ssh went
(`inner` in `stores/terminal-remote-store.ts`, told to the native side at that Enter with `terminalSshInner`).
That ssh's question for the password of the computer it goes to is then one of ssh's own, kept in memory like
the first, and a file for the agent is sent to that computer through the first one as a jump
(`visit_inner_with` in `term.rs`). For the second computer the visit trusts only the host key the first one
holds for it (`sshremote::keys_known_there`): what the person's own ssh, typed there, trusted. Any other way on
(`su`, a container, an ssh whose line was not read) leaves no computer to go through, and sending a file says
so instead of putting it on the wrong computer (`lib/ssh-upload.ts`). `scripts/check-ssh-further.ts` holds this.

These controls stand in two places: the tile chat (`terminal/tile-model.tsx`, which every tile, chat tab and
Swarm tile shows, and the web page through `agent.chips`) and SpaleChat (`chat/ChatPane.tsx`). The group room, the
Swarm message bar and the Agent History screen have none; that screen opens `AgentSessionGui` to read saved
sessions, never a running one.

## A terminal nobody sees keeps its size

A terminal standing behind its agent's chat among the chat tabs is not fitted to the tabs: its process keeps the
size of its tile (`geometries` in `terminal/TerminalPanel.tsx`), and a view built again for a session starts at
the size it was last fitted to (`fittedSizes`). Resizing a process makes its agent draw its whole screen again, so every
needless resize is seen as tiles jumping. `scripts/check-chat-tabs-terminal-size-browser.cjs` holds this.

## A terminal comes back with what it held

After the app is closed and opened again, a terminal holds what it held: the same agent, the same conversation, in
the folder that agent was started in; or a plain shell, if a shell was left there. This is true for an agent the
person typed by hand as much as for one the app launched: Claude Code left and started again in another folder,
Codex typed into a terminal that was opened with Claude Code.

The agent comes back in the permission mode it was in, also one changed in its own terminal (Shift+Tab in Claude
Code). The tile keeps the mode Claude Code's line under its input box shows (`readClaudeMode` in
`src/renderer/lib/agent-screen.ts`, kept by `src/renderer/lib/agent-mode-memory.ts`): `autoAccept` for bypass,
`permission` for auto and accept edits; plan mode keeps the one before it. A Swarm agent's mode stays the Swarm's.
This is true of an agent started again by hand in the same terminal and of one over ssh, and the saved SpaleSpace is
told too (`workspaceTerminalMode`), so one closed and opened later starts in it as well. A continued conversation never
calls itself `Claude Code` in its title, so a title like it counts once the mode line is on the screen. `modeRead` tells
manual from not known: a tile whose mode was never read is continued in the one Claude Code last wrote into that
conversation (`claudeLastMode`), because Claude Code itself starts a continued conversation in its default mode.
`scripts/check-tile-mode-browser.cjs` holds this.

## An agent whose CLI is being updated has its tile already

An update of Codex takes minutes, so it never holds the other terminals back: an agent that needs one opens last
(`agentUpdateUnderway` in `lib/resource-provider.ts`), and until then `workspace/CliUpdateTile.tsx` stands in the place
its terminal gets. It shows what the updater reported and nothing else: the steps, the bytes, the speed. A step that was
not reported is never drawn as done, and a bar never moves on its own. The tile is put in and replaced through the dock
(`replaceTerminalCell`), so nobody's layout is laid out anew, and it is never saved as a terminal.
`scripts/check-cli-update-tile-browser.cjs` holds this.

## A terminal that cannot be measured is not scrolled

xterm works out the place of its scrollbar from the height of a line. While a tile has no size that height is zero, and
a scroll then leaves the view stuck: output arrives and is not drawn, and the wheel does nothing. So every live terminal
goes through `holdUnmeasuredScroll` (`lib/terminal-io.ts`), which keeps such a scroll until there is a size.
`scripts/check-frozen-view-browser.cjs` holds this.

## A terminal gives its WebGL context back when it closes

A page keeps 16 WebGL contexts and drops the oldest past that, and xterm's WebGL addon does not give its context back when
it is disposed. So every page of another computer opened and closed took contexts away from the terminals here, and a
terminal whose context was dropped drew nothing for 3 s while xterm waited for it: it looked frozen and could not be
scrolled. Every WebGL addon goes through `attachTerminalWebgl` (`lib/terminal-webgl.ts`), which gives the context back
when the addon is let go, and turns a terminal to the plain way of drawing as soon as the browser drops its context.
`scripts/check-remote-page-browser.cjs` holds this.

Hooks are an add-on and may be off, so the conversation is not learned from them alone. For the process the app
sees as a terminal's agent (`terminal_runtime`), the agent's own files say which conversation it holds: Claude
Code's list of running sessions (`src-tauri/src/claude_sessions.rs`), and for a typed Codex its session files,
matched by the folder and start time of that process (`typed_codex` in `src-tauri/src/term.rs`). `witness_runs`
there keeps it for the terminal's archive. A run typed after the launched agent ended takes that archive over
(`session_history::witness_run`); a conversation another terminal holds is never taken, and a run whose
conversation is not known yet is never answered with an earlier run's.

Nothing the app starts outlives it, so an ssh is typed again. A terminal that was inside an ssh the person typed
by hand keeps how that ssh reached its computer (`sshTyped` on the session: host, user, port, key, jump and
config file, read from the ssh process by `Terminals::ssh_reach_of`; nothing secret), the folder its prompt
showed and the agent running there. After a restart `App.tsx` types that ssh again (`openTypedSshSession` in
`lib/ssh-open.ts`). At its password question the native side types the kept password itself
(`Terminals::answer_ssh_typed`): only into that terminal's own ssh, only at the question for the computer it was
started for, once per ssh process. The interface never holds it. With keeping off, or nothing kept for that
computer, the terminal waits at the question. The agent is continued the way its CLI continues its last
conversation (`continuedAgentLine` in `lib/ssh-computers.ts`: its own word and flags after the command, with a
fresh start as the fallback), and only in a folder the prompt gave as a whole path. No prompt shows that folder
once the agent draws its screen, so the tile keeps it while the agent runs (`notePromptSeen` in
`lib/ssh-launch.ts`). `scripts/check-ssh-typed-restore.ts` holds the interface half.

For Claude Code over ssh the conversation itself is known, not guessed. Its list of running sessions is read on that
computer (`src-tauri/src/sshconversation.rs`, over the terminal's own way in, read only), the tile keeps the id and
the folder (`lib/ssh-conversation.ts`), and after a restart it goes back with `--resume`. The whole conversation so
far is brought for the tile's chat and its title, a page at a time (`lib/remote-past.ts`). Codex and OpenCode keep no
such list: over ssh they continue the latest conversation of the folder. `scripts/check-ssh-conversation.ts` holds it.

## A computer saved without its account gets it before ssh is typed

An ssh that names no account signs in as the account of this computer, which another computer often does not know.
The account of another computer is learned in two ways (`src-tauri/src/sshaccount.rs`). SpaleStudio there says it,
only while it is open and its firewall rule is there (`tailnet_card.rs`). And this computer keeps the account an
`ssh` in a terminal here got in with, an agent's own ssh included: one that named its account, went straight to an
address of a private network or a tailnet, and ended with 0 or is still connected after three minutes
(`ssh_got_in`). Nothing is sent to learn it but a question for the host key. They are kept in `ssh-accounts.json`
in the data folder: address, port, account and host key, never anything secret.

A host key is the computer. The same key at another address is the same computer on another network, so an account
learned over Tailscale is used over StarVPN too; another key at a kept address is another computer, and the kept
account is not used for it.

`sshAccount` signs in with the key and hangs up: no shell, no command, no password, and a host key not known yet
is trusted for that one try only, in a file that is deleted. It is asked only for a computer the person saves or
opens, or one saved without an account, never for every computer found on a network. `refused` is said only when a
key is the one way in; with a password possible, or with no key ready here, the answer is `unknown` and nothing is
blocked. A name that only the StarVPN or Oray client knows becomes its address (`named_on`), unless that address
turns the account away and the name itself leads somewhere that does not.

Where nobody knows the account it is asked for (`SshAccountAsk.tsx`, on Settings > SSH and on the computer's card
in a new space). `scripts/check-ssh-account.ts` and `scripts/check-ssh-account-browser.cjs` hold the interface half.

### SpaleStudio closed on the other computer

A terminal on a saved computer is given by the SpaleStudio there (`--attach`), which starts itself from a task of
its own, "Open SpaleStudio". One from before 1.8.73 never made that task, so it can only refuse. The person here is
then asked whether to start it (`src/renderer/lib/ssh-studio-closed.ts`), once for a computer however many terminals
were opened on it: a yes makes the same task over there (`allow_open_there` in `src-tauri/src/terminal_host.rs`, at
the user's own level, no administrator), and the same ssh is typed again in the same tile with the agent that was
picked. Nothing is made there without that yes, and nothing at all where starting it from elsewhere was turned off.
`scripts/check-ssh-studio-closed.ts` holds the interface half.

## An agent knows which computer it is on

A person's agents run on several of their computers, and an agent reaches the others over ssh and through the Claude
extension, which lists the browsers of all of them under one account. Its names ("Browser 1") and its `isLocal`
(the system is the same) do not say which computer a browser is on, and Claude Code goes back to the one it used
last (`chromeExtension.pairedDeviceId` in its `.claude.json`), also when that one is somewhere else.

`src-tauri/src/this_computer.rs` is the one place that knows: the name of this computer, and the browsers on it, read
from what the extension keeps in each Chromium profile (`leveldb.rs`: read only, two fields, never its sign-in). It
does two things with that, both for the computer the agent's own process is on:

- Claude Code's kept browser is moved to one on this computer, before SpaleStudio starts it and once as the app
  starts, for the person's own settings and every account's. A browser here that the person picked stays. Off with
  Settings > System, "Agents use the browser on their own computer" (`agentsOwnBrowser`).
- Every agent with SpaleMemory is told it first thing, in the memory server's instructions (`line`), and can ask for
  the person's other computers and whether each is connected now (the `computers` tool). That asks the private
  networks' own lists and tries saved computers; it never tries the local network address by address.

A person is never asked to choose between "Browser 1" and "Browser 2". `src-tauri/src/browser_places.rs` knows every
browser by its name, its computer and the page in front in it: the ones here from this computer, the others told by
the SpaleStudio there (`bridge.ownBrowsers`, over ssh). Which computer a browser is on is kept for next time; a page's
title never is, and one of a private window is never told. The `computers` tool gives an agent the choices to offer,
and a question whose choices name a browser's id is drawn with them wherever an agent's question is drawn
(`notifications/BrowserAnswer.tsx`, in `PromptAnswers.tsx` and the Swarm's choice dialog; over a terminal that shows
the question itself, `TerminalBrowserAsk` in `terminal/TileAsk.tsx`). A choice goes only by the id, never by its
words. `scripts/check-browser-answers-browser.cjs` holds this.

The sidebar says it of SpaleSpaces and chats too (`layout/SidebarComputers.tsx`, `chat/SidebarChats.tsx`,
`lib/other-spaces.ts`): the ones here under "This computer", then every other computer with its own, where a SpaleSpace
made here whose terminals are all on that computer stands as well. A computer stays in the list when it is off, closed or
too old, with the reason; it is never just missing. `src-tauri/src/other_spaces.rs` asks them over ssh and with the token
there, only calls that read (`workspaces.list`, `sessions.list`, `overview`, `app.info`). It opens no port, starts nothing
there, takes over names, agents and what they are doing but no folders, and does not knock again on a computer that has no
SpaleStudio or refused the sign-in until the person asks. A computer that an ssh from here already reaches but that is not
saved is shown too (`known`), and is saved the first time something is done with it. Off in Settings > SSH
(`otherComputersSpaces`). Each computer's answer is shown as soon as it is there (`otherSpaces:heard`), not when the slowest
one is done. A SpaleSpace or a terminal opened, closed or ended on a computer is told at once to every computer
linked to it (`spaces`, `installRemoteControl` in `lib/remote-control.ts`), and their sidebars read that computer again
then (`listenToOtherSpaces`); a SpaleSpace being closed is gone there as it is here. The round every 45 s is for a
computer whose SpaleStudio does not tell yet. `scripts/check-other-spaces-browser.cjs` holds the interface half.

## Another computer looks like this one

A SpaleSpace on another computer is made, opened and edited with what a SpaleSpace here is. There is no second window,
wizard or list for it:

- "New SpaleSpace on X" is the Edit SpaleSpace menu (`workspace/WorkspaceEditor.tsx` with `there`), with the agents that
  computer has and a folder picked among its own (`pickFolder` with `there`, `lib/space-on-computer.ts`). What it opens is
  a SpaleSpace of this computer whose terminals are ssh tiles.
- A SpaleSpace open in the SpaleStudio there is a page in the main area (`workspace/RemoteStudio.tsx`, state in
  `stores/remote-studio-store.ts`), with its terminals as live tiles drawn like the ones here (`workspace/RemoteTiles.tsx`)
  and the same menu for editing (`workspace/RemoteSpaceEditor.tsx`), which opens and closes terminals there through the
  protocol. That SpaleStudio opens a terminal only in the SpaleSpace on its screen, so the menu brings it to the front
  there first (`workspaces.show`). Going to anything of this computer leaves the page.
- A SpaleSpace of this computer that runs on another one stands under that one in the sidebar from the first moment: by
  the computer of its setup (`SpaceStage.computer`), of its launch (`SpaceLaunch.computer`), of its tiles (`session.ssh`),
  or the one it ran on last (`spaceHomes`). Never by the ssh seen running alone: that is known only seconds later.
- The chats there are SpaleChat itself (`panels/SpaleChatPanel.tsx` with `host`), not a drawing of it. Every component of
  SpaleChat takes its chats, accounts, limits, files and folders from `useChatHost()` (`lib/chat-host.ts`), and the host of
  another computer (`lib/remote-chat-host.ts`) answers through `chat.*` of the protocol. So a change to SpaleChat is there at
  once; one that calls `window.spalestudio` or a store past the host shows this computer's data on the other one's page.
- The SpaleStudio there may be older. What it cannot do is left out of the menu with the reason (`canEditFully`), never
  offered and ignored.

`scripts/check-remote-page-browser.cjs` holds this, `scripts/check-remote-chat-browser.cjs` its chats, and `scripts/check-other-spaces-browser.cjs` the sidebar. The Browser
(`browser.css`) and the sidebar both name their classes `sb-…`, and the Browser's styles come in only once it is opened:
take a name neither has yet.

Claude Code reads only the first 2 KB of a server's instructions, and Codex shows its model only the first 240
characters or so. So the line stands first, with what matters most at its start, and a new sentence takes the place
of another; tests in `memmcp.rs` and `this_computer.rs` hold both lengths. Codex also starts the server without
COMPUTERNAME, so the name is asked of Windows.

## A workspace that is closed is gone from the screen at once

Ending the programs of a workspace takes time (an agent has 1.2 s to leave after Ctrl+C). The workspace stays open
underneath until every one has ended, and comes back with the reason when one does not: that is what keeps a
terminal from being lost. But nothing of it is seen meanwhile. Its row fades once and is left out of the sidebar,
and the work area shows nothing of it (`src/renderer/stores/closing-workspaces-store.ts`, set by
`animateWorkspaceClose`). Every way to close or delete a workspace by hand goes through `closeRow` in
`layout/Sidebar.tsx`, so a new one does too. `scripts/check-navigation-motion-browser.cjs`,
`scripts/check-space-close-batch.cjs` and `scripts/check-terminal-close.cjs` hold this.

## SpaleStudio updates itself from its own releases, when the person says so

`src-tauri/src/app_update.rs` looks at the newest release on GitHub a little after the start and every few hours (off with
Settings > General, "Check for updates automatically"). It only looks: the download and the restart each need a press of
the person's (`components/update/AppUpdate.tsx`: the card in the sidebar and the one in Settings). An installer is run only
when its SHA-256 is the one the release names, only for the copy the installer put in place, and only after SpaleStudio has
closed. The close keeps what is open (`closeToReturn` in `stores/project-store.ts`), says first how many agents it would
stop, and a window that stays open after all installs nothing (`appUpdateDisarm`). The next start says whether the update
was really installed.

- Every release carries `latest.json` beside its installer (`scripts/release-manifest.mjs`, made from the installer and the
  release notes). Without it no SpaleStudio finds that release. The list items of the notes are what a person reads in the
  app, so they are written for them.
- After publishing, `cargo test --manifest-path src-tauri/Cargo.toml the_real_feed -- --ignored` downloads the release the
  way the app does and checks it.
- To try an update without a release, a debug build takes its releases from a server on this computer
  (`SPALE_UPDATE_FEED=http://127.0.0.1:<port>`). `scripts/check-app-update-browser.cjs` holds the interface half.

## The installer closes SpaleStudio and looks whether it is gone

`SpaleStudio.exe` is several processes: the window and a `--mcp-memory` for every agent, also for agents outside of
SpaleStudio. They go one after another, and agents start their memory again. So `src-tauri/nsis/close-running.nsh` sets the
programs aside, closes what runs and counts until nothing is left; it never takes one failed try for an answer. A newer
version goes over the older one without its uninstaller. `src-tauri/nsis/installer.nsi` is tauri-bundler's own template
with a few marked lines: when tauri-cli gets a new one, carry them over. After a change there, or with a new tauri-cli,
`cargo tauri build`, then `npm run check:installer`. It installs a stand-in under another name and never touches the
installed SpaleStudio.

## Full screen is left as soon as the window does not fill its screen

In full screen Windows gives the window no frame: nothing to drag at its corners, and a maximized one covers the
taskbar or leaves a black strip there. So full screen has one owner, `src-tauri/src/full_screen.rs`: it is turned on
only by the person (F11, or the menu that shows it), says how to leave it, ends when the window is maximized or restored, and is
taken off a window that no longer fills its screen. Nothing else calls `set_fullscreen`.

## The window and everything outside it speak one protocol

There is one protocol, written down in `docs/protocol.md`, and one way into it: `request` in
`src-tauri/src/window_init.js`. A call the window makes by name (`window.spalestudio.boardSummary()`) is that
protocol's method `bridge.boardSummary`; the phone, another SpaleStudio linked over ssh and the web page send the
same messages over a socket, answered in `src/renderer/lib/remote-control.ts`. A new client never gets a second
way in: the web link (`src-tauri/src/web_link.rs`) only carries protocol messages between a page and the control
channel (`terminal_host.rs`), and answers nothing itself.

- The window makes every `bridge.` call. A client outside the window makes only the ones listed in
  `src/renderer/lib/remote-bridge.ts`: calls that only read and take no path. A call that changes something, takes
  a path, holds a secret or belongs to the window's frame is never added there; the change is given a method of
  its own that makes it the way the window does, through the window's stores. `scripts/check-remote-bridge.ts`
  holds both halves.
- The window's calls are never made around `request` (no second `invoke('bridge', …)` in the page).
- A method added, changed or removed is written into `docs/protocol.md` in the same change, with its limits, and
  a feature name is added to `app.info` when a client has to know whether it is there.
- A method that takes a `folder` works only in a folder SpaleStudio knows as a project
  (`requireProjectFolder` in `remote-control.ts`, the rule itself in `src/renderer/lib/remote-files.ts`), and a
  path under it never leaves it.
- The web link listens on loopback only and lets a page in only by its key. Neither becomes an option: from
  another device the page is reached through ssh.

## SpaleStudio with no window is still the whole app

There is no separate server program. SpaleStudio started with `--server`, or with "Keep running as a server" on
in Settings > System (the tray, start at sign-in, start with no window and stay running when the window is
closed, moved together: `src/renderer/lib/server-switch.ts`), runs with its window hidden and answers the
protocol from that hidden page. `src-tauri/src/tray.rs` decides whether it starts hidden and whether closing the
window keeps it running; both need the tray icon, the one way back to the window.

- The page must keep its pace while hidden: every window built on the app's own data folder passes
  `BROWSER_ARGS` (`src-tauri/src/main.rs`), and WebView2 refuses a window that asks for other switches. A new
  `WebviewWindowBuilder` passes them too; a test counts them.
- Only the installed program registers itself (`system::installed_program()`): start at sign-in, App Paths, the
  "Open SpaleStudio" task, the attach launcher, Claude Code's hook entries, the notification identity. A build in
  a `target` folder or a copy under another name never changes what the installed one set up. Something new that
  SpaleStudio writes about itself outside its own data folder gets the same guard.
- To try a build beside the installed app: another identifier, a program name that is not `SpaleStudio.exe`, and
  `APPDATA`, `LOCALAPPDATA`, `USERPROFILE` and `HOME` pointed at a scratch folder.

## A test ends only what it started

A test that ends processes ends only its own: ones it started and holds, or ones its probe wrote the ids of. A
walk by parent id is not proof, because a process id is used again and a stranger whose parent ended long ago
looks like a child; a real child is never older than its parent (the tree probe in `term.rs` checks this link by
link). The same holds for files and registry values: a test works in a scratch folder, never in the person's own.

## The Custom API agent keeps to its chat's folder

SpaleChat's agent `custom` (`src-tauri/src/chat_providers/custom/`) runs no CLI: it talks to any OpenAI-compatible API
set up in Settings > Agents & AI > Custom APIs and runs its own tools. Every tool call goes through `tools::decide`
first: outside the chat's folder it asks unless the mode is Full access, Read only and plan refuse every write, and a
command asks unless the mode is Full access. A path is in the folder only by its real place (`Workspace::contains`), so a
link out of the folder counts as outside. The API keys are the secrets `customApiKey:<id>`: never in the settings file,
never offered to agents, and `bridge.customApi` stays the window's alone.

## A secret typed in a terminal is not a command

A line typed where the terminal does not show typing (ssh's and sudo's password, a key's passphrase, a one-time
code, a token) never goes into the command history, its counters or anything else the app writes down.
`src/renderer/lib/typed-secret.ts` decides at every Enter (`terminal/TerminalPanel.tsx`): a line the terminal
did not show where it was typed is not kept, and neither is one typed after a question that asks for a secret in
so many words, shown or not. Anything new that records what a person types in a terminal asks it first.
`scripts/check-typed-secret.ts` holds this.

## Before calling a change done

- `npm run check:types`, and `npm run check:i18n` when text a person reads was added: it needs a translation in
  `src/renderer/locales/zh-CN.json`.
- The checks of the parts that were touched: `scripts/check-*.ts` run with `npx tsx`, `scripts/check-*-browser.cjs`
  run with `node` and drive the real components in a headless browser.
- Rust: `cargo test --manifest-path src-tauri/Cargo.toml <module>`.
