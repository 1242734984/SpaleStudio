import { confirmRightPanelClose, consumeRightPanelCloseApproval } from '../lib/right-panel-owners';
import { retireEmulatorDockTabs } from '../lib/android/emulator-location';
import { isChatDockTab, withoutChatDockTabs } from '../lib/chat-dock-layout';
import { create } from 'zustand';
import { useDestinationStore } from './destination-store';
import {
  Model,
  Actions,
  DockLocation,
  IJsonModel,
  IJsonRowNode,
  IJsonTabNode,
  IJsonTabSetNode,
  TabSetNode,
  TabNode,
} from 'flexlayout-react';
import { pendingScrollback, terminalSerializeAddons, useTerminalStore } from './terminal-store';
import { gridShape } from './grid-shape';
import { openEmulatorPanel, useRightPanelStore } from '../components/right-panel/right-panel-store';
import { requestExplorerFocus } from '../components/files/explorer-focus';


export type DockPanelType = 'terminal' | 'agent' | 'editor' | 'explorer' | 'problems' | 'playlist' | 'queue' | 'git-panel' | 'git-diff' | 'git-history' | 'git-branches' | 'source-control' | 'notes-browser' | 'note-editor' | 'journal' | 'study-timer' | 'android-preview' | 'android-toolchain' | 'spale-board' | 'spale-memory' | 'spale-skills' | 'spale-swarm' | 'spale-browser' | 'spale-dashboard' | 'spale-plugins' | 'chat-deck' | (string & {});

export interface DockTab {
  id: string;
  type: DockPanelType;
  name: string;
  sessionId?: string;
  filePath?: string;
  isDirty?: boolean;
}

type DockLayoutChild = IJsonRowNode | IJsonTabSetNode;

function isTabsetNode(node: DockLayoutChild): node is IJsonTabSetNode {
  return node.type === 'tabset';
}

function asRowNode(node: DockLayoutChild): IJsonRowNode {
  return node as IJsonRowNode;
}

export type TerminalGridItem = {
  sessionId: string;
  name: string;
  isAgent?: boolean;
  avatar?: string;
  displayName?: string;
};


export type PanelPlacement =
  | { mode: 'cell'; index: number }
  | { mode: 'split'; hostSessionId: string; side: 'left' | 'right' };

const NON_GRID_COMPONENTS = new Set(['terminal', 'agent', 'explorer']);

const EDITOR_BLOCK_KEY = 'editors';

export interface GridPanelBlock {
  key: string;
  tabs: IJsonTabNode[];
  placement: PanelPlacement;
  selectedIndex?: number;
}

function isTerminalTabNode(tab: TabNode): boolean {
  const config = (tab.getConfig() ?? {}) as { sessionId?: string };
  const component = tab.getComponent();
  return !!config.sessionId && (component === 'terminal' || component === 'agent');
}

function gridBlockKey(tab: TabNode): string | null {
  const component = tab.getComponent() ?? '';
  if (!component || NON_GRID_COMPONENTS.has(component)) return null;
  if (isTerminalTabNode(tab)) return null;
  return component === 'editor' ? EDITOR_BLOCK_KEY : tab.getId();
}

function readPlacement(value: unknown): PanelPlacement | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as { mode?: unknown; index?: unknown; hostSessionId?: unknown; side?: unknown };
  if (p.mode === 'cell' && typeof p.index === 'number') {
    return { mode: 'cell', index: p.index };
  }
  if (p.mode === 'split' && typeof p.hostSessionId === 'string' && (p.side === 'left' || p.side === 'right')) {
    return { mode: 'split', hostSessionId: p.hostSessionId, side: p.side };
  }
  return null;
}

function collectGridPanelBlocks(
  model: Model,
  remembered: Map<string, PanelPlacement>,
): GridPanelBlock[] {
  const blocks = new Map<string, GridPanelBlock>();

  model.visitNodes((node) => {
    if (node.getType() !== 'tab') return;
    const tab = node as TabNode;
    const key = gridBlockKey(tab);
    if (!key) return;

    const json = tab.toJson();
    const existing = blocks.get(key);
    if (existing) {
      if (tab.isSelected()) existing.selectedIndex = existing.tabs.length;
      existing.tabs.push(json);
      return;
    }

    const placement =
      remembered.get(key) ??
      readPlacement((tab.getConfig() ?? {}).placement) ??
      { mode: 'cell' as const, index: Number.MAX_SAFE_INTEGER };

    blocks.set(key, { key, tabs: [json], placement, selectedIndex: 0 });
  });

  return Array.from(blocks.values());
}

export function retireExplorerDockTabs(model: Model): string[] {
  const ids: string[] = [];
  model.visitNodes((node) => {
    if (node.getType() !== 'tab') return;
    const tab = node as TabNode;
    if (tab.getId() === 'dock_explorer' || tab.getComponent() === 'explorer') ids.push(tab.getId());
  });
  for (const id of ids) {
    const parent = model.getNodeById(id)?.getParent();
    if (parent?.getType() === 'tabset' && (parent as TabSetNode).getChildren().length === 1) {
      model.doAction(Actions.updateNodeAttributes(parent.getId(), { enableDeleteWhenEmpty: true }));
    }
    model.doAction(Actions.deleteTab(id));
  }
  if (ids.length > 0) ensureTabset(model);
  return ids;
}

const LEGACY_AVATAR_PREFIX =
  /^\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*\s+/u;

function stripLegacyAvatar(name: string): string {
  return name.replace(LEGACY_AVATAR_PREFIX, '');
}

function stripLegacyAvatarsFromJson<T>(node: T): T {
  if (Array.isArray(node)) return node.map(stripLegacyAvatarsFromJson) as unknown as T;
  if (!node || typeof node !== 'object') return node;

  const record = node as Record<string, unknown>;
  const next: Record<string, unknown> = { ...record };

  if (record.type === 'tab' && typeof record.name === 'string') {
    next.name = stripLegacyAvatar(record.name);
  }
  for (const key of ['children', 'layout', 'borders'] as const) {
    if (record[key] !== undefined) next[key] = stripLegacyAvatarsFromJson(record[key]);
  }
  return next as T;
}

export function retireWelcomeDockTabs(model: Model): string[] {
  const ids: string[] = [];
  model.visitNodes((node) => {
    if (node.getType() !== 'tab') return;
    const tab = node as TabNode;
    if (tab.getId() === 'dock_welcome' || tab.getComponent() === 'welcome') ids.push(tab.getId());
  });
  for (const id of ids) {
    const parent = model.getNodeById(id)?.getParent();
    if (parent && parent.getType() === 'tabset' && (parent as TabSetNode).getChildren().length === 1) {
      try { model.doAction(Actions.updateNodeAttributes(parent.getId(), { enableDeleteWhenEmpty: false })); } catch { }
    }
    try { model.doAction(Actions.deleteTab(id)); } catch { }
  }
  return ids;
}

function collectTerminalGridItems(model: Model): TerminalGridItem[] {
  const items: TerminalGridItem[] = [];
  const seen = new Set<string>();

  model.visitNodes((node) => {
    if (node.getType() !== 'tab') return;
    const tab = node as TabNode;
    const config = (tab.getConfig() ?? {}) as { sessionId?: string };
    if (!config.sessionId || seen.has(config.sessionId)) return;

    const tabId = tab.getId();
    const component = tab.getComponent();
    if (
      !tabId.startsWith('dock_terminal_') &&
      !tabId.startsWith('dock_agent_') &&
      component !== 'agent' &&
      component !== 'terminal'
    ) {
      return;
    }

    seen.add(config.sessionId);
    const tabName = stripLegacyAvatar(tab.getName());
    items.push({
      sessionId: config.sessionId,
      name: tabName,
      displayName: tabName,
      isAgent: tabId.startsWith('dock_agent_') || component === 'agent',
    });
  });

  return items;
}

