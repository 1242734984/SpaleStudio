import { create } from 'zustand';
import type { AppUpdateState } from '../../shared/types';
import { closeApp } from '../lib/app-close';
import { useProjectStore } from './project-store';
import { useSettingsStore } from './settings-store';
import { useToastStore } from './toast-store';

interface AppUpdateStore {
  /** What the native side knows; null until it was asked, and where there is nobody to ask. */
  state: AppUpdateState | null;
  restarting: boolean;
  /** Why the window stayed open, when the person asked it to close for the update. */
  problem: string | null;
}

export const useAppUpdateStore = create<AppUpdateStore>(() => ({ state: null, restarting: false, problem: null }));

const FIRST_LOOK_MS = 15_000;
const TICK_MS = 30 * 60_000;
const LOOK_EVERY_MS = 6 * 60 * 60_000;

const take = (state: AppUpdateState | null | undefined): void => { if (state) useAppUpdateStore.setState({ state }); };
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The newer version there is, when there is one. */
export function offeredVersion(state: AppUpdateState | null): string | null {
  return state?.version && state.version !== state.installed && state.phase !== 'current' ? state.version : null;
}

export const updateNoticeId = (version: string): string => `update-${version}`;

/** The person closed the card for this version. It does not come back for it; the gear keeps its mark. */
export function dismissUpdate(version: string): void {
  const { settings, updateSettings } = useSettingsStore.getState();
  const others = (settings.dismissedNotices ?? []).filter(id => !id.startsWith('update-'));
  void updateSettings({ dismissedNotices: [...others, updateNoticeId(version)] }).catch(() => {});
}

export async function checkForUpdate(): Promise<void> {
  useAppUpdateStore.setState({ problem: null });
  take(await window.spalestudio.appUpdateCheck?.().catch(() => null));
}

export async function downloadUpdate(): Promise<void> {
  useAppUpdateStore.setState({ problem: null });
  try { take(await window.spalestudio.appUpdateDownload?.()); }
  catch (error) { useAppUpdateStore.setState({ problem: said(error) }); }
}

export async function cancelUpdate(): Promise<void> { take(await window.spalestudio.appUpdateCancel?.().catch(() => null)); }

/** Closes SpaleStudio; the installer then starts the new one. When the window stays open, nothing is installed. */
export async function restartForUpdate(): Promise<void> {
  if (useAppUpdateStore.getState().restarting) return;
  useAppUpdateStore.setState({ restarting: true, problem: null });
  let problem: string | null = null;
  try {
    if (await closeApp(() => window.spalestudio.appUpdateArm!(useProjectStore.getState().currentFilePath ?? ''))) return;
  } catch (error) { problem = said(error); }
  take(await window.spalestudio.appUpdateDisarm?.().catch(() => null));
  useAppUpdateStore.setState({ restarting: false, problem });
}

/**
 * Follows the native side, says what became of the update the last run closed for, opens the project that was open, and looks for a new version a
 * little after the start and then every few hours, unless that was turned off. It only looks: nothing is downloaded
 * before the person asks.
 */
export function followAppUpdate(): () => void {
  const native = window.spalestudio;
  if (!native.appUpdateState) return () => {};
  const off = native.onAppUpdate?.(take);
  void native.appUpdateState().then(take).catch(() => {});
  void native.appUpdateOutcome?.().then(last => {
    if (!last) return;
    const { addToast } = useToastStore.getState();
    if (last.installed) addToast('success', `SpaleStudio was updated to ${last.to}`);
    else addToast('error', `The update to ${last.to} was not installed. This is still ${last.from}.`);
    const project = useProjectStore.getState();
    if (last.project && !project.currentFilePath) void project.requestOpenProjectFromPath(last.project);
  }).catch(() => {});
  const look = (): void => {
    const { loaded, settings } = useSettingsStore.getState();
    if (!loaded || settings.checkForUpdates === false) return;
    const { state } = useAppUpdateStore.getState();
    if (state && (state.phase === 'downloading' || state.phase === 'ready' || Date.now() - (state.checkedAt ?? 0) < LOOK_EVERY_MS)) return;
    void checkForUpdate();
  };
  const first = setTimeout(look, FIRST_LOOK_MS);
  const tick = setInterval(look, TICK_MS);
  return () => { off?.(); clearTimeout(first); clearInterval(tick); };
}
