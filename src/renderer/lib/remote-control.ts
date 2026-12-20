import { useSwarmStore } from '../stores/swarm-store';
import { languageStatus, requestLanguage } from './language';
import { chatCapable, chatDefaultConfig, useChatStore } from '../stores/chat-store';
import { useTerminalStore, terminalInstances, terminalSerializeAddons } from '../stores/terminal-store';
import { useFileExplorerStore } from '../stores/file-explorer-store';
import { recentSpaceFolders } from './recent-space-folders';
import { useOpenWorkspacesStore } from '../stores/open-workspaces-store';
import { useClosingWorkspacesStore } from '../stores/closing-workspaces-store';
import { spacesMark } from './remote-sessions-model';
import { swarmController } from './swarm/controller';
import { safeSwarm } from './automation-contract';
import { prepareSwarmOptions } from './automation-swarm-options';
import { recentRawOutput, tapTerminalOutput } from './terminal-io';
import { writeTerminal } from './terminal-input';
import { AGENT_CLIS } from '../../shared/agent-clis';
import { remoteSessionMethods } from './remote-sessions';
import { remoteStudioMethods } from './remote-studio';
import { remoteFeatures } from './remote-studio-model';
import { remoteGitMethods } from './remote-git';
import { projectFolder, remoteFileMethods, type ProjectFolder } from './remote-files';
import { remoteAgentMethods } from './remote-agent';
import { outsideBridge, remoteBridgeMethods } from './remote-bridge';
import { chatListed, remoteChatMethods } from './remote-chat';
import { useEnhancedWorkspaceStore } from '../stores/enhanced-workspace-store';
import { offscreenSerializer, offscreenTerminal } from './offscreen-screens';
import { detectShellsOnce } from './detected-shells';
import type { SwarmAgentConfig, SwarmRole } from './swarm/types';

type Params = Record<string, unknown>;
const str = (value: unknown, most = 20_000): string => (typeof value === 'string' ? value.slice(0, most) : '');
const appCall = (method: string, ...args: unknown[]): Promise<any> =>
  (window.spalestudio as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](...args);

function items(thread: { items?: Array<{ id: string; kind: string; text: string; title?: string | null; createdAt: number; streaming?: boolean }> } | null | undefined) {
  return (thread?.items ?? []).slice(-100).map((item) => ({ id: item.id, kind: item.kind, text: str(item.text, 8000), title: item.title ?? null, at: item.createdAt, streaming: !!item.streaming }));
}

async function thread(id: string) {
  const result = await appCall('chatThreads', 'get', { id, limit: 100 });
  if (!result?.ok || !result.thread) throw new Error('That conversation is not here any more.');
  return result.thread;
}

function swarmOf(id: string) {
  const swarm = useSwarmStore.getState().swarms[id];
  if (!swarm) throw new Error('That Swarm is not here any more.');
  return swarm;
}

const ROLES: SwarmRole[] = ['coordinator', 'builder', 'scout', 'reviewer', 'verifier', 'custom'];

