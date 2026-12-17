import type { SshComputer } from './ssh-computers';
import { SSH_PLAIN, folderToReturnTo } from './ssh-computers';
import type { LiveShell } from './space-edit-plan';
import { listRemoteFolder, newFolderOnComputer, remoteJoin } from './ssh-remote';
import type { PickerListing, QuickPlace } from '../../shared/types';

// A SpaleSpace on another computer is a SpaleSpace like any other: its shells are ssh tiles, all on that computer.
// What is here lets the same menu make one and change it, with that computer's agents, folders and commands.

export const NEW_SPACE_ON_EVENT = 'spalestudio:new-space-on';
export const newSpaceOn = (computerId: string): void => { window.dispatchEvent(new CustomEvent(NEW_SPACE_ON_EVENT, { detail: { computerId } })); };

/** The one saved computer every shell of a SpaleSpace is on. Null when one is here, or they are on several. */
export function computerOfShells(shells: readonly LiveShell[]): string | null {
  const ids = new Set(shells.map((shell) => shell.ssh?.computer ?? ''));
  const [only] = ids;
  return ids.size === 1 && only ? only : null;
}

/** The shells on that computer as it would name them itself: an agent of its own, a command, a plain terminal. */
export function shellsThere(computer: string, shells: readonly LiveShell[]): LiveShell[] {
  return shells.map((shell) => {
    if (shell.ssh?.computer !== computer) return shell;
    const { ssh, ...rest } = shell;
    return ssh.cli === SSH_PLAIN ? rest : { ...rest, cliId: ssh.cli };
  });
}

/** sftp writes a Windows folder as `/C:/Users/me`; a shell there takes `C:\Users\me`. */
export function folderAsTyped(path: string): string {
  const windows = /^\/?([A-Za-z]:)(?:[\\/](.*))?$/.exec(path.trim());
  return windows ? `${windows[1]}\\${(windows[2] ?? '').replace(/\//g, '\\').replace(/\\+$/, '')}` : path.trim();
}
export const folderForSftp = (folder: string): string =>
  (/^[A-Za-z]:/.test(folder) ? `/${folder.replace(/\\/g, '/')}` : folder === '~' ? '' : folder.replace(/^~\//, ''));

const KEPT = 'spalestudio.foldersOn.';
const MOST = 8;
export function foldersUsedOn(computer: string): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT + computer) ?? '[]');
    return Array.isArray(kept) ? kept.filter((one): one is string => typeof one === 'string' && folderToReturnTo(one) !== null).slice(0, MOST) : [];
  } catch { return []; }
}
export function rememberFolderOn(computer: string, folder: string): void {
  if (!folder || folderToReturnTo(folder) === null) return;
  const same = (one: string) => one.toLowerCase() === folder.toLowerCase();
  try { localStorage.setItem(KEPT + computer, JSON.stringify([folder, ...foldersUsedOn(computer).filter((one) => !same(one))].slice(0, MOST))); } catch { /* it is only offered next time */ }
}

/** Where the folder window reads its folders from, when not from this computer. */
export interface FolderSource {
  name: string;
  list: (path: string) => Promise<PickerListing>;
  places: () => Promise<QuickPlace[]>;
  create: (dir: string, name: string) => Promise<{ success: boolean; path?: string; error?: string }>;
  /** Why a folder cannot be taken, when it cannot. */
  refuses: (dir: string) => string | null;
}

const said = (failure: unknown) => String((failure as Error)?.message ?? failure).replace(/^Error:\s*/, '');
const lastPart = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function foldersOn(computer: SshComputer): FolderSource {
  return {
    name: computer.name,
    list: async (path) => {
      try {
        const told = await listRemoteFolder(computer, folderForSftp(path));
        const dir = folderAsTyped(told.path || path);
        return {
          ok: true, path: dir,
          folders: told.entries.filter((one) => one.dir).map((one) => ({ name: one.name, path: remoteJoin(dir, one.name), isHidden: one.name.startsWith('.'), isSystem: false }))
            .sort((a, b) => Number(a.isHidden) - Number(b.isHidden) || a.name.localeCompare(b.name)),
        };
      } catch (failure) { return { ok: false, path, error: said(failure) }; }
    },
    places: async () => [
      { id: 'home', label: 'Home', path: '~', kind: 'home' },
      ...foldersUsedOn(computer.id).filter((folder) => folder !== '~').map((folder) => ({ id: folder, label: lastPart(folder), path: folder, kind: 'documents' as const })),
    ],
    create: async (dir, name) => {
      try { await newFolderOnComputer(computer, folderForSftp(dir), name); return { success: true, path: remoteJoin(dir, name) }; }
      catch (failure) { return { success: false, error: said(failure) }; }
    },
    refuses: (dir) => (folderToReturnTo(dir) === null ? 'A terminal there cannot be taken to that folder: its name has characters a command line does not take.' : null),
  };
}
