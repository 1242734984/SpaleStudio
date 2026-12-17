import { CUSTOM_PREFIX, newCustomId, sshRow, type CustomCommand } from './AgentAllocator';
import { PLAIN_BUCKET, bucketOfShell, type LiveShell } from '../../lib/space-edit-plan';
import { sshComputers } from '../../stores/ssh-computers-store';

export const FRESH_CUSTOM = (): CustomCommand[] => [{ id: `${CUSTOM_PREFIX}1`, command: '' }];

/** What the edit menu starts from: how many of each agent the open shells are, and a row for each command among them. */
export function seedFromLive(shells: readonly LiveShell[]): { rows: CustomCommand[]; allocation: Record<string, number> } {
  const computers = sshComputers();
  const rows: CustomCommand[] = [];
  for (const shell of shells) {
    if (shell.ssh) {
      const { computer, cli } = shell.ssh;
      if (!rows.some((r) => r.ssh && r.ssh.computer === computer && r.ssh.cli === cli)) rows.push(sshRow(newCustomId(rows), { computer, cli }, computers));
    } else if (shell.command && !rows.some((r) => !r.ssh && r.command === shell.command)) {
      rows.push({ id: newCustomId(rows), command: shell.command });
    }
  }
  rows.push({ id: newCustomId(rows), command: '' });
  const allocation: Record<string, number> = {};
  for (const shell of shells) {
    const bucket = bucketOfShell(shell, rows);
    if (bucket !== PLAIN_BUCKET) allocation[bucket] = (allocation[bucket] ?? 0) + 1;
  }
  return { rows, allocation };
}
