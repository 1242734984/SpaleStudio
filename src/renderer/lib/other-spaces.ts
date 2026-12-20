import { useEffect } from 'react';
import { create } from 'zustand';
import type { OtherComputer, OtherSpace, TerminalSession } from '../../shared/types';
import type { SshComputer } from './ssh-computers';
import type { TerminalRemoteEntry } from '../stores/terminal-remote-store';
import { useSettingsStore } from '../stores/settings-store';
import { saveSshComputer, sshComputer } from '../stores/ssh-computers-store';
import { useRemoteStudio, type RemotePick } from '../stores/remote-studio-store';
import { useToastStore } from '../stores/toast-store';

// The SpaleSpaces open on the person's other computers, as the sidebar shows them beside the ones here. The native
// side asks the saved computers over ssh (`src-tauri/src/other_spaces.rs`); this only keeps what they said.

const ROUND_MS = 45_000;
/** A computer that does not answer once, as when its SpaleStudio is busy, keeps its rows this long. */
const KEPT_MS = 120_000;

interface OtherSpacesState {
  computers: OtherComputer[];
  looking: boolean;
  /** Whether the saved computers were asked since the app was started. */
  asked: boolean;
}
export const useOtherSpaces = create<OtherSpacesState>(() => ({ computers: [], looking: false, asked: false }));

const answered = new Map<string, number>();

/** What to show after a round: a computer that is on but did not answer this time keeps what it said just before. */
export function joined(before: OtherComputer[], now: OtherComputer[], seenAt: ReadonlyMap<string, number>, at: number): OtherComputer[] {
  return now.map((one) => {
    if (one.state !== 'quiet') return one;
    const old = before.find((row) => row.id === one.id);
    return old?.state === 'on' && at - (seenAt.get(one.id) ?? 0) < KEPT_MS ? { ...old, name: one.name } : one;
  });
}

let round: Promise<void> | null = null;
let lastRound = 0;

/** Asks the saved computers. `again`: the person asked, so the ones left alone are asked too. */
export function lookForOtherSpaces(again = false): Promise<void> {
  const ask = window.spalestudio.otherSpaces;
  if (!ask) return Promise.resolve();
  if (round) return again ? round.then(() => lookForOtherSpaces(true)) : round;
  useOtherSpaces.setState({ looking: true });
  // Each computer is shown as soon as it answers. What its page heard since is newer than the end of this round.
  const told = new Set<string>();
  const off = window.spalestudio.onOtherSpaces?.((one) => {
    told.add(one.id);
    if (one.state === 'on') answered.set(one.id, Date.now());
    useOtherSpaces.setState((s) => {
      const [row] = joined(s.computers, [one], answered, Date.now());
      return { computers: s.computers.some((old) => old.id === one.id) ? s.computers.map((old) => (old.id === one.id ? row : old)) : [...s.computers, row] };
    });
  });
  round = ask(again).then(({ computers }) => {
    const at = Date.now();
    for (const one of computers) if (one.state === 'on' && !told.has(one.id)) answered.set(one.id, at);
    useOtherSpaces.setState((s) => ({ computers: joined(s.computers, computers, answered, at).map((one) => (told.has(one.id) && s.computers.find((row) => row.id === one.id)) || one), asked: true }));
  }).catch(() => undefined).finally(() => {
    off?.();
    round = null;
    lastRound = Date.now();
    useOtherSpaces.setState({ looking: false });
  });
  return round;
}

/** What a page of that computer just heard from it: its rows here say the same at once, not with the next round. */
export function heardChats(computerId: string, chats: ReadonlyArray<{ id: string; title: string; provider: string; status: string; updatedAt: number }>): void {
  heard(computerId, 'chats', chats.slice(0, 60).map(({ id, title, provider, status, updatedAt }) => ({ id, title, provider, status, updatedAt })));
}

/** The same of the SpaleSpaces there and the terminals in them. */
export function heardSpaces(computerId: string, spaces: ReadonlyArray<{ id: string; name: string; sessionIds?: string[] }>,
  sessions: ReadonlyArray<{ id: string; name: string; cliId?: string | null; state?: string | null; swarm?: { id: string } | null }>): void {
  const known = new Map(sessions.map((one) => [one.id, one]));
  heard(computerId, 'spaces', spaces.slice(0, 40).map(({ id, name, sessionIds = [] }) => {
    const inside = sessionIds.flatMap((one) => known.get(one) ?? []);
    return { id, name: name || 'SpaleSpace', terminals: sessionIds, swarm: inside.find((one) => one.swarm)?.swarm?.id ?? null,
      shells: inside.map((one) => ({ id: one.id, name: one.name, cli: one.cliId ?? null, state: one.state ?? null })) };
  }));
}

