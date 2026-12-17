import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AGENT_CLI_BY_ID } from '../../shared/agent-clis';
import {
  CLAUDE_CHAT_HIDDEN, CLI_SLASH_INTERNAL, cliSlashCommands, slashAnswersInTerminal,
} from '../../shared/cli-slash-commands';
import type { CliSlashCommandsAnswer, FoundSlashCommand } from '../../shared/types';
import type { ComposerRow } from '../components/chat/chat-assist';

export { slashCommandName } from '../../shared/cli-slash-commands';

// What "/" offers in a chat face: the commands of the agent's own CLI. The fixed list comes with the app; the
// commands, skills and plugins a person has on this computer are read here, the first time "/" is typed.

const FRESH_MS = 60_000;
const KEEP = 64;
const NONE: readonly FoundSlashCommand[] = [];
const SOURCES = new Set(['cli', 'project', 'user', 'skill']);

const found = new Map<string, { at: number; commands: FoundSlashCommand[] }>();
const asking = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let listening = false;

const keyOf = (cli: string, cwd: string): string => `${cli}\u0000${cwd.trim().toLowerCase()}`;
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const readVersion = (): number => version;

function take(answer: CliSlashCommandsAnswer | null | undefined): void {
  if (!answer || typeof answer.cli !== 'string' || !Array.isArray(answer.commands)) return;
  const commands = answer.commands.filter(command => command && typeof command.name === 'string' && command.name && SOURCES.has(command.source))
    .map(command => ({ name: command.name, detail: String(command.detail ?? ''), hint: String(command.hint ?? ''), source: command.source }));
  const key = keyOf(answer.cli, String(answer.cwd ?? ''));
  found.delete(key);
  found.set(key, { at: Date.now(), commands });
  while (found.size > KEEP) found.delete(found.keys().next().value!);
  version += 1;
  for (const listener of [...listeners]) listener();
}

const reading = new Map<string, Promise<void>>();

/** How the commands of another computer are asked for, by the name it is saved under. */
const others = new Map<string, (cli: string, cwd: string) => Promise<CliSlashCommandsAnswer>>();
export function slashCommandsOf(computer: string, ask: (cli: string, cwd: string) => Promise<CliSlashCommandsAnswer>): void { others.set(computer, ask); }
/** The folder of a chat on another computer, so that its commands are never taken for those of the same folder here. */
export const folderOn = (computer: string, cwd: string): string => (computer ? `//${computer}//${cwd}` : cwd);

export function askCliSlashCommands(cli: string, cwd: string): void {
  void readCliSlashCommands(cli, cwd);
}

/** Reads what this computer adds to a CLI's commands, unless that was read a moment ago; settles once it is known. */
export function readCliSlashCommands(cli: string, cwd: string): Promise<void> {
  const bin = AGENT_CLI_BY_ID[cli]?.bin;
  const bridge = window.spalestudio?.cliSlashCommands;
  if (!bin || typeof bridge !== 'function') return Promise.resolve();
  const key = keyOf(cli, cwd);
  const known = found.get(key);
  const waiting = reading.get(key);
  if (asking.has(key) && waiting) return waiting;
  if (asking.has(key) || (known && Date.now() - known.at < FRESH_MS)) return Promise.resolve();
  if (!listening) {
    listening = true;
    try { window.spalestudio.onCliSlashCommands?.(take); } catch { }
  }
  asking.add(key);
  const [, computer, there] = /^\/\/(.+?)\/\/(.*)$/.exec(cwd) ?? [];
  const ask = computer ? others.get(computer)?.(cli, there).then(answer => ({ ...answer, cwd })) ?? Promise.resolve(null) : bridge(cli, bin, cwd);
  const read = ask.then(take, () => { }).finally(() => { asking.delete(key); reading.delete(key); });
  reading.set(key, read);
  return read;
}

export const foundSlashCommands = (cli: string, cwd: string): readonly FoundSlashCommand[] => found.get(keyOf(cli, cwd))?.commands ?? NONE;

const row = (name: string, detail: string, hint: string | undefined, rest: Partial<ComposerRow>): ComposerRow => ({
  id: `/${name}`, name, title: `/${name}`, insert: `/${name} `, ...(detail ? { detail } : {}), ...(hint ? { hint } : {}), ...rest,
});

/** The rows for one agent in its terminal: every command of its CLI, then what this computer adds to them. */
export function terminalSlashRows(cli: string, extra: readonly FoundSlashCommand[]): ComposerRow[] {
  const rows: ComposerRow[] = [];
  const taken = new Set<string>();
  const reported = new Map(extra.map(command => [command.name.toLowerCase(), command]));
  for (const command of cliSlashCommands(cli)) {
    taken.add(command.name);
    for (const alias of command.aliases ?? []) taken.add(alias);
    rows.push(row(command.name, command.detail, command.hint ?? reported.get(command.name)?.hint, {
      ...(command.aliases ? { aliases: command.aliases } : {}),
      ...(command.stays === 'always' ? {} : { shows: command.stays === 'args' ? 'picker' as const : 'terminal' as const }),
    }));
  }
  for (const command of extra) {
    const name = command.name.toLowerCase();
    if (taken.has(name) || CLI_SLASH_INTERNAL.has(name)) continue;
    taken.add(name);
    rows.push(row(command.name, command.detail, command.hint, {}));
  }
  return rows;
}