function captureTerminalScrollback(items: TerminalGridItem[], surviving: Set<string> = new Set()): void {
  for (const item of items) {
    if (surviving.has(item.sessionId)) continue;
    try {
      const serialized = terminalSerializeAddons.get(item.sessionId)?.serialize();
      if (serialized) pendingScrollback.set(item.sessionId, serialized);
    } catch {
    }
  }
}

const terminalTabSession = (node: TabNode): string | undefined => {
  const component = node.getComponent();
  const sessionId = node.getConfig()?.sessionId;
  return (component === 'terminal' || component === 'agent') && typeof sessionId === 'string' ? sessionId : undefined;
};
function carryRenderedTabs(from: Model, to: Model): void {
  const rendered = new Map<string, TabNode>();
  from.visitNodes((node) => {
    if (node instanceof TabNode && node.isRendered() && terminalTabSession(node)) rendered.set(node.getId(), node);
  });
  if (rendered.size === 0) return;
  to.visitNodes((node) => {
    const before = node instanceof TabNode ? rendered.get(node.getId()) : undefined;
    if (!before || !(node instanceof TabNode) || terminalTabSession(node) !== terminalTabSession(before)) return;
    node.setRendered(true);
    const parent = node.getParent(), was = before.getParent();
    if (parent instanceof TabSetNode && was instanceof TabSetNode
      && parent.getContentRect().width <= 0 && was.getContentRect().width > 0) {
      parent.setContentRect(was.getContentRect().clone());
    }
  });
}

function survivingTerminalSessions(model: Model, next: IJsonModel): Set<string> {
  const ids = new Set<string>();
  type JsonNode = { type?: string; id?: string; children?: unknown[] } | undefined;
  const walk = (node: JsonNode) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'tab' && typeof node.id === 'string') ids.add(node.id);
    for (const child of node.children ?? []) walk(child as JsonNode);
  };
  walk(next.layout as JsonNode);
  for (const border of next.borders ?? []) walk(border as JsonNode);
  const surviving = new Set<string>();
  model.visitNodes((node) => {
    if (!(node instanceof TabNode) || !node.isRendered() || !ids.has(node.getId())) return;
    const sessionId = terminalTabSession(node);
    if (sessionId) surviving.add(sessionId);
  });
  return surviving;
}

function amongChatTabs(sessionId: string): boolean {
  return useTerminalStore.getState().sessions.some((session) => session.id === sessionId && session.chatDeck !== undefined);
}

function currentTerminalItems(): TerminalGridItem[] {
  return useTerminalStore
    .getState()
    .sessions.filter((session) => !session.background && session.chatDeck === undefined)
    .map((session) => ({
      sessionId: session.id,
      name: session.name,
      isAgent: session.type === 'agent',
      avatar: session.agentAvatar,
    }));
}

function normalizeTerminalGridItems(items: TerminalGridItem[]): TerminalGridItem[] {
  const deduped = new Map<string, TerminalGridItem>();
  for (const item of items) {
    if (!item.sessionId) continue;
    deduped.set(item.sessionId, item);
  }
  return Array.from(deduped.values());
}

type GridSlot =
  | { kind: 'terminal'; item: TerminalGridItem }
  | { kind: 'panel'; block: GridPanelBlock }
  | { kind: 'split'; item: TerminalGridItem; block: GridPanelBlock; side: 'left' | 'right' };

export function buildGridSlots(items: TerminalGridItem[], blocks: GridPanelBlock[]): GridSlot[] {
  const slots: GridSlot[] = items.map((item) => ({ kind: 'terminal', item }));
  const ownBlocks: { block: GridPanelBlock; index: number }[] = [];

  for (const block of blocks) {
    if (block.placement.mode === 'split') {
      const hostId = block.placement.hostSessionId;
      const at = slots.findIndex((slot) => slot.kind === 'terminal' && slot.item.sessionId === hostId);
      if (at !== -1) {
        const host = slots[at] as { kind: 'terminal'; item: TerminalGridItem };
        slots[at] = { kind: 'split', item: host.item, block, side: block.placement.side };
        continue;
      }
      ownBlocks.push({ block, index: Number.MAX_SAFE_INTEGER });
      continue;
    }
    ownBlocks.push({ block, index: block.placement.index });
  }

  ownBlocks.sort((a, b) => a.index - b.index);
  for (const { block, index } of ownBlocks) {
    const at = Math.max(0, Math.min(index, slots.length));
    slots.splice(at, 0, { kind: 'panel', block });
  }

  return slots;
}

export { gridShape };

function buildGridChildren(
  slots: GridSlot[],
  activeSessionId?: string | null,
  totalWeight = 100,
  colsOverride?: number | null,
): DockLayoutChild[] {
  if (slots.length === 0) return [];

  const { rows, cols } = gridShape(slots.length, colsOverride);
  const grid: GridSlot[][] = Array.from({ length: rows }, () => []);
  slots.forEach((slot, index) => {
    grid[Math.min(rows - 1, Math.floor(index / cols))].push(slot);
  });

  const terminalIds = slots.flatMap((slot) => (slot.kind === 'panel' ? [] : [slot.item.sessionId]));
  const resolvedActiveId = activeSessionId && terminalIds.includes(activeSessionId)
    ? activeSessionId
    : terminalIds[0];
  const rowWeight = Math.max(20, totalWeight / rows);

  const mkTab = (item: TerminalGridItem): IJsonTabNode => ({
    type: 'tab',
    id: `dock_${item.isAgent ? 'agent' : 'terminal'}_${item.sessionId}`,
    name: stripLegacyAvatar(item.displayName ?? item.name),
    component: 'terminal',
    config: { sessionId: item.sessionId },
    enableClose: true,
  });

  const mkTerminalTabset = (item: TerminalGridItem, weight = 100): IJsonTabSetNode => ({
    type: 'tabset',
    id: `tabset_terminal_${item.sessionId}`,
    weight,
    active: item.sessionId === resolvedActiveId,
    enableTabStrip: false,
    children: [mkTab(item)],
  });

  const mkPanelTabset = (block: GridPanelBlock, weight = 100): IJsonTabSetNode => ({
    type: 'tabset',
    id: `tabset_panel_${block.key}`,
    weight,
    selected: Math.max(0, block.selectedIndex ?? 0),
    enableTabStrip: false,
    children: block.tabs.map((tab) => ({
      ...tab,
      config: { ...(tab.config ?? {}), placement: block.placement },
    })),
  });

  const mkTabset = (slot: GridSlot, weight = 100): IJsonTabSetNode =>
    slot.kind === 'panel' ? mkPanelTabset(slot.block, weight) : mkTerminalTabset(slot.item, weight);

  const rowCells = (row: GridSlot[]): DockLayoutChild[] =>
    row.flatMap((slot) => {
      if (slot.kind !== 'split') return [mkTabset(slot, 100)];
      const terminal = mkTerminalTabset(slot.item, 50);
      const panel = mkPanelTabset(slot.block, 50);
      return slot.side === 'left' ? [panel, terminal] : [terminal, panel];
    });

  return grid
    .filter((row) => row.length > 0)
    .map((row, rowIndex) => {
      const cells = rowCells(row);
      if (cells.length === 1) return { ...cells[0], weight: rowWeight };
      return {
        type: 'row',
        id: `terminal_grid_row_${rowIndex}`,
        weight: rowWeight,
        children: cells,
      };
    });
}


export type TerminalDropZone = 'top' | 'bottom' | 'left' | 'right' | 'center';

const DROP_LOCATION: Record<Exclude<TerminalDropZone, 'center'>, DockLocation> = {
  top: DockLocation.TOP,
  bottom: DockLocation.BOTTOM,
  left: DockLocation.LEFT,
  right: DockLocation.RIGHT,
};

