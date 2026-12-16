import { useEffect } from 'react';
import { create } from 'zustand';
import type { OtherComputer } from '../../shared/types';
import type { SshComputer } from './ssh-computers';
import type { TerminalRemoteEntry } from '../stores/terminal-remote-store';
import { useSettingsStore } from '../stores/settings-store';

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
  round = ask(again).then(({ computers }) => {
    const at = Date.now();
    for (const one of computers) if (one.state === 'on') answered.set(one.id, at);
    useOtherSpaces.setState((s) => ({ computers: joined(s.computers, computers, answered, at), asked: true }));
  }).catch(() => undefined).finally(() => {
    round = null;
    lastRound = Date.now();
    useOtherSpaces.setState({ looking: false });
  });
  return round;
}

export const showsOtherSpaces = (settings: { otherComputersSpaces?: boolean; sshComputers?: SshComputer[] }): boolean =>
  settings.otherComputersSpaces !== false && !!settings.sshComputers?.length;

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
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(timer); window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [on, saved]);
  return on;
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
export function runsOn(terminals: ReadonlyArray<{ id: string }>, remote: Readonly<Record<string, Pick<TerminalRemoteEntry, 'remote' | 'seen'>>>,
  saved: readonly SshComputer[]): string | null {
  const names = new Set(terminals.map(({ id }) => (remote[id] ? computerOf(remote[id], saved) : '')));
  const [only] = names;
  return names.size === 1 && only ? only : null;
}

declare module '../../shared/types' {
  interface AppSettings {
    /** The SpaleSpaces open on the saved computers stand in the sidebar too. On unless turned off. */
    otherComputersSpaces?: boolean;
  }
}
