import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, RefreshCw, RotateCw, X } from 'lucide-react';
import type { AppUpdateState } from '../../../shared/types';
import { agentSessions } from '../../lib/remote-sessions';
import { cancelUpdate, checkForUpdate, dismissUpdate, downloadUpdate, offeredVersion, restartForUpdate, updateNoticeId, useAppUpdateStore } from '../../stores/app-update-store';
import { useChatStore } from '../../stores/chat-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useTerminalStore } from '../../stores/terminal-store';
import { SpaleAppIcon } from '../common/SpaleLogo';
import './app-update.css';

const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;

function lookedAt(at: number): string {
  const when = new Date(at);
  const time = when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return when.toDateString() === new Date().toDateString() ? time : `${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}

/** Agents in the middle of something, which closing SpaleStudio would stop. */
function countWorking(): number {
  const busy = useTerminalStore.getState().sessions.filter(session => agentSessions.kind(session) === 'agent'
    && ['working', 'asking'].includes(agentSessions.state(session))).length;
  return busy + Object.values(useChatStore.getState().threads).filter(thread => thread.status === 'running' || thread.status === 'waiting').length;
}

function useWorking(asked: boolean): number {
  const [working, setWorking] = useState(0);
  useEffect(() => {
    if (!asked) return;
    const look = () => setWorking(countWorking());
    look();
    const timer = setInterval(look, 2000);
    return () => clearInterval(timer);
  }, [asked]);
  return asked ? working : 0;
}

const Progress: React.FC<{ state: AppUpdateState }> = ({ state }) => {
  const size = state.size ?? 0;
  const received = Math.min(state.received ?? 0, size);
  const percent = size ? Math.floor(received * 100 / size) : 0;
  return (
    <div className="upd-progress">
      <div className="upd-bar" role="progressbar" aria-label="SpaleStudio download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <i style={{ width: `${percent}%` }} />
      </div>
      <span className="upd-size">{`${megabytes(received)} of ${megabytes(size)}`}</span>
    </div>
  );
};

const stopped = (working: number): string => working === 1
  ? '1 agent is working now and would be stopped.'
  : `${working} agents are working now and would be stopped.`;

const openPage = (state: AppUpdateState): void => { void window.spalestudio.openExternalUrl(state.page); };

const NextStep: React.FC<{ state: AppUpdateState; restarting: boolean; offered: string | null }> = ({ state, restarting, offered }) => {
  if (state.phase === 'checking') return <button type="button" className="btn btn-secondary btn-sm" disabled><RefreshCw size={13} className="animate-spin" aria-hidden="true" />Checking…</button>;
  if (!offered) return <button type="button" className="btn btn-secondary btn-sm" onClick={() => void checkForUpdate()}><RefreshCw size={13} aria-hidden="true" />Check for updates</button>;
  if (state.phase === 'downloading') return <button type="button" className="btn btn-secondary btn-sm" onClick={() => void cancelUpdate()}>Cancel</button>;
  if (!state.canInstall) return <button type="button" className="btn btn-secondary btn-sm" onClick={() => openPage(state)}><ExternalLink size={13} aria-hidden="true" />Open its page</button>;
  if (state.phase === 'ready') {
    return <button type="button" className="btn btn-primary btn-sm" disabled={restarting} onClick={() => void restartForUpdate()}>
      <RotateCw size={13} className={restarting ? 'animate-spin' : undefined} aria-hidden="true" />{restarting ? 'Closing…' : 'Restart and update'}
    </button>;
  }
  return <button type="button" className="btn btn-primary btn-sm" onClick={() => void downloadUpdate()}><Download size={13} aria-hidden="true" />Update now</button>;
};

function lineOf(state: AppUpdateState, offered: string | null): string {
  if (state.phase === 'checking') return 'Looking for a newer version…';
  if (offered && state.phase === 'downloading') return `Downloading ${offered}`;
  if (offered && state.phase === 'ready') return `${offered} is downloaded and ready to install.`;
  if (offered) return `${offered} is out.`;
  if (state.phase === 'current' && state.checkedAt) return `This is the newest version. Checked at ${lookedAt(state.checkedAt)}.`;
  return 'Not checked since SpaleStudio was started.';
}

/** Settings > General: the version that runs, a newer one and what is new in it, and whether to look for one alone. */
export const UpdateSettings: React.FC = () => {
  const { state, restarting, problem } = useAppUpdateStore();
  const alone = useSettingsStore(s => s.settings.checkForUpdates !== false);
  const offered = offeredVersion(state);
  const ready = !!offered && state?.phase === 'ready' && state.canInstall;
  const working = useWorking(ready);
  if (!state) return null;
  const wrong = problem ?? state.error;
  return (
    <>
      <div className="settings-group-label">Updates</div>
      <section className="upd-card" aria-label="Updates">
        <div className="upd-head">
          <SpaleAppIcon size={40} />
          <div className="upd-say">
            <div className="upd-name">{`SpaleStudio ${state.installed}`}</div>
            <div className={`upd-line${offered ? ' is-new' : ''}`} role="status">{lineOf(state, offered)}</div>
          </div>
          <NextStep state={state} restarting={restarting} offered={offered} />
        </div>
        {offered && state.phase === 'downloading' && <Progress state={state} />}
        {wrong && <p className="upd-wrong" role="alert"><span>{wrong}</span><button type="button" className="upd-link" onClick={() => openPage(state)}>Open the releases page</button></p>}
        {offered && !state.canInstall && <p className="upd-note"><span>This copy was not put here by the installer, so it cannot update itself.</span></p>}
        {ready && (
          <p className="upd-note">
            <span>SpaleStudio closes, installs the new version and opens again with what is open now.</span>
            {working > 0 && <strong>{stopped(working)}</strong>}
          </p>
        )}
        {offered && !!state.notes?.length && (
          <div className="upd-news">
            <h4>{`What is new in ${offered}`}</h4>
            <ul>{state.notes.map((note, at) => <li key={at}>{note}</li>)}</ul>
          </div>
        )}
        <div className="settings-row">
          <div>
            <div className="settings-row-label">Check for updates automatically</div>
            <div className="settings-row-desc">When SpaleStudio starts and every few hours. Nothing is downloaded or installed until you say so.</div>
          </div>
          <button type="button" className={`toggle ${alone ? 'active' : ''}`} role="switch" aria-checked={alone} aria-label="Check for updates automatically"
            onClick={() => void useSettingsStore.getState().updateSettings({ checkForUpdates: !alone })} />
        </div>
      </section>
    </>
  );
};

/** The sidebar's card for a newer version: the whole way from "Update now" to the restart. Closed, it stays closed for that version. */
export const SidebarUpdate: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const { state, restarting, problem } = useAppUpdateStore();
  const loaded = useSettingsStore(s => s.loaded);
  const closed = useSettingsStore(s => s.settings.dismissedNotices);
  const offered = offeredVersion(state);
  const shown = !!state && !!offered && !collapsed && loaded && !closed?.includes(updateNoticeId(offered));
  const ready = shown && state.phase === 'ready' && state.canInstall;
  const working = useWorking(ready);
  if (!shown) return null;
  const wrong = problem ?? state.error;
  return (
    <div className="upd-side" role="status" aria-label={`SpaleStudio ${offered}`}>
      <div className="upd-side-head">
        <SpaleAppIcon size={28} />
        <div className="upd-say">
          <div className="upd-name">{`SpaleStudio ${offered}`}</div>
          <div className="upd-line">{state.phase === 'downloading' ? 'Downloading' : ready ? 'Ready to install' : `You have ${state.installed}`}</div>
        </div>
        <button type="button" className="upd-x" title="Not now" aria-label="Not now" onClick={() => dismissUpdate(offered)}><X size={13} strokeWidth={2} aria-hidden="true" /></button>
      </div>
      {state.phase === 'downloading' && <Progress state={state} />}
      {wrong && <p className="upd-wrong"><span>{wrong}</span></p>}
      {ready && working > 0 && <p className="upd-note"><strong>{stopped(working)}</strong></p>}
      <div className="upd-side-act">
        <NextStep state={state} restarting={restarting} offered={offered} />
        {state.phase !== 'downloading' && <button type="button" className="upd-link" onClick={() => useSettingsStore.getState().openSettings('general')}>What is new</button>}
      </div>
    </div>
  );
};
