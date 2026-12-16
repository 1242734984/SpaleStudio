import type { SwarmPermissionSnapshot, SwarmPermissionRequest, SwarmPermissionResult } from '../../../shared/swarm-permission-types';

export interface PermissionView { snapshot: SwarmPermissionSnapshot; loaded: boolean; error: string; busy: boolean; show: boolean }
let view: PermissionView = { snapshot: { revision: 0, values: {}, requests: [] }, loaded: false, error: '', busy: false, show: true };
const listeners = new Set<() => void>();
let reading: Promise<void> | undefined;
let revision = 0;
const deciding = new Set<string>();
const notify = () => listeners.forEach(fn => fn());
function set(patch: Partial<PermissionView>) { view = { ...view, ...patch }; notify(); }
export const permissionSubscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const permissionView = () => view;
export function acceptPermissionSnapshot(snapshot: SwarmPermissionSnapshot, preserveError = false) {
  if (!snapshot || !Number.isSafeInteger(snapshot.revision) || !snapshot.values || !Array.isArray(snapshot.requests)) return;
  if (snapshot.revision < view.snapshot.revision) return;
  revision++;
  const newRequest = snapshot.requests.some(r => r.status === 'pending' && !view.snapshot.requests.some(old => old.id === r.id && old.status === 'pending' && old.createdAt === r.createdAt));
  set({ snapshot, loaded: true, ...(preserveError ? {} : { error: '' }), ...(newRequest ? { show: true } : {}) });
}
export async function loadSwarmPermissions(options: { background?: boolean } = {}): Promise<void> {
  if (!window.spalestudio.swarmPermissionsGet) {
    set({ loaded: false, error: 'This Studio version cannot receive agent permission requests. Update Studio to use these controls.' });
    return;
  }
  if (reading) return reading;
  const started = revision;
  reading = (async () => {
    try {
      const snapshot = await window.spalestudio.swarmPermissionsGet!();
      if (!snapshot?.values || !Array.isArray(snapshot.requests)) throw new Error('unavailable');
      if (started === revision) acceptPermissionSnapshot(snapshot, options.background === true);
    } catch {
      set({ error: 'Permissions could not be loaded. Retry before changing a setting.' });
      throw new Error('Swarm permissions are unavailable. Open Settings and retry.');
    } finally { reading = undefined; }
  })();
  return reading;
}
export function permissionValue(key: string): string | undefined {
  const value = view.snapshot.values[key];
  return value === 'inherit' ? undefined : value;
}
export function permissionBool(key: string): boolean | undefined {
  const value = permissionValue(key);
  return value === 'true' ? true : value === 'false' ? false : undefined;
}

export function automaticSwarmDeliveryAllowed(kind: 'mail' | 'task' | 'review'): boolean {
  if (!view.loaded || view.error) return false;
  const mode = permissionValue('swarm.delivery');
  return mode === 'messages-and-tasks' || (mode === 'tasks-only' && kind !== 'mail');
}
export function automaticSwarmProgressAllowed(): boolean {
  return view.loaded && !view.error && permissionBool('swarm.progressNudges') === true;
}

