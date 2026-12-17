import { useCallback, useEffect, useState } from 'react';
import { probeAgentClis } from '../../lib/install-agent-cli';
import { useCliInstallStore } from '../../stores/cli-install-store';
import { AGENT_CLIS } from '../../../shared/agent-clis';
import { agentClisOn } from '../../lib/ssh-remote';
import type { SshComputer } from '../../lib/ssh-computers';

/** The agents another computer can start, as the one here is asked for its own. Null until it answered, or when it did not. */
export function useAgentsThere(computer: SshComputer | null): { available: Record<string, boolean> | null; asking: boolean; error: string | null } {
  const [told, setTold] = useState<{ id: string; available: Record<string, boolean> | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!computer) return undefined;
    let here = true;
    agentClisOn(computer).then(
      (found) => { if (here) setTold({ id: computer.id, available: Object.fromEntries(AGENT_CLIS.map((cli) => [cli.id, found.includes(cli.id)])), error: null }); },
      (failure) => { if (here) setTold({ id: computer.id, available: null, error: String((failure as Error)?.message ?? failure).replace(/^Error:\s*/, '') }); },
    );
    return () => { here = false; };
  }, [computer?.id, computer?.host]);
  const mine = computer && told?.id === computer.id ? told : null;
  return { available: mine?.available ?? null, asking: !!computer && !mine, error: mine?.error ?? null };
}

export function useAgentAvailability(): Record<string, boolean> | null {
  const [available, setAvailable] = useState<Record<string, boolean> | null>(null);
  const installs = useCliInstallStore((s) => s.installs);

  const refresh = useCallback(() => {
    let cancelled = false;
    void probeAgentClis().then((map) => { if (!cancelled) setAvailable(map); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => refresh(), [refresh]);

  const settled = Object.values(installs).filter((i) => i.phase === 'done').length;
  useEffect(() => {
    if (settled > 0) refresh();
  }, [settled, refresh]);

  return available;
}
