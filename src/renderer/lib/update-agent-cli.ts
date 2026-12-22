import type { AgentCli } from '../../shared/agent-clis';
import { useToastStore } from '../stores/toast-store';
import { api } from '../stores/chat-store';
import { installAgentCli } from './install-agent-cli';
import { prepareAgentCli, resolveAgentCli } from './resource-provider';

const readModelsAgain = (cli: AgentCli): void => { void api('models', { provider: cli.id, force: true }).catch(() => undefined); };

async function updateCodex(cli: AgentCli): Promise<void> {
  const { addToast } = useToastStore.getState();
  try {
    const result = await prepareAgentCli(cli.id, undefined, true);
    if ('error' in result) { addToast('error', `Could not update ${cli.name}: ${result.error}`, 12000); return; }
    if (!result.warning) addToast('success', result.updated ? `${cli.name} is updated to ${result.version}` : `${cli.name} ${result.version ?? ''} is the newest version`.replace(/\s+/g, ' '));
    readModelsAgain(cli);
  } catch (error) {
    addToast('error', `Could not update ${cli.name}: ${(error as Error)?.message ?? error}`, 12000);
  }
}

export async function updateAgentCli(cli: AgentCli): Promise<void> {
  if (cli.id === 'codex' && window.spalestudio.cliUpdateNow) return updateCodex(cli);
  const found = await resolveAgentCli(cli.id).catch(() => null);
  const path = found && !('error' in found) ? found.resolvedFrom || found.file : undefined;
  await installAgentCli(cli, { update: true, ...(path ? { path } : {}) });
}
