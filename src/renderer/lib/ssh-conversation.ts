import type { SshConversationRun } from '../../shared/types';
import type { HistoryMessage } from '../components/terminal/tile-chat-items';
import { useTerminalStore } from '../stores/terminal-store';
import { useSettingsStore } from '../stores/settings-store';
import { sshReach } from '../stores/ssh-computers-store';
import { terminalRemote } from '../stores/terminal-remote-store';
import { setTileConversation, sshLaunchPending, tileConversationThere, useSshLaunchStore } from './ssh-launch';
import { isConversationId } from './ssh-computers';
import { onSessionData, onTerminalInput } from './swarm/terminal-feed';
import { setPast } from './tile-reports';
import { nameRemoteConversation, conversationIsNamed } from './tile-titles';
import { setRemotePast, useRemotePastStore, type RemotePast } from './remote-past';
import { terminalArchiveId } from './terminal-io';

// Which conversation a Claude Code on another computer holds, and what was said in it.
//
// One started from here is started with an id of its own (`remoteAgentStart`). One the person started by hand, or
// moved to another conversation (`/clear`, `/resume`), is found by asking that computer which sessions it has
// running: one read-only visit by the same ssh. What was said is read the same way, so a terminal that came back
// shows its whole conversation as a chat too.

/** When, after an agent was started by hand, that computer is asked what it holds. */
export const FIND_MS = { started: [12_000, 40_000], moved: [6_000, 25_000, 75_000], known: 8_000 };
/** A session that began this much before or after the agent was seen here is that agent. */
const SAME_START_MS = 5 * 60_000;
const ARRIVING = /still arriving/i;
export const PAST_TIMING = { again: 30_000, arriving: 1_000 };
const MOST_VISITS = 12;
const MOST_PAGES = 40;
const KEEP = 800;

const settingsKey = () => useSettingsStore.getState().settings.sshKeyFile ?? '';
const tileOf = (id: string) => useTerminalStore.getState().sessions.find((s) => s.id === id);
const holdsClaude = (id: string) => useSshLaunchStore.getState().cliBySession[id] === 'claude' && !terminalRemote(id)?.elsewhere;
const pathOf = (folder: string) => folder.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const inFolder = (cwd: string, folder: string) => {
  const [at, wanted] = [pathOf(cwd), pathOf(folder)];
  return wanted.startsWith('~') ? at.endsWith(wanted.slice(1)) : at === wanted;
};

/**
 * Which of a computer's running sessions is the one in this tile. The conversation the tile already knows, if it is
 * still held; otherwise the only one that no other tile holds, that is in the tile's folder, and that began when the
 * agent was seen to start here. Nothing when that is not one session: no conversation is better than another's.
 */
export function chooseRun(runs: readonly SshConversationRun[], tile: { known?: string; folder?: string; since?: number }, others: ReadonlySet<string>): SshConversationRun | null {
  const same = runs.find((run) => run.conversation === tile.known);
  if (same) return same;
  let left = runs.filter((run) => isConversationId(run.conversation) && !others.has(run.conversation));
  if (tile.folder && tile.folder !== '~') left = left.filter((run) => inFolder(run.cwd, tile.folder!));
  if (tile.since !== undefined) left = left.filter((run) => Math.abs(run.started - tile.since!) <= SAME_START_MS);
  return left.length === 1 ? left[0] : null;
}

/** Visits nobody waits for go one after another: a SpaleSpace that comes back may have many terminals on one computer. */
let line: Promise<unknown> = Promise.resolve();
const inTurn = <T>(visit: () => Promise<T>): Promise<T> => {
  const next = line.then(visit, visit);
  line = next.catch(() => undefined);
  return next;
};

const since = new Map<string, number>();
const visits = new Map<string, ReturnType<typeof setTimeout>[]>();
const stopVisits = (id: string) => { for (const timer of visits.get(id) ?? []) clearTimeout(timer); visits.delete(id); };

