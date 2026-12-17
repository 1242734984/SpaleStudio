import React, { useEffect, useState } from 'react';
import { OpenMark, openMarkKind } from '../layout/open-marks';
import { agentDisplayName } from '../../../shared/agent-clis';
import { megabytes, useCliPreparationStore, type CliUpdatePhase, type CliUpdateStep } from '../../stores/cli-preparation-store';
import { useSpaceLaunchStore, waitingTileRow } from '../../stores/space-launch-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useTerminalPalette } from '../terminal/terminal-palette';
import './cli-update-tile.css';

// The tile an agent will open in, while its CLI is still being updated: what the updater does, step by step, in the
// place and the font of the terminal that follows. The same numbers are in the updater's own report
// (`src-tauri/src/codex_update.mjs`, `progress.json`); a step it has not reported is never shown as done.

const ORDER: CliUpdatePhase[] = ['checking', 'downloading', 'installing', 'verifying'];
const DOING: Record<CliUpdatePhase, string> = { checking: 'Checking for updates', waiting: 'Waiting for update', downloading: 'Downloading', installing: 'Installing', verifying: 'Verifying' };
const DONE: Record<CliUpdatePhase, string> = { checking: 'Checked for updates', waiting: 'Waited for another update', downloading: 'Downloaded', installing: 'Installed', verifying: 'Verified' };
const clock = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** The steps done and under way as reported, then the ones still to come. */
function shownSteps(steps: readonly CliUpdateStep[]): { phase: CliUpdatePhase; step?: CliUpdateStep }[] {
  const reported = steps.map(step => ({ phase: step.phase, step }));
  const last = steps[steps.length - 1]?.phase;
  const from = last === 'waiting' || last === undefined ? 0 : ORDER.indexOf(last) + 1;
  return [...reported, ...ORDER.slice(from).filter(phase => !steps.some(step => step.phase === phase)).map(phase => ({ phase }))];
}

export const CliUpdateTile: React.FC<{ tileId: string }> = ({ tileId }) => {
  const row = useSpaceLaunchStore(state => waitingTileRow(state.launch, tileId));
  const agent = row?.cliId ?? 'codex';
  const log = useCliPreparationStore(state => state.logs[agent]);
  const look = useSettingsStore(state => state.settings.terminal);
  const palette = useTerminalPalette();
  const [now, setNow] = useState(Date.now);
  const running = !!log && log.endedAt === undefined;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [running]);
  const name = agentDisplayName(agent);
  const size = log?.downloadedBytes !== undefined ? log : undefined;
  const percent = size?.totalBytes ? Math.min(100, Math.floor(size.downloadedBytes! * 100 / size.totalBytes)) : null;
  return (
    <div className="terminal-panel cut-tile" data-cli-update={agent}>
      <div className="terminal-header">
        <div className="terminal-header-info">
          <span className={`terminal-header-avatar${running ? ' is-working' : ''}`}><OpenMark kind={openMarkKind(agent)} size={14} /></span>
          <span className="terminal-header-labels">
            <span className="terminal-session-name">{row?.name || name}</span>
            <span className="terminal-session-title">{log?.failed ? 'Update failed' : 'Updating'}</span>
          </span>
        </div>
      </div>
      <div className="cut-body" style={{ background: palette.background, color: palette.foreground, fontFamily: look.fontFamily, fontSize: look.fontSize, ['--cut-dim' as string]: palette.brightBlack, ['--cut-done' as string]: palette.green, ['--cut-bad' as string]: palette.red }}>
        <p className="cut-head">Updating {name}{log?.from && log.to ? ` ${log.from} \u2192 ${log.to}` : log?.to ? ` to ${log.to}` : ''}</p>
        <ul className="cut-steps">
          {shownSteps(log?.steps ?? []).map(({ phase, step }, index) => {
            const done = step?.endedAt !== undefined;
            const failed = done && !!log?.failed && step === log.steps[log.steps.length - 1];
            return (
              <li key={`${phase}-${index}`} className={failed ? 'is-failed' : done ? 'is-done' : step ? 'is-running' : 'is-next'} aria-current={step && !done ? 'step' : undefined}>
                <span className="cut-glyph" aria-hidden="true">{failed ? '\u00d7' : done ? '\u2713' : step ? '\u203a' : '\u00b7'}</span>
                <span className="cut-what">{done && !failed ? DONE[phase] : DOING[phase]}</span>
                {phase === 'downloading' && step && size && (
                  <span className="cut-size">
                    {done ? megabytes(size.downloadedBytes!) : size.totalBytes ? `${megabytes(size.downloadedBytes!)} of ${megabytes(size.totalBytes)}` : megabytes(size.downloadedBytes!)}
                    {!done && size.bytesPerSecond !== undefined ? ` \u00b7 ${megabytes(size.bytesPerSecond)}/s` : ''}
                  </span>
                )}
                {step && <span className="cut-time">{clock((step.endedAt ?? now) - step.startedAt)}</span>}
                {phase === 'downloading' && step && !done && percent !== null && (
                  <span className="cut-bar" role="progressbar" aria-label={`${name} download`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                    <i style={{ width: `${percent}%` }} /><b>{percent}%</b>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {log?.failed
          ? <p className="cut-note is-failed" role="alert">{log.failed}</p>
          : <p className="cut-note">{name} opens here when the update is done. The other terminals can be used now.</p>}
      </div>
    </div>
  );
};
