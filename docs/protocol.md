# The SpaleStudio remote protocol

This is how something outside SpaleStudio's window talks to a running SpaleStudio: a phone app, another
SpaleStudio that links to this computer over ssh, and the web page of web access. It is written from the code; when
the two disagree, the code is right and this file is out of date.

SpaleStudio's own window speaks it too. A call the window makes by name (`window.spalestudio.boardSummary()`) is
the method `bridge.boardSummary` of this protocol, and the window and every client outside it come in through one
place: `request` in `src-tauri/src/window_init.js`. The window is the client with no socket between: its requests
are made in the page that answers them. What a client outside the window may ask of those calls is narrower than
what the window may; see "The window's calls" below. The other methods answer by calling the same native calls
and stores the window uses, so a request does what the same action does in the window.

Where it lives:

| Part | Code |
| --- | --- |
| The control channel, its token and the browser relay | `src-tauri/src/terminal_host.rs` |
| The other end, when SpaleStudio links to another computer | `src-tauri/src/remote_link.rs` |
| The method table, requests in and replies out | `src/renderer/lib/remote-control.ts` (`installRemoteControl`) |
| The one way in, and the window's calls a client outside the window may make | `src-tauri/src/window_init.js` (`request`), `src/renderer/lib/remote-bridge.ts` |
| Sessions, workspaces and `app.info` | `src/renderer/lib/remote-sessions.ts`, types in `remote-sessions-model.ts` |
| An agent's chips, its `/` list and files sent to it | `src/renderer/lib/remote-agent.ts` |
| Swarms, Boards, Memory, the Browser, programs, media, the screen | `src/renderer/lib/remote-studio.ts`, results shaped in `remote-studio-model.ts` |
| Git | `src/renderer/lib/remote-git.ts` |
| Project files and the folder rule | `src/renderer/lib/remote-files.ts`, paths resolved by `src-tauri/src/remote_paths.rs` |

## Transports

### The control channel (over ssh)

While SpaleStudio runs it listens on `127.0.0.1` at a port the system picks, and writes
`%APPDATA%\spalestudio\terminal-host.json`:

```json
{ "port": 50123, "token": "<64 hex characters>", "pid": 1234 }
```

The token is 32 random bytes in hex, made anew each time SpaleStudio starts. Nothing listens on any other address:
a client on another computer reaches the port through ssh. `remote_link.rs` does it this way:

1. Read `AppData/Roaming/spalestudio/terminal-host.json` over ssh, as the person who runs SpaleStudio there.
2. Open an ssh local forward to that port and connect to it.
3. Send one line, the hello: `{"token":"<token>","mode":"control"}` and a newline. It must come within 10 seconds
   and be at most 4096 bytes.
4. From then on, both sides send JSON messages, one per line.

A wrong token closes the connection without an answer. The token is compared in constant time.

If SpaleStudio is not running there, `remote_link.rs` starts it with the scheduled task
`\SpaleStudio\Open SpaleStudio` (`schtasks /run`) and waits up to 90 seconds for it, but only when
`terminal-host-settings.json` there allows starting it from other computers (Settings > SSH > This computer).

The same port also serves two things that are not this protocol: a hello without `"mode":"control"` opens a
terminal (a shell in a pseudo-terminal, sent as binary frames), and `GET /devtools/browser/<seat>` lets an agent in
such a terminal use the Browser of the computer it was opened from, relayed through the control channel (see
"Browser relay" below).

A request line may be at most 4 MiB. A longer line is not read as a request and gets no answer. Replies and pushes
have no such limit on this channel.

### The web link (web access)

Web access is off until it is turned on in Settings. Then SpaleStudio serves a web page on `127.0.0.1:47657`, or the
next free port up to `47677`, over HTTP/1.1:

- `GET /` is the page (`web.html` of the renderer build, made from `src/web/`); its files are other files of that
  build (`GET /assets/<file>`). These need no token, no path leaves the build folder, and no other `.html` of the
  build is served.
- `GET /link` is a WebSocket (RFC 6455). The page sends one text frame `{"token":"<64 hex>"}` within 10 seconds.
  The answer is `{"ok":true,"computer":"<name>","user":"<name>","version":"<x.y.z>"}`, or
  `{"ok":false,"error":"<sentence>"}` and the socket closes with code 4401.
- After that, every text frame is one protocol message, a JSON object of at most 4 MiB, in both directions, exactly
  as a line is on the control channel. A larger message from the page closes the socket with code 1009; a larger
  reply is replaced by `{"id":<n>,"error":"That message is too large for SpaleStudio."}`, and a larger push is
  dropped.
- SpaleStudio pings every 25 seconds and drops a page that has said nothing for 60 seconds (code 1001).
- At most 8 pages are linked at once. Turning web access off closes them with 1001, "New link" with 4401.

The listener (`src-tauri/src/web_link.rs`) answers nothing itself: each page that has proven itself is joined to
the control channel above as one more client, so a page and a computer linked over ssh reach the same method table.
Whether web access is on, and its key, are kept in `%APPDATA%\spalestudio\web-link.json`, readable by the person
who runs SpaleStudio and nobody else. The key is never written to a log.

