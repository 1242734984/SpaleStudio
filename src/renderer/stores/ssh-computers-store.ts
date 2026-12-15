import { useSettingsStore } from './settings-store';
import { computerId, parseDestination, sshCommand, type Destination, type SshComputer } from '../lib/ssh-computers';
import type { SecureKeyName } from '../../shared/secure-keys';
import type { SshAccountTold, SshKeyMade, SshReach } from '../../shared/types';

const NONE: SshComputer[] = [];

export function useSshComputers(): SshComputer[] {
  return useSettingsStore((s) => s.settings.sshComputers ?? NONE);
}

export function sshComputers(): SshComputer[] {
  return useSettingsStore.getState().settings.sshComputers ?? NONE;
}

export function sshComputer(id: string | undefined): SshComputer | undefined {
  return id ? sshComputers().find((computer) => computer.id === id) : undefined;
}

/** What the app's own ssh calls need to reach a saved computer. */
export function sshReach(id: string | undefined): SshReach | null {
  const computer = sshComputer(id);
  if (!computer) return null;
  return { id: computer.id, host: computer.host, user: computer.user, port: computer.port ?? 0, keyFile: useSettingsStore.getState().settings.sshKeyFile ?? '' };
}

export type SaveSshComputerResult = { computer: SshComputer } | { error: string };

export async function saveSshComputer(input: { name: string; address: string; password: string }): Promise<SaveSshComputerResult> {
  const destination = parseDestination(input.address);
  if (!destination) return { error: 'Write the address the way you type it after ssh, such as me@192.168.1.20 or a name like office-pc.' };
  const all = sshComputers();
  const name = input.name.trim() || destination.host;
  if (all.some((computer) => computer.name.toLowerCase() === name.toLowerCase())) {
    return { error: `A computer called ${name} is already saved. Give this one another name.` };
  }
  const id = computerId(name, all.map((computer) => computer.id));
  let password = false;
  if (input.password) {
    let status: string;
    try { status = await window.spalestudio.sshPasswordSet?.(id, destination.host, destination.user, input.password) ?? 'invalid'; }
    catch { status = 'invalid'; }
    if (status !== 'set') return { error: 'The password could not be kept safely on this computer, so nothing was saved. Save it without one and type the password when ssh asks.' };
    password = true;
  }
  const computer: SshComputer = { id, name, ...destination, ...(password ? { password: true } : {}) };
  await useSettingsStore.getState().updateSettings({ sshComputers: [...all, computer] });
  return { computer };
}

export async function setSshComputerAdmin(id: string, admin: boolean): Promise<void> {
  const all = sshComputers();
  if (!all.some((computer) => computer.id === id)) return;
  await useSettingsStore.getState().updateSettings({ sshComputers: all.map((computer) => (computer.id === id
    ? (admin ? { ...computer, admin: true } : (({ admin: _drop, ...rest }) => rest)(computer)) : computer)) });
}

export async function setSshComputerUser(id: string, user: string): Promise<void> {
  const all = sshComputers();
  const target = all.find((computer) => computer.id === id);
  if (!target || target.user === user || !user) return;
  const keepPassword = !target.user;
  await useSettingsStore.getState().updateSettings({ sshComputers: all.map((computer) => (computer.id !== id ? computer
    : keepPassword ? { ...computer, user } : (({ password: _drop, ...rest }) => ({ ...rest, user }))(computer))) });
}

/** Which account gets in there, asked natively; null when this build or that computer cannot tell. */
export async function askSshAccount(destination: Destination, id = ''): Promise<SshAccountTold | null> {
  try {
    return await window.spalestudio.sshAccount?.({
      id, host: destination.host, user: destination.user, port: destination.port ?? 0, keyFile: useSettingsStore.getState().settings.sshKeyFile ?? '',
    }) ?? null;
  } catch { return null; }
}

const settling = new Map<string, Promise<SshAccountTold | null>>();

/**
 * Finds the account of a computer that was saved without one and keeps it with the computer. Several terminals
 * opened on it at once ask once. The answer says when the account ssh would use was turned away.
 */
export function settleSshAccount(id: string): Promise<SshAccountTold | null> {
  const computer = sshComputer(id);
  if (!computer || computer.user) return Promise.resolve(null);
  const asking = settling.get(id) ?? askSshAccount(computer, id).then(async (told) => {
    if (told?.user && !sshComputer(id)?.user) await setSshComputerUser(id, told.user);
    return told;
  }).finally(() => settling.delete(id));
  settling.set(id, asking);
  return asking;
}

export async function forgetSshAdminChoice(key: string): Promise<void> {
  const all = { ...(useSettingsStore.getState().settings.sshAdminChoices ?? {}) };
  if (!(key in all)) return;
  delete all[key];
  await useSettingsStore.getState().updateSettings({ sshAdminChoices: all });
}

export async function forgetSshComputer(id: string): Promise<void> {
  const computer = sshComputer(id);
  if (!computer) return;
  if (computer.password) {
    try { await window.spalestudio.spaleSettingsDeleteKey(`sshPassword:${id}` as SecureKeyName); } catch { }
  }
  await useSettingsStore.getState().updateSettings({ sshComputers: sshComputers().filter((other) => other.id !== id) });
}

export async function rememberSshKey(key: SshKeyMade): Promise<void> {
  const file = key.found ? '' : key.privateKeyFile;
  if ((useSettingsStore.getState().settings.sshKeyFile ?? '') === file) return;
  await useSettingsStore.getState().updateSettings({ sshKeyFile: file });
}

export function sshLine(computer: Destination & { admin?: boolean }): string {
  return sshCommand(computer, useSettingsStore.getState().settings.sshKeyFile);
}

declare module '../../shared/types' {
  interface AppSettings {
    sshComputers?: SshComputer[];
    sshKeyFile?: string;
    sshAdminChoices?: Record<string, 'allow' | 'deny'>;
    /** Whether a password typed at ssh's own question in a terminal is kept after the app is closed. Off unless turned on. */
    sshKeepTyped?: boolean;
  }
}
