import type { CustomCommand } from '../components/workspace/AgentAllocator';
import { POWERSHELL_BUCKET } from './powershell';

export const CUSTOM_PREFIX = 'custom:';

export interface LiveShell {
  id: string;
  cliId?: string;
  ssh?: { computer: string; cli: string };
  command?: string;
  /** A PowerShell terminal, where a plain one is another shell or this one was asked for by name. */
  powershell?: boolean;
}

export const PLAIN_BUCKET = '__plain__';

export interface SpaceEditPlan {
  close: string[];
  open: string[];
  plain: number;
}

const rowKey = (row: CustomCommand): string =>
  (row.ssh ? `ssh\u0000${row.ssh.computer}\u0000${row.ssh.cli}` : `command\u0000${row.command.trim()}`);

function uniqueRows(rows: CustomCommand[]): { unique: CustomCommand[]; canonical: Map<string, string> } {
  const first = new Map<string, CustomCommand>();
  const canonical = new Map<string, string>();
  for (const row of rows) {
    const key = rowKey(row);
    const same = first.get(key);
    if (same) canonical.set(row.id, same.id); else first.set(key, row);
  }
  return { unique: [...first.values()], canonical };
}

const emptyRow = (row: CustomCommand): boolean => !row.ssh && !row.command.trim();

export function bucketOfShell(shell: LiveShell, rows: CustomCommand[]): string {
  if (shell.ssh) {
    const row = rows.find((r) => r.ssh && r.ssh.computer === shell.ssh!.computer && r.ssh.cli === shell.ssh!.cli);
    return row ? row.id : `gone:ssh:${shell.ssh.computer}:${shell.ssh.cli}`;
  }
  if (shell.cliId) return shell.cliId;
  const command = shell.command?.trim();
  if (!command) return shell.powershell ? POWERSHELL_BUCKET : PLAIN_BUCKET;
  const row = rows.find((r) => !r.ssh && r.command.trim() === command);
  return row ? row.id : `gone:command:${command}`;
}

export function planSpaceEdit(
  shells: LiveShell[],
  layout: number,
  allocation: Record<string, number>,
  rows: CustomCommand[],
): SpaceEditPlan {
  const total = Math.max(1, Math.floor(layout) || 1);
  const { unique, canonical } = uniqueRows(rows);
  const known = new Map(unique.map((row) => [row.id, row]));

  const wanted = new Map<string, number>();
  for (const [id, count] of Object.entries(allocation)) {
    const bucket = canonical.get(id) ?? id;
    const row = known.get(bucket);
    if (!(count > 0) || (bucket.startsWith(CUSTOM_PREFIX) && (!row || emptyRow(row)))) continue;
    wanted.set(bucket, (wanted.get(bucket) ?? 0) + Math.floor(count));
  }

  const have = new Map<string, string[]>();
  for (const shell of shells) {
    const bucket = bucketOfShell(shell, unique);
    const list = have.get(bucket);
    if (list) list.push(shell.id); else have.set(bucket, [shell.id]);
  }

  const close: string[] = [];
  const open: string[] = [];
  let planned = 0;
  for (const bucket of new Set([...have.keys(), ...wanted.keys()])) {
    if (bucket === PLAIN_BUCKET) continue;
    const ids = have.get(bucket) ?? [];
    const want = Math.max(0, Math.min(wanted.get(bucket) ?? 0, total - planned));
    planned += want;
    if (want < ids.length) close.push(...ids.slice(want));
    for (let i = ids.length; i < want; i++) open.push(bucket);
  }

  const plain = have.get(PLAIN_BUCKET) ?? [];
  const plainWanted = total - planned;
  if (plain.length > plainWanted) close.push(...plain.slice(plainWanted));
  return { close, open, plain: Math.max(0, plainWanted - plain.length) };
}