From another device the page is reached through ssh, as everything else is: `ssh -N -L 47657:127.0.0.1:47657
<person>@<computer>`, then the same link opened there.

The web token is also 32 random bytes in hex, made when web access is first turned on; "New link" in Settings makes a
new one and drops every page that is connected. The link SpaleStudio shows is `http://127.0.0.1:<port>/#k=<token>`.
The page keeps `k` in `localStorage` under `spale.web.key` and takes it out of the address; with no key it says where
to get the link.

SpaleStudio refuses a request whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>`, and a `/link` whose
`Origin` is not the page's own. It compares the token in constant time, and after five wrong tokens within a minute
it closes `/link` to everyone for a minute. The page is sent with
`Content-Security-Policy: default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store` for `web.html`.

### With no window

SpaleStudio answers the protocol from its own page, so it has to be running; it does not have to be on show.
Started with `--server`, or with "Keep running as a server" on in Settings > System, it runs with its window
hidden and its icon in the tray, starts when the person signs in to Windows, and keeps running when the window is
closed. Both transports work the same then. It still needs that person's signed-in Windows session: it is not a
Windows service, and nothing answers before sign-in.

## How a client proves itself

By knowing the token, and nothing else. On the control channel the token is in a file only the person who runs
SpaleStudio can read, so being able to read it over ssh is the proof: whoever can log in over ssh as that person can
already do anything that person can. On the web link the token is in the link that Settings shows on this computer.
After the hello, every request is the owner's own; there are no further permissions per method.

## Messages

A request:

```json
{ "id": 7, "method": "files.read", "params": { "folder": "C:\\Projects\\app", "path": "src/main.ts" } }
```

`id` is any JSON value other than `null`, chosen by the client and given back in the reply. A message without an
`id` or without a `method` string is ignored. `params` may be left out; it is then `{}`.

A reply is one of:

```json
{ "id": 7, "result": { "path": "src/main.ts", "size": 120, "modifiedAt": 1765360000000, "text": "..." } }
{ "id": 7, "error": "That path leads out of the folder." }
```

A `result` is never left out: a method that returns nothing answers `null`. An `error` is one plain sentence meant
for a person, always in English, the way it is written in the code. A client that shows it may translate it: the
interface's own translations (`src/renderer/locales/`) hold these sentences, and SpaleStudio as a client translates a
sentence when it is exactly one it knows. A client may also compare it exactly, as below. Replies may come in another
order than the requests were sent.

A method this SpaleStudio does not have is answered `{"id":…,"error":"This SpaleStudio does not do that."}`. That is
how an older SpaleStudio answers a newer client, so a client can try a method and fall back. When the window has not
started yet (the method table is not installed), the native side answers `"This SpaleStudio cannot answer that."`.

### Pushes

SpaleStudio also sends messages nobody asked for in that moment, as `{"event":{…}}`. Every push has a `kind`:

| `kind` | Sent to | When |
| --- | --- | --- |
| `swarm` | every connection | a Swarm changed; at most once every 600 ms; read it again with `swarm.list` or `swarm.get` |
| `chat` | every connection | a SpaleChat conversation changed; at most once every 600 ms |
| `spaces` | every connection | a SpaleSpace or a terminal here was opened, closed, renamed or ended, or a SpaleSpace began closing; about 120 ms after the change; read them again with `workspaces.list` and `sessions.list`. Sent since 1.8.102: an older SpaleStudio sends none, so a client still asks it now and then |
| `chat-events` | a connection watching chats | see `chat.watch`: `{ events: ChatEvent[] }`, the window's own chat events (`src/shared/chat-types.ts`), gathered over 40 ms, the pieces of one answer joined |
| `terminal`, `terminal-data` | a connection watching that terminal | see `terminal.watch` |
| `session`, `transcript`, `session-closed` | a connection watching sessions | see `sessions.watch` |
| `screen` | a connection watching the screen | see `screen.watch` |

### Watching

The `*.watch` methods start pushes for the connection that asked. A watch ends by itself 45 seconds after it was
last asked for, so a client that wants to keep watching calls the same `*.watch` again, every 20 to 30 seconds. A
watch also ends when the connection closes, or with the matching `*.unwatch`.

### Browser relay

On the control channel only. When an agent in a terminal opened from another computer opens the Browser,
SpaleStudio sends `{"browser":{"conn":<n>,"open":true,"client":<ssh port>,"head":"<HTTP request head>"}}` to every
linked controller. The controller that will serve it answers `{"browser":{"conn":<n>,"accept":true}}`; from then on
the bytes go both ways as `{"browser":{"conn":<n>,"data":"<base64>"}}`, and either side ends it with
`{"browser":{"conn":<n>,"close":true}}`. A `browser` message is never a request and gets no reply.

## Versions and features

`app.info` says what this SpaleStudio is and what it can do:

```json
{ "version": "1.8.83", "computer": "lab-pc", "user": "me", "platform": "windows", "protocol": 1,
  "features": ["agent", "app", "board", "bridge", "browser", "chat", "create", "files", "git", "language", "media",
               "memory", "programs", "screen", "sessions", "swarm", "terminal", "workspaces"] }
