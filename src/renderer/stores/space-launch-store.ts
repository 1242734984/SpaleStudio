import { create } from 'zustand';
import type { CliPreparationProgress } from '../../shared/types';

export type SpaceTerminalPhase = 'pending' | 'preparing' | 'queued' | 'starting' | 'conversation' | 'history' | 'ready' | 'failed' | 'closed' | 'detached';
export interface SpaceLaunchRow { key: string; name: string; cliId?: string; sessionId?: string; phase: SpaceTerminalPhase; detail?: string; preparation?: CliPreparationProgress;
  /** Its CLI is being updated: a tile shows that in the place the agent will open in. */
  tile?: boolean }
export interface SpaceLaunch { ownerRowKey?: string | null; finishedAt?: number; token: number; workspaceId: string | null; projectId: string | null; name: string; startedAt: number; opening: boolean; rows: SpaceLaunchRow[];
  /** "View terminals" was pressed while terminals were still opening: the loading screen is off, the rows go on. */
  viewed?: boolean;
  /** The other computer its terminals open on, by the id it is saved under. */
  computer?: string }
export function spaceLaunchVisible(launch: SpaceLaunch | null, context: {
  projectId: string | null;
  destination: string | null;
  activeRow: { key: string; kind: string; workspaceId?: string } | null | undefined;
}): boolean {
  if (!launch || launch.viewed || launch.projectId !== context.projectId || context.destination !== null) return false;
  const row = context.activeRow;
  if (!row || row.kind !== 'terminals') return false;
  if (launch.ownerRowKey) return row.key === launch.ownerRowKey;
  return !!launch.workspaceId && row.workspaceId === launch.workspaceId;
}
export const useSpaceLaunchStore = create<{ launch: SpaceLaunch | null }>(() => ({ launch: null }));
let sequence = 0;
const views = new Map<string, { owner: object; phase: SpaceTerminalPhase }>();
const settled = (phase: SpaceTerminalPhase) => ['ready', 'closed', 'detached'].includes(phase);
const step: Partial<Record<SpaceTerminalPhase, number>> = { pending: 0, preparing: 1, queued: 2, history: 2, starting: 3, conversation: 4, ready: 5 };
const backwards = (row: SpaceLaunchRow, patch: Partial<Omit<SpaceLaunchRow, 'key'>>): boolean => {
  const from = step[row.phase], to = patch.phase === undefined ? undefined : step[patch.phase];
  return !!row.sessionId && (patch.sessionId === undefined || patch.sessionId === row.sessionId)
    && from !== undefined && to !== undefined && to < from;
};
function change(token: number, update: (launch: SpaceLaunch) => SpaceLaunch): void {
  useSpaceLaunchStore.setState(state => {
    if (state.launch?.token !== token) return state;
    const launch = update(state.launch);
    if (!launch.opening && (launch.viewed || launch.rows.every(row => settled(row.phase)))) return { launch: null };
    const working = launch.opening || launch.rows.some(row => !settled(row.phase) && row.phase !== 'failed');
    return { launch: { ...launch, finishedAt: working ? undefined : launch.finishedAt ?? Date.now() } };
  });
}
export function beginSpaceLaunch(input: Pick<SpaceLaunch, 'workspaceId' | 'projectId' | 'name' | 'ownerRowKey' | 'computer'> & { rows: Omit<SpaceLaunchRow, 'phase'>[] }): number {
  const token = ++sequence;
  useSpaceLaunchStore.setState({ launch: { ...input, token, startedAt: Date.now(), opening: true, rows: input.rows.map(row => ({ ...row, phase: 'pending' })) } });
  return token;
}
export function updateSpaceLaunchRow(token: number, key: string, patch: Partial<Omit<SpaceLaunchRow, 'key'>>): void {
  change(token, launch => ({ ...launch, rows: launch.rows.map(row => row.key !== key ? row
    : backwards(row, patch) ? { ...row, ...patch, phase: row.phase, detail: row.detail } : { ...row, ...patch }) }));
}
export function updateSpaceCliPreparation(token: number, preparation: CliPreparationProgress, key?: string): void {
  change(token, launch => ({ ...launch, rows: launch.rows.map<SpaceLaunchRow>(row => {
    if (row.sessionId || (row.cliId !== preparation.agent && row.key !== key)) return row;
    if (preparation.state === 'ready') return { ...row, phase: 'pending', preparation: undefined, detail: undefined };
    return { ...row, cliId: row.cliId || preparation.agent, preparation, tile: row.tile || preparation.state === 'updating',
      phase: preparation.state === 'failed' ? 'failed' : 'preparing',
      detail: preparation.state === 'failed' ? preparation.message || 'CLI preparation failed' : undefined };
  }) }));
}
export function bindSpaceTerminal(token: number, key: string, session: { id: string; name?: string; type?: string; cliId?: string; restoringConversation?: boolean }): void {
  takenTiles.set(waitingTileId(token, key), session.id);
  const checking = useSpaceLaunchStore.getState().launch?.token === token
    && useSpaceLaunchStore.getState().launch?.rows.find(row => row.key === key)?.phase === 'history';
  updateSpaceLaunchRow(token, key, { sessionId: session.id, name: session.name || undefined, cliId: session.cliId, detail: undefined, preparation: undefined,
    phase: views.get(session.id)?.phase ?? (checking ? 'history' : session.restoringConversation ? 'conversation' : 'starting') });
}
export function claimSpaceTerminal(sessionId: string, owner: object): void {
  views.set(sessionId, { owner, phase: 'starting' });
}
export function publishSpaceTerminal(sessionId: string, owner: object, phase: SpaceTerminalPhase): void {
  if (views.get(sessionId)?.owner !== owner) return;
  views.set(sessionId, { owner, phase });
  const launch = useSpaceLaunchStore.getState().launch;
  if (!launch) return;
  const row = launch.rows.find(row => row.sessionId === sessionId);
  if (row && row.phase !== 'detached' && row.phase !== phase) updateSpaceLaunchRow(launch.token, row.key, { phase, ...(phase !== 'failed' ? { detail: undefined } : {}) });
}
export function releaseSpaceTerminal(sessionId: string, owner: object): void {
  if (views.get(sessionId)?.owner === owner) views.delete(sessionId);
}
export function finishSpaceLaunch(token: number, workspaceId?: string | null): void {
  change(token, launch => ({ ...launch, opening: false, ...(workspaceId !== undefined ? { workspaceId } : {}),
    rows: launch.rows.map(row => !row.sessionId && row.phase !== 'failed' && row.phase !== 'closed' ? { ...row, phase: 'failed', detail: 'Could not open terminal' } : row) }));
}
/** The loading screen goes away; what is still opening goes on, each agent that waits for an update in its own tile. */
export function viewSpaceTerminals(token: number): void {
  const launch = useSpaceLaunchStore.getState().launch;
  if (launch?.token !== token) return;
  useSpaceLaunchStore.setState({ launch: launch.opening ? { ...launch, viewed: true } : null });
}