export function hasOperatorPermissionPending(sessionId: string | null | undefined): boolean {
  return !!sessionId && view.snapshot.requests.some(r => r.kind !== 'external' && r.from === sessionId && r.status === 'pending');
}
export function effectiveSwarmMode<T extends { autoApprove: boolean; launchMode?: string; approvalMode?: string }>(config: T): T {
  const mode = permissionValue('cli.mode');
  if (!mode) return config;
  return { ...config, autoApprove: mode === 'skip', launchMode: mode === 'plan' ? 'plan' : 'normal', approvalMode: undefined };
}
export type AgentPermissionMode = 'skip' | 'auto' | 'edits' | 'manual' | 'plan';
export function agentPermissionMode(config: { autoApprove: boolean; launchMode?: string; approvalMode?: string }): AgentPermissionMode {
  if (config.launchMode === 'plan') return 'plan';
  if (config.autoApprove) return 'skip';
  return config.approvalMode === 'auto' || config.approvalMode === 'edits' ? config.approvalMode : 'manual';
}
export function agentPermissionPatch(mode: AgentPermissionMode): { autoApprove: boolean; launchMode: 'normal' | 'plan'; approvalMode: 'edits' | 'auto' | undefined } {
  return { autoApprove: mode === 'skip', launchMode: mode === 'plan' ? 'plan' : 'normal', approvalMode: mode === 'edits' || mode === 'auto' ? mode : undefined };
}
export function waitsForRestart(agent: { autoApprove: boolean; launchMode?: string; approvalMode?: string; startedMode?: AgentPermissionMode; sessionId?: string; status?: string }): boolean {
  return !!agent.sessionId && !!agent.startedMode && agent.status !== 'done' && agent.status !== 'error'
    && agent.startedMode !== agentPermissionMode(effectiveSwarmMode(agent));
}
export function showPermissionRequests(show: boolean) { set({ show }); }
function resultOK(result: SwarmPermissionResult | undefined) {
  if (!result?.ok || !result.snapshot) throw new Error(result?.error || 'The change could not be confirmed. Refresh and try again.');
  acceptPermissionSnapshot(result.snapshot);
  if (result.warning) set({ error: result.warning });
}
export async function setSwarmPermission(key: string, value: string): Promise<void> {
  if (view.busy || !view.loaded) return;
  set({ busy: true, error: '' });
  try { resultOK(await window.spalestudio.swarmPermissionsSet?.(key, value, view.snapshot.revision)); }
  catch (e) { set({ error: e instanceof Error ? e.message : 'The setting could not be saved.' }); }
  finally { set({ busy: false }); }
}
/** `scope`: how far a yes goes. `true` is an outside connection's "remember for this session". */
export async function decideSwarmPermission(request: SwarmPermissionRequest, allow: boolean, scope: boolean | 'once' | 'session' | 'always' = false): Promise<void> {
  if (deciding.has(request.id) || view.busy || !view.snapshot.requests.some(r => r.id === request.id && r.status === 'pending')) return;
  deciding.add(request.id); set({ busy: true, error: '' });
  try {
    resultOK(await window.spalestudio.swarmPermissionsDecide?.(request.id, allow, scope));
    // The same question, asked more than once before it was answered, is answered by the wider yes as well.
    if (allow && request.kind === 'action' && (scope === 'session' || scope === 'always')) {
      const same = view.snapshot.requests.filter(r => r.status === 'pending' && r.kind === 'action' && r.key === request.key
        && (scope === 'always' || (r.from === request.from && r.archive === request.archive)));
      for (const other of same) resultOK(await window.spalestudio.swarmPermissionsDecide?.(other.id, true, 'once'));
    }
  } catch (e) { set({ error: e instanceof Error ? e.message : 'The decision could not be confirmed. Refresh before trying again.' }); }
  finally { deciding.delete(request.id); set({ busy: false }); }
}

export function toolPermissionSummary(tool: string): { title: string; description: string } {
  const key = tool.toLowerCase();
  if (/^(read|glob|grep|list|search)/.test(key)) return { title: 'Read files', description: 'The agent wants to inspect local files using this tool.' };
  if (/^(write|edit|multiedit|apply.?patch)/.test(key)) return { title: 'Change files', description: 'The agent wants to create or modify files using this tool.' };
  if (/^(webfetch|websearch|fetch|browse)/.test(key)) return { title: 'Access the network', description: 'The agent wants to retrieve information from an external service.' };
  if (/^(bash|shell|powershell|terminal|exec)/.test(key)) return { title: 'Run a terminal operation', description: 'This operation can run programs and access files with the CLI\'s current permissions.' };
  return { title: 'Use an agent tool', description: 'This tool may access files or external services with the CLI\'s current permissions.' };
}

export function isPermissionPolicyPrompt(question: string): boolean {
  return /\b(trust|sandbox|bypass|full access|permission mode|skip permissions|allow all)\b/i.test(question);
}