function knownFolders(): string[] {
  const seen = new Set<string>();
  return [useFileExplorerStore.getState().rootPath ?? '', ...recentSpaceFolders()].map((path) => path.trim()).filter((path) => {
    const key = path.replace(/[\\/]+$/, '').toLowerCase();
    if (!path || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
// chat.create, swarm.create and session.create start work in any folder the client names, a new one included,
// as the window lets a person do; they only need one.
async function requireFolder(path: string): Promise<string> {
  const folder = str(path, 1000).trim();
  if (!folder) throw new Error('Choose a folder on this computer.');
  return folder;
}

/** Every folder SpaleStudio has open or has had open as a project: what git.* and files.* may work in. */
async function projectRoots(): Promise<string[]> {
  const listed = await Promise.resolve(methods['workspaces.list']({}, 0)).catch(() => null) as { workspaces?: Array<{ path?: string | null }> } | null;
  const { currentWorkspace, workspaceRecovery } = useEnhancedWorkspaceStore.getState();
  return [
    ...(listed?.workspaces ?? []).map((workspace) => workspace.path ?? ''),
    ...knownFolders(),
    ...Object.values(useSwarmStore.getState().swarms).map((swarm) => swarm.rootPath),
    ...[currentWorkspace, ...Object.values(workspaceRecovery)].flatMap((space) => [space?.explorerRootPath ?? '', space?.gitRepoPath ?? '']),
  ].filter((path) => typeof path === 'string' && !!path.trim());
}
const requireProjectFolder = async (value: unknown): Promise<ProjectFolder> => projectFolder(value, await projectRoots());
async function chatProviders() {
  const chat = useChatStore.getState();
  return chat.providers.length ? chat.providers : chat.loadProviders();
}

interface Watcher { renewed: number; ready: boolean; queue: string[]; bytes: number; size: string; timer: ReturnType<typeof setInterval>; untap: () => void }
const watchers = new Map<string, Watcher>();
const MAX_QUEUED = 1 << 20;
const outbox = new Map<number, Promise<unknown>>();
/** The connection of a request made in the window itself (`window.spalestudio.request`): no socket carries it. */
const WINDOW = -1;
export const WINDOW_EVENT = 'spalestudio:protocol-event';
function sendTo(conn: number, event: Record<string, unknown>): void {
  if (conn === WINDOW) { window.dispatchEvent(new CustomEvent(WINDOW_EVENT, { detail: event })); return; }
  const next = (outbox.get(conn) ?? Promise.resolve()).then(() => window.spalestudio.remoteControlReply?.(conn, { event })).catch(() => undefined);
  outbox.set(conn, next);
}
function sizeOf(sessionId: string): { cols: number; rows: number } {
  const term = terminalInstances.get(sessionId) ?? offscreenTerminal(sessionId);
  return term ? { cols: term.cols, rows: term.rows } : { cols: 0, rows: 0 };
}
function stopWatch(key: string): void {
  const watcher = watchers.get(key);
  if (!watcher) return;
  clearInterval(watcher.timer); watcher.untap(); watchers.delete(key);
  const conn = key.slice(0, key.indexOf(':'));
  if (![...watchers.keys()].some((k) => k.startsWith(`${conn}:`))) outbox.delete(Number(conn));
}
function snapshot(conn: number, sessionId: string, watcher: Watcher): void {
  const mounted = terminalInstances.get(sessionId);
  const term = mounted ?? offscreenTerminal(sessionId);
  const addon = mounted ? terminalSerializeAddons.get(sessionId) : offscreenSerializer(sessionId);
  const send = (screen: string) => {
    watcher.queue = []; watcher.bytes = 0;
    const size = sizeOf(sessionId);
    watcher.size = `${size.cols}x${size.rows}`;
    sendTo(conn, { kind: 'terminal', sessionId, screen, ...size });
    watcher.ready = true;
  };
  if (term && addon) term.write('', () => { let screen = ''; try { screen = addon.serialize({ scrollback: 500 }); } catch { screen = recentRawOutput(sessionId); } send(screen); });
  else send(recentRawOutput(sessionId));
}
function watch(conn: number, sessionId: string): void {
  const key = `${conn}:${sessionId}`;
  const existing = watchers.get(key);
  if (existing) { existing.renewed = Date.now(); return; }
  const watcher: Watcher = { renewed: Date.now(), ready: false, queue: [], bytes: 0, size: '', untap: () => undefined, timer: setInterval(() => {
    if (Date.now() - watcher.renewed > 45_000 || !useTerminalStore.getState().sessions.some((s) => s.id === sessionId)) { stopWatch(key); return; }
    if (!watcher.ready) return;
    const size = sizeOf(sessionId);
    const resized = `${size.cols}x${size.rows}` !== watcher.size;
    if (!watcher.queue.length && !resized) return;
    watcher.size = `${size.cols}x${size.rows}`;
    const data = watcher.queue.join('');
    watcher.queue = []; watcher.bytes = 0;
    sendTo(conn, { kind: 'terminal-data', sessionId, data, ...size });
  }, 40) };
  watcher.untap = tapTerminalOutput(sessionId, (data) => {
    if (!watcher.ready) return;
    watcher.queue.push(data); watcher.bytes += data.length;
    if (watcher.bytes > MAX_QUEUED) { watcher.ready = false; snapshot(conn, sessionId, watcher); }
  });
  watchers.set(key, watcher);
  snapshot(conn, sessionId, watcher);
}

const methods: Record<string, (p: Params, conn: number) => Promise<unknown> | unknown> = {
  'language.get': () => languageStatus(),
  'language.set': (p) => requestLanguage(p.language),
  'create.options': async () => {
    const providers = (await chatProviders()).filter(chatCapable).map((p) => ({ id: p.provider, name: p.label }));
    return {
      providers, folders: knownFolders(), roles: ROLES,
      clis: AGENT_CLIS.filter((c) => !c.extra).map((c) => ({ id: c.id, name: c.name })),
      shells: (await detectShellsOnce()).map((s) => ({ id: s.id, label: s.name, default: s.isDefault })),
    };
  },
  'chat.create': async (p) => {
    const providers = await chatProviders();
    const provider = providers.find((x) => x.provider === p.provider && chatCapable(x)) ?? providers.find(chatCapable);
    if (!provider) throw new Error('No agent on this computer can chat yet.');
    const cwd = await requireFolder(str(p.cwd, 1000));
    const thread = await useChatStore.getState().create({ ...chatDefaultConfig(providers, cwd, provider.provider), provider: provider.provider, cwd }, str(p.title, 120).trim() || undefined);
    const text = str(p.text);
    if (text.trim()) await useChatStore.getState().send(thread.id, text);
    return { id: thread.id };
  },
  'swarm.create': async (p) => {
    await swarmController.start();
    if (!useSwarmStore.getState().hydrated) throw new Error('SpaleSwarm is not ready on this computer yet.');
    const rootPath = await requireFolder(str(p.rootPath, 1000));
    const name = str(p.name, 120).trim() || 'SpaleSwarm';
    const goal = str(p.goal, 8000).trim();
    if (!goal) throw new Error('Say what the Swarm should do.');
    const raw = Array.isArray(p.agents) ? (p.agents as Params[]).slice(0, 8) : [];
    const agents: SwarmAgentConfig[] = raw.map((a) => ({
      label: str(a.label, 60).trim(), role: (ROLES.includes(a.role as SwarmRole) ? a.role : 'builder') as SwarmRole,
      agentType: str(a.agentType, 60), autoApprove: false, launchMode: 'normal',
      ...(str(a.model, 96).trim() ? { model: str(a.model, 96).trim() } : {}),
    }));
    if (!agents.length) throw new Error('Give the Swarm at least one agent.');
    if (agents.some((a) => !a.label || !AGENT_CLIS.some((c) => c.id === a.agentType))) throw new Error('Every agent needs a name and an agent CLI.');
    if (new Set(agents.map((a) => a.label.toLowerCase())).size !== agents.length) throw new Error('Give every agent its own name.');
    const selection = await prepareSwarmOptions({ name, goal, rootPath, agents }, appCall);
    const workspaceId = useOpenWorkspacesStore.getState().createSwarmWorkspace();
    if (!workspaceId) throw new Error('A new Swarm could not be made here.');
    await swarmController.createSwarm(workspaceId, { name, goal, rootPath, agents, ...selection }, {});
    if (!useSwarmStore.getState().swarms[workspaceId]) throw new Error('The Swarm did not start.');
    return { id: workspaceId };
  },

  'terminal.list': () => useTerminalStore.getState().sessions.filter((s) => !s.chatOwned)
    .map((s) => ({ id: s.id, name: s.name, type: s.type, cliId: s.cliId ?? null, isActive: s.isActive })),
  'terminal.watch': (p, conn) => {
    const sessionId = str(p.sessionId, 200);
    if (!useTerminalStore.getState().sessions.some((s) => s.id === sessionId)) throw new Error('That terminal is not here any more.');
    watch(conn, sessionId);
    return true;
  },
  'terminal.unwatch': (p, conn) => { stopWatch(`${conn}:${str(p.sessionId, 200)}`); return true; },
  'terminal.write': (p) => {
    const sessionId = str(p.sessionId, 200);
    if (!useTerminalStore.getState().sessions.some((s) => s.id === sessionId && s.isActive)) throw new Error('That terminal is not running here.');
    writeTerminal(sessionId, str(p.data, 8000));
    return true;
  },

  hello: async () => ({ name: (await appCall('getSystemInfo').catch(() => null))?.hostname ?? null, at: Date.now() }),

  overview: async () => {
    const swarms = Object.values(useSwarmStore.getState().swarms).map((s) => ({ ...safeSwarm(s), messages: undefined }));
    const chats = await appCall('chatThreads', 'list', { limit: 100 }).catch(() => null);
    const listed = Array.isArray(chats?.threads) ? chats.threads : Array.isArray(chats) ? chats : [];
    return { swarms, chats: listed.filter(chatListed) };
  },

  'swarm.read': (p) => {
    const swarm = swarmOf(str(p.id, 200));
    const sessions = new Map(swarm.agents.map((a) => [a.id, a.sessionId ?? null]));
    const safe = safeSwarm(swarm);
    return { ...safe, agents: safe.agents.map((a) => ({ ...a, sessionId: sessions.get(a.id) ?? null })), messages: swarm.messages.slice(-100).map((m) => ({ id: m.id, fromAgentId: m.fromAgentId, toAgentId: m.toAgentId, content: str(m.content, 8000), timestamp: m.timestamp, type: m.type })) };
  },
  'swarm.send': async (p) => {
    const swarm = swarmOf(str(p.id, 200));
    const wanted = str(p.target, 200) || 'all';
    const target = wanted === 'all' ? '@all' : swarm.agents.find((a) => a.id === wanted || a.label === wanted)?.label;
    if (!target) throw new Error('No agent of that name in this Swarm.');
    const text = str(p.text);
    if (!text.trim()) throw new Error('Write something to send.');
    return { delivery: await swarmController.sendOperatorMessage(swarm.workspaceId, target, text) };
  },
  'swarm.stop': async (p) => {
    const swarm = swarmOf(str(p.id, 200));
    await swarmController.stopAll(swarm.workspaceId, { mode: 'graceful', reason: 'Stopped from another computer of the owner', preserveProgress: true, haltWorkspace: true });
    return safeSwarm(useSwarmStore.getState().swarms[swarm.workspaceId]);
  },
  'swarm.resume': async (p) => {
    const swarm = swarmOf(str(p.id, 200));
    await swarmController.resumeMission(swarm.workspaceId, swarm.agents.map((a) => a.id), {});
    return safeSwarm(useSwarmStore.getState().swarms[swarm.workspaceId]);
  },

  'chat.read': async (p) => {
    const t = await thread(str(p.id, 200));
    return { id: t.id, title: t.title, provider: t.provider, status: t.status, items: items(t) };
  },
  'chat.send': async (p) => {
    const id = str(p.id, 200);
    await thread(id);
    const text = str(p.text);
    if (!text.trim()) throw new Error('Write something to send.');
    return appCall('chatThreads', 'send', { id, text, requestId: `remote:${Date.now().toString(36)}`, attachments: [] });
  },

  ...remoteSessionMethods({ push: sendTo, requireFolder, features: () => remoteFeatures(Object.keys(methods)) }),
  ...remoteChatMethods({ push: sendTo, projectFolder: requireProjectFolder, knownFolders }),
  ...remoteStudioMethods(sendTo),
  ...remoteGitMethods({ folder: requireProjectFolder }),
  ...remoteFileMethods({ folder: requireProjectFolder }),
  ...remoteAgentMethods({ folder: requireProjectFolder }),
  ...remoteBridgeMethods(),
};
const own = (method: unknown) => (typeof method === 'string' && Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : null);

/**
 * Answers one of the page's own methods. A request made in the window itself has no connection: what it pushes
 * comes back as a window event.
 */
function answerInPage(method: string, params: Params, conn?: number): Promise<unknown> {
  const run = own(method);
  if (!run) return Promise.reject(new Error('This SpaleStudio does not do that.'));
  return Promise.resolve().then(() => run(params ?? {}, typeof conn === 'number' ? conn : WINDOW));
}

let installed = false;
export function installRemoteControl(): void {
  if (installed || !window.spalestudio.onRemoteRequest) return;
  installed = true;
  window.spalestudio.answerRequests?.(answerInPage, Object.keys(methods));
  window.spalestudio.onRemoteRequest((message: { conn: number; request: { id: unknown; method: string; params?: Params } }) => {
    const { conn, request } = message ?? ({} as never);
    // The page's own methods first; then one of the window's calls, where a client outside the window may make it.
    // Both then go through the one `request` the window's own calls go through.
    const through = window.spalestudio.request;
    const page = own(request?.method);
    const run = page
      ? (p: Params) => (through ? through(request.method, p, conn) : page(p, conn))
      : outsideBridge(request?.method);
    const reply = (body: Record<string, unknown>) => { void window.spalestudio.remoteControlReply?.(conn, { id: request.id, ...body }); };
    if (!run) { reply({ error: 'This SpaleStudio does not do that.' }); return; }
    Promise.resolve().then(() => run(request.params ?? {}))
      .then((result) => reply({ result: result ?? null }))
      .catch((error) => reply({ error: String((error as Error)?.message ?? error).replace(/^Error:\s*/, '') }));
  });
  // Each kind waits on its own: a change of one never swallows a change of another that came in the same moment.
  const queued = new Map<string, ReturnType<typeof setTimeout>>();
  const changed = (kind: string, wait = 600) => {
    if (queued.has(kind)) return;
    queued.set(kind, setTimeout(() => { queued.delete(kind); void window.spalestudio.remoteControlNotify?.({ kind }); }, wait));
  };
  useSwarmStore.subscribe((state, prev) => { if (state.swarms !== prev.swarms) changed('swarm'); });
  useChatStore.subscribe((state, prev) => { if (state.threads !== prev.threads) changed('chat'); });
  // The SpaleSpaces and terminals here, as other computers' sidebars show them: a terminal or a SpaleSpace opened,
  // closed or ended here is told to every computer linked to this one at once, and they read them again.
  let spaces = '';
  const spacesChanged = () => {
    const now = spacesMark(useOpenWorkspacesStore.getState().entries, useClosingWorkspacesStore.getState().names, useTerminalStore.getState().sessions);
    if (now === spaces) return;
    spaces = now;
    changed('spaces', SPACES_TOLD_MS);
  };
  spaces = spacesMark(useOpenWorkspacesStore.getState().entries, useClosingWorkspacesStore.getState().names, useTerminalStore.getState().sessions);
  useTerminalStore.subscribe((state, prev) => { if (state.sessions !== prev.sessions) spacesChanged(); });
  useOpenWorkspacesStore.subscribe((state, prev) => { if (state.entries !== prev.entries) spacesChanged(); });
  useClosingWorkspacesStore.subscribe((state, prev) => { if (state.names !== prev.names) spacesChanged(); });
}

/** How long a change of the SpaleSpaces here waits for the ones that come with it before it is told. */
const SPACES_TOLD_MS = 120;
