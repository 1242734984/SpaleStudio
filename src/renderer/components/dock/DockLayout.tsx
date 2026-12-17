import { WorkspacePanelPicker } from './WorkspacePanelPicker';
import { moveWorkspacePanel, separateWorkspacePanel, workspacePanelSource } from '../../lib/workspace-panel-transfer';
import type { WorkspacePanel } from '../../lib/workspace-panel-model';
import { closeSwarmWorkspaceWindow } from '../../lib/swarm/close-workspace-window';
import { remapToolWindowConfig } from '../../lib/tool-windows';
import { useOpenWorkspacesStore } from '../../stores/open-workspaces-store';
import { isChatDockTab } from '../../lib/chat-dock-layout';
import { useToastStore } from '../../stores/toast-store';
import React, { useCallback, useRef, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Layout, TabNode, ITabSetRenderValues, Action, Actions, BorderNode, TabSetNode, type Model } from 'flexlayout-react';
import { useDockTabFlip } from './useDockTabFlip';
import { useDockResize } from './useDockResize';
import {
  Terminal, FolderSearch, File, Plus, Sparkles, AlertCircle, ListMusic, List, Film, Puzzle,
  GitBranch, GitCommit, History, Diff, ExternalLink,
  BookOpen, Pencil, Calendar, Timer, Smartphone, Wrench, ArrowDownToLine,
  Loader2, Newspaper, X, ChevronLeft, ChevronRight, PanelsTopLeft, ArrowLeftToLine,
} from 'lucide-react';
import { AssistMark } from '../assist/AssistMark';
import { ContextMenu, ContextMenuItem } from '../common/ContextMenu';
import { useDockStore } from '../../stores/dock-store';
import { useDestinationStore } from '../../stores/destination-store';
import { useSpaceStageStore } from '../../stores/space-stage-store';
import { isRowTrackingSuspended } from '../../stores/open-workspaces-store';
import { useFloatingStore } from '../../stores/floating-store';
import { attachSwarm, detachSwarm, focusSwarmPopout, useSwarmPopoutStore } from '../../lib/swarm-popout';
import { useTerminalStore, terminalSerializeAddons, pendingScrollback } from '../../stores/terminal-store';
import { beginTerminalIO, markTerminalStartupPresented, supersedeQueuedOutput } from '../../lib/terminal-io';
import { useFileExplorerStore, type OpenFile } from '../../stores/file-explorer-store';
import { useEditorAssistStore } from '../../stores/editor-assist-store';
import { TerminalPanel } from '../terminal/TerminalPanel';
import { renderPanelComponent, getPanelTitle } from './panel-factory';
import { CliUpdateTile } from '../workspace/CliUpdateTile';
import { isWaitingTile } from '../../stores/space-launch-store';
import { tr, translateValue, useLanguage } from '../../lib/i18n-runtime';
import { confirmUnsavedChanges } from '../common/UnsavedChangesDialog';
import { getExtensionPanel } from '../../extensions/registry';
import { AgentMark, DEFAULT_AGENT_MARK } from '../agents/AgentAvatar';
import { useSettingsStore } from '../../stores/settings-store';
import { useGitStore } from '../../stores/git-store';
import { adoptFloatingEditors } from '../../lib/floating-transfer';
import { validateAutomationDockBack } from '../../lib/automation-floating-transfer';
import { prepareAutomationDraftAdoption } from '../../lib/automation-draft-adoption';
import { adoptFloatingGit } from '../../lib/automation-git-transfer';
import { confirmRightPanelClose, consumeRightPanelCloseApproval } from '../../lib/right-panel-owners';

const USER_NAMED_PANELS = new Set(['terminal', 'agent', 'editor', 'note-editor', 'chat-deck', 'git-diff']);


const AutoReviveTerminal: React.FC<{ onRequestNewTerminal: () => void }> = ({ onRequestNewTerminal }) => {
  const [session, setSession] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  const reviving = useRef(false);

  useEffect(() => {
    if (reviving.current) return;
    reviving.current = true;

    (async () => {
      try {
        const settings = useSettingsStore.getState().settings;
        const cwd = await window.spalestudio.getHomePath();
        const newSession = await window.spalestudio.terminalCreate({
          cwd,
          shell: settings.terminal?.defaultShell || undefined,
        });
        useTerminalStore.getState().addSession(newSession);
        setSession(newSession);
      } catch {
        setFailed(true);
      }
    })();
  }, []);

  if (failed) {
    return (
      <div className="dock-empty-panel">
        <Terminal size={32} opacity={0.3} />
        <p>Failed to restore terminal</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="dock-empty-panel">
        <Loader2 size={24} className="spin" opacity={0.5} />
        <p>Restoring terminal...</p>
      </div>
    );
  }

  return <TerminalPanel session={session} onRequestNewTerminal={onRequestNewTerminal} />;
};


