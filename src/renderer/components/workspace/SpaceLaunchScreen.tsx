import React, { useEffect, useState } from 'react';
import { Check, PanelsTopLeft, TerminalSquare } from 'lucide-react';
import { getAgentCli } from '../../../shared/agent-clis';
import type { CliPreparationProgress } from '../../../shared/types';
import '../swarm/swarm-launch.css';
import { dismissSpaceLaunch, viewSpaceTerminals, updateSpaceLaunchRow, useSpaceLaunchStore, spaceLaunchVisible, type SpaceTerminalPhase } from '../../stores/space-launch-store';
import { useOpenWorkspacesStore } from '../../stores/open-workspaces-store';
import { useDestinationStore } from '../../stores/destination-store';
import { useProjectStore } from '../../stores/project-store';
import { useTerminalStore } from '../../stores/terminal-store';
import { useFloatingStore } from '../../stores/floating-store';
import { megabytes } from '../../stores/cli-preparation-store';

const words: Record<SpaceTerminalPhase, string> = { pending: 'Waiting', preparing: 'Preparing agent...', queued: 'Queued', starting: 'Starting terminal...', conversation: 'Restoring conversation...', history: 'Restoring terminal history...', ready: 'Ready', failed: 'Could not open', closed: 'Closed', detached: 'In a separate window' };
const stateOf = (phase: SpaceTerminalPhase) => phase === 'pending' ? 'pending' : phase === 'failed' ? 'failed' : ['ready', 'closed', 'detached'].includes(phase) ? 'done' : 'running';

const preparationPercent = (preparation: CliPreparationProgress): number | null =>
  typeof preparation.progress === 'number' && Number.isFinite(preparation.progress)
    ? Math.round(Math.max(0, Math.min(100, preparation.progress))) : null;
const preparationAction = (preparation: CliPreparationProgress): string => {
  const agent = getAgentCli(preparation.agent)?.name || preparation.agent;
  return preparation.state === 'updating' ? `Updating ${agent}${preparation.version ? ` to ${preparation.version}` : ''}` : `Checking ${agent}`;
};
const preparationDetail = (preparation: CliPreparationProgress): string => {
  const phase = { checking: 'Checking for updates', waiting: 'Waiting for update', downloading: 'Downloading', installing: 'Installing', verifying: 'Verifying', ready: 'Ready', failed: 'Update failed' }[preparation.phase];
  const percent = preparationPercent(preparation);
  if (preparation.phase === 'downloading' && preparation.downloadedBytes !== undefined && preparation.totalBytes) {
    return `${megabytes(preparation.downloadedBytes)} of ${megabytes(preparation.totalBytes)} \u00b7 ${percent ?? 0}%`;
  }
  return percent === null ? phase : `${phase} \u00b7 ${percent}%${preparation.progressKind === 'steps' ? ' of steps' : ''}`;
};

