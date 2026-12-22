import React from 'react';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import { getAgentCli } from '../../../shared/agent-clis';
import { installAgentCli } from '../../lib/install-agent-cli';
import { updateAgentCli } from '../../lib/update-agent-cli';
import { useCliInstallStore } from '../../stores/cli-install-store';
import { useCliPreparationStore } from '../../stores/cli-preparation-store';
import { CliInstallProgress } from './CliInstallProgress';
import './agent-cli-care.css';

export function startAgentInstall(cliId: string): void {
  const cli = getAgentCli(cliId);
  if (cli) void installAgentCli(cli);
}

const atWork = (phase: string | undefined): boolean => !!phase && phase !== 'done' && phase !== 'failed';

export function useAgentsInstalling(): string {
  return useCliInstallStore(state => Object.values(state.installs).filter(install => atWork(install.phase)).map(install => install.cliId).join(' '));
}

function useCliAtWork(cliId: string): boolean {
  const installing = useCliInstallStore(state => atWork(state.installs[cliId]?.phase));
  const preparing = useCliPreparationStore(state => !!state.active[getAgentCli(cliId)?.bin ?? cliId]);
  return installing || preparing;
}

export const AgentCliUpdate: React.FC<{ cliId: string }> = ({ cliId }) => {
  const cli = getAgentCli(cliId);
  const working = useCliAtWork(cliId);
  if (!cli) return null;
  const label = working ? `Updating ${cli.name}…` : `Update ${cli.name}`;
  return (
    <button type="button" className={`agent-cli-update${working ? ' is-working' : ''}`} aria-label={label} title={label} disabled={working}
      onMouseDown={event => event.preventDefault()} onClick={() => { void updateAgentCli(cli); }}>
      {working ? <LoaderCircle size={12} aria-hidden="true" /> : <RefreshCw size={12} aria-hidden="true" />}
    </button>
  );
};

export const AgentCliProgress: React.FC<{ cliId: string }> = ({ cliId }) => {
  const install = useCliInstallStore(state => state.installs[cliId]);
  const preparing = useCliPreparationStore(state => state.active[getAgentCli(cliId)?.bin ?? cliId]);
  if (install) return <div className="agent-cli-progress"><CliInstallProgress cliId={cliId} /></div>;
  if (!preparing) return null;
  const percent = typeof preparing.progress === 'number' ? Math.round(preparing.progress) : null;
  return (
    <div className="agent-cli-progress" role="status">
      <span className="cli-install">
        <span className={`cli-install-track${percent === null ? ' is-open' : ''}`}><span className="cli-install-fill" style={{ width: `${percent ?? 35}%` }} /></span>
        <span className="cli-install-meta"><span className="cli-install-phase">{preparing.message}</span>{percent !== null && <span className="cli-install-pct">{percent}%</span>}</span>
      </span>
    </div>
  );
};