```

`features` is made from the method table itself (`remoteFeatures` in `remote-studio-model.ts`): the part of every
method name before its first dot, with `session` counted as `sessions`. A group is listed only when the window
really answers methods in it, so a client can hide what an older SpaleStudio does not have. `protocol` changes only
when a message changes shape in a way an older client would misread.

## Methods

Grouped as the code groups them. Parameters not named are ignored. Text parameters are cut to a sane length
(usually 20 000 characters, less where noted).

### The window's calls (`remote-bridge.ts`, `window_init.js`)

Every call the native side answers by name (`bridge_sync` in `src-tauri/src/main.rs`) is a method of this protocol:

```json
{ "id": 3, "method": "bridge.boardTasksGet", "params": { "args": ["project-1"] } }
```

`args` are the call's own arguments, in order; left out, there are none. The result is what the call gives.
A name the page answers itself (`bridge.calls`) is the page's method, for the window and for a client outside it
alike: the page's own methods come first.

| Who asks | What it may ask |
| --- | --- |
| The window (`window.spalestudio.<name>(...)`, the same as `window.spalestudio.request('bridge.<name>', { args })`) | every call, and every other method of this file (`window.spalestudio.request('sessions.list')`); what such a method pushes comes to the window as the DOM event `spalestudio:protocol-event`, the push in `detail` |
| A client outside the window | the calls `bridge.calls` lists |

| Method | Params | Result |
| --- | --- | --- |
| `bridge.calls` | — | `{ calls: string[], mostArgs: 4, mostText: 200 }`: the names a client outside the window may put after `bridge.` |
| `bridge.<name>` | `{ args? }` | what the call gives |

The calls open to a client outside the window only read: settings, recent projects and workspaces, the terminals
and agents as the native side sees them, which browser is on which computer (`bridge.ownBrowsers`,
`bridge.browserPlaces`), command history and snippets, notes, study, the Board, Memory, the
Android devices, the toolchains and shells found on this computer. Their `args` are at most 4 values, each a
boolean, a number, `null` or a text of at most 200 characters with no `/`, `\`, `:` or control character in it:
never a path, so these calls cannot reach outside what the folder rule allows. Any other call is refused with
`Only SpaleStudio's own window makes that call.`, before anything runs.

Left to the window on purpose:

- A call that changes something. The window keeps what it shows in its own stores; a terminal started or a
  workspace saved behind them would leave the window showing what is no longer true. Changes are made with the
  methods below, which make them the way the window does.
- A call that takes a path (files, Git, ssh): `files.*` and `git.*` do that work under the folder rule.
- A call that holds or hands out a secret or the access to this computer (keys, passwords, the web link's key,
  pairing), and a call about the window itself (its frame, dialogs, floating panels, the tray, the clipboard).

Updating SpaleStudio (`bridge.appUpdateState` and the others of that name) is such a call too: it ends the window it was
asked in, so only the person at that window does it.

`bridge.customApi` sets up the Custom API agent of SpaleChat and is the window's alone, because it holds the APIs' keys.
It takes `[op, input]` and answers with `{ ok, error? }` and more fields:

- `models` takes `{ baseUrl, id?, apiKey? }`: asks `baseUrl` + `/models` with the typed key or the stored one of `id`, and
  answers with `models: string[]`.
- `test` takes `{ id, model? }`: sends a short question to a saved API and answers with `reply` and `ms`.
- `keyStatus`, `setKey` (`{ id, value }`) and `deleteKey` take `{ id }` and answer with `status`: `set`, `unset` or
  `invalid`. The key is kept encrypted as the secret `customApiKey:<id>`, never shown again and never offered to agents.

The APIs themselves are the setting `customApis`: `[{ id, name, protocol: "openai-chat", baseUrl, models: [{ id, label?,
context?, maxOutput? }] }]`. Their models are the models of the chat provider `custom` (`<apiId>/<modelId>`).

A call added to the native side is a `bridge.` method from that moment; it is open to a client outside the window
only once it is on the list in `remote-bridge.ts`, and `scripts/check-remote-bridge.ts` refuses a name there that
changes something, takes a path or touches a secret.

`bridge.ownBrowsers` is what a SpaleStudio tells another one of the same person:
`{ computer, browsers: [{ device, browser, profile, tab }] }`, where `device` is the id the Claude extension goes by,
`profile` is null unless that browser is there more than once, and `tab` is the title of the page in front, null when
it is not known or the window is private. `bridge.browserPlaces` takes `[others]` and gives
`{ browsers: [{ device, browser, profile, computer, here, tab }], silent: [{ computer, why: "old" | "quiet" }] }`: the
browsers of every computer, the ones elsewhere asked for over ssh when `others` is true, which takes seconds.
`silent` names the computers that are on and did not say.