function heard<K extends 'chats' | 'spaces'>(computerId: string, what: K, rows: OtherComputer[K]): void {
  useOtherSpaces.setState((s) => {
    const at = s.computers.findIndex((one) => one.id === computerId);
    if (at < 0 || s.computers[at].state !== 'on' || JSON.stringify(s.computers[at][what]) === JSON.stringify(rows)) return s;
    return { computers: s.computers.map((one, index) => (index === at ? { ...one, [what]: rows } : one)) };
  });
}

/** A chat of that computer that was just deleted from here. */
export function forgetChat(computerId: string, chatId: string): void {
  useOtherSpaces.setState((s) => ({ computers: s.computers.map((one) => (one.id === computerId ? { ...one, chats: one.chats?.filter((chat) => chat.id !== chatId) } : one)) }));
}

export const showsOtherSpaces = (settings: { otherComputersSpaces?: boolean }): boolean => settings.otherComputersSpaces !== false;

/** A computer as the sidebar has it: what it answered, or that it is being asked for the first time. */
export type ShownComputer = Omit<OtherComputer, 'state'> & { state: OtherComputer['state'] | 'asking' };

/** The saved computers in the order they were saved, each also while it is asked, off or closed; then the ones only an ssh from here knows. */
export function shownComputers(saved: readonly SshComputer[], told: readonly OtherComputer[], asked: boolean): ShownComputer[] {
  const mine = saved.map((one): ShownComputer | null => told.find((row) => row.id === one.id)
    ?? (asked ? null : { id: one.id, name: one.name, state: 'asking', spaces: [] }));
  return [...mine.filter((row): row is ShownComputer => !!row), ...told.filter((row) => !saved.some((one) => one.id === row.id))];
}

/** A computer only an ssh from here knew is saved under its own name the first time something is done with it. */
export async function keptComputer(computer: Pick<ShownComputer, 'id' | 'name' | 'known'>): Promise<SshComputer | null> {
  const saved = sshComputer(computer.id);
  if (saved || !computer.known) return saved ?? null;
  const { host, port, user } = computer.known;
  const same = useSettingsStore.getState().settings.sshComputers?.find((one) => one.host.toLowerCase() === host.toLowerCase() && (one.port ?? 22) === port);
  if (same) return same;
  const where = `${user ? `${user}@` : ''}${host}`;
  const result = await saveSshComputer({ name: computer.name, address: port === 22 ? where : `ssh -p ${port} ${where}`, password: '' });
  if ('error' in result) { useToastStore.getState().addToast('error', result.error); return null; }
  useOtherSpaces.setState((s) => ({ computers: s.computers.map((row) => (row.id === computer.id ? (({ known: _was, ...rest }) => ({ ...rest, id: result.computer.id }))(row) : row)) }));
  return result.computer;
}

/** Opens a page of that computer here: one of its SpaleSpaces, a chat, or all of it. */
export async function openThere(computer: ShownComputer, space?: OtherSpace | null, pick?: RemotePick): Promise<void> {
  const saved = await keptComputer(computer);
  if (saved) useRemoteStudio.getState().open(saved, space, pick);
}

