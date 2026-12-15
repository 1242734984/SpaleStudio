import { stripAnsi } from '../../shared/agent-clis';
import { captureWorkspaceProjectContext } from '../stores/enhanced-workspace-store';
import { useSettingsStore } from '../stores/settings-store';
import { sshLine } from '../stores/ssh-computers-store';
import { useTerminalStore } from '../stores/terminal-store';
import { useToastStore } from '../stores/toast-store';
import type { SshComputer } from './ssh-computers';
import { expectSshLaunch, type SshLaunch } from './ssh-launch';
import { writeTerminal } from './terminal-input';
import { recentRawOutput, tapTerminalOutput } from './terminal-io';

export type NoTerminalThere = 'closed' | 'no-admin';

/**
 * Why the SpaleStudio on the other computer gave no terminal, in its own words (`find_host` in
 * src-tauri/src/terminal_host.rs), once that ssh is over. The words are compared without spaces: a narrow tile
 * breaks the lines anywhere. Null for anything else, a computer where starting it was turned off included: what
 * it said there is the whole answer.
 */
export function noTerminalThere(output: string): NoTerminalThere | null {
  const text = stripAnsi(output).replace(/\s+/g, '');
  const end = text.lastIndexOf('Noterminalwasopenedthere.');
  if (end < 0 || !/Connectionto\S+closed\./.test(text.slice(end))) return null;
  const said = text.slice(Math.max(0, end - 400), end);
  if (said.includes('SpaleStudioisnotopenonthiscomputer.')) return 'closed';
  return said.includes('Administratorterminalsarenotallowedonthiscomputeryet.') ? 'no-admin' : null;
}

const WATCH_MS = 10 * 60_000;
const KEPT = 8192;

// One question and one start for a computer, however many terminals were opened on it together.
const starting = new Map<string, Promise<boolean>>();
const lowering = new Map<string, Promise<boolean>>();
function once(open: Map<string, Promise<boolean>>, id: string, ask: () => Promise<boolean>): Promise<boolean> {
  const asked = open.get(id) ?? ask().catch(() => false).finally(() => setTimeout(() => open.delete(id), 3000));
  open.set(id, asked);
  return asked;
}

async function startThere(computer: SshComputer): Promise<boolean> {
  if (!window.spalestudio.sshStudioAllowOpen) return false;
  if (!await window.spalestudio.showConfirmDialog(
    `SpaleStudio is not open on ${computer.name}`,
    `Terminals on ${computer.name} are opened by SpaleStudio there. Start it now? Its window opens on ${computer.name}, and this terminal then continues by itself.`,
    'Start it',
  )) return false;
  try {
    await window.spalestudio.sshStudioAllowOpen({
      id: computer.id, host: computer.host, user: computer.user, port: computer.port ?? 0, keyFile: useSettingsStore.getState().settings.sshKeyFile ?? '',
    }, computer.name);
    return true;
  } catch (error) {
    useToastStore.getState().addToast('error', error instanceof Error ? error.message : String(error), 9000);
    return false;
  }
}

const withoutAdmin = (computer: SshComputer) => window.spalestudio.showConfirmDialog(
  `Administrator terminals are not allowed on ${computer.name}`,
  `They have to be allowed once, in Settings > SSH on ${computer.name}. Open this terminal without administrator rights for now?`,
  'Open without them',
);

/**
 * Follows a terminal just opened on a saved computer until that computer gave it a terminal. When SpaleStudio is
 * not open there, the person is asked whether to start it, and the same ssh is typed again in the same tile with
 * what was to run in it, so the agent they picked is not lost.
 */
export function watchNoTerminalThere(id: string, computer: SshComputer, launch: SshLaunch): void {
  const project = captureWorkspaceProjectContext(true);
  const created = useTerminalStore.getState().sessions.find((session) => session.id === id)?.createdAt;
  const stillHere = () => project.isCurrent() && useTerminalStore.getState().sessions.some((session) => session.id === id && session.createdAt === created);
  const answered = new Set<NoTerminalThere>();
  let admin = computer.admin;
  const follow = (before: string) => {
    let text = before, done = false;
    const stop = () => { done = true; clearTimeout(patience); untap(); };
    const look = () => {
      const why = noTerminalThere(text);
      if (!why || done) return;
      stop();
      if (answered.has(why)) return;
      answered.add(why);
      void (async () => {
        const goOn = why === 'closed' ? await once(starting, computer.id, () => startThere(computer)) : await once(lowering, computer.id, () => withoutAdmin(computer));
        if (!goOn || !stillHere()) return;
        if (why === 'no-admin') admin = false;
        expectSshLaunch(id, launch);
        follow('');
        writeTerminal(id, `${sshLine({ ...computer, admin })}\r`);
      })();
    };
    const untap = tapTerminalOutput(id, (data) => { text = (text + data).slice(-KEPT); look(); });
    const patience = setTimeout(() => stop(), WATCH_MS);
    look();
  };
  follow(recentRawOutput(id).slice(-KEPT));
}