const HEADERLESS_PANELS = new Set(['terminal', 'agent', 'editor', 'chat-deck']);

interface PanelPlacementControls {
  canPlace: boolean;
  willRetile: boolean;
  onMove: (direction: -1 | 1) => void;
  onMoveWorkspace: () => void;
}

const retileNote = (willRetile: boolean) =>
  willRetile ? ' — re-tiles the grid, dropping your manual arrangement' : '';

const DockPanelFrame: React.FC<{
  title: string;
  onClose: () => void;
  onDetach: () => void;
  detached?: boolean;
  placement?: PanelPlacementControls;
  children: React.ReactNode;
}> = ({ title, onClose, onDetach, detached = false, placement, children }) => (
  <div className="dock-panel-frame">
    <div className="dock-panel-frame-header">
      <span className="dock-panel-frame-title">{title}</span>
      <div className="dock-panel-frame-actions">
        {placement?.canPlace && (
          <>
            <button
              className="dock-panel-frame-btn"
              onClick={() => placement.onMove(-1)}
              title={`Move this panel one block left${retileNote(placement.willRetile)}`}
              aria-label={`Move ${title} one block left`}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              className="dock-panel-frame-btn"
              onClick={() => placement.onMove(1)}
              title={`Move this panel one block right${retileNote(placement.willRetile)}`}
              aria-label={`Move ${title} one block right`}
            >
              <ChevronRight size={14} />
            </button>
            <button
              className="dock-panel-frame-btn"
              onClick={placement.onMoveWorkspace}
              title={`Move ${title} to a workspace…`}
              aria-label={`Move ${title} to a workspace`}
            >
              <PanelsTopLeft size={14} />
            </button>
            <span className="dock-panel-frame-sep" aria-hidden="true" />
          </>
        )}
        <button
          className="dock-panel-frame-btn"
          onClick={onDetach}
          title={detached ? 'Attach back to SpaleStudio' : 'Detach to separate window'}
          aria-label={detached ? `Attach ${title} back to SpaleStudio` : `Detach ${title} to a separate window`}
        >
          {detached ? <ArrowLeftToLine size={14} /> : <ExternalLink size={14} />}
        </button>
        <button
          className="dock-panel-frame-btn close"
          onClick={onClose}
          title="Close panel"
          aria-label={`Close ${title}`}
        >
          <X size={14} />
        </button>
      </div>
    </div>
    <div className="dock-panel-frame-body">{children}</div>
  </div>
);

const MovableDockPanel: React.FC<{panel:WorkspacePanel;children:React.ReactNode;onClose:()=>void;onDetach:()=>void;placement:Omit<PanelPlacementControls,'onMoveWorkspace'>}> = ({panel,children,onClose,onDetach,placement}) => {
  const [sourceKey,setSourceKey]=useState<string|null>(null);
  const entries=useOpenWorkspacesStore(s=>s.entries);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const transfer = async (run: () => Promise<boolean>) => {
    try { return await run(); }
    catch (error) {
      if (!mounted.current) useToastStore.getState().addToast('error',error instanceof Error ? error.message : 'The window could not be moved.');
      throw error;
    }
  };
  const move = (key: string) => transfer(() => moveWorkspacePanel(panel.id,sourceKey!,key));
  const separate = () => transfer(() => separateWorkspacePanel(panel.id,sourceKey!));
  const detached = useSwarmPopoutStore(s => panel.component === 'spale-swarm' && !!s.popout);
  return <><DockPanelFrame title={panel.name} onClose={onClose} onDetach={onDetach} detached={detached} placement={{...placement,onMoveWorkspace:()=>{
    if(detached){useToastStore.getState().addToast('info','Attach SpaleSwarm back before moving it to another workspace.');return;}
    const source=workspacePanelSource(panel);
    if(source)setSourceKey(source);else useToastStore.getState().addToast('info','Open a workspace from the sidebar first.');
  }}}>{children}</DockPanelFrame>{sourceKey&&<WorkspacePanelPicker panel={panel} sourceKey={sourceKey} entries={entries} onClose={()=>setSourceKey(null)} onMove={move} onSeparate={separate}/>}</>;
};

const SwarmDockBody: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const out = useSwarmPopoutStore(s => !!s.popout);
  if (!out) return <>{children}</>;
  return (
    <div className="swarm-popout-placeholder" role="status">
      <ExternalLink size={22} aria-hidden="true" />
      <p>SpaleSwarm is open in its own window.</p>
      <div className="swarm-popout-placeholder-actions">
        <button type="button" className="btn btn-secondary" onClick={focusSwarmPopout}>Show window</button>
        <button type="button" className="btn btn-primary" onClick={() => attachSwarm()}>
          <ArrowLeftToLine size={14} aria-hidden="true" />Attach
        </button>
      </div>
    </div>
  );
};