export const SpaceLaunchScreen: React.FC = () => {
  const launch = useSpaceLaunchStore(state => state.launch);
  const activeRow = useOpenWorkspacesStore(state => state.entries.find(row => row.key === state.activeKey));
  const destination = useDestinationStore(state => state.open);
  const projectId = useProjectStore(state => state.currentProject?.metadata.id ?? null);
  const sessions = useTerminalStore(state => state.sessions);
  const floating = useFloatingStore(state => state.floatingPanels);
  const [now, setNow] = useState(Date.now);
  const current = spaceLaunchVisible(launch, { projectId, destination, activeRow });
  useEffect(() => { if (launch && launch.projectId !== projectId) dismissSpaceLaunch(launch.token); }, [launch?.token, launch?.projectId, projectId]);
  useEffect(() => {
    if (!launch || !current || launch.finishedAt !== undefined) return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [launch?.token, launch?.finishedAt, current]);
  useEffect(() => {
    if (!launch || !current) return;
    for (const row of launch.rows) {
      if (!row.sessionId || row.phase === 'failed') continue;
      const separate = Object.values(floating).some(panel => (panel.component === 'terminal' || panel.component === 'agent') && (panel.config?.sessionId === row.sessionId || panel.config?.session?.id === row.sessionId));
      if (separate && row.phase !== 'detached') updateSpaceLaunchRow(launch.token, row.key, { phase: 'detached' });
      else if (!launch.opening && !sessions.some(session => session.id === row.sessionId) && row.phase !== 'closed') updateSpaceLaunchRow(launch.token, row.key, { phase: 'closed' });
    }
  }, [launch, current, sessions, floating]);
  if (!launch || !current) return null;
  const finished = launch.rows.filter(row => stateOf(row.phase) === 'done').length;
  const failed = launch.rows.some(row => row.phase === 'failed');
  const percent = launch.rows.length ? Math.round(finished / launch.rows.length * 100) : 0;
  const preparations = launch.rows.flatMap(row => row.phase === 'preparing' && row.preparation ? [row.preparation] : []);
  const preparation = preparations.find(value => value.state === 'updating') || preparations[0];
  const updatePercent = preparation ? preparationPercent(preparation) : null;
  const seconds = Math.max(0, Math.floor(((launch.finishedAt ?? now) - launch.startedAt) / 1000));
  const restoring = launch.rows.some(row => row.phase === 'conversation' || row.phase === 'history');
  return <div className="ssl-frame space-launch-overlay" data-space-launch={launch.token} style={{ position: 'absolute', inset: 0, zIndex: 30, boxSizing: 'border-box', alignItems: 'flex-start' }} aria-label={`Opening ${launch.name}`}>
    <div className="ssl-col" style={{ marginBlock: 'auto' }}>
      <div className="ssl-head"><PanelsTopLeft size={22} strokeWidth={1.6} className="ssl-mark" /><div className="ssl-head-text">
        <h2 className="ssl-title">Opening {launch.name}</h2>
        <p className="ssl-phase" role="status" aria-live="polite">{failed ? 'Some terminals need your attention.' : preparation ? preparationAction(preparation) + '...' : launch.opening && !launch.rows.length ? 'Loading saved workspace...' : restoring ? 'Restoring your terminals...' : 'Starting your terminals...'}</p>
      </div></div>
      <ul className="ssl-list">{launch.rows.map(row => { const state = stateOf(row.phase); return <li key={row.key} className={`ssl-row is-${state}`} data-space-terminal={row.sessionId || row.key}>
        <span className={`ssl-glyph is-${state}`} aria-hidden="true">{state === 'done' ? <Check size={11} strokeWidth={2.4} /> : state === 'failed' ? '×' : null}</span>
        <span className="ssl-name"><TerminalSquare size={12} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.name || 'Terminal'}</span>{row.cliId && row.cliId !== 'unknown' && row.name !== (getAgentCli(row.cliId)?.name || row.cliId) && <em className="ssl-cli">{getAgentCli(row.cliId)?.name || row.cliId}</em>}</span>
        <span className="ssl-cap" title={row.detail || row.preparation?.message}>{row.detail || (row.preparation ? preparationDetail(row.preparation) : words[row.phase])}</span>
      </li>; })}</ul>
      {preparation ? <div className="ssl-progress" data-cli-preparation={preparation.agent}>
        <div className="ssl-track" role="progressbar" aria-label={`${preparationAction(preparation)}${preparation.progressKind === 'bytes' ? ' download' : ' steps'}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={updatePercent ?? undefined} aria-valuetext={preparationDetail(preparation)}>
          <i className="ssl-fill" style={{ width: `${updatePercent ?? 0}%` }} />
        </div>
        <div className="ssl-progress-row"><span>{preparation.progressKind === 'bytes' ? 'Update download' : preparation.progressKind === 'steps' ? 'Update steps' : 'Preparing agent'} {"\u00b7"} {seconds}s</span><span>{updatePercent === null ? 'In progress' : `${updatePercent}%${preparation.progressKind === 'steps' ? ' of steps' : ''}`}</span></div>
      </div> : launch.rows.length > 0 && <div className="ssl-progress"><div className="ssl-track" role="progressbar" aria-label="Terminal preparation progress" aria-valuemin={0} aria-valuemax={launch.rows.length} aria-valuenow={finished}><i className={`ssl-fill${failed ? ' is-failed' : ''}`} style={{ width: `${percent}%` }} /></div>
        <div className="ssl-progress-row"><span>{finished} of {launch.rows.length} terminals · {seconds}s</span><span>{percent}%</span></div>
      </div>}
      {failed && <p className="ssl-alert" role="alert">Open the terminals to review what happened.</p>}
      <button type="button" className="ssl-link" onClick={() => viewSpaceTerminals(launch.token)}>View terminals</button>
    </div>
  </div>;
};