### Basics (`remote-control.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `hello` | — | `{ name: string \| null, at: number }`: this computer's name and the time in ms |
| `overview` | — | `{ swarms, chats }`: every Swarm as `safeSwarm` (`automation-contract.ts`) without messages, and the SpaleChat conversations |
| `language.get` | — | `LanguageStatus` (`src/renderer/lib/language.ts`): `{ language, active, available, system }` |
| `language.set` | `{ language }`: a code from `available`, or `system` | `LanguageStatus` |
| `create.options` | — | `{ providers: {id, name}[], folders: string[], roles: string[], clis: {id, name}[], shells: {id, label, default}[] }`: what `chat.create`, `swarm.create` and `session.create` accept |

### SpaleChat (`remote-control.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `chat.create` | `{ provider?, cwd, title?, text? }` | `{ id }`. `cwd` is any folder; `text`, when given, is sent as the first message |
| `chat.read` | `{ id }` | `{ id, title, provider, status, items }`, the newest 100 items as `{ id, kind, text, title, at, streaming }` |
| `chat.send` | `{ id, text }` | what the native `chatThreads('send')` answers |

The methods below are for the SpaleStudio of another computer, whose page is the same SpaleChat on this computer's
chats (`src/renderer/lib/remote-chat.ts` here, `lib/remote-chat-host.ts` there). An older SpaleStudio does
not have them (`chat.watch` is refused as an unknown method); the page then uses the three above and leaves out what they cannot do, with the reason.

| Method | Params | Result |
| --- | --- | --- |
| `chat.watch` | — | `{ ok, folder, folders }`: where chats go here, and the folders SpaleStudio knows; starts `chat-events` |
| `chat.unwatch` | — | `{ ok }` |
| `chat.threads` | `{ op, input }` | what the window's `chatThreads(op, input)` answers. `op` is one of `CHAT_OPS`: `providers`, `list`, `get`, `create`, `configure`, `rename`, `attach`, `detach`, `attachment`, `artifact`, `send`, `cancel`, `approve`, `delete`. `attach` takes `{ id, name, data, more?, upload? }`, base64 of at most 2097150 bytes a part, as `agent.attach` does |
| `chat.accounts` | `{ op: 'list' \| 'assign' \| 'activate', input }` | the accounts by name, without folders or anything that signs in. `assign` only for a scope `chat:…`; adding, naming and removing is refused |
| `chat.limits` | `{ cli, account, force? }` | `UsageLimits` |
| `chat.commands` | `{ cli, cwd }` | `{ cli, cwd, pending, commands }`: what `/` offers. `cwd` is the folder of a chat or one SpaleStudio knows |
| `chat.files` | `{ cwd, query }` | `{ files: {name, path, isDirectory}[] }`, at most 60, for `@` |

### Swarm (`remote-control.ts` and `remote-studio.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `swarm.list` | — | `{ swarms }`, each as `swarmSummary` (`remote-studio-model.ts`) |
| `swarm.get` | `{ id }` | `swarmDetail`: the summary with goals, tasks and the newest 100 messages |
| `swarm.create` | `{ name?, goal, rootPath, agents: {label, role?, agentType, model?}[] }` (at most 8 agents) | `{ id }` |
| `swarm.start` | `{ id }` | `swarmSummary`, after resuming every agent |
| `swarm.read` | `{ id }` | `safeSwarm` with each agent's `sessionId` and the newest 100 messages |
| `swarm.send` | `{ id, target?, text }`: `target` is `all` (the default), an agent's id or its label | `{ delivery }` |
| `swarm.stop` | `{ id }` | `safeSwarm`, after a graceful stop that keeps progress |
| `swarm.resume` | `{ id }` | `safeSwarm` |

In `swarm.read` a message's `fromAgentId` and `toAgentId` hold who wrote it and whom it is for by label, as the Swarm
keeps them: `@operator` (the person), `@all`, `SpaleStudio`, or an agent's `label`. They are not agent ids, whatever
their names say (`swarm.get` calls the same labels `from` and `to`). `overview` lists each Swarm's agents without
their `sessionId`; `swarm.read` has it.

### Terminals (`remote-control.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `terminal.list` | — | an array of `{ id, name, type, cliId, isActive }` |
| `terminal.watch` | `{ sessionId }` | `true`, then pushes (below) |
| `terminal.unwatch` | `{ sessionId }` | `true` |
| `terminal.write` | `{ sessionId, data }`: at most 8000 characters, typed as is | `true` |

`terminal.watch` first pushes `{kind:"terminal", sessionId, screen, cols, rows}`, the whole screen with up to 500
lines of scrollback as terminal text, then `{kind:"terminal-data", sessionId, data, cols, rows}` with what the
terminal printed since, at most every 40 ms. When more than 1 MiB is waiting, a new `terminal` push replaces it.

### Sessions and workspaces (`remote-sessions.ts`)

Types are in `src/renderer/lib/remote-sessions-model.ts`.