const DockPanelFocus: React.FC<{ model: Model; node: TabNode; children: React.ReactNode }> = ({ model, node, children }) => {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const followPanelFocus = () => {
      if (useDockStore.getState().model !== model || model.getNodeById(node.getId()) !== node) return;
      const parent = node.getParent();
      if (!(parent instanceof TabSetNode) || !node.isSelected() || !node.isVisible()) return;
      const maximized = model.getMaximizedTabset(node.getWindowId());
      if (maximized && maximized !== parent) return;
      if (!parent.isActive()) model.doAction(Actions.setActiveTabset(parent.getId(), node.getWindowId()));
      const component = node.getComponent();
      const config = node.getConfig() || {};
      if ((component === 'terminal' || component === 'agent') && config.sessionId && !isWaitingTile(config.sessionId)) {
        const terminals = useTerminalStore.getState();
        if (terminals.activeId !== config.sessionId) terminals.setActive(config.sessionId);
      }
    };
    element.addEventListener('pointerdown', followPanelFocus, true);
    element.addEventListener('focusin', followPanelFocus, true);
    return () => {
      element.removeEventListener('pointerdown', followPanelFocus, true);
      element.removeEventListener('focusin', followPanelFocus, true);
    };
  }, [model, node]);
  return <div ref={host} style={{ display: 'contents' }}>{children}</div>;
};

interface DockLayoutProps {
  onRequestNewTerminal: () => void;
  onRequestCreateAgent: () => void;
  onEditAgent?: (agentId: number) => void;
}