/** The rows for a chat that talks to the CLI without its terminal: only what the CLI reports it can run that way. */
export function chatSlashRows(cli: string, extra: readonly FoundSlashCommand[]): ComposerRow[] {
  if (cli !== 'claude') return [];
  const known = new Map(cliSlashCommands(cli).map(command => [command.name, command]));
  const rows: ComposerRow[] = [];
  const taken = new Set<string>();
  for (const command of extra) {
    const name = command.name.toLowerCase();
    if (taken.has(name) || CLI_SLASH_INTERNAL.has(name) || CLAUDE_CHAT_HIDDEN.has(name)) continue;
    taken.add(name);
    rows.push(row(command.name, command.detail || known.get(name)?.detail || '', command.hint || known.get(name)?.hint, {}));
  }
  return rows.sort((a, b) => a.name!.localeCompare(b.name!));
}

/** One list for a message that goes to several agents: a command some of them lack says who has it. */
export function sharedSlashRows(parts: ReadonlyArray<{ label: string; rows: readonly ComposerRow[] }>): ComposerRow[] {
  if (parts.length === 1) return [...parts[0].rows];
  const merged = new Map<string, { row: ComposerRow; labels: string[] }>();
  for (const part of parts) {
    for (const next of part.rows) {
      const key = next.name!.toLowerCase();
      const have = merged.get(key);
      if (!have) { merged.set(key, { row: next, labels: [part.label] }); continue; }
      if (!have.labels.includes(part.label)) have.labels.push(part.label);
      const shows = have.row.shows === 'terminal' || next.shows === 'terminal' ? 'terminal' : have.row.shows ?? next.shows;
      if (shows !== have.row.shows) have.row = { ...have.row, shows };
    }
  }
  return [...merged.values()].map(({ row: one, labels }) => (labels.length < parts.length ? { ...one, only: labels.join(', ') } : one))
    .sort((a, b) => a.name!.localeCompare(b.name!));
}

export interface SlashAgent { cli: string; cwd: string; local: boolean }

function useFound(agents: readonly SlashAgent[], active: boolean): number {
  const key = agents.map(agent => `${agent.cli}\u0000${agent.cwd}\u0000${agent.local ? 1 : 0}`).join('\n');
  useEffect(() => {
    if (!active) return;
    for (const agent of agents) if (agent.local) askCliSlashCommands(agent.cli, agent.cwd);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active]);
  return useSyncExternalStore(subscribe, readVersion, readVersion);
}

/** The "/" rows for the agents a message is for, from what is known now: the window's composers and the remote protocol (`agent.commands`). */
export function slashRowsFor(agents: readonly SlashAgent[], face: 'terminal' | 'chat' = 'terminal'): ComposerRow[] {
  const byCli = new Map<string, ComposerRow[]>();
  for (const agent of agents) {
    const extra = agent.local ? foundSlashCommands(agent.cli, agent.cwd) : NONE;
    const rows = face === 'chat' ? chatSlashRows(agent.cli, extra) : terminalSlashRows(agent.cli, extra);
    const before = byCli.get(agent.cli);
    if (!before) { byCli.set(agent.cli, rows); continue; }
    const names = new Set(before.map(one => one.name));
    byCli.set(agent.cli, [...before, ...rows.filter(one => !names.has(one.name))]);
  }
  return sharedSlashRows([...byCli].map(([cli, rows]) => ({ label: AGENT_CLI_BY_ID[cli]?.name ?? cli, rows })));
}

/** The "/" rows for the agents a message is for. `active` turns true once "/" is typed, which is when this computer is read. */
export function useSlashRows(agents: readonly SlashAgent[], active: boolean, face: 'terminal' | 'chat' = 'terminal'): ComposerRow[] {
  const seen = useFound(agents, active);
  const key = agents.map(agent => `${agent.cli}\u0000${agent.cwd}\u0000${agent.local ? 1 : 0}`).join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => slashRowsFor(agents, face), [key, face, seen]);
}

/** After a command is sent: true when its answer is on the terminal screen, so the chat face should hand over to it. */
export function slashShowsTerminal(agent: SlashAgent, text: string): boolean {
  const extra = agent.local ? foundSlashCommands(agent.cli, agent.cwd) : NONE;
  return slashAnswersInTerminal(agent.cli, text, name => extra.some(command => command.name.toLowerCase() === name));
}