function isPristineGridNode(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  const n = node as { type?: string; id?: unknown; children?: any[] };
  if (n.type === 'tabset') {
    const id = String(n.id ?? '');
    if (id.startsWith('tabset_panel_')) return (n.children?.length ?? 0) > 0;
    const tab = n.children?.[0];
    return (
      id.startsWith('tabset_terminal_') &&
      n.children?.length === 1 &&
      tab?.component === 'terminal' &&
      typeof tab?.config?.sessionId === 'string'
    );
  }
  if (n.type === 'row') {
    const id = String(n.id ?? '');
    const GENERATED_ROWS = [
      'terminal_grid_row_', 'terminal_grid_col_', 'terminal_grid_split_',
    ];
    if (
      id !== 'root-row' &&
      id !== 'terminal_grid_shell' &&
      id !== 'terminal_grid_body' &&
      !GENERATED_ROWS.some((prefix) => id.startsWith(prefix))
    ) {
      return false;
    }
    return Array.isArray(n.children) && n.children.length > 0 && n.children.every(isPristineGridNode);
  }
  return false;
}

function findCellSlot(
  node: IJsonRowNode,
  sessionId: string,
): { siblings: DockLayoutChild[]; index: number } | null {
  const children = node.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === 'tabset') {
      const tab = (child as IJsonTabSetNode).children?.[0];
      const cfg = tab?.config as { sessionId?: string } | undefined;
      if (cfg?.sessionId === sessionId) {
        return { siblings: children, index: i };
      }
    } else if (child.type === 'row') {
      const found = findCellSlot(child as IJsonRowNode, sessionId);
      if (found) return found;
    }
  }
  return null;
}

function findTerminalNodeIds(model: Model, sessionId: string): { tabId: string; tabsetId: string } | null {
  let result: { tabId: string; tabsetId: string } | null = null;
  model.visitNodes((n) => {
    if (result || n.getType() !== 'tab') return;
    const tab = n as TabNode;
    const cfg = (tab.getConfig() ?? {}) as { sessionId?: string };
    if (cfg.sessionId === sessionId) {
      const parent = tab.getParent();
      result = { tabId: tab.getId(), tabsetId: parent ? parent.getId() : tab.getId() };
    }
  });
  return result;
}

function findLastTerminalCell(model: Model): { tabsetId: string; sessionId: string } | null {
  let last: { tabsetId: string; sessionId: string } | null = null;
  model.visitNodes((n) => {
    if (n.getType() !== 'tab') return;
    const tab = n as TabNode;
    const cfg = (tab.getConfig() ?? {}) as { sessionId?: string };
    const parent = tab.getParent();
    if (cfg.sessionId && parent && parent.getType() === 'tabset') {
      last = { tabsetId: parent.getId(), sessionId: cfg.sessionId };
    }
  });
  return last;
}

function findLastTerminalTabsetId(model: Model): string | null {
  return findLastTerminalCell(model)?.tabsetId ?? null;
}


export function createDefaultLayout(): IJsonModel {
  return {
    global: {
      tabEnableClose: true,
      tabEnableRename: false,
      tabEnableDrag: true,
      tabSetEnableDrag: true,
      tabSetEnableDrop: true,
      tabSetEnableClose: false,
      tabSetEnableMaximize: true,
      tabSetEnableTabStrip: false,
      splitterSize: 8,
      splitterExtra: 10,
      // @ts-expect-error rc-dock supports this at runtime; type def is stale.
      tabSetTabStripHeight: 32,
      tabSetHeaderHeight: 0,
      borderBarSize: 0,
      borderEnableDrop: false,
      tabSetMinWidth: 100,
      tabSetMinHeight: 100,
      rootOrientationVertical: true,
    },
    borders: [],
    layout: {
      type: 'row',
      id: 'root-row',
      weight: 100,
      children: [{
        type: 'tabset',
        id: 'tabset-main',
        weight: 100,
        children: [],
        active: true,
        enableDeleteWhenEmpty: false,
      }],
    },
  };
}


function findFirstTabset(model: Model): TabSetNode | null {
  let found: TabSetNode | null = null;
  model.visitNodes((node) => {
    if (!found && node.getType() === 'tabset') {
      found = node as TabSetNode;
    }
  });
  return found;
}

function editorTabIdFor(filePath: string): string {
  return `dock_editor_${filePath.replace(/[^a-zA-Z0-9]/g, '_')}`;
}

function resolveEditorDrop(model: Model, filePath: string, clientX: number, clientY: number) {
  if (typeof document === 'undefined') return null;
  const layoutEl = document.querySelector('.flexlayout__layout');
  if (!layoutEl) return null;
  const tabId = editorTabIdFor(filePath);
  const node = model.getNodeById(tabId) as TabNode | undefined;
  if (!node) return null;
  const origin = layoutEl.getBoundingClientRect();
  const info = model.findDropTargetNode(
    Model.MAIN_WINDOW_ID,
    node,
    clientX - origin.left,
    clientY - origin.top,
  );
  if (!info) return null;
  return { model, tabId, info, origin };
}

function resolveExternalDrop(model: Model, clientX: number, clientY: number) {
  if (typeof document === 'undefined') return null;
  let hit: { el: Element; rect: DOMRect } | null = null;
  for (const el of Array.from(document.querySelectorAll('.flexlayout__tabset'))) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (clientX < rect.left || clientX > rect.right) continue;
    if (clientY < rect.top || clientY > rect.bottom) continue;
    if (!hit || rect.width * rect.height < hit.rect.width * hit.rect.height) hit = { el, rect };
  }
  if (!hit) return null;

  const path = hit.el.getAttribute('data-layout-path');
  let tabset: TabSetNode | null = null;
  model.visitNodes((node) => {
    if (tabset || node.getType() !== 'tabset') return;
    if (node.getPath() === path) tabset = node as TabSetNode;
  });
  if (!tabset) return null;

  const r = hit.rect;
  const fx = (clientX - r.left) / r.width;
  const fy = (clientY - r.top) / r.height;
  const edge = Math.min(fx, 1 - fx, fy, 1 - fy);

  let location = DockLocation.CENTER;
  let rect = { left: r.left, top: r.top, width: r.width, height: r.height };
  if (edge < 0.25) {
    if (edge === fx) {
      location = DockLocation.LEFT;
      rect = { left: r.left, top: r.top, width: r.width / 2, height: r.height };
    } else if (edge === 1 - fx) {
      location = DockLocation.RIGHT;
      rect = { left: r.left + r.width / 2, top: r.top, width: r.width / 2, height: r.height };
    } else if (edge === fy) {
      location = DockLocation.TOP;
      rect = { left: r.left, top: r.top, width: r.width, height: r.height / 2 };
    } else {
      location = DockLocation.BOTTOM;
      rect = { left: r.left, top: r.top + r.height / 2, width: r.width, height: r.height / 2 };
    }
  }
  return { tabset: tabset as TabSetNode, location, rect };
}

function findTabsetWithComponent(model: Model, component: string): TabSetNode | null {
  let found: TabSetNode | null = null;
  model.visitNodes((node) => {
    if (!found && node.getType() === 'tabset') {
      const tabset = node as TabSetNode;
      const children = tabset.getChildren();
      for (const child of children) {
        if (child.getType() === 'tab') {
          const tab = child as TabNode;
          if (tab.getComponent() === component) {
            found = tabset;
            break;
          }
        }
      }
    }
  });
  return found;
}

function findActiveTabset(model: Model): TabSetNode | null {
  let found: TabSetNode | null = null;
  model.visitNodes((node) => {
    if (node.getType() === 'tabset') {
      const tabset = node as TabSetNode;
      if (tabset.isActive()) {
        found = tabset;
      }
    }
  });
  return found;
}

function ensureTabset(model: Model): string {
  const existing = findFirstTabset(model);
  if (existing) return existing.getId();

  const rootId = model.getRoot().getId();
  model.doAction(Actions.addNode(
    { type: 'tabset', id: `tabset_${Date.now()}`, children: [] },
    rootId,
    DockLocation.CENTER,
    -1,
    false
  ));

  const created = findFirstTabset(model);
  return created ? created.getId() : rootId;
}


