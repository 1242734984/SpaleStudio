import type { SshTypedReach, TerminalSession } from '../../shared/types';
import { AGENT_CMD, getAgentCli } from '../../shared/agent-clis';
import { createCommandSession } from './create-terminal-session';
import { expectSshLaunch, useSshLaunchStore, type SshLaunch } from './ssh-launch';
import { watchNoTerminalThere } from './ssh-studio-closed';
import { writeTerminal } from './terminal-input';
import { SSH_PLAIN, folderToReturnTo, remoteAgentStart, typedSshLine, type SshComputer } from './ssh-computers';
import { settleSshAccount, sshComputer, sshLine } from '../stores/ssh-computers-store';
import { useToastStore } from '../stores/toast-store';
import { useTerminalStore } from '../stores/terminal-store';
import { useSettingsStore } from '../stores/settings-store';
import { useCliCapsStore } from '../stores/cli-caps-store';
import { captureWorkspaceProjectContext } from '../stores/enhanced-workspace-store';
import { spacePermissionFor, spacePermissionLaunch, type SpacePermission } from './agent-launch-options';

type CommandOptions = Parameters<typeof createCommandSession>[0];

async function adminAllowed(computer: SshComputer, cliId?: string): Promise<boolean> {
  const key = `${computer.id}:${cliId ?? 'shell'}`;
  const remembered = useSettingsStore.getState().settings.sshAdminChoices?.[key];
  if (remembered) return remembered === 'allow';
  const agent = cliId ? (getAgentCli(cliId)?.name ?? cliId) : 'A shell';
  const answer = (await window.spalestudio.showAdminConsent?.(agent, computer.name).catch(() => 'deny' as const)) ?? 'deny';
  const [choice, remember] = answer.split(':') as ['allow' | 'deny', string | undefined];
  if (remember === 'remember') {
    await useSettingsStore.getState().updateSettings({ sshAdminChoices: { ...(useSettingsStore.getState().settings.sshAdminChoices ?? {}), [key]: choice } });
  }
  return choice === 'allow';
}

function remoteAgentLine(cliId: string | undefined, level: SpacePermission) {
  const flags = cliId ? spacePermissionLaunch(cliId, level) : null;
  const args = (flags?.args ?? []).filter((arg) => /^[A-Za-z0-9_.:=/-]+$/.test(arg));
  const bin = cliId ? AGENT_CMD[cliId] : undefined;
  return { flags, fresh: bin ? [bin, ...args].join(' ') : null };
}

const newId = () => crypto.randomUUID();

/** The tiles that went on with "the last conversation" of a place, by that place: only one of them can have it. */
const continuing = new Map<string, string>();
const placeKey = (where: string, folder: string | null | undefined, cliId: string) => [where, (folder || '~').toLowerCase(), cliId].join('\u0000');
const alreadyContinued = (key: string): boolean => {
  const holder = continuing.get(key);
  return !!holder && useTerminalStore.getState().sessions.some((s) => s.id === holder);
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function remoteAgentGone(id: string, ms: number): Promise<boolean> {
  if (!useSshLaunchStore.getState().cliBySession[id]) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { off(); resolve(false); }, ms);
    const off = useSshLaunchStore.subscribe((state) => {
      if (state.cliBySession[id]) return;
      clearTimeout(timer); off(); resolve(true);
    });
  });
}

/** In a tile that runs an agent on a saved computer over ssh: stops that agent there and starts `cliId` in the same shell. */
export async function switchRemoteAgent(id: string, cliId: string, extraArgs: string[] = []): Promise<void> {
  const session = useTerminalStore.getState().sessions.find((s) => s.id === id);
  const computer = sshComputer(session?.ssh?.computer);
  const cli = getAgentCli(cliId);
  if (!session || !computer) throw new Error('This tile is not on a saved computer.');
  if (!cli) throw new Error('That agent CLI is not known.');
  const running = useSshLaunchStore.getState().cliBySession[id];
  if (running) {
    writeTerminal(id, '\x03');
    await delay(300);
    writeTerminal(id, '\x03');
    if (!(await remoteAgentGone(id, 8000))) {
      writeTerminal(id, '\x03');
      if (!(await remoteAgentGone(id, 4000))) {
        throw new Error(`${getAgentCli(running)?.name ?? 'The agent'} did not stop on ${computer.name}. Stop it in the terminal, then pick ${cli.name} again.`);
      }
    }
  }
  const wanted: SpacePermission = session.autoAccept ? 'skip' : session.permission ?? 'ask';
  const level = spacePermissionFor(cli.id, wanted, useCliCapsStore.getState().caps[cli.id]?.permissionModes);
  const { flags, fresh } = remoteAgentLine(cli.id, level);
  if (!fresh) throw new Error(`${cli.name} has no command to start it.`);
  const extra = extraArgs.filter((arg) => /^[A-Za-z0-9_.:=/@+[\]-]+$/.test(arg));
  if (extra.length !== extraArgs.length) throw new Error(`That choice cannot be passed to ${cli.name} on ${computer.name}.`);
  const start = remoteAgentStart(cli.id, [fresh, ...extra].join(' '), { newId });
  expectSshLaunch(id, {
    computerId: computer.id, password: false, command: start.command, cliId: cli.id, ...(start.conversation ? { conversation: start.conversation } : {}),
    ...(flags && Object.keys(flags.env).length ? { env: flags.env } : {}),
  });
  const patch = level === 'skip' ? { autoAccept: true, permission: undefined } : { autoAccept: false, permission: level === 'ask' ? undefined : level };
  useTerminalStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  writeTerminal(id, '\r');
}

const ACCOUNT_WAIT_MS = 12_000;