async function find(id: string): Promise<boolean> {
  const ask = window.spalestudio.terminalSshConversations;
  const tile = tileOf(id);
  if (!ask || !tile || !holdsClaude(id) || sshLaunchPending(id)) return false;
  const before = tileConversationThere(id);
  let runs: SshConversationRun[];
  try { runs = await ask(id, tile.ssh?.computer ? sshReach(tile.ssh.computer) : null, settingsKey()); } catch { return false; }
  if (!Array.isArray(runs) || !holdsClaude(id) || tileConversationThere(id) !== before) return false;
  const others = new Set(useTerminalStore.getState().sessions.filter((s) => s.id !== id).map((s) => tileConversationThere(s.id)).filter((other): other is string => !!other));
  const run = chooseRun(runs, { known: before, folder: tile.ssh?.folder ?? tile.sshTyped?.folder, since: since.get(id) }, others);
  if (!run) return false;
  setTileConversation(id, run.conversation, run.cwd);
  return run.conversation !== before;
}

function findLater(id: string, times: readonly number[]): void {
  stopVisits(id);
  visits.set(id, times.map((ms) => setTimeout(() => {
    void inTurn(() => find(id)).then((found) => { if (found) { stopVisits(id); void inTurn(() => bringPast(id)); } });
  }, ms)));
}

const MOVES = ['clear', 'new', 'reset', 'resume', 'continue', 'branch', 'fork'];
/** Whether a line typed to Claude Code takes it to another conversation; `maybe` when only the menu can tell (`/cl`). */
export function movesConversation(line: string): 'yes' | 'maybe' | null {
  const word = /^\/([a-z]+)\b/i.exec(line.trim())?.[1]?.toLowerCase();
  if (!word) return null;
  return MOVES.includes(word) ? 'yes' : MOVES.some((move) => move.startsWith(word)) ? 'maybe' : null;
}

const typing = new Map<string, string>();
/** Follows what is typed into a line, far enough to know a slash command when Enter is pressed. */
export function typedLine(before: string, data: string): { line: string; sent: string | null } {
  let line = before;
  for (const part of data.replace(/\x1b\[20[01]~/g, '').replace(/\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O.|.)/g, '')) {
    if (part === '\r' || part === '\n') return { line: '', sent: line };
    if (part === '\x7f' || part === '\b') line = line.slice(0, -1);
    else if (part === '\x15' || part === '\x03') line = '';
    else if (part >= ' ') line = (line + part).slice(0, 200);
  }
  return { line, sent: null };
}

interface Held { conversation: string; messages: HistoryMessage[]; cursor: string; at: number; title: string; running?: Promise<void> }
const held = new Map<string, Held>();

/**
 * Brings what was said in the conversation of a terminal's Claude Code on another computer: all of it the first
 * time, what was said since after that. It is asked for when a terminal comes back and while its chat is looked at.
 */
export function bringPast(id: string, now = true): Promise<void> {
  const read = window.spalestudio.terminalSshConversationRead;
  const tile = tileOf(id);
  const conversation = tileConversationThere(id);
  const cli = tile?.ssh?.computer ? tile.ssh.cli : tile?.sshTyped?.cli;
  if (!read || !tile || cli !== 'claude' || !isConversationId(conversation)) return Promise.resolve();
  let have = held.get(id);
  if (!have || have.conversation !== conversation) {
    have = { conversation, messages: [], cursor: '', at: 0, title: '' };
    held.set(id, have);
  }
  if (have.running) return have.running;
  if (!now && Date.now() - have.at < PAST_TIMING.again) return Promise.resolve();
  const state = have;
  const there = tile.ssh?.computer ? sshReach(tile.ssh.computer) : null;
  const current = () => held.get(id) === state && tileConversationThere(id) === conversation;
  const tell = (next: Partial<RemotePast>) => {
    if (current()) setRemotePast(id, { conversation, error: '', state: 'loading', ...next });
  };
  if (!state.messages.length) tell({});
  state.running = (async () => {
    const started = Date.now();
    const fresh: HistoryMessage[] = [];
    let cursor = state.cursor;
    let failure = '';
    for (let visit = 0, pages = 0; visit < MOST_VISITS && pages < MOST_PAGES; pages++) {
      let page;
      try { page = await read(id, there, settingsKey(), conversation, pages ? cursor : cursor && `+${cursor}`); } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        // A long one over a slow line comes in parts: what has arrived stays there, and the next visit goes on.
        if (!ARRIVING.test(failure) || !current()) break;
        visit += 1; pages -= 1;
        await new Promise((resolve) => setTimeout(resolve, PAST_TIMING.arriving));
        continue;
      }
      failure = '';
      if (page.title) state.title = page.title;
      fresh.push(...((page.messages ?? []) as HistoryMessage[]));
      if (page.nextCursor) cursor = page.nextCursor;
      if (!page.more) break;
    }
    state.at = Date.now();
    if (!current()) return;
    if (failure) { tell({ state: state.messages.length ? 'ready' : 'failed', error: failure }); return; }
    state.cursor = cursor;
    const seen = new Set(state.messages.map((message) => message.id));
    state.messages = [...state.messages, ...fresh.filter((message) => !seen.has(message.id))].slice(-KEEP);
    const archive = terminalArchiveId(id) ?? tileOf(id)?.archiveId;
    if (archive) setPast(id, archive, conversation, state.messages, started, state.at);
    nameRemoteConversation('claude', conversation, state.title, state.messages);
    tell({ state: 'ready' });
  })().finally(() => { state.running = undefined; });
  return state.running;
}