interface DockStore {
  model: Model;
  openTabs: Map<string, DockTab>;
  panelPlacements: Map<string, PanelPlacement>;
  _version: number;

  resetModel: () => void;
  getModel: () => Model;

  addTerminalTab: (sessionId: string, name: string, isAgent?: boolean, avatar?: string) => void;
  arrangeTerminalGrid: (items: TerminalGridItem[], activeSessionId?: string | null) => void;

  gridColumns: number | null;
  setGridColumns: (cols: number | null) => void;

  isAutoGrid: () => boolean;
  hasTerminalCells: () => boolean;
  addTerminalToGrid: (item: TerminalGridItem, activeSessionId?: string | null) => void;
  removeTerminalCell: (sessionId: string) => void;
  /** Puts a terminal in the cell of another tile, at its place and size. */
  replaceTerminalCell: (sessionId: string, item: TerminalGridItem) => void;
  swapTerminalCells: (aSessionId: string, bSessionId: string) => void;
  moveTerminalCell: (draggedSessionId: string, targetSessionId: string, zone: Exclude<TerminalDropZone, 'center'>, span: boolean) => void;
  dropTerminal: (draggedSessionId: string, targetSessionId: string, zone: TerminalDropZone, span?: boolean) => void;
  panelBlockKey: (tabId: string) => string;
  getPanelPlacement: (tabId: string) => PanelPlacement | undefined;
  canMovePanelBlock: (tabId: string) => boolean;
  movePanelBlock: (tabId: string, direction: -1 | 1) => void;
  togglePanelSplit: (tabId: string) => void;

  addEditorTab: (filePath: string, fileName: string, isDirty?: boolean, placement?: unknown) => void;
  editorDropTarget: (filePath: string, clientX: number, clientY: number)
    => { left: number; top: number; width: number; height: number } | null;
  dropEditorAt: (filePath: string, clientX: number, clientY: number) => boolean;
  editorGroup: (filePath: string | null | undefined) => { paths: string[]; selected: boolean };
  moveEditorTab: (filePath: string, toIndex: number) => void;
  editorGroupRect: (filePath: string)
    => { left: number; top: number; width: number; height: number } | null;
  joinEditorGroup: (filePath: string, hostPath: string, index: number) => boolean;
  externalDropTarget: (clientX: number, clientY: number)
    => { left: number; top: number; width: number; height: number } | null;
  dropExternalEditor: (filePath: string, fileName: string, clientX: number, clientY: number) => boolean;
  addExplorerTab: () => void;
  removeTab: (tabId: string) => void;
  takePanelForWorkspaceMove: (tabId: string) => IJsonTabNode | null;
  activateTab: (tabId: string) => void;
  updateTabName: (tabId: string, name: string) => void;
  updateTabDirty: (tabId: string, isDirty: boolean) => void;

  isExplorerOpen: () => boolean;
  toggleExplorer: () => void;
  setExplorerOpenAuto: (open: boolean) => void;
  setExplorerOpen: (open: boolean) => void;

  addProblemsTab: () => void;
  isProblemsOpen: () => boolean;
  toggleProblems: () => void;

  togglePlaylist: () => void;
  toggleQueue: () => void;
  addDockTab: (id: string, name: string, component: string, config?: any) => void;

  toggleSourceControl: () => void;
  toggleGitPanel: () => void;
  toggleGitDiff: () => void;
  toggleGitHistory: () => void;
  toggleGitBranches: () => void;

  toggleExtensionPanel: (tabId: string, title: string, component: string) => void;

  toggleAndroidPreview: () => void;
  retireLegacyAndroidPreview: () => void;
  toggleAndroidToolchain: () => void;

  toggleNotesBrowser: () => void;
  openNoteEditor: (noteId: number, title: string) => void;
  toggleJournal: () => void;
  toggleStudyTimer: () => void;
  toggleBoard: () => void;
  toggleMemory: () => void;
  toggleSkills: () => void;
  toggleSwarm: () => void;
  toggleDashboard: () => void;
  togglePlugins: () => void;
  toggleBrowser: () => void;

  hasActivePanels: () => boolean;

  toJson: () => IJsonModel;
  fromJson: (json: IJsonModel) => void;

  bump: () => void;
}