| Method | Params | Result |
| --- | --- | --- |
| `app.info` | — | see "Versions and features" |
| `workspaces.list` | — | `{ workspaces: RemoteWorkspace[] }`: `{ id, name, path, sessionIds }`; `path` is the folder all of a workspace's terminals stand in, else a Swarm's folder, else `null`. One the person is closing is left out at once, as it is from the screen there, while its programs end (since 1.8.102) |
| `workspaces.rename` | `{ workspaceId, name }`: the `id` of `workspaces.list`, a name of at most 60 characters that no other one has (since 1.8.96) | `{ ok: true }` |
| `workspaces.show` | `{ workspaceId }`: brings a workspace with terminals to the screen there, as a press on it in the sidebar does, so that `session.create` can open a tab in it (since 1.8.96) | `{ ok: true }` |
| `sessions.list` | — | `{ sessions: RemoteSession[] }` |
| `session.transcript` | `{ sessionId, after?, limit? }`: `limit` 1 to 200, 60 when left out; `after` is a `cursor` from an earlier page | `RemoteTranscriptPage`: `{ items: RemoteItem[], cursor, more, reset, truncated }` |
| `session.send` | `{ sessionId, text }` | `{ ok: true }`; refused while the agent is asking something |
| `session.answer` | `{ sessionId, answer }`: `yes`, `no`, `always`, or one of the session's `choices` | `{ ok: true }` |
| `session.interrupt` | `{ sessionId }` | `{ ok: true }`: Escape to an agent, Ctrl+C to a shell |
| `session.create` | `{ kind?: "agent" \| "terminal", cli?, shell?, workspaceId?, cwd?, name?, model?, effort?, prompt?, permission? }`: `permission` (since 1.8.96) is `ask`, `edits`, `auto` or `skip`, the choices of a new SpaleSpace; one the agent's CLI does not have becomes the nearest more careful one it has, and an older SpaleStudio ignores it | `{ sessionId }` |
| `session.close` | `{ sessionId }` | `{ ok: true }` |
| `sessions.watch` | — | `{ ok: true }`, then pushes (below) |
| `sessions.unwatch` | — | `{ ok: true }` |

A tool row in a transcript (`RemoteItem.tool`, `remote-sessions-model.ts`) may carry `code: { language, text, name?,
cut? }`: what the call ran or wrote, as the tile's chat shows it when the row is opened (a script, a file written,
an edit with `language: "diff"`), at most 12000 characters, `cut` when shortened. A page stays under 512 KiB of
items: past that the newest page leaves out its oldest rows (`truncated`) and a later page its newest (`more`).

A session whose agent is asking something has `choices`, the words to answer with, and `choiceNotes`, the explanation
under each in the same order (an empty text where there is none, and an empty list when none has one).

A session that works has `live` while its transcript is being read on a connection that watches: what its screen says
before its own file has it. `since` (when the turn began, ms), `tokens`, `thinking`, `writing`, `doing` (the tool it
runs now, in its own words) and `said` (the newest message), each only when known. It is for Claude Code; of Codex
only `since` is known. It stops five minutes after the last `session.transcript`.

`sessions.watch` looks every second. It pushes `{kind:"session", session}` for each session whose `RemoteSession`
changed, `{kind:"transcript", sessionId, cursor}` when a session's transcript has something new (read it with
`session.transcript`), and `{kind:"session-closed", sessionId}` when one is gone.

### An agent's chat face (`remote-agent.ts`)

What an agent's tile chat has around its composer, for one agent session (`kind: "agent"` in `sessions.list`): the
model, effort and account chips, the `/` list, and files sent with a message. Each answers from the code the tile's
chat uses, so it says what the window shows for the same agent. Types are in `remote-agent.ts`. A session that is a
terminal is refused (`That session is a terminal, not an agent.`).

| Method | Params | Result |
| --- | --- | --- |
| `agent.chips` | `{ sessionId }` | `AgentChips`: `{ cli, supported, picker, queued, model, effort, models, efforts, account }` |
| `agent.pick` | `{ sessionId, chip, id? }`: `chip` is `model`, `effort` or `account`; `id` is one `agent.chips` lists | `AgentChips` and `terminal: boolean` |
| `agent.commands` | `{ sessionId }` | `{ cli, rows: AgentCommandRow[] }` |
| `agent.attach` | `{ sessionId, name, data, part?, parts?, upload? }`: `data` is base64 | a part before the last: `{ upload, received }`; the last: `{ path, insert, there, name, size }` |

- `agent.chips` is what the tile's chips show (`tileModelChoice` in `terminal/tile-model.tsx`), found in the order
  `AGENTS.md` gives: a pick still on its way to the agent, the last answer of the process now running, the agent's
  own screen, its command line, what its CLI has saved as its default, the default of the model's levels. `model`
  and `effort` are ids, `""` when nothing names one. `models` are `{ id, label, detail?, isDefault?, efforts }`,
  `efforts` the levels of the model now chosen, each `{ id, label, detail?, isDefault? }`. `supported` is false for a
  CLI whose model SpaleStudio does not choose; such a tile shows no model or effort chip. `queued` is true while a
  pick waits for the agent's turn to end. The first read of a CLI may take a few seconds: its model list and its
  saved defaults are read as the tile reads them, where the agent runs.