/**
 * A computer saved without its account gets it before ssh is typed, or ssh would sign in as the account here. Over
 * a slow network the terminal opens without it after a while; what is found out later is kept for the next one.
 */
async function withAccount(computer: SshComputer): Promise<SshComputer> {
  if (computer.user) return computer;
  const told = await Promise.race([settleSshAccount(computer.id), delay(ACCOUNT_WAIT_MS).then(() => null)]);
  if (told?.state === 'refused' && !told.user) {
    useToastStore.getState().addToast('error', `${computer.name} did not let ${told.tried} in. Write your account there in Settings > SSH.`, 9000);
  }
  return sshComputer(computer.id) ?? computer;
}

export async function openSshSession(
  saved: SshComputer,
  cliId: string | null | undefined,
  options: Pick<CommandOptions, 'cwd' | 'signal' | 'onPreparationProgress' | 'name' | 'historyKey' | 'historyArchiveId'> = {},
  background = false,
  permission?: SpacePermission,
  /** The terminal comes back: into the folder it was in, and its agent into the conversation it held. */
  back?: { folder?: string; conversation?: string },
  /** Where a new terminal starts there, and what it runs when it is no agent. */
  at?: { folder?: string; run?: string },
): Promise<TerminalSession> {
  const project = captureWorkspaceProjectContext(!!options.signal);
  const computer = await withAccount(saved);
  if (!project.isCurrent() || options.signal?.aborted) throw new DOMException('Terminal launch cancelled: project changed', 'AbortError');
  const wanted = back?.folder ?? at?.folder;
  const folder = wanted ? folderToReturnTo(wanted) : undefined;
  // In a folder that cannot be typed back its agent would start in another one: the shell is opened by itself.
  const cli = cliId && cliId !== SSH_PLAIN && folder !== null ? getAgentCli(cliId) : undefined;
  const admin = computer.admin ? await adminAllowed(computer, cli?.id) : false;
  const session = await createCommandSession({
    ...options, name: options.name || computer.name, command: sshLine({ ...computer, admin }), resourceProvider: 'unknown',
  }, background);
  const level = cli && permission ? spacePermissionFor(cli.id, permission, useCliCapsStore.getState().caps[cli.id]?.permissionModes) : 'ask';
  const { flags, fresh } = remoteAgentLine(cli?.id, level);
  const key = cli ? placeKey(computer.id, folder, cli.id) : '';
  const start = remoteAgentStart(cli?.id, fresh, { template: cli?.continueTemplate, resume: !!back, conversation: back?.conversation, shared: !!cli && alreadyContinued(key), newId });
  if (start.continuing) continuing.set(key, session.id);
  const launch: SshLaunch = {
    computerId: computer.id, password: !!computer.password,
    command: cli ? start.command : at?.run?.trim() || null,
    ...(start.fallback ? { fallback: start.fallback } : {}),
    ...(start.conversation ? { conversation: start.conversation } : {}),
    ...(folder ? { folder } : {}),
    ...(flags && Object.keys(flags.env).length ? { env: flags.env } : {}),
    ...(cli ? { cliId: cli.id } : {}),
  };
  expectSshLaunch(session.id, launch);
  watchNoTerminalThere(session.id, { ...computer, admin }, launch);
  if (cli && level !== 'ask') {
    const patch = level === 'skip' ? { autoAccept: true } : { permission: level };
    useTerminalStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === session.id ? { ...x, ...patch } : x)) }));
  }
  return session;
}

/**
 * Opens a terminal again into an ssh the person had typed by hand, to a computer that is not saved, the way that
 * ssh got there. Its password question is answered natively with what they typed before, when they chose to keep
 * that (Settings > SSH); otherwise the terminal waits at the question for them. Once the far side shows a prompt,
 * the agent that ran there is continued in the folder that prompt had shown. Null when the ssh cannot be typed
 * back safely; the agent is left out when its folder cannot be told.
 */
export async function openTypedSshSession(
  reach: SshTypedReach,
  options: Pick<CommandOptions, 'cwd' | 'signal' | 'onPreparationProgress' | 'name' | 'historyKey' | 'historyArchiveId'> = {},
  permission?: SpacePermission,
): Promise<TerminalSession | null> {
  const line = typedSshLine(reach);
  if (!line) return null;
  const folder = reach.folder ? folderToReturnTo(reach.folder) : null;
  const cli = reach.cli && folder ? getAgentCli(reach.cli) : undefined;
  const session = await createCommandSession({ ...options, name: options.name || reach.host, command: line, resourceProvider: 'unknown' }, false);
  const level = cli && permission ? spacePermissionFor(cli.id, permission, useCliCapsStore.getState().caps[cli.id]?.permissionModes) : 'ask';
  const { flags, fresh } = remoteAgentLine(cli?.id, level);
  const key = cli ? placeKey(`${reach.user ?? ''}@${reach.host}:${reach.port ?? ''}`, folder, cli.id) : '';
  const start = remoteAgentStart(cli?.id, fresh, { template: cli?.continueTemplate, resume: true, conversation: reach.conversation, shared: !!cli && alreadyContinued(key), newId });
  if (start.continuing) continuing.set(key, session.id);
  expectSshLaunch(session.id, {
    computerId: '', password: true, typed: reach,
    command: start.command,
    ...(folder ? { folder } : {}),
    ...(start.fallback ? { fallback: start.fallback } : {}),
    ...(start.conversation ? { conversation: start.conversation } : {}),
    ...(flags && Object.keys(flags.env).length ? { env: flags.env } : {}),
    ...(cli ? { cliId: cli.id } : {}),
  });
  if (cli && level !== 'ask') {
    const patch = level === 'skip' ? { autoAccept: true } : { permission: level };
    useTerminalStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === session.id ? { ...x, ...patch } : x)) }));
  }
  return session;
}
