import { create } from 'zustand';
import type { Terminal } from '@xterm/xterm';
import type { AgentLaunch } from '../../../../shared/types';
import { terminalInstances, useTerminalStore } from '../../../stores/terminal-store';
import { noteInnerSsh, notePromptPlace, noteRemoteSeen, observeTerminalRemotes, terminalRemote, useTerminalRemoteStore, type TerminalRemoteEntry } from '../../../stores/terminal-remote-store';
import { isAgentCli, remoteCommand, remoteFromCommandLine, remoteFromPrompt, remoteFromTitle, shellPrompt, type RemoteSeen } from '../../../lib/terminal-remote';
import { nameTileForRemote, notePromptSeen, noteRemoteAgent, remoteAgentEnded, sshLaunchLostSight, sshLaunchPending, sshLaunchSettled, typedHere, useSshLaunchStore } from '../../../lib/ssh-launch';
import { writeTerminal } from '../../../lib/terminal-input';
import { agentOfCommand, keepRemoteLaunch } from '../../../lib/agent-launch';
import { isPasswordQuestion, parseDestination } from '../../../lib/ssh-computers';
import { useAgentScreenStore } from '../../../lib/agent-screen';

// An agent started over ssh by a command that could not be read (an alias, a script, a prompt nothing here
// knows) is still told by its own screen: each CLI marks its start there (`lib/agent-screen.ts`). The tile then
// knows which agent it holds. No command line comes with it; the model and effort are the screen's own.
// The CLI's mark that it left ends that agent the same way, where no prompt this app knows follows it.
useAgentScreenStore.subscribe((state, before) => {
  if (state.byId === before.byId) return;
  for (const [id, seen] of Object.entries(state.byId)) {
    if (!seen.cli || before.byId[id]?.cli === seen.cli || !terminalRemote(id)) continue;
    if (useSshLaunchStore.getState().cliBySession[id] !== seen.cli) noteRemoteAgent(id, seen.cli);
  }
  for (const [id, was] of Object.entries(before.byId)) {
    if (state.byId[id] || !was.cli || sshLaunchPending(id)) continue;
    if (useSshLaunchStore.getState().cliBySession[id] === was.cli) remoteAgentEnded(id);
  }
});

interface CwdState {
  cwds: Record<string, string>;
  set: (id: string, cwd: string) => void;
  forget: (id: string) => void;
}

export const useCwdStore = create<CwdState>((set, get) => ({
  cwds: {},
  set: (id, cwd) => {
    if (!cwd || get().cwds[id] === cwd) return;
    set({ cwds: { ...get().cwds, [id]: cwd } });
    useTerminalStore.getState().setSessionCwd(id, cwd);
  },
  forget: (id) => {
    const next = { ...get().cwds };
    delete next[id];
    set({ cwds: next });
  },
}));

export function knownCwd(id: string): string {
  return useCwdStore.getState().cwds[id]
    || useTerminalStore.getState().sessions.find((s) => s.id === id)?.cwd
    || '';
}

export async function refreshCwd(id: string, force: boolean): Promise<string> {
  try {
    const cwd = await window.spalestudio.terminalGetCwd(id, force);
    if (typeof cwd === 'string' && cwd) {
      useCwdStore.getState().set(id, cwd);
      return cwd;
    }
  } catch { }
  return knownCwd(id);
}

const WIN_DRIVE = /^\/[A-Za-z]:/;