- `account` is `null` for a CLI other than Claude Code and Codex. Otherwise it is `{ chosen, accounts }`, each account
  `{ id, name, kind: "login" | "apiKey", isDefault }`, `own` being the CLI's own login on this computer. Names only:
  no key, token or login of an account is ever sent.
- `agent.pick` does what a pick in the tile's chip does. A model or a level is typed into the agent as its CLI's own
  command (`/model <id>`, `/effort <level>`, for Codex `/model --reasoning=<level>`) when the agent is free; while it
  works the pick waits (`queued: true`) and goes in when its turn ends, sent by the tile when it is open and by this
  side otherwise. A CLI with `picker: true` (OpenCode) chooses in a list of its own: the pick opens that list in its
  terminal (`/models`, `/variants`), `id` is not needed, and `terminal: true` says the list is on the terminal's
  screen now. An account is picked for the agent's next start, as the tile's account chip picks it. Refused: an
  ended session, an `id` that `agent.chips` does not list, and a model or level for a CLI that is not `supported`.
- `agent.commands` is the `/` list the tile's composer has for the agent's CLI (`slashRowsFor` in
  `cli-slash-commands.ts`); for an agent on this computer the commands of its project and of the user's own folder
  are read too, waiting at most 4 s. A row is `{ id, title, name?, detail?, hint?, aliases?, insert?, shows? }`:
  `insert` is what choosing it writes into the composer; `shows: "terminal"` means the CLI answers on its terminal's
  screen, so a client shows the terminal after sending it, and `shows: "picker"` that it opens a list there. A client
  with chips turns `/model` and `/effort` into them (`tileSlashRows` in `terminal/tile-model-chips.tsx`), as the
  tile does.
- `agent.attach` takes a file in parts of 2 097 150 bytes, every part but the last exactly that size, sent one after
  another, each with the `sessionId`, its `part` (from 0) and `parts`. The first part also names the file (`name`);
  its answer's `upload` names the file for the parts after it, which carry it. A file is at most 20 MiB; at most 8 may be on their way at once,
  and one not continued for 2 minutes is dropped. The file is kept in the agent's project at
  `.spale/web-files/<id>/<name>`, beside a `.gitignore` that keeps Git away from it; the agent's folder must be a
  project folder (the folder rule below) and `name` is made plain (letters, digits, `.`, `-`, `_`). For an agent over
  ssh the file is then sent to that computer the way the window sends a file dropped on its terminal
  (`ssh-upload.ts`): `path` is where it is there and `there` is true. `insert` is `path` as a terminal gets a dropped
  file, quoted where needed; the client puts it into the message it sends with `session.send`.

### Boards (`remote-studio.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `board.list` | — | `{ boards, summary }`: each board as `boardList` makes it (`remote-studio-model.ts`); `summary` is `BoardSummary` (`src/shared/types.ts`) or `null` |
| `board.get` | `{ id }` | `{ id, name, columns }`, columns as `boardColumns` makes them |
| `board.add` | `{ boardId, title, status? }`: `status` is a column id or title, `todo` when left out | `{ card: BoardTask }` |
| `board.update` | `{ cardId, title }` | `{ ok: true, title }` |
| `board.move` | `{ cardId, status }` | `{ ok: true, status }` |
| `board.delete` | `{ cardId }` | `{ ok: true }` |

### Memory (`remote-studio.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `memory.graph` | `{ limit? }`: 300 when left out, at most 2000 | `memoryGraphView`: `{ nodes, edges, hubs, total, truncated, partial }` |
| `memory.note` | `{ id }` | `{ id, title, hub, file, markdown, words, links, backlinks, updatedAt, partial }` |
| `memory.search` | `{ query, limit? }`: 20 when left out, at most 100 | `{ query, hits: {id, title, hub, file, score, snippet, updatedAt}[], partial }` |

### Browser (`remote-studio.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `browser.tabs` | — | `{ workspace, tabs: {id, url, title, loading, active}[], pages }` |
| `browser.open` | `{ url }` | the same as `browser.tabs` without `pages` |
| `browser.navigate` | `{ url, tabId? }` | the same |
| `browser.close` | `{ tabId }` | the same |
| `browser.read` | `{ tabId? }` | the page as text, from the native `browserPhonePage` |
| `browser.screenshot` | `{ tabId?, maxWidth? }`: 1280 when left out, at most 3840 | `{ jpeg: base64, width, height }` |
| `browser.click` | `{ tabId?, selector?, text?, x?, y? }` | what the page answers |
| `browser.type` | `{ tabId?, selector?, target?, text, submit? }`: `target` names the field by its text | what the page answers |