export const useDockStore = create<DockStore>((set, get) => {
  const defaultModel = Model.fromJson(createDefaultLayout());

  const placeGridPanel = (tabJson: IJsonTabNode, blockKey: string, record: DockTab): boolean => {
    const { model } = get();
    let placement: PanelPlacement =
      readPlacement((tabJson.config ?? {}).placement) ??
      get().panelPlacements.get(blockKey) ??
      { mode: 'cell' as const, index: Number.MAX_SAFE_INTEGER };

    const handArranged = get().hasTerminalCells() && !get().isAutoGrid();
    const host = handArranged ? findLastTerminalCell(model) : null;
    if (host) {
      placement = { mode: 'split', hostSessionId: host.sessionId, side: 'right' };
    }

    const placements = new Map(get().panelPlacements);
    placements.set(blockKey, placement);
    set({ panelPlacements: placements });
    tabJson.config = { ...(tabJson.config ?? {}), placement };

    if (handArranged) {
      try {
        model.doAction(Actions.addNode(
          tabJson,
          host?.tabsetId ?? ensureTabset(model),
          DockLocation.RIGHT,
          -1,
          true,
        ));
      } catch {
        return false;
      }
      const openTabs = new Map(get().openTabs);
      openTabs.set(record.id, record);
      set({ openTabs, _version: get()._version + 1 });
      return true;
    }

    try {
      model.doAction(Actions.addNode(tabJson, ensureTabset(model), DockLocation.CENTER, -1, false));
    } catch {
      return false;
    }
    get().arrangeTerminalGrid(currentTerminalItems(), useTerminalStore.getState().activeId);
    return true;
  };

  return {
    model: defaultModel,
    openTabs: new Map(),
    panelPlacements: new Map(),
    gridColumns: null,
    _version: 0,

    bump: () => set((s) => ({ _version: s._version + 1 })),

    setGridColumns: (cols) => {
      set({ gridColumns: cols && cols > 0 ? Math.floor(cols) : null });
      get().arrangeTerminalGrid(
        currentTerminalItems(),
        useTerminalStore.getState().activeId,
      );
    },

    resetModel: () => {
      const model = Model.fromJson(createDefaultLayout());
      set({
        model,
        openTabs: new Map(),
        panelPlacements: new Map(),
        gridColumns: null,
        _version: get()._version + 1,
      });
    },

    getModel: () => get().model,

    addTerminalTab: (sessionId, name, isAgent = false, avatar) => {
      const existing = collectTerminalGridItems(get().model);
      const hasExisting = existing.some((item) => item.sessionId === sessionId);
      const nextItems = hasExisting
        ? existing.map((item) => (
            item.sessionId === sessionId
              ? { ...item, name, isAgent, avatar, displayName: undefined }
              : item
          ))
        : [...existing, { sessionId, name, isAgent, avatar }];
      get().arrangeTerminalGrid(
        nextItems,
        sessionId,
      );
    },

    arrangeTerminalGrid: (items, activeSessionId) => {
      const normalizedItems = normalizeTerminalGridItems(items || []).filter((item) => !amongChatTabs(item.sessionId));
      const currentJson = get().model.toJson() as IJsonModel;
      const blocks = collectGridPanelBlocks(get().model, get().panelPlacements);

      const slots = buildGridSlots(normalizedItems, blocks);

      const resolved = new Map(get().panelPlacements);
      slots.forEach((slot, index) => {
        if (slot.kind === 'panel') {
          slot.block.placement = { mode: 'cell', index };
        } else if (slot.kind === 'split') {
          slot.block.placement = { mode: 'split', hostSessionId: slot.item.sessionId, side: slot.side };
        } else {
          return;
        }
        resolved.set(slot.block.key, slot.block.placement);
      });

      const nextChildren = buildGridChildren(slots, activeSessionId, 100, get().gridColumns);

      set({ panelPlacements: resolved });

      if (nextChildren.length === 0) {
        get().fromJson({
          ...currentJson,
          global: createDefaultLayout().global,
          borders: currentJson.borders || [],
          layout: {
            type: 'row',
            id: 'root-row',
            weight: 100,
            children: [{
              type: 'tabset',
              id: 'tabset-main',
              weight: 100,
              active: true,
              children: [],
              enableDeleteWhenEmpty: false,
            }],
          },
        });
        return;
      }

      const next: IJsonModel = {
        ...currentJson,
        global: createDefaultLayout().global,
        borders: currentJson.borders || [],
        layout: { type: 'row', id: 'root-row', weight: 100, children: nextChildren },
      };
      captureTerminalScrollback(normalizedItems, survivingTerminalSessions(get().model, next));
      get().fromJson(next);
    },


    panelBlockKey: (tabId) => (tabId.startsWith('dock_editor_') ? EDITOR_BLOCK_KEY : tabId),

    getPanelPlacement: (tabId) => get().panelPlacements.get(get().panelBlockKey(tabId)),

    canMovePanelBlock: (tabId) => !!get().getPanelPlacement(tabId),

    movePanelBlock: (tabId, direction) => {
      const key = get().panelBlockKey(tabId);
      const placement = get().panelPlacements.get(key);
      if (!placement) return;

      const items = normalizeTerminalGridItems(currentTerminalItems());
      const blocks = collectGridPanelBlocks(get().model, get().panelPlacements);
      const slots = buildGridSlots(items, blocks);
      const at = slots.findIndex((slot) => slot.kind !== 'terminal' && slot.block.key === key);
      if (at === -1) return;

      const slot = slots[at];
      let next: PanelPlacement | null = null;

      if (slot.kind === 'split') {
        const leaving = (direction === -1 && slot.side === 'left') || (direction === 1 && slot.side === 'right');
        if (!leaving) {
          next = {
            mode: 'split',
            hostSessionId: slot.item.sessionId,
            side: direction === -1 ? 'left' : 'right',
          };
        } else {
          const neighbour = slots[at + direction];
          next = neighbour && neighbour.kind !== 'panel'
            ? { mode: 'split', hostSessionId: neighbour.item.sessionId, side: direction === -1 ? 'right' : 'left' }
            : { mode: 'cell', index: Math.max(0, Math.min(slots.length - 1, at + direction)) };
        }
      } else {
        const target = at + direction;
        if (target < 0 || target >= slots.length) return;
        next = { mode: 'cell', index: target };
      }

      if (!next) return;
      const placements = new Map(get().panelPlacements);
      placements.set(key, next);
      set({ panelPlacements: placements });
      get().arrangeTerminalGrid(items, useTerminalStore.getState().activeId);
    },

    togglePanelSplit: (tabId) => {
      const key = get().panelBlockKey(tabId);
      const placement = get().panelPlacements.get(key);
      if (!placement) return;

      const items = normalizeTerminalGridItems(currentTerminalItems());
      const blocks = collectGridPanelBlocks(get().model, get().panelPlacements);
      const slots = buildGridSlots(items, blocks);
      const at = slots.findIndex((slot) => slot.kind !== 'terminal' && slot.block.key === key);
      if (at === -1) return;

      let next: PanelPlacement;
      if (placement.mode === 'split') {
        next = { mode: 'cell', index: Math.min(slots.length, at + 1) };
      } else {
        const left = slots[at - 1];
        const right = slots[at + 1];
        if (left && left.kind === 'terminal') {
          next = { mode: 'split', hostSessionId: left.item.sessionId, side: 'right' };
        } else if (right && right.kind === 'terminal') {
          next = { mode: 'split', hostSessionId: right.item.sessionId, side: 'left' };
        } else {
          const anyTerminal = slots.find((s) => s.kind === 'terminal');
          if (!anyTerminal || anyTerminal.kind !== 'terminal') return;
          next = { mode: 'split', hostSessionId: anyTerminal.item.sessionId, side: 'right' };
        }
      }

      const placements = new Map(get().panelPlacements);
      placements.set(key, next);
      set({ panelPlacements: placements });
      get().arrangeTerminalGrid(items, useTerminalStore.getState().activeId);
    },


    isAutoGrid: () => {
      const layout = (get().model.toJson() as IJsonModel).layout;
      return isPristineGridNode(layout as DockLayoutChild | undefined);
    },

    hasTerminalCells: () => {
      let found = false;
      get().model.visitNodes((n) => {
        if (found || n.getType() !== 'tab') return;
        const tab = n as TabNode;
        const cfg = (tab.getConfig() ?? {}) as { sessionId?: string };
        const comp = tab.getComponent();
        if (cfg.sessionId && (comp === 'terminal' || comp === 'agent')) found = true;
      });
      return found;
    },

    addTerminalToGrid: (item, activeSessionId) => {
      if (amongChatTabs(item.sessionId)) return;
      const { model } = get();
      const tabId = `dock_${item.isAgent ? 'agent' : 'terminal'}_${item.sessionId}`;
      if (model.getNodeById(tabId)) {
        try { model.doAction(Actions.selectTab(tabId)); } catch { }
        get().bump();
        return;
      }
      const tabJson: IJsonTabNode = {
        type: 'tab',
        id: tabId,
        name: stripLegacyAvatar(item.displayName ?? item.name),
        component: 'terminal',
        config: { sessionId: item.sessionId },
        enableClose: true,
      };
      const targetTabsetId = findLastTerminalTabsetId(model) ?? ensureTabset(model);
      try {
        model.doAction(Actions.addNode(tabJson, targetTabsetId, DockLocation.RIGHT, -1, true));
      } catch {
        try { model.doAction(Actions.addNode(tabJson, ensureTabset(model), DockLocation.CENTER, -1, true)); }
        catch { }
      }
      if (activeSessionId === item.sessionId) {
        try { model.doAction(Actions.selectTab(tabId)); } catch { }
      }
      get().bump();
    },

    removeTerminalCell: (sessionId) => {
      const { model } = get();
      for (const id of [`dock_terminal_${sessionId}`, `dock_agent_${sessionId}`]) {
        if (model.getNodeById(id)) {
          try { model.doAction(Actions.deleteTab(id)); } catch { }
          get().openTabs.delete(id);
        }
      }
      get().bump();
    },

    replaceTerminalCell: (sessionId, item) => {
      const next = `dock_${item.isAgent ? 'agent' : 'terminal'}_${item.sessionId}`;
      const replaced = (node: unknown): unknown => {
        if (Array.isArray(node)) return node.map(replaced);
        if (!node || typeof node !== 'object') return node;
        const tab = node as IJsonTabNode;
        if (tab.type === 'tab' && (tab.config as { sessionId?: string } | undefined)?.sessionId === sessionId) {
          return { ...tab, id: next, name: stripLegacyAvatar(item.displayName ?? item.name), config: { ...tab.config, sessionId: item.sessionId } };
        }
        return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === 'config' ? value : replaced(value)]));
      };
      get().fromJson(replaced(get().model.toJson()) as IJsonModel);
    },

    swapTerminalCells: (aSessionId, bSessionId) => {
      if (aSessionId === bSessionId) return;
      const json = get().model.toJson() as IJsonModel;
      const root = json.layout;
      if (!root || root.type !== 'row') return;
      const a = findCellSlot(root, aSessionId);
      const b = findCellSlot(root, bSessionId);
      if (!a || !b) return;
      const nodeA = a.siblings[a.index];
      const nodeB = b.siblings[b.index];
      const wA = nodeA.weight; nodeA.weight = nodeB.weight; nodeB.weight = wA;
      a.siblings[a.index] = nodeB;
      b.siblings[b.index] = nodeA;
      captureTerminalScrollback(collectTerminalGridItems(get().model), survivingTerminalSessions(get().model, json));
      get().fromJson(json);
    },

    moveTerminalCell: (draggedSessionId, targetSessionId, zone, span) => {
      if (draggedSessionId === targetSessionId) return;
      const { model } = get();
      const dragged = findTerminalNodeIds(model, draggedSessionId);
      const target = findTerminalNodeIds(model, targetSessionId);
      if (!dragged || !target) return;
      const toNodeId = span ? model.getRoot().getId() : target.tabsetId;
      try {
        model.doAction(Actions.moveNode(dragged.tabId, toNodeId, DROP_LOCATION[zone], -1, true));
        get().bump();
      } catch { }
    },

    dropTerminal: (draggedSessionId, targetSessionId, zone, span = false) => {
      if (!draggedSessionId || draggedSessionId === targetSessionId) return;
      if (zone === 'center') {
        if (get().isAutoGrid()) {
          useTerminalStore.getState().moveSessionToTarget(draggedSessionId, targetSessionId);
        } else {
          get().swapTerminalCells(draggedSessionId, targetSessionId);
        }
      } else {
        get().moveTerminalCell(draggedSessionId, targetSessionId, zone, span);
      }
    },

    addEditorTab: (filePath, fileName, isDirty = false, placement) => {
      const { model, openTabs, bump } = get();
      const tabId = `dock_editor_${filePath.replace(/[^a-zA-Z0-9]/g, '_')}`;

      if (model.getNodeById(tabId)) {
        try { model.doAction(Actions.selectTab(tabId)); } catch {}
        bump();
        return;
      }

      const tabJson = {
        type: 'tab' as const,
        id: tabId,
        name: (isDirty ? '● ' : '') + fileName,
        component: 'editor',
        config: { filePath, fileName, ...(placement ? { placement } : {}) } as Record<string, unknown>,
        enableClose: true,
      };

      const editorTabset = findTabsetWithComponent(model, 'editor');
      if (!editorTabset) {
        const record: DockTab = { id: tabId, type: 'editor', name: fileName, filePath, isDirty };
        if (placeGridPanel(tabJson, EDITOR_BLOCK_KEY, record)) return;
      }

      const activeTabset = findActiveTabset(model);
      const targetId = editorTabset
        ? editorTabset.getId()
        : activeTabset
          ? activeTabset.getId()
          : ensureTabset(model);

      try {
        model.doAction(Actions.addNode(tabJson, targetId, DockLocation.CENTER, -1, true));
      } catch {
        try {
          const fallback = ensureTabset(model);
          model.doAction(Actions.addNode(tabJson, fallback, DockLocation.CENTER, -1, true));
        } catch { console.error('[SpaleStudio] Failed to add editor tab'); }
      }

      openTabs.set(tabId, { id: tabId, type: 'editor', name: fileName, filePath, isDirty });
      set({ openTabs: new Map(openTabs), _version: get()._version + 1 });
    },

    editorDropTarget: (filePath, clientX, clientY) => {
      const hit = resolveEditorDrop(get().model, filePath, clientX, clientY);
      if (!hit) return null;
      const { origin, info } = hit;
      return {
        left: origin.left + info.rect.x,
        top: origin.top + info.rect.y,
        width: info.rect.width,
        height: info.rect.height,
      };
    },

    dropEditorAt: (filePath, clientX, clientY) => {
      const hit = resolveEditorDrop(get().model, filePath, clientX, clientY);
      if (!hit) return false;
      const { model, info, tabId } = hit;
      try {
        model.doAction(Actions.moveNode(tabId, info.node.getId(), info.location, info.index, true));
      } catch {
        return false;
      }
      const placements = new Map(get().panelPlacements);
      placements.delete(EDITOR_BLOCK_KEY);
      set({ panelPlacements: placements, _version: get()._version + 1 });
      return true;
    },

    editorGroup: (filePath) => {
      if (!filePath) return { paths: [], selected: false };
      const model = get().model;
      const node = model.getNodeById(editorTabIdFor(filePath)) as TabNode | undefined;
      const tabset = node?.getParent() as TabSetNode | undefined;
      if (!node || !tabset || tabset.getType() !== 'tabset') return { paths: [], selected: false };
      const paths: string[] = [];
      for (const child of tabset.getChildren()) {
        if (child.getType() !== 'tab') continue;
        const tab = child as TabNode;
        if (tab.getComponent() !== 'editor') continue;
        const path = (tab.getConfig() ?? {}).filePath;
        if (typeof path === 'string') paths.push(path);
      }
      return { paths, selected: node.isSelected() };
    },

    moveEditorTab: (filePath, toIndex) => {
      const model = get().model;
      const tabId = editorTabIdFor(filePath);
      const node = model.getNodeById(tabId);
      const tabset = node?.getParent();
      if (!node || !tabset) return;
      try {
        model.doAction(Actions.moveNode(tabId, tabset.getId(), DockLocation.CENTER, toIndex, true));
      } catch { }
      set({ _version: get()._version + 1 });
    },

    editorGroupRect: (filePath) => {
      const model = get().model;
      const node = model.getNodeById(editorTabIdFor(filePath));
      const tabset = node?.getParent();
      if (!tabset || typeof document === 'undefined') return null;
      const el = document.querySelector(`.flexlayout__tabset[data-layout-path="${tabset.getPath()}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    },

    joinEditorGroup: (filePath, hostPath, index) => {
      const model = get().model;
      const tabId = editorTabIdFor(filePath);
      const host = model.getNodeById(editorTabIdFor(hostPath));
      const tabset = host?.getParent();
      if (!model.getNodeById(tabId) || !tabset) return false;
      if (tabset.getId() === model.getNodeById(tabId)?.getParent()?.getId()) {
        get().moveEditorTab(filePath, index);
        return true;
      }
      try {
        model.doAction(Actions.moveNode(tabId, tabset.getId(), DockLocation.CENTER, index, true));
      } catch {
        return false;
      }
      const placements = new Map(get().panelPlacements);
      placements.delete(EDITOR_BLOCK_KEY);
      set({ panelPlacements: placements, _version: get()._version + 1 });
      return true;
    },

    externalDropTarget: (clientX, clientY) => {
      const hit = resolveExternalDrop(get().model, clientX, clientY);
      return hit ? hit.rect : null;
    },

    dropExternalEditor: (filePath, fileName, clientX, clientY) => {
      const model = get().model;
      const hit = resolveExternalDrop(model, clientX, clientY);
      if (!hit) return false;
      const tabId = editorTabIdFor(filePath);

      try {
        if (model.getNodeById(tabId)) {
          model.doAction(Actions.moveNode(tabId, hit.tabset.getId(), hit.location, -1, true));
        } else {
          model.doAction(Actions.addNode({
            type: 'tab' as const,
            id: tabId,
            name: fileName,
            component: 'editor',
            config: { filePath, fileName },
            enableClose: true,
          }, hit.tabset.getId(), hit.location, -1, true));
        }
      } catch {
        return false;
      }

      const placements = new Map(get().panelPlacements);
      placements.delete(EDITOR_BLOCK_KEY);
      const openTabs = new Map(get().openTabs);
      openTabs.set(tabId, { id: tabId, type: 'editor', name: fileName, filePath });
      set({ panelPlacements: placements, openTabs, _version: get()._version + 1 });
      return true;
    },

    addExplorerTab: () => {
      get().setExplorerOpen(true);
    },

    takePanelForWorkspaceMove: (tabId) => {
      const {model,openTabs,panelPlacements}=get();
      const node=model.getNodeById(tabId);
      if (!node || node.getType()!=='tab') return null;
      const tab=node as TabNode, component=tab.getComponent() ?? '';
      if (NON_GRID_COMPONENTS.has(component) || component==='editor') return null;
      const saved=tab.toJson();
      model.doAction(Actions.deleteTab(tabId));
      const tabs=new Map(openTabs);tabs.delete(tabId);
      const placements=new Map(panelPlacements);placements.delete(get().panelBlockKey(tabId));
      set({openTabs:tabs,panelPlacements:placements,_version:get()._version+1});
      return saved;
    },

    removeTab: (tabId) => {
      const { model, openTabs } = get();
      const node = model.getNodeById(tabId);
      const component = node && node.getType() === 'tab' ? (node as TabNode).getComponent() ?? '' : '';
      if (component === 'spale-memory' && !consumeRightPanelCloseApproval(`tool:${tabId}`)) {
        void confirmRightPanelClose(`tool:${tabId}`).then(allowed => {
          if (allowed && get().model === model && model.getNodeById(tabId) === node) get().removeTab(tabId);
        }).catch(() => {});
        return;
      }
      const wasGridPanel = !!component && !NON_GRID_COMPONENTS.has(component) && component !== 'editor';
      const wasRail = component === 'explorer';
      const wasAutoGrid = (wasGridPanel || wasRail) && get().isAutoGrid();

      try {
        if (node) {
          model.doAction(Actions.deleteTab(tabId));
        }
      } catch { }
      openTabs.delete(tabId);
      set({ openTabs: new Map(openTabs), _version: get()._version + 1 });

      if (wasAutoGrid) {
        get().arrangeTerminalGrid(currentTerminalItems(), useTerminalStore.getState().activeId);
      }
    },

    activateTab: (tabId) => {
      const { model, bump } = get();
      try {
        if (model.getNodeById(tabId)) {
          model.doAction(Actions.selectTab(tabId));
          bump();
        }
      } catch { }
    },

    updateTabName: (tabId, name) => {
      const { model, openTabs } = get();
      try {
        if (model.getNodeById(tabId)) {
          model.doAction(Actions.renameTab(tabId, name));
        }
      } catch { }
      const tab = openTabs.get(tabId);
      if (tab) {
        tab.name = name;
        set({ openTabs: new Map(openTabs) });
      }
    },

    updateTabDirty: (tabId, isDirty) => {
      const { model, openTabs } = get();
      const tab = openTabs.get(tabId);
      if (tab) {
        tab.isDirty = isDirty;
        const displayName = (isDirty ? '● ' : '') + (tab.name || '');
        try {
          if (model.getNodeById(tabId)) {
            model.doAction(Actions.renameTab(tabId, displayName));
          }
        } catch { }
        set({ openTabs: new Map(openTabs) });
      }
    },

    isExplorerOpen: () => {
      const panel = useRightPanelStore.getState();
      return !panel.collapsed && panel.current().view === 'editor';
    },

    toggleExplorer: () => {
      get().setExplorerOpen(!get().isExplorerOpen());
    },

    setExplorerOpenAuto: (open) => {
      get().setExplorerOpen(open);
    },

    setExplorerOpen: (open) => {
      const panel = useRightPanelStore.getState();
      if (open) {
        panel.setView('editor');
        panel.setCollapsed(false);
        requestExplorerFocus();
      } else if (get().isExplorerOpen()) {
        panel.setCollapsed(true);
      }
    },

    addProblemsTab: () => {
      const { model, openTabs, bump } = get();
      const tabId = 'dock_problems';

      if (model.getNodeById(tabId)) {
        try { model.doAction(Actions.selectTab(tabId)); } catch {}
        bump();
        return;
      }

      const tabJson = {
        type: 'tab' as const,
        id: tabId,
        name: 'Problems',
        component: 'problems',
        enableClose: true,
      };

      const activeTabset = findActiveTabset(model);
      const targetId = activeTabset ? activeTabset.getId() : ensureTabset(model);

      try {
        model.doAction(Actions.addNode(tabJson, targetId, DockLocation.CENTER, -1, true));
      } catch {
        try {
          const fallback = ensureTabset(model);
          model.doAction(Actions.addNode(tabJson, fallback, DockLocation.CENTER, -1, true));
        } catch { console.error('[SpaleStudio] Failed to add problems tab'); }
      }

      openTabs.set(tabId, { id: tabId, type: 'problems', name: 'Problems' });
      set({ openTabs: new Map(openTabs), _version: get()._version + 1 });
    },

    isProblemsOpen: () => {
      return get().model.getNodeById('dock_problems') !== undefined;
    },

    toggleProblems: () => {
      const { isProblemsOpen, addProblemsTab, removeTab } = get();
      if (isProblemsOpen()) {
        removeTab('dock_problems');
      } else {
        addProblemsTab();
      }
    },

    addDockTab: (id, name, component, config?) => {
      if (id === 'dock_explorer' || component === 'explorer') { get().setExplorerOpen(true); return; }
      if (isChatDockTab(id, component)) { useDestinationStore.getState().show('chat'); return; }
      if (component === 'android-preview') { openEmulatorPanel(); return; }
      const { model, openTabs, bump } = get();

      if ((component === 'terminal' || component === 'agent') && config?.sessionId) {
        get().addTerminalTab(
          config.sessionId,
          name,
          component === 'agent' || id.startsWith('dock_agent_'),
        );
        return;
      }

      if (model.getNodeById(id)) {
        try { model.doAction(Actions.selectTab(id)); } catch {}
        bump();
        return;
      }

      const tabJson: any = {
        type: 'tab' as const,
        id,
        name,
        component,
        enableClose: true,
      };
      if (config) tabJson.config = config;

      const isGridPanel = !NON_GRID_COMPONENTS.has(component) && component !== 'editor';
      if (isGridPanel) {
        const record: DockTab = { id, type: component as DockPanelType, name };
        if (placeGridPanel(tabJson, get().panelBlockKey(id), record)) return;
      }

      const activeTabset = findActiveTabset(model);
      const targetId = activeTabset ? activeTabset.getId() : ensureTabset(model);

      try {
        model.doAction(Actions.addNode(tabJson, targetId, DockLocation.CENTER, -1, true));
      } catch {
        try {
          const fallback = ensureTabset(model);
          model.doAction(Actions.addNode(tabJson, fallback, DockLocation.CENTER, -1, true));
        } catch {}
      }

      openTabs.set(id, { id, type: component as DockPanelType, name });
      set({ openTabs: new Map(openTabs), _version: get()._version + 1 });
    },

    togglePlaylist: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_playlist')) {
        removeTab('dock_playlist');
      } else {
        addDockTab('dock_playlist', 'Playlists', 'playlist');
      }
    },

    toggleQueue: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_queue')) {
        removeTab('dock_queue');
      } else {
        addDockTab('dock_queue', 'Queue', 'queue');
      }
    },


    toggleExtensionPanel: (tabId, title, component) => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById(tabId)) {
        removeTab(tabId);
      } else {
        addDockTab(tabId, title, component);
      }
    },

    toggleSourceControl: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_source_control')) {
        removeTab('dock_source_control');
      } else {
        addDockTab('dock_source_control', 'Source Control', 'source-control');
      }
    },

    toggleGitPanel: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_git_panel')) {
        removeTab('dock_git_panel');
      } else {
        addDockTab('dock_git_panel', 'Source Control', 'git-panel');
      }
    },

    toggleGitDiff: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_git_diff')) {
        removeTab('dock_git_diff');
      } else {
        addDockTab('dock_git_diff', 'Diff', 'git-diff');
      }
    },

    toggleGitHistory: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_git_history')) {
        removeTab('dock_git_history');
      } else {
        addDockTab('dock_git_history', 'History', 'git-history');
      }
    },

    toggleGitBranches: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_git_branches')) {
        removeTab('dock_git_branches');
      } else {
        addDockTab('dock_git_branches', 'Branches', 'git-branches');
      }
    },


    toggleAndroidPreview: () => { openEmulatorPanel(); },
    retireLegacyAndroidPreview: () => {
      const { model, openTabs } = get();
      const removed = retireEmulatorDockTabs(model);
      if (!removed.length) return;
      const nextTabs = new Map(openTabs);
      for (const id of removed) nextTabs.delete(id);
      set({ openTabs: nextTabs, _version: get()._version + 1 });
    },

    toggleAndroidToolchain: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_android_toolchain')) {
        removeTab('dock_android_toolchain');
      } else {
        addDockTab('dock_android_toolchain', 'Android Toolchain', 'android-toolchain');
      }
    },

    toggleBoard: () => {
      const { model, removeTab, addDockTab, activateTab } = get();
      if (model.getNodeById('dock_spale_board')) {
        activateTab('dock_spale_board');
        return;
      }
      addDockTab('dock_spale_board', 'Board', 'spale-board');
    },

    toggleSwarm: () => {
      const { model, addDockTab, activateTab } = get();
      if (model.getNodeById('dock_spale_swarm')) {
        activateTab('dock_spale_swarm');
        return;
      }
      addDockTab('dock_spale_swarm', 'Swarm', 'spale-swarm');
    },

    toggleMemory: () => {
      const { model, addDockTab, activateTab } = get();
      if (model.getNodeById('dock_spale_memory')) {
        activateTab('dock_spale_memory');
        return;
      }
      addDockTab('dock_spale_memory', 'Memory', 'spale-memory');
    },

    toggleSkills: () => {
      const { model, addDockTab, activateTab } = get();
      if (model.getNodeById('dock_spale_skills')) {
        activateTab('dock_spale_skills');
        return;
      }
      addDockTab('dock_spale_skills', 'Addons', 'spale-skills');
    },

    toggleDashboard: () => {
      const { model, addDockTab, activateTab } = get();
      if (model.getNodeById('dock_spale_dashboard')) {
        activateTab('dock_spale_dashboard');
        return;
      }
      addDockTab('dock_spale_dashboard', 'Dashboard', 'spale-dashboard');
    },

    togglePlugins: () => {
      const { model, addDockTab, activateTab } = get();
      if (model.getNodeById('dock_spale_plugins')) {
        activateTab('dock_spale_plugins');
        return;
      }
      addDockTab('dock_spale_plugins', 'Plugins', 'spale-plugins');
    },

    toggleBrowser: () => {
      const rp = useRightPanelStore.getState();
      if (!rp.collapsed && rp.current().view === 'browser') { rp.setCollapsed(true); return; }
      rp.setView('browser');
      rp.setCollapsed(false);
    },

    toggleNotesBrowser: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_notes_browser')) {
        removeTab('dock_notes_browser');
      } else {
        addDockTab('dock_notes_browser', 'Notes', 'notes-browser');
      }
    },

    openNoteEditor: (noteId: number, title: string) => {
      const { model, addDockTab, activateTab } = get();
      const tabId = `dock_note_${noteId}`;
      if (model.getNodeById(tabId)) {
        activateTab(tabId);
      } else {
        try {
          const { model, openTabs, _version } = get();
          let activeTabset: TabSetNode | null = null;
          model.visitNodes(node => {
            if (node.getType() === 'tabset' && (node as TabSetNode).isActive()) {
              activeTabset = node as TabSetNode;
            }
          });
          if (!activeTabset) {
            model.visitNodes(node => {
              if (!activeTabset && node.getType() === 'tabset') {
                activeTabset = node as TabSetNode;
              }
            });
          }
          if (activeTabset) {
            model.doAction(Actions.addNode(
              { type: 'tab', id: tabId, name: title, component: 'note-editor', config: { noteId } },
              (activeTabset as TabSetNode).getId(), DockLocation.CENTER, -1
            ));
            openTabs.set(tabId, { id: tabId, type: 'note-editor', name: title });
            set({ _version: _version + 1 });
          }
        } catch { addDockTab(tabId, title, 'note-editor'); }
      }
    },

    toggleJournal: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_journal')) {
        removeTab('dock_journal');
      } else {
        addDockTab('dock_journal', 'Journal', 'journal');
      }
    },

    toggleStudyTimer: () => {
      const { model, removeTab, addDockTab } = get();
      if (model.getNodeById('dock_study_timer')) {
        removeTab('dock_study_timer');
      } else {
        addDockTab('dock_study_timer', 'Study Timer', 'study-timer');
      }
    },

    hasActivePanels: () => {
      let found = false;
      get().model.visitNodes((node) => {
        if (node.getType() !== 'tab') return;
        const tab = node as TabNode;
        if (tab.getId() === 'dock_explorer' || tab.getComponent() === 'explorer') return;
        found = true;
      });
      return found;
    },

    toJson: () => {
      return withoutChatDockTabs(get().model.toJson() as IJsonModel);
    },

    fromJson: (json: IJsonModel) => {
      try {
        json = withoutChatDockTabs(json);
        json = { ...json, global: { ...(json.global ?? {}), tabSetEnableTabStrip: false, splitterSize: 8, splitterExtra: 10 } };
        json = stripLegacyAvatarsFromJson(json);
        const model = Model.fromJson(json);
        retireEmulatorDockTabs(model);
        retireExplorerDockTabs(model);
        retireWelcomeDockTabs(model);
        carryRenderedTabs(get().model, model);
        const openTabs = new Map<string, DockTab>();
        const placements = new Map(get().panelPlacements);
        model.visitNodes((node) => {
          if (node.getType() === 'tab') {
            const tabNode = node as TabNode;
            const id = tabNode.getId();
            const component = tabNode.getComponent() as string;
            const config = tabNode.getConfig() || {};
            const name = tabNode.getName() || '';
            const blockKey = gridBlockKey(tabNode);
            const placement = blockKey ? readPlacement(config.placement) : null;
            if (blockKey && placement) placements.set(blockKey, placement);
            if (component) {
              openTabs.set(id, {
                id,
                type: component as DockPanelType,
                name,
                sessionId: config.sessionId,
                filePath: config.filePath,
                isDirty: false,
              });
            }
          }
        });
        set({ model, openTabs, panelPlacements: placements, _version: get()._version + 1 });
      } catch (error) {
        console.error('[SpaleStudio] dock layout rejected, falling back to the default', error);
        set({
          model: Model.fromJson(createDefaultLayout()),
          openTabs: new Map(),
          _version: get()._version + 1,
        });
      }
    },
  };
});


function terminalTabset(model: Model, sessionId: string): TabSetNode | null {
  for (const id of [`dock_terminal_${sessionId}`, `dock_agent_${sessionId}`]) {
    const parent = model.getNodeById(id)?.getParent();
    if (parent instanceof TabSetNode) return parent;
  }
  return null;
}

export function terminalMaximized(model: Model, sessionId: string): boolean {
  return terminalTabset(model, sessionId)?.isMaximized() ?? false;
}

export function tileFullscreen(model: Model): boolean {
  const tabset = model.getMaximizedTabset();
  if (!tabset) return false;
  return tabset.getChildren().some((child) => {
    const component = child instanceof TabNode ? child.getComponent() : undefined;
    return component === 'terminal' || component === 'agent';
  });
}

export function terminalFullscreen(sessionId: string): boolean {
  return useTerminalStore.getState().fullscreenId === sessionId
    || terminalMaximized(useDockStore.getState().model, sessionId);
}

export function toggleTerminalFullscreen(sessionId: string): void {
  const terminals = useTerminalStore.getState();
  if (terminals.fullscreenId !== sessionId) {
    const dock = useDockStore.getState();
    const tabset = terminalTabset(dock.model, sessionId);
    if (tabset) {
      try {
        if (!tabset.isMaximized()) {
          const tab = dock.model.getNodeById(`dock_terminal_${sessionId}`) ?? dock.model.getNodeById(`dock_agent_${sessionId}`);
          if (tab) dock.model.doAction(Actions.selectTab(tab.getId()));
        }
        dock.model.doAction(Actions.maximizeToggle(tabset.getId(), tabset.getWindowId()));
        dock.bump();
        return;
      } catch { }
    }
  }
  terminals.toggleFullscreen(sessionId);
}