const QUIET_MS = 3_000;
const LOOK_MS = 2_000;
/**
 * Keeps the past of a remote agent up with its terminal while somebody looks at its chat: read again once its screen
 * has come to rest, and once a minute while it works on. Nothing is asked of that computer while the screen stands
 * still. Returns what ends it.
 */
export function followPast(id: string): () => void {
  let heard = 0;
  let changed = false;
  void bringPast(id, false);
  const off = onSessionData(id, () => { heard = Date.now(); changed = true; });
  const timer = setInterval(() => {
    const have = held.get(id);
    if (!changed || have?.running) return;
    const now = Date.now();
    const rest = now - heard >= QUIET_MS && now - (have?.at ?? 0) >= PAST_TIMING.again;
    if (!rest && now - (have?.at ?? 0) < 2 * PAST_TIMING.again) return;
    changed = false;
    void bringPast(id);
  }, LOOK_MS);
  return () => { off(); clearInterval(timer); };
}

/** When, after something was said to an agent whose conversation has no title yet, its first answer is looked for. */
export const NAME_MS = [45_000, 180_000];
const naming = new Map<string, ReturnType<typeof setTimeout>[]>();
const stopNaming = (id: string) => { for (const timer of naming.get(id) ?? []) clearTimeout(timer); naming.delete(id); };
function nameLater(id: string): void {
  const unnamed = () => { const conversation = tileConversationThere(id); return !!conversation && !conversationIsNamed('claude', conversation); };
  if (naming.has(id) || !unnamed()) return;
  naming.set(id, NAME_MS.map((ms, at) => setTimeout(() => {
    if (unnamed()) void inTurn(() => bringPast(id));
    if (at === NAME_MS.length - 1) naming.delete(id);
  }, ms)));
}

let started = false;
/** Follows the agents that run on other computers, so that each tile knows the conversation its agent holds. */
export function startSshConversations(): void {
  if (started) return;
  started = true;
  useSshLaunchStore.subscribe((state, before) => {
    if (state.cliBySession === before.cliBySession) return;
    for (const [id, cli] of Object.entries(state.cliBySession)) {
      if (before.cliBySession[id] === cli) continue;
      since.delete(id);
      if (cli !== 'claude') { stopVisits(id); stopNaming(id); continue; }
      since.set(id, Date.now());
      // One started or brought back from here is known by its id: what was said in it is brought at once. It is
      // looked for only when nothing tells which it is.
      if (tileConversationThere(id)) {
        stopVisits(id);
        visits.set(id, [setTimeout(() => { void inTurn(() => bringPast(id, false)); }, FIND_MS.known)]);
      } else findLater(id, FIND_MS.started);
    }
    for (const id of Object.keys(before.cliBySession)) {
      if (id in state.cliBySession) continue;
      stopVisits(id);
      stopNaming(id);
      since.delete(id);
      typing.delete(id);
      held.delete(id);
      if (useRemotePastStore.getState().byId[id]) setRemotePast(id, null);
    }
  });
  onTerminalInput((id, data) => {
    if (useSshLaunchStore.getState().cliBySession[id] !== 'claude') return;
    const next = typedLine(typing.get(id) ?? '', data);
    typing.set(id, next.line);
    const moves = next.sent === null ? null : movesConversation(next.sent);
    if (!moves) { if (next.sent?.trim()) nameLater(id); return; }
    // The old one is let go at once: coming back into it would undo what was just asked for.
    if (moves === 'yes') setTileConversation(id, undefined);
    findLater(id, FIND_MS.moved);
  });
}