### Programs and media (`remote-studio.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `programs.list` | — | `{ programs: {pid, name, title, windows, path, self}[] }` |
| `programs.installed` | `{ query? }` | `{ programs: {name, path}[], total }` |
| `programs.launch` | `{ name }` or `{ path }` from `programs.installed` | `{ ok, name }` |
| `programs.close` | `{ pid }` | `{ ok, asked }` |
| `media.players` | — | `{ players, current, spotifyRunning }` |
| `media.state` | `{ player? }` | `{ player }`, the current one when left out |
| `media.control` | `{ player?, action }`: `play`, `pause`, `toggle`, `next`, `previous`, `volumeUp`, `volumeDown` or `mute` | what the native side answers |

### Screen (`remote-studio.ts`)

| Method | Params | Result |
| --- | --- | --- |
| `screen.capture` | `{ monitor?, maxWidth? }`: 1280 when left out, at most 3840 | `{ jpeg: base64, width, height, monitor, monitors }` |
| `screen.watch` | `{ fps?, monitor?, maxWidth? }`: `fps` at most 2, 1 when left out | `{ ok: true }`, then `{kind:"screen", jpeg, width, height, monitor, monitors}` pushes |
| `screen.unwatch` | — | `{ ok: true }` |
| `screen.input` | `{ action, monitor?, x?, y?, text?, keys?, amount? }` | `{ ok, monitor?, x?, y? }` |
| `screen.live.ready` | — | `SunshineStatus` (`src/shared/types.ts`), after making Sunshine ready |
| `screen.live.pair` | `{ pin, name, known? }` | `{ ok, name }` |

`screen.input` actions are `move`, `click`, `double`, `right`, `scroll`, `down`, `up`, `type` and `key`. `x` and `y` are
fractions of the screen from 0 to 1, both or neither (neither acts where the pointer is). `amount` is wheel notches
for `scroll`, from -100 to 100 and not 0. `text` is at most 2000 characters; `keys` is like `ctrl+c`.

### Git (`remote-git.ts`)

Every Git method takes `folder` and follows the folder rule below. The types are in `src/shared/types.ts`; they are
what the window's Git panel gets from the same native calls.

| Method | Params | Result |
| --- | --- | --- |
| `git.status` | `{ folder }` | `{ repo: string \| null, status: GitRepoStatus \| null }`: `repo` is the root of the repository that holds the folder, both `null` when there is none |
| `git.diff` | `{ folder, path, staged? }` | `{ diff: GitFileDiff \| null }` |
| `git.diffText` | `{ folder, staged?, paths? }` | `GitDiffTextResult`, at most 2 MiB of diff |
| `git.log` | `{ folder, limit? }`: 50 when left out, at most 500 | `{ commits: GitCommitInfo[] }` |
| `git.commitDetail` | `{ folder, oid }` | `GitCommitDetail` |
| `git.branches` | `{ folder }` | `{ branches: GitBranch[] }` |
| `git.stage` | `{ folder, paths }`: a list, or the word `"all"` | `GitActionResult` |
| `git.unstage` | `{ folder, paths: string[] }` | `GitActionResult` |
| `git.discard` | `{ folder, paths: string[] }` | `GitActionResult`; the files go back to what was last committed |
| `git.commit` | `{ folder, message }` | `GitActionResult`, with `hash` |
| `git.push` | `{ folder }` | `GitActionResult` |
| `git.pull` | `{ folder }` | `GitActionResult`; fast-forward only |
| `git.fetch` | `{ folder }` | `GitActionResult`; every remote, pruned |
| `git.switch` | `{ folder, branch }` | `GitActionResult` |
| `git.createBranch` | `{ folder, name, checkout? }` | `GitActionResult` |

A Git action (`git.stage` to `git.createBranch`) that runs but fails is not an error reply: it is a
`GitActionResult` with `success: false` and Git's own words in `error`, as the window shows it. An error reply means
the request was refused before Git ran, or, for the methods that read, that Git could not answer.

Each file in `status.files` is `{ path, name, status, area, isSensitive, risk }`. `status` is Git's own two letters
for that file, not a word: the first is the staged side and the second the working folder's (`M.`, `.M`, `A.`,
`.D`, `R.`), `??` for a file not tracked yet and `UU` for a conflict. `area` is `staged`, `unstaged`, `untracked` or
`conflict`. A file is listed once: under `staged` when anything of it is staged, even when more of it has changed
since. (`GitFileStatus` and `GitFileArea` in `src/shared/types.ts` name words the native side does not send here.)

Paths in Git requests are the repository's own: relative to `repo`, with `/`, the way `git.status` and every other
Git result names them. When the folder is the repository's root, which is the usual case, that is the same as
relative to the folder. Each path must still lead to a place inside `folder`. A path with `[` in it is given to Git
as itself, not as a pattern.

What the folder limits, when it is below the repository's root: `git.stage` with `"all"` stages that folder's changes
only, and `git.diffText` without `paths` shows that folder's changes only. Committing, pushing, pulling, fetching and
switching branches act on the whole repository, as they do in the window.

Refused: `git.push` with `force: true` (there is no forced push from another computer); `git.switch` to anything that
`git.branches` does not list, either by its name or, for a remote branch, by the name after the remote (so a file's
name never reaches `git checkout`); a branch name Git would not take; a commit without a message; more than 1000
paths at once; and any Git method in a repository whose root is a drive or the home folder.