// A tile in the grid for an agent that has no terminal yet, because its CLI is being updated. It has an id of its
// own, and the terminal that opens there takes its place.
const WAITING_TILE = 'cli-update:';
const takenTiles = new Map<string, string>();
export const waitingTileId = (token: number, key: string): string => `${WAITING_TILE}${token}:${key}`;
export const isWaitingTile = (id: unknown): id is string => typeof id === 'string' && id.startsWith(WAITING_TILE);
/** The terminal that opened where a waiting tile was. */
export const waitingTileTakenBy = (id: string): string | undefined => takenTiles.get(id);
export function waitingTileRow(launch: SpaceLaunch | null, id: string): SpaceLaunchRow | undefined {
  return launch?.rows.find(row => waitingTileId(launch.token, row.key) === id);
}
/** Changes only when a waiting tile comes, goes or is taken, so the grid is not redrawn with every report. */
export function waitingTilesKey(launch: SpaceLaunch | null): string {
  return launch?.opening ? launch.rows.filter(row => row.tile).map(row => [launch.token, row.key, row.name, row.sessionId ?? ''].join('\u0000')).join('\u0001') : '';
}
/** The grid's tiles with the waiting ones among them, in the order the Space opens them. */
export function withWaitingTiles<T extends { sessionId: string }>(items: T[], launch: SpaceLaunch | null, waiting: (row: SpaceLaunchRow, id: string) => T): T[] {
  if (!launch?.opening || !launch.rows.some(row => row.tile)) return items;
  const present = new Set(items.map(item => item.sessionId));
  const order = launch.rows.map(row => row.sessionId && present.has(row.sessionId) ? row.sessionId : row.tile ? waitingTileId(launch.token, row.key) : '');
  const added = launch.rows.flatMap((row, index) => isWaitingTile(order[index]) ? [waiting(row, order[index])] : []);
  return inOrderOf([...items, ...added], order, item => item.sessionId);
}
/** The items named in `order` in that order, in the places those items have now; the others stay where they are. */
export function inOrderOf<T>(items: T[], order: readonly (string | null)[], idOf: (item: T) => string): T[] {
  const rank = new Map(order.flatMap((id, index) => id ? [[id, index] as const] : []));
  const sorted = items.filter(item => rank.has(idOf(item))).sort((a, b) => rank.get(idOf(a))! - rank.get(idOf(b))!);
  let next = 0;
  return items.map(item => rank.has(idOf(item)) ? sorted[next++] : item);
}
export function dismissSpaceLaunch(token: number): void {
  if (useSpaceLaunchStore.getState().launch?.token === token) useSpaceLaunchStore.setState({ launch: null });
}