/** Keeps the list up to date for as long as the sidebar is there and the window is on the screen. */
export function useOtherSpacesWatch(): boolean {
  const on = useSettingsStore((s) => showsOtherSpaces(s.settings));
  const saved = useSettingsStore((s) => (s.settings.sshComputers ?? []).map((one) => `${one.id} ${one.user}@${one.host}:${one.port ?? ''}`).join('\n'));
  useEffect(() => {
    if (!on) { useOtherSpaces.setState({ computers: [], asked: false }); return undefined; }
    const look = () => { if (document.visibilityState === 'visible') void lookForOtherSpaces(); };
    const back = () => { if (Date.now() - lastRound > ROUND_MS / 2) look(); };
    look();
    const timer = setInterval(look, ROUND_MS);
    const offTold = listenToOtherSpaces();
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(timer); offTold(); window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [on, saved]);
  return on;
}

/** How long a computer's news waits for the rest that comes with it before its SpaleSpaces are read again. */
const TOLD_READ_MS = 150;
/** A link that ended: its SpaleStudio closed, or the line dropped. The next look says which. */
const ENDED_LOOK_MS = 1_500;

/**
 * Another computer's SpaleStudio tells the ones linked to it when a SpaleSpace or a terminal there is opened, closed
 * or ends (`spaces`, from `installRemoteControl` there). Its rows here are read again then, over the link the sidebar
 * keeps, instead of with the next round. A SpaleStudio there that does not tell yet is still asked every round.
 */
export function listenToOtherSpaces(): () => void {
  const reading = new Map<string, ReturnType<typeof setTimeout>>();
  let ended: ReturnType<typeof setTimeout> | null = null;
  const off = window.spalestudio.onRemoteEvent?.((message) => {
    const name = message?.computer;
    const kind = message?.event?.kind;
    if (!name) return;
    if (kind === 'closed') {
      if (!ended) ended = setTimeout(() => { ended = null; if (document.visibilityState === 'visible') void lookForOtherSpaces(); }, ENDED_LOOK_MS);
      return;
    }
    if (kind !== 'spaces' || reading.has(name)) return;
    reading.set(name, setTimeout(() => { reading.delete(name); void readSpacesOf(name); }, TOLD_READ_MS));
  });
  return () => { off?.(); for (const timer of reading.values()) clearTimeout(timer); if (ended) clearTimeout(ended); };
}

async function readSpacesOf(name: string): Promise<void> {
  const call = window.spalestudio.remoteCall;
  const row = useOtherSpaces.getState().computers.find((one) => one.name === name);
  if (!call || !row || row.state !== 'on') return;
  try {
    const [listed, open] = await Promise.all([call(name, 'sessions.list', {}), call(name, 'workspaces.list', {})]);
    if (!Array.isArray(listed?.sessions) || !Array.isArray(open?.workspaces)) return;
    answered.set(row.id, Date.now());
    heardSpaces(row.id, open.workspaces, listed.sessions);
  } catch { /* the next round asks again */ }
}

/** The computer a terminal's ssh is on, by the name it is saved under, else by the name the ssh itself goes by. */
export function computerOf(entry: Pick<TerminalRemoteEntry, 'remote' | 'seen'>, saved: readonly SshComputer[]): string {
  const ways = [entry.remote.host, entry.remote.address].map((one) => one?.trim().toLowerCase()).filter(Boolean);
  const known = saved.find((one) => ways.includes(one.host.toLowerCase()));
  return known?.name || entry.seen.host || entry.remote.host || entry.remote.address || '';
}

/**
 * Where a SpaleSpace of this computer really runs: the one other computer that every terminal in it is on. Null when
 * any terminal is here, or they are on several: then each terminal's own row says where it is.
 */
export function runsOn(terminals: ReadonlyArray<Pick<TerminalSession, 'id' | 'ssh' | 'sshTyped'>>, remote: Readonly<Record<string, Pick<TerminalRemoteEntry, 'remote' | 'seen'>>>,
  saved: readonly SshComputer[]): string | null {
  // A tile keeps which computer it was opened on from its first moment and until it is left. Its ssh is only seen
  // running seconds later, and the SpaleSpace must not stand under this computer until then.
  const place = ({ id, ssh, sshTyped }: Pick<TerminalSession, 'id' | 'ssh' | 'sshTyped'>) => saved.find((one) => one.id === ssh?.computer)?.name
    ?? (remote[id] ? computerOf(remote[id], saved) : sshTyped ? computerOf({ remote: { kind: 'ssh', processId: '', host: sshTyped.host }, seen: {} }, saved) : '');
  const names = new Set(terminals.map(place));
  const [only] = names;
  return names.size === 1 && only ? only : null;
}

/** Which other computer a SpaleSpace ran on when its terminals were last open, for while none of them is. */
const HOMES = 'spalestudio.spaceHomes';
const MOST_HOMES = 200;
let homes: Record<string, string> | null = null;
export function spaceHomes(): Readonly<Record<string, string>> {
  if (homes) return homes;
  try {
    const kept = JSON.parse(localStorage.getItem(HOMES) ?? '{}');
    homes = kept && typeof kept === 'object' ? Object.fromEntries(Object.entries(kept).filter((one): one is [string, string] => typeof one[1] === 'string')) : {};
  } catch { homes = {}; }
  return homes;
}
export function keepSpaceHomes(seen: ReadonlyMap<string, string | null>): void {
  const kept = { ...spaceHomes() };
  const changed = [...seen].filter(([space, computer]) => (kept[space] ?? null) !== computer);
  if (!changed.length) return;
  for (const [space, computer] of changed) { delete kept[space]; if (computer) kept[space] = computer; }
  homes = Object.fromEntries(Object.entries(kept).slice(-MOST_HOMES));
  try { localStorage.setItem(HOMES, JSON.stringify(homes)); } catch { /* it stands under this computer until it is opened */ }
}

declare module '../../shared/types' {
  interface AppSettings {
    /** The SpaleSpaces open on the saved computers stand in the sidebar too. On unless turned off. */
    otherComputersSpaces?: boolean;
  }
}