### Project files (`remote-files.ts`)

Every files method takes `folder` and follows the folder rule below. `path` is relative to the folder, with `/`
between names; `""` (or leaving it out, where that is allowed) is the folder itself. Paths in results are written the
same way.

| Method | Params | Result |
| --- | --- | --- |
| `files.list` | `{ folder, path? }` | `{ path, entries: FileEntry[] }`, and `truncated: true, total` when there are more than 5000 entries |
| `files.read` | `{ folder, path }` | `{ path, size, modifiedAt, text?: string, binary?: true, tooLarge?: true }` |
| `files.write` | `{ folder, path, text, modifiedAt? }` | `{ ok: true, modifiedAt }` |
| `files.create` | `{ folder, path, directory? }` | `{ ok: true }` |
| `files.rename` | `{ folder, path, to }`: `to` is a path relative to the folder | `{ ok: true }` |
| `files.delete` | `{ folder, path }` | `{ ok: true }` |

- `files.list` lists everything in the folder, folders first and then by name, as the file explorer does.
  `FileEntry` is declared in `src/shared/types.ts`; its `path` here is relative to the folder. Hidden entries carry
  `isHidden: true` and entries the explorer hides by default (such as `node_modules` and `.git`) carry
  `isIgnored: true`, so the client decides what to show. At most 5000 entries are sent.
- `files.read` sends the text of a text file of at most 2 MiB. A larger file has `tooLarge: true` and no text. A file
  that is not text (an image, an archive, bytes that are not UTF-8 or that hold a NUL) has `binary: true` and no text.
  `modifiedAt` is in milliseconds; keep it for `files.write`.
- `files.write` writes the whole file, at most 2 MiB of UTF-8, to a temporary file first and then in its place, as the
  editor saves. With `modifiedAt` it is refused when the file changed since it was read
  (`The file changed since it was read. Read it again before writing.`); without it, it writes regardless, and makes
  the file when it is not there. The folder it goes in must exist. The result's `modifiedAt` is the new one.
- `files.create` makes an empty file, or a folder with `directory: true`. It is refused when something with that name
  is already there; it never picks another name.
- `files.rename` renames, or moves into another folder of the project, or both. It is refused when something is
  already at `to`, when a folder would go into itself, and when the folder `to` goes into is not there.
- `files.delete` does what the file explorer's delete does: the file or folder goes to the Recycle Bin.

Refused by every files method: changing anything inside `.git` (`files.read` and `files.list` may look); deleting or
renaming the folder itself, any project folder SpaleStudio has open, or a folder that holds one; deleting a folder
that is a Git repository of its own.

### The folder rule

`folder` is a full path on a drive of this computer, like `C:\Projects\app`. It must be a folder SpaleStudio has open
or has had open as a project, or a folder inside one. Those are:

- the folders `workspaces.list` gives (the folder a workspace's terminals all stand in, or its Swarm's folder);
- the folder the file explorer has open, and the recent Space folders (`create.options` lists both as `folders`);
- each Swarm's `rootPath`;
- each open Space's explorer folder and Git folder.

A drive, the home folder, the folder above it and the system folders never count as a project folder, even when one
of the lists above names one. A folder is compared the way Windows compares paths: case does not matter, `/` and `\`
are the same, a separator at the end, `.` and `..` are taken out, and two spellings of the same folder (through a
link or a junction) are the same folder: both sides are resolved to where they really are on disk
(`remote_paths.rs`).

A `path` may not leave the folder by any spelling. Refused: `..` anywhere, a `/` or `\` at the start, a drive letter, a
colon anywhere (so no alternate data streams), names Windows reads as devices (`nul`, `con.txt`, `com1`), names that end
in a dot or a space (Windows would drop it and reach another file), wildcard characters, control characters. A link or
junction inside the folder is followed to where it really leads: one that stays inside the folder is fine, one that
leads out of it is refused (`That path leads out of the folder.`).

### Sizes

| What | Most |
| --- | --- |
| A request on the control channel | 4 MiB per line |
| A message on the web link | 4 MiB, both ways |
| `files.read` text | 2 MiB of file |
| `files.write` text | 2 MiB of UTF-8 |
| `files.list` entries | 5000 |
| `git.diffText` diff | 2 MiB (the native side cuts it and says `truncated`) |
| `git.log` commits | 500 |
| Paths in one Git request | 1000 |
| `agent.attach` part | 2 097 150 bytes of file (2 796 200 characters of base64) |
| A file sent to an agent | 20 MiB, at most 8 on their way at once |

A message is larger than the text it carries, because JSON escapes quotes, line ends and control characters: 2 MiB
of an ordinary text file is a little over 2 MiB as a message, and the 4 MiB of one message leaves room for a text
where every second character needs escaping. A text denser in such characters than that does not fit. Such a
`files.write` does not arrive and nothing is written (the web link closes with 1009, the control channel gives no
answer); such a `files.read` reply reaches a page as the error above.