export const DockLayout: React.FC<DockLayoutProps> = ({ onRequestNewTerminal, onRequestCreateAgent, onEditAgent }) => {
  const { model, _version } = useDockStore();
  const { sessions } = useTerminalStore();
  const layoutRef = useRef<Layout>(null);
  const dockHostRef = useRef<HTMLDivElement>(null);
  useDockResize(dockHostRef, layoutRef, model);
  useDockTabFlip(dockHostRef, model);
  const [tabCtxMenu, setTabCtxMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);
  const [renameState, setRenameState] = useState<{ tabId: string; sessionId?: string; currentName: string; x: number; y: number } | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const [externalDrop, setExternalDrop] = useState<
    { left: number; top: number; width: number; height: number } | null
  >(null);

  useEffect(() => {
    if (!window.spalestudio?.onFloatTabDrag) return;
    return window.spalestudio.onFloatTabDrag((p) => {
      if (!p) return;
      const dock = useDockStore.getState();
      if (p.phase === 'cancel' || !p.inside) {
        setExternalDrop(null);
        if (p.phase === 'drop') window.spalestudio.floatTabDropDone(p.panelId, p.filePath, false);
        return;
      }
      if (p.phase === 'move') {
        setExternalDrop(dock.externalDropTarget(p.x, p.y));
        return;
      }
      setExternalDrop(null);
      const name = p.fileName ?? p.filePath.split(/[/\\]/).pop() ?? 'file';
      const accepted = dock.dropExternalEditor(p.filePath, name, p.x, p.y);
      if (accepted) {
        const files = useFileExplorerStore.getState();
        void files.openFile(p.filePath).then(() => {
          if (typeof p.content === 'string') {
            useFileExplorerStore.getState().updateFileContent(p.filePath, p.content);
          }
          useFileExplorerStore.getState().setActiveFile(p.filePath);
        }).catch(() => { });
        if (p.assist) {
          const assist = useEditorAssistStore.getState();
          if (typeof p.assist.width === 'number') assist.setWidth(p.assist.width);
          assist.setOpen(p.filePath, !!p.assist.open);
        }
      }
      window.spalestudio.floatTabDropDone(p.panelId, p.filePath, accepted);
    });
  }, []);

  useEffect(() => {
    if (!window.spalestudio?.onFloatDockBack) return;
    const cleanup = window.spalestudio.onFloatDockBack((panelId, component, config, requestId) => {
      void (async () => {
      let error: string | undefined;
      let draftAdoption:Awaited<ReturnType<typeof prepareAutomationDraftAdoption>>=null;
      const receivedConfig=config;
      try {
      await validateAutomationDockBack(panelId, component, config);
      if(config?.automationDraftTransfer&&useDockStore.getState().getModel().getNodeById(panelId))throw Error('The destination panel ID is already owned. Its source remains open.');
      draftAdoption=await prepareAutomationDraftAdoption(component,config);
      if(draftAdoption)config=draftAdoption.config;
      config=adoptFloatingGit(component,config);
      config = remapToolWindowConfig(useOpenWorkspacesStore.getState().entries, panelId, config, true);
      const store = useDockStore.getState();
      if ((component === 'terminal' || component === 'agent') && config?.replaceSessionId && config?.sessionId) {
        if (!window.spalestudio.terminalList) throw new Error('Terminal status is unavailable. Please try docking back again.');
        const native = (await window.spalestudio.terminalList()).find(row => row.id === config.sessionId);
        if (!native) throw new Error('The restarted terminal is no longer available. Its history has been kept.');
        beginTerminalIO(native.id);
        if (config.startupPresented === true) markTerminalStartupPresented(native.id);
        useTerminalStore.setState(state => {
          const previous = state.sessions.find(row => row.id === config.replaceSessionId);
          const next = { ...config.session, ...native, type:'agent' as const, cliId:config.session?.cliId,
            name:previous?.name ?? config.session?.name ?? native.name, autoAccept:config.session?.autoAccept === true, permission:config.session?.permission, modeRead:config.session?.modeRead,
            workspaceId:previous?.workspaceId ?? config.session?.workspaceId, background:previous?.background ?? false,
            historyArchiveIds:config.session?.historyArchiveIds };
          return {sessions:[...state.sessions.filter(row => row.id !== config.replaceSessionId && row.id !== next.id),next]};
        });
      }
      if ((component === 'terminal' || component === 'agent') && !config?.replaceSessionId
        && typeof config?.sessionId === 'string' && config.startupPresented === true) {
        beginTerminalIO(config.sessionId);
        markTerminalStartupPresented(config.sessionId);
      }
      if ((component === 'terminal' || component === 'agent') && config?.scrollback && config?.sessionId) {
        pendingScrollback.set(config.sessionId, config.scrollback);
        supersedeQueuedOutput(config.sessionId);
      }
      if (component === 'editor' && Array.isArray(config?.editorFiles)) {
        const files = adoptFloatingEditors(config);
        for (const file of files) store.addEditorTab(file.path, file.name, false, config.placement);
      } else if (component === 'editor' && typeof config?.filePath === 'string') {
        const files = useFileExplorerStore.getState();
        store.addEditorTab(
          config.filePath,
          config.fileName ?? config.filePath.split(/[/\\]/).pop() ?? 'file',
          false,
          config.placement,
        );
        await files.openFile(config.filePath);
        if (!useFileExplorerStore.getState().openFiles.some(file => file.path === config.filePath)) {
          throw new Error('The returned file could not be opened. Its window remains open.');
        }
        if (typeof config.content === 'string') useFileExplorerStore.getState().updateFileContent(config.filePath, config.content);
        if (config.assist) {
          const assist = useEditorAssistStore.getState();
          if (typeof config.assist.width === 'number') assist.setWidth(config.assist.width);
          assist.setOpen(config.filePath, !!config.assist.open);
        }
      } else if (!isChatDockTab(panelId,component)) {
      store.addDockTab(panelId, getPanelTitle(component), component, config);
      }
      if(draftAdoption){await draftAdoption.adopt();await validateAutomationDockBack(panelId,component,receivedConfig);}
      useFloatingStore.getState()._handleDockBackReceived(panelId, component, config);
      } catch (failure) { error = String(failure); }
      finally{draftAdoption?.release();}
      if (requestId) await window.spalestudio.floatDockBackAck(requestId, error).catch(() => {});
      })();
    });
    return cleanup;
  }, []);

  const syncActiveEditorFile = useCallback(() => {
    const activeTabsets: TabSetNode[] = [];
    useDockStore.getState().getModel().visitNodes((node) => {
      if (node.getType() === 'tabset' && (node as TabSetNode).isActive()) {
        activeTabsets.push(node as TabSetNode);
      }
    });
    const selected = activeTabsets[0]?.getSelectedNode();
    if (!selected || selected.getType() !== 'tab') return;
    const tab = selected as TabNode;
    if (tab.getComponent() !== 'editor') return;
    const filePath = (tab.getConfig() || {}).filePath as string | undefined;
    if (!filePath) return;
    const store = useFileExplorerStore.getState();
    if (store.activeFilePath !== filePath && store.openFiles.some(f => f.path === filePath)) {
      store.setActiveFile(filePath);
    }
  }, []);

  const handleModelChange = useCallback(() => {
    syncActiveEditorFile();
    useDockStore.getState().bump();
    setTimeout(() => {
      const store = useDockStore.getState();
      if (store.hasActivePanels()) return;
      if (isRowTrackingSuspended()) return;
      if (useSpaceStageStore.getState().stage) return;
      if (useDestinationStore.getState().open !== null) return;
      useDestinationStore.getState().land();
    }, 0);
  }, [syncActiveEditorFile]);


  const memoryTransfers = useRef(new Set<string>());
  const undockMemoryTab = useCallback(async (node: TabNode) => {
    const panelId = node.getId();
    if (memoryTransfers.current.has(panelId)) return;
    memoryTransfers.current.add(panelId);
    const roots = [...document.querySelectorAll<HTMLElement>('[data-memory-instance]')]
      .filter(root => root.dataset.memoryInstance === panelId);
    const prior = roots.map(root => root.inert);
    roots.forEach(root => { root.inert = true; });
    try {
      if (!await confirmRightPanelClose(`tool:${panelId}`)) return;
      if (useDockStore.getState().model !== model || model.getNodeById(panelId) !== node
        || !consumeRightPanelCloseApproval(`tool:${panelId}`)) return;
      await useFloatingStore.getState().undockPanel(panelId, 'spale-memory', node.getConfig() || {});
      if (useFloatingStore.getState().isFloating(panelId)
        && useDockStore.getState().model === model && model.getNodeById(panelId) === node) {
        useDockStore.getState().removeTab(panelId);
      }
    } catch {
      useToastStore.getState().addToast('error', 'Could not detach this Memory window. It remains in the workspace.');
    } finally {
      roots.forEach((root, index) => { root.inert = prior[index]; });
      memoryTransfers.current.delete(panelId);
    }
  }, [model]);

  const factory = useCallback((node: TabNode) => {
    const component = node.getComponent() || '';
    const config = node.getConfig() || {};

    const handleDetach = async (sess: typeof sessions[number]) => {
      const panelId = node.getId();
      let scrollback: string | undefined;
      try {
        const addon = terminalSerializeAddons.get(sess.id);
        if (addon) scrollback = addon.serialize();
      } catch { }
      const payload = { ...config, session: sess, scrollback };
      try {
        await useFloatingStore.getState().undockPanel(panelId, component, payload);
        if (useFloatingStore.getState().isFloating(panelId)) {
          try { useDockStore.getState().getModel().doAction(Actions.deleteTab(panelId)); } catch { }
        }
      } catch {
        useToastStore.getState().addToast('error', 'Could not detach this terminal. It remains in the workspace.');
      }
    };

    const handleUndockEditor = () => {
      const panelId = node.getId();
      const files = useFileExplorerStore.getState();
      const filePath = config.filePath ?? files.activeFilePath ?? undefined;
      if (!filePath) return;
      const open = files.openFiles.find((f) => f.path === filePath);
      const assist = useEditorAssistStore.getState();
      const payload = {
        ...config,
        filePath,
        content: open?.isDirty ? open.content : undefined,
        assist: { open: !!assist.openFor[filePath], width: assist.width },
      };
      void useFloatingStore.getState().undockPanel(panelId, component, payload);
      try { model.doAction(Actions.deleteTab(panelId)); } catch { }
      files.closeFile(filePath);
    };

    const rendered = renderPanelComponent(component, config, {
      onRequestNewTerminal,
      onDetach: handleDetach,
      onUndockPanel: component === 'editor' ? handleUndockEditor : undefined,
      missingSession: isWaitingTile(config.sessionId) ? <CliUpdateTile tileId={config.sessionId} /> : (
        <div className="dock-empty-panel">
          <Loader2 size={24} className="spin" opacity={0.5} />
        </div>
      ),
    });

    if (HEADERLESS_PANELS.has(component)) return <DockPanelFocus model={model} node={node}>{rendered}</DockPanelFocus>;

    const panelId = node.getId();
    const dock = useDockStore.getState();
    const frame = (
      <MovableDockPanel
        panel={{id:panelId,name:node.getName() || getPanelTitle(component),component,config}}
        placement={{
          canPlace: dock.canMovePanelBlock(panelId),
          willRetile: !dock.isAutoGrid(),
          onMove: (direction) => useDockStore.getState().movePanelBlock(panelId, direction),
        }}
        onClose={() => { if (component === 'spale-swarm') void closeSwarmWorkspaceWindow(); else useDockStore.getState().removeTab(panelId); }}
        onDetach={() => {
          if (component === 'spale-swarm') { if (useSwarmPopoutStore.getState().popout) attachSwarm(); else void detachSwarm(); return; }
          if (component === 'spale-memory') { void undockMemoryTab(node); return; }
          void useFloatingStore.getState().undockPanel(panelId, component, config);
          useDockStore.getState().removeTab(panelId);
        }}
      >
        {component === 'spale-swarm' ? <SwarmDockBody>{rendered}</SwarmDockBody> : rendered}
      </MovableDockPanel>
    );
    return <DockPanelFocus model={model} node={node}>{frame}</DockPanelFocus>;
  }, [sessions, onRequestNewTerminal, model, undockMemoryTab]);


  const closeDirtyEditorTab = useCallback(async (tabId: string, file: OpenFile) => {
    const choice = await confirmUnsavedChanges({
      message: `Do you want to save the changes you made to ${file.name}?`,
      detail: "Your changes will be lost if you don't save them.",
    });
    if (choice === 'cancel') return;
    if (choice === 'save') {
      const saved = await useFileExplorerStore.getState().saveFile(file.path);
      if (!saved) return;
    }
    void useFileExplorerStore.getState().requestCloseFile(file.path);
    useDockStore.getState().openTabs.delete(tabId);
    try { model.doAction(Actions.deleteTab(tabId)); } catch { }
  }, [model]);

  const closeMemoryTab = useCallback(async (tabId: string) => {
    const node = model.getNodeById(tabId);
    if (!node || !await confirmRightPanelClose(`tool:${tabId}`)) return;
    if (useDockStore.getState().model !== model || model.getNodeById(tabId) !== node
      || !consumeRightPanelCloseApproval(`tool:${tabId}`)) return;
    useDockStore.getState().removeTab(tabId);
  }, [model]);

  const handleAction = useCallback((action: Action): Action | undefined => {
    const type = action.type;
    const data = (action as any).data || {};

    if (type === Actions.DELETE_TAB) {
      const tabId = data.node as string;
      if (!tabId) return action;
      if ((model.getNodeById(tabId) as TabNode | undefined)?.getComponent?.() === 'spale-swarm') {
        void closeSwarmWorkspaceWindow();
        return undefined;
      }
      if ((model.getNodeById(tabId) as TabNode | undefined)?.getComponent?.() === 'spale-memory') {
        void closeMemoryTab(tabId);
        return undefined;
      }

      if (tabId.startsWith('dock_terminal_') || tabId.startsWith('dock_agent_')) {
        const { openTabs } = useDockStore.getState();
        const tab = openTabs.get(tabId);
        if (tab?.sessionId) {
          window.spalestudio.terminalClose(tab.sessionId);
          useTerminalStore.getState().removeSession(tab.sessionId);
        }
        useDockStore.getState().openTabs.delete(tabId);
      }

      if (tabId.startsWith('dock_editor_')) {
        const { openTabs } = useDockStore.getState();
        const tab = openTabs.get(tabId);
        const filePath = tab?.filePath;
        const file = filePath ? useFileExplorerStore.getState().getOpenFile(filePath) : undefined;

        if (file?.isDirty) {
          void closeDirtyEditorTab(tabId, file);
          return undefined;
        }

        if (filePath) {
          useFileExplorerStore.getState().closeFile(filePath);
        }
        useDockStore.getState().openTabs.delete(tabId);
      }

      if (tabId === 'dock_explorer') {
        useDockStore.getState().openTabs.delete(tabId);
      }
    }

    if (type === Actions.SELECT_TAB) {
      const tabId = data.tabNode as string;
      if (!tabId) return action;

      if (tabId.startsWith('dock_editor_')) {
        const { openTabs } = useDockStore.getState();
        const tab = openTabs.get(tabId);
        if (tab?.filePath) {
          useFileExplorerStore.getState().setActiveFile(tab.filePath);
        }
      }
      if (tabId.startsWith('dock_terminal_') || tabId.startsWith('dock_agent_')) {
        const { openTabs } = useDockStore.getState();
        const tab = openTabs.get(tabId);
        if (tab?.sessionId) {
          useTerminalStore.getState().setActive(tab.sessionId);
        }
      }
    }

    return action;
  }, [closeDirtyEditorTab, closeMemoryTab, model]);


  const language = useLanguage();

  const onRenderTab = useCallback((node: TabNode, renderValues: { leading: React.ReactNode; content: React.ReactNode; name?: string; buttons: React.ReactNode[] }) => {
    const component = node.getComponent();

    const isAgentTab = node.getId().startsWith('dock_agent_') || component === 'agent';
    if (isAgentTab) {
      const sessionId = (node.getConfig() ?? {}).sessionId as string | undefined;
      const session = sessionId
        ? useTerminalStore.getState().sessions.find((s) => s.id === sessionId)
        : undefined;
      renderValues.leading = (
        <AgentMark
          mark={session?.agentAvatar || DEFAULT_AGENT_MARK}
          size={13}
          className="dock-tab-icon"
        />
      );
      return;
    }

    if (typeof renderValues.content === 'string' && !USER_NAMED_PANELS.has(component ?? '')) renderValues.content = translateValue(renderValues.content);

    switch (component) {
      case 'terminal':
        renderValues.leading = <Terminal size={13} className="dock-tab-icon" />;
        break;
      case 'editor':
        renderValues.leading = <File size={13} className="dock-tab-icon dock-tab-icon-editor" />;
        break;
      case 'explorer':
        renderValues.leading = <FolderSearch size={13} className="dock-tab-icon dock-tab-icon-explorer" />;
        break;
      case 'problems':
        renderValues.leading = <AlertCircle size={13} className="dock-tab-icon" />;
        break;
      case 'playlist':
        renderValues.leading = <ListMusic size={13} className="dock-tab-icon" />;
        break;
      case 'queue':
        renderValues.leading = <List size={13} className="dock-tab-icon" />;
        break;
      case 'source-control':
        renderValues.leading = <GitBranch size={13} className="dock-tab-icon" />;
        break;
      case 'git-panel':
        renderValues.leading = <GitBranch size={13} className="dock-tab-icon" />;
        break;
      case 'git-diff':
        renderValues.leading = <Diff size={13} className="dock-tab-icon" />;
        break;
      case 'git-history':
        renderValues.leading = <History size={13} className="dock-tab-icon" />;
        break;
      case 'git-branches':
        renderValues.leading = <GitCommit size={13} className="dock-tab-icon" />;
        break;
      case 'notes-browser':
        renderValues.leading = <BookOpen size={13} className="dock-tab-icon" />;
        break;
      case 'note-editor':
        renderValues.leading = <Pencil size={13} className="dock-tab-icon" />;
        break;
      case 'journal':
        renderValues.leading = <Calendar size={13} className="dock-tab-icon" />;
        break;
      case 'study-timer':
        renderValues.leading = <Timer size={13} className="dock-tab-icon" />;
        break;
      case 'android-preview':
        renderValues.leading = <Smartphone size={13} className="dock-tab-icon" />;
        break;
      case 'android-toolchain':
        renderValues.leading = <Wrench size={13} className="dock-tab-icon" />;
        break;
      case 'updates':
        renderValues.leading = <Newspaper size={13} className="dock-tab-icon" />;
        break;
      case 'extensions-manager':
        renderValues.leading = <Puzzle size={13} className="dock-tab-icon" />;
        break;
      case 'spale-assist':
        renderValues.leading = <AssistMark size={13} className="dock-tab-icon" />;
        break;
    }

    if (!renderValues.leading) {
      const ext = getExtensionPanel(component || '');
      const Icon = ext?.panel.icon;
      if (Icon) {
        renderValues.leading = (
          <Icon
            size={13}
            className="dock-tab-icon"
            style={ext?.panel.iconColor ? { color: ext.panel.iconColor } : undefined}
          />
        );
      }
    }
  }, [language]);


  const onRenderTabSet = useCallback((
    node: TabSetNode | BorderNode,
    renderValues: ITabSetRenderValues
  ) => {
    if (node instanceof BorderNode) return;
    renderValues.stickyButtons.push(
      <button
        key="add-btn"
        className="dock-tabset-add-btn"
        onClick={onRequestNewTerminal}
        title="New Terminal"
      >
        <Plus size={14} />
      </button>,
      <button
        key="add-agent-btn"
        className="dock-tabset-add-btn agent"
        onClick={onRequestCreateAgent}
        title="New Agent"
      >
        <Sparkles size={14} />
      </button>
    );
  }, [onRequestNewTerminal, onRequestCreateAgent]);


  const onAuxMouseClick = useCallback((node: TabNode | TabSetNode | BorderNode, event: React.MouseEvent) => {
    if (!('getConfig' in node) || !('getComponent' in node)) return;
    const tabNode = node as TabNode;

    event.preventDefault();
    event.stopPropagation();

    const config = tabNode.getConfig() || {};
    const sessionId = config.sessionId as string | undefined;
    const session = sessionId ? sessions.find(s => s.id === sessionId) : null;

    const items: ContextMenuItem[] = [];

    if (session?.type === 'agent' && session.agentId) {
      items.push({
        label: 'Edit Agent',
        onClick: () => { setTabCtxMenu(null); onEditAgent?.(session.agentId!); },
      });
      items.push({
        label: 'Duplicate Agent',
        onClick: () => {
          setTabCtxMenu(null);
          import('../../stores/agents-store').then(m => m.useAgentsStore.getState().duplicateAgent(session.agentId!));
        },
      });
      items.push({ divider: true });
      items.push({
        label: 'Delete Agent',
        onClick: () => {
          setTabCtxMenu(null);
          if (confirm(`Delete agent "${session.name}"?`)) {
            import('../../stores/agents-store').then(m => m.useAgentsStore.getState().deleteAgent(session.agentId!));
            useTerminalStore.getState().removeSession(session.id);
          }
        },
      });
      items.push({ divider: true });
    }

    const component = tabNode.getComponent();
    items.push({
      label: 'Undock to Window',
      icon: <ExternalLink size={13} />,
      onClick: () => {
        setTabCtxMenu(null);
        if (component === 'spale-swarm') { void detachSwarm(); return; }
        if (component === 'spale-memory') { void undockMemoryTab(tabNode); return; }
        const panelId = tabNode.getId();
        const tabConfig = tabNode.getConfig() || {};
        let payload = tabConfig;
        if ((component === 'terminal' || component === 'agent') && tabConfig.sessionId) {
          const sess = sessions.find(s => s.id === tabConfig.sessionId);
          if (sess) payload = { ...tabConfig, session: sess };
        }
        useFloatingStore.getState().undockPanel(panelId, component || '', payload);
        try { model.doAction(Actions.deleteTab(panelId)); } catch { }
      },
    });

    if (component === 'terminal' && !tabNode.getId().startsWith('dock_agent_')) items.push({
      label: 'Rename',
      icon: <Pencil size={13} />,
      onClick: () => {
        setTabCtxMenu(null);
        setRenameState({
          tabId: tabNode.getId(),
          sessionId,
          currentName: tabNode.getName(),
          x: event.clientX,
          y: event.clientY,
        });
        setTimeout(() => renameInputRef.current?.select(), 50);
      },
    });

    items.push({ divider: true });

    items.push({
      label: 'Close',
      onClick: () => {
        setTabCtxMenu(null);
        const tabId = node.getId();
        if (component === 'spale-swarm') { void closeSwarmWorkspaceWindow(); return; }
        if (component === 'spale-memory') { void closeMemoryTab(tabId); return; }
        if (tabId.startsWith('dock_editor_')) {
          const tab = useDockStore.getState().openTabs.get(tabId);
          const filePath = tab?.filePath;
          const file = filePath ? useFileExplorerStore.getState().getOpenFile(filePath) : undefined;
          if (file?.isDirty) {
            void closeDirtyEditorTab(tabId, file);
            return;
          }
          if (filePath) useFileExplorerStore.getState().closeFile(filePath);
          useDockStore.getState().openTabs.delete(tabId);
          try { model.doAction(Actions.deleteTab(tabId)); } catch { }
          return;
        }
        if (sessionId) {
          window.spalestudio.terminalClose(sessionId);
          useTerminalStore.getState().removeSession(sessionId);
        }
        try { model.doAction(Actions.deleteTab(tabId)); } catch { }
      },
    });

    setTabCtxMenu({ x: event.clientX, y: event.clientY, items });
  }, [sessions, model, onEditAgent, closeDirtyEditorTab, closeMemoryTab, undockMemoryTab]);

  return (
    <div className="dock-layout-container" ref={dockHostRef} data-space-stage>
      {externalDrop && createPortal(
        <div className="fv-drop-outline" style={externalDrop} aria-hidden="true" />,
        document.body,
      )}
      <Layout
        ref={layoutRef}
        model={model}
        factory={factory}
        onAction={handleAction}
        onModelChange={handleModelChange}
        onRenderTab={onRenderTab}
        i18nMapper={(id, param) => (param === undefined ? tr(id) : tr(id) + param)}
        onRenderTabSet={onRenderTabSet}
        onAuxMouseClick={onAuxMouseClick}
        realtimeResize={true}
      />
      {tabCtxMenu && (
        <ContextMenu
          x={tabCtxMenu.x}
          y={tabCtxMenu.y}
          items={tabCtxMenu.items}
          onClose={() => setTabCtxMenu(null)}
        />
      )}
      {renameState && (
        <div
          className="dock-rename-overlay"
          onClick={() => setRenameState(null)}
        >
          <div
            className="dock-rename-dialog"
            style={{ left: renameState.x, top: renameState.y }}
            onClick={e => e.stopPropagation()}
          >
            <input
              ref={renameInputRef}
              className="dock-rename-input"
              defaultValue={renameState.currentName}
              autoFocus
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  const val = (e.target as HTMLInputElement).value.trim();
                  if (val && val !== renameState.currentName
                    && (!renameState.sessionId || useTerminalStore.getState().renameSession(renameState.sessionId, val))) {
                    try { model.doAction(Actions.renameTab(renameState.tabId, val)); } catch {}
                    useDockStore.getState().updateTabName(renameState.tabId, val);
                  }
                  setRenameState(null);
                }
                if (e.key === 'Escape') setRenameState(null);
              }}
              onBlur={() => setRenameState(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
};