export function parseOsc7(data: string): string | null {
  const m = /^file:\/\/([^/]*)(\/.*)$/i.exec(data.trim());
  if (!m) return null;
  let p: string;
  try { p = decodeURIComponent(m[2]); } catch { p = m[2]; }
  if (WIN_DRIVE.test(p)) p = p.slice(1).replace(/\//g, '\\');
  return p || null;
}

export function parseOsc9(data: string): string | null {
  const m = /^9;(.*)$/s.exec(data);
  if (!m) return null;
  const p = m[1].trim().replace(/^"(.*)"$/, '$1');
  return p || null;
}

interface Tracked {
  term: Terminal;
  dispose: () => void;
}
const tracked = new Map<string, Tracked>();

function announce(id: string, cwd: string): void {
  useCwdStore.getState().set(id, cwd);
  try {
    void window.spalestudio.terminalSetCwdHint(id, cwd).catch(() => {});
  } catch { }
}

const ENTER_DEBOUNCE_MS = 250;

const REMOTE_SETTLE_MS = 500;

function cursorLine(term: Terminal): string {
  const buffer = term.buffer.active;
  let y = buffer.baseY + buffer.cursorY;
  let text = buffer.getLine(y)?.translateToString(true) ?? '';
  for (let rows = 0; rows < 4 && y > 0 && buffer.getLine(y)?.isWrapped; rows++) {
    y--;
    text = (buffer.getLine(y)?.translateToString(false) ?? '') + text;
  }
  return text;
}

/** Where the cursor stood when the person began typing a line: the end of the prompt, whatever that prompt is. */
interface Begun { row: number; col: number }
/** Keys that begin a line at a prompt: a character, a recalled line (Up, Down), a completion (Tab), a paste. */
const BEGINS_LINE = /^(?:[^\x00-\x1f\x7f]|\t|\x1b\[[AB]|\x1bO[AB]|\x1b\[200~)/;
/** A line begun where it cannot be read: no row is before the first one. */
const NOT_READ: Begun = { row: -1, col: 0 };

/**
 * A prompt as it is shown again after its command ended: a clock in it has moved on, and a Git mark in it may say
 * the folder has changes now (an agent edits files). Those parts do not count when the two are compared.
 */
function promptShape(prompt: string): string {
  return prompt.replace(/\d+/g, '0').replace(/[✗✘✔✓●±⇡⇣↑↓*+!]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * The line the cursor is on, split at the place it was begun: the prompt before it and what was typed after. Null
 * when that place is not on this line any more (the screen was cleared, output came in between).
 */
function typedLine(term: Terminal, begun: Begun): { prompt: string; typed: string } | null {
  const buffer = term.buffer.active;
  const y = buffer.baseY + buffer.cursorY;
  let first = y;
  for (let rows = 0; rows < 4 && first > 0 && buffer.getLine(first)?.isWrapped; rows++) first--;
  if (begun.row < first || begun.row > y) return null;
  let prompt = '';
  let typed = '';
  for (let row = first; row <= y; row++) {
    const line = buffer.getLine(row);
    if (!line) return null;
    if (row < begun.row) prompt += line.translateToString(false);
    else if (row === begun.row) { prompt += line.translateToString(false, 0, begun.col); typed += line.translateToString(row === y, begun.col); }
    else typed += line.translateToString(row === y);
  }
  return { prompt, typed };
}

/** By terminal: the ssh whose own command's agent was told to the tile, so it is told once, not again when the view is built again. */
const sshCommandTold = new Map<string, string>();

export function trackTerminalCwd(id: string, term: Terminal): void {
  const existing = tracked.get(id);
  if (existing?.term === term) return;
  existing?.dispose();

  const disposables: Array<{ dispose: () => void }> = [];

  let said: RemoteSeen = {};
  let titled: RemoteSeen | null = null;
  let settle: ReturnType<typeof setTimeout> | null = null;
  let heardSinceEnter: string | null = null;
  // The prompt an agent was typed at when that prompt is none of the known ones: shown again, that agent ended.
  let typedAt = '';

  const readRemote = async () => {
    const entry = terminalRemote(id);
    const line = entry && term.buffer.active.type === 'normal' ? cursorLine(term) : '';
    if (entry) sshLaunchSettled(id, line);
    const prompt = line ? remoteFromPrompt(line) : null;
    if (entry && prompt) notePromptPlace(id, entry.remote.processId, prompt);
    if ((prompt || (typedAt && promptShape(line) === typedAt)) && !sshLaunchPending(id)) { typedAt = ''; remoteAgentEnded(id); }
    const seen: RemoteSeen = { ...titled, ...prompt, ...said };
    said = {};
    titled = null;
    if (!entry) return;
    const known = entry.seen;
    if ((seen.folder ?? known.folder) === known.folder && (seen.host ?? known.host) === known.host
      && (seen.user ?? known.user) === known.user) { nameTileForRemote(id); return; }
    try {
      const snapshots = await window.spalestudio.terminalRuntimeStates?.();
      if (!Array.isArray(snapshots)) return;
      observeTerminalRemotes(snapshots, useTerminalStore.getState().sessions.map((session) => session.id));
    } catch { return; }
    notePromptSeen(id, entry.remote.processId, seen);
    nameTileForRemote(id);
  };
  const arm = () => {
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => { settle = null; void readRemote(); }, REMOTE_SETTLE_MS);
  };
  const heard = (cwd: string) => {
    if (terminalRemote(id)) { said = { ...said, folder: cwd }; return; }
    heardSinceEnter = cwd;
    announce(id, cwd);
  };
  // The terminal's own ssh asking for a password or a passphrase, before anything of the far side was seen:
  // the native side is told at once, so the line typed to it can get the app's own visit in the same way.
  let questioned = '';
  const noticeQuestion = () => {
    const entry = terminalRemote(id);
    if (!entry || term.buffer.active.type !== 'normal') return;
    const line = cursorLine(term).trim();
    if (!isPasswordQuestion(line)) return;
    // Once the far side has shown anything, a question comes from there, and a password typed to a program on
    // another computer is not kept. One case is: the ssh the person typed there, asking for the password of the
    // computer that ssh goes to. It lets the app send a file to an agent on that computer.
    if ((entry.seen.host || entry.seen.user || entry.seen.folder) && !asksForInner(line, entry.inner?.host)) return;
    const mark = [entry.remote.processId, term.buffer.active.baseY + term.buffer.active.cursorY, line].join('#');
    if (mark === questioned) return;
    questioned = mark;
    try { void window.spalestudio.terminalSshAsked?.(id, entry.remote.processId, line)?.catch(() => { }); } catch { }
  };
  disposables.push(term.onWriteParsed(() => { if (terminalRemote(id)) { arm(); noticeQuestion(); } }));
  disposables.push(term.onTitleChange((title) => { if (terminalRemote(id)) titled = remoteFromTitle(title); }));
  // The command given to the ssh itself (`ssh lab-pc -t codex -p work`) starts its agent with nothing typed at a
  // prompt: the native side read it from that ssh's command line.
  const tellSshCommand = (entry: TerminalRemoteEntry | undefined) => {
    const remote = entry?.remote;
    if (!remote || sshCommandTold.get(id) === remote.processId) return;
    sshCommandTold.set(id, remote.processId);
    if (!isAgentCli(remote.agent)) return;
    noteRemoteAgent(id, remote.agent);
    keepRemoteLaunch(id, remote.launch);
  };
  let connection = terminalRemote(id)?.remote.processId;
  disposables.push({ dispose: useTerminalRemoteStore.subscribe((state) => {
    const now = state.byId[id]?.remote.processId;
    if (now === connection) return;
    connection = now;
    said = {};
    titled = null;
    typedAt = '';
    if (now) {
      if (heardSinceEnter) noteRemoteSeen(id, now, { folder: heardSinceEnter });
      tellSshCommand(state.byId[id]);
      arm();
      noticeQuestion();
    } else { sshCommandTold.delete(id); sshLaunchLostSight(id); }
    heardSinceEnter = null;
    void refreshCwd(id, true);
  }) });
  if (connection) { tellSshCommand(terminalRemote(id)); arm(); }

  disposables.push(term.parser.registerOscHandler(7, (data) => {
    const cwd = parseOsc7(data);
    if (cwd) heard(cwd);
    return false;
  }));
  disposables.push(term.parser.registerCsiHandler({ prefix: '>', final: 'q' }, () => {
    try { writeTerminal(id, '\u001bP>|SpaleStudio(1.7.0)\u001b\\'); } catch { }
    return true;
  }));
  disposables.push(term.parser.registerOscHandler(9, (data) => {
    const cwd = parseOsc9(data);
    if (cwd) heard(cwd);
    return false;
  }));

  let timer: ReturnType<typeof setTimeout> | null = null;
  let begun: Begun | null = null;
  const started = (cli: string, launch: AgentLaunch | undefined, prompt: string) => {
    typedAt = prompt;
    noteRemoteAgent(id, cli);
    keepRemoteLaunch(id, launch);
  };
  disposables.push(term.onData((data) => {
    const enter = data.indexOf('\r');
    const entry = terminalRemote(id);
    if (!entry) typedHere(id, data);
    const remote = !!entry && term.buffer.active.type === 'normal';
    if (!remote || data === '\x03') begun = null;
    // A search of the shell's history (Ctrl-R) draws its own line over the prompt: that line is not read.
    else if (data === '\x12') begun = NOT_READ;
    else if (!begun && (enter >= 0 || BEGINS_LINE.test(data))) begun = { row: term.buffer.active.baseY + term.buffer.active.cursorY, col: term.buffer.active.cursorX };
    if (enter < 0) return;
    const mark = begun;
    begun = null;
    heardSinceEnter = null;
    if (remote && entry) {
      const line = cursorLine(term);
      const sent = data.slice(0, enter);
      const pasted = /^[\x20-\x7e]*$/.test(sent) ? sent : '';
      const command = remoteCommand(line);
      const shown = command === null ? remoteFromPrompt(line) : remoteFromCommandLine(line);
      const before = command ?? (shown ? '' : null);
      if (before !== null) {
        // The prompt a command is typed at says where it runs, before the output after it has settled.
        if (shown) notePromptPlace(id, entry.remote.processId, shown);
        const found = agentOfCommand(`${before}${pasted}`.trim());
        if (found) started(found.cli, found.launch, '');
        else {
          // An ssh typed at the place this terminal's ssh went: where the person goes on to.
          const typed = `${before}${pasted}`.trim();
          const inner = /^ssh\s/.test(typed) ? parseDestination(typed) : null;
          if (inner) noteInnerSsh(id, entry.remote.processId, { host: inner.host, ...(inner.user ? { user: inner.user } : {}), ...(inner.port ? { port: inner.port } : {}) });
        }
      } else if (mark && !useSshLaunchStore.getState().cliBySession[id]) {
        // A prompt none of the patterns knows. What was typed after the place the line was begun at is the
        // command, and only when what stands before it is a shell's prompt: never output, a program's question, a
        // REPL, or the input line of an agent already running in this terminal.
        const read = typedLine(term, mark);
        const found = read && shellPrompt(read.prompt) ? agentOfCommand(`${read.typed}${pasted}`.trim()) : null;
        // Where the first prompt of this ssh named its host or user, a prompt that names neither is not shown to
        // be that place (the same rule as `notePromptPlace`): what is saved there is no word on this agent.
        const unproven = !!entry.first?.host || !!entry.first?.user;
        if (found && read) started(found.cli, unproven ? { ...found.launch, elsewhere: true } : found.launch, promptShape(read.prompt));
      }
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void refreshCwd(id, true);
    }, ENTER_DEBOUNCE_MS);
  }));

  tracked.set(id, {
    term,
    dispose: () => {
      if (timer) clearTimeout(timer);
      if (settle) clearTimeout(settle);
      for (const d of disposables) d.dispose();
      if (tracked.get(id)?.term === term) tracked.delete(id);
    },
  });
}

/** Whether `line` is ssh's own question for the password of `host`: `me@lab-pc's password:` or `(me@lab-pc) Password:`. */
export function asksForInner(line: string, host: string | undefined): boolean {
  if (!host) return false;
  const who = /^(\S+)'s password:$/i.exec(line.trim())?.[1] ?? /^\((\S+)\) .{0,200}password:$/i.exec(line.trim())?.[1];
  const named = who?.slice(who.lastIndexOf('@') + 1).replace(/^\[|\]$/g, '');
  return !!who && who.includes('@') && named?.toLowerCase() === host.toLowerCase();
}

export function untrackTerminalCwd(id: string): void {
  tracked.get(id)?.dispose();
  tracked.delete(id);
  useCwdStore.getState().forget(id);
}

export function trackWhenReady(id: string): () => void {
  let cancelled = false;
  let tries = 0;
  const tick = () => {
    if (cancelled) return;
    const term = terminalInstances.get(id);
    if (term) {
      trackTerminalCwd(id, term);
      return;
    }
    if (++tries < 60) setTimeout(tick, 100);
  };
  tick();
  return () => { cancelled = true; };
}
