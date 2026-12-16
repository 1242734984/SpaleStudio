import { useEffect } from 'react';
import { useSettingsStore } from '../stores/settings-store';
import { useCommandPaletteStore } from '../stores/command-palette-store';
import { useProjectStore } from '../stores/project-store';
import { useDockStore } from '../stores/dock-store';
import { useRunnerStore } from '../stores/runner-store';
import { useFileExplorerStore } from '../stores/file-explorer-store';
import { useRightPanelStore } from '../components/right-panel/right-panel-store';
import { requestExplorerFocus } from '../components/files/explorer-focus';
import { TabSetNode, TabNode, Actions } from 'flexlayout-react';
import { jumpToChatTab, stepChatTab, toggleChatTabs } from '../lib/chat-deck';
import { toggleFullScreen } from '../lib/full-screen';

interface ShortcutActions {
  onNewTerminal: () => void;
  onSplitRight: () => void;
  onSplitDown: () => void;
  onToggleSidebar: () => void;
}

export function parseShortcut(keys: string): { ctrl: boolean; shift: boolean; alt: boolean; key: string } {
  const parts = keys.toLowerCase().split('+');
  return {
    ctrl: parts.includes('ctrl'),
    shift: parts.includes('shift'),
    alt: parts.includes('alt'),
    key: parts[parts.length - 1],
  };
}

export function matchesShortcut(
  e: KeyboardEvent,
  shortcut: { ctrl: boolean; shift: boolean; alt: boolean; key: string }
): boolean {
  const eventKey = e.key.toLowerCase() === ' ' ? 'space' : e.key.toLowerCase();
  return (
    e.ctrlKey === shortcut.ctrl &&
    e.shiftKey === shortcut.shift &&
    e.altKey === shortcut.alt &&
    eventKey === shortcut.key
  );
}

export function useShortcuts(actions: ShortcutActions): void {
  const { settings, openSettings } = useSettingsStore();
  const { toggle: togglePalette } = useCommandPaletteStore();
  const { saveProject, saveProjectAs } = useProjectStore();

  useEffect(() => {
    const shortcutMap = new Map(settings.shortcuts.map((s) => [s.id, parseShortcut(s.keys)]));

    const handleKeyDown = (e: KeyboardEvent) => {
      const paletteShortcut = shortcutMap.get('commandPalette');
      if (paletteShortcut && matchesShortcut(e, paletteShortcut)) {
        e.preventDefault();
        togglePalette();
        return;
      }

      const settingsShortcut = shortcutMap.get('openSettings');
      if (settingsShortcut && matchesShortcut(e, settingsShortcut)) {
        e.preventDefault();
        openSettings();
        return;
      }

      const swarmShortcut = shortcutMap.get('openSwarmBuilder');
      if (swarmShortcut && matchesShortcut(e, swarmShortcut)) {
        e.preventDefault();
        useDockStore.getState().toggleSwarm();
        window.dispatchEvent(new CustomEvent('spalestudio:open-swarm-builder'));
        return;
      }

      const newTermShortcut = shortcutMap.get('newTerminal');
      if (newTermShortcut && matchesShortcut(e, newTermShortcut)) {
        e.preventDefault();
        actions.onNewTerminal();
        return;
      }

      const sidebarShortcut = shortcutMap.get('toggleSidebar');
      if (sidebarShortcut && matchesShortcut(e, sidebarShortcut)) {
        e.preventDefault();
        actions.onToggleSidebar();
        return;
      }

      const chatTabsShortcut = shortcutMap.get('toggleChatTabs');
      if (chatTabsShortcut && matchesShortcut(e, chatTabsShortcut)) {
        e.preventDefault();
        toggleChatTabs();
        return;
      }

      const rightPanelShortcut = shortcutMap.get('toggleRightPanel');
      if (rightPanelShortcut && matchesShortcut(e, rightPanelShortcut)) {
        e.preventDefault();
        useRightPanelStore.getState().toggleCollapsed();
        return;
      }

      const focusExplorerShortcut = shortcutMap.get('focusExplorer');
      if (focusExplorerShortcut && matchesShortcut(e, focusExplorerShortcut)) {
        e.preventDefault();
        const dock = useDockStore.getState();
        if (!dock.isExplorerOpen()) dock.toggleExplorer();
        requestExplorerFocus();
        return;
      }

      const saveShortcut = shortcutMap.get('saveProject');
      if (saveShortcut && matchesShortcut(e, saveShortcut)) {
        e.preventDefault();
        saveProject();
        return;
      }

      const saveAsShortcut = shortcutMap.get('saveProjectAs');
      if (saveAsShortcut && matchesShortcut(e, saveAsShortcut)) {
        e.preventDefault();
        saveProjectAs();
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        void toggleFullScreen();
        return;
      }

      if (e.key === 'F5' && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const runner = useRunnerStore.getState();
        const fileStore = useFileExplorerStore.getState();
        if (runner.activeConfigId) {
          runner.runConfig(runner.activeConfigId);
        } else if (fileStore.activeFilePath) {
          runner.runActiveFile(fileStore.activeFilePath, fileStore.rootPath || '.');
        }
        return;
      }

      if (e.key === 'F5' && !e.ctrlKey && e.shiftKey && !e.altKey) {
        e.preventDefault();
        const runner = useRunnerStore.getState();
        if (runner.activeTaskId) runner.stopTask(runner.activeTaskId);
        return;
      }

      if (e.key === 'F5' && e.ctrlKey && e.shiftKey && !e.altKey) {
        e.preventDefault();
        const runner = useRunnerStore.getState();
        if (runner.activeTaskId) runner.restartTask(runner.activeTaskId);
        return;
      }

      const buildShortcut = shortcutMap.get('buildActiveFile');
      if (buildShortcut && matchesShortcut(e, buildShortcut)) {
        e.preventDefault();
        const runner = useRunnerStore.getState();
        const fileStore = useFileExplorerStore.getState();
        if (fileStore.activeFilePath) {
          runner.buildActiveFile(fileStore.activeFilePath, fileStore.rootPath || '.');
        }
        return;
      }

      const model = useDockStore.getState().model;

      if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        if (stepChatTab(e.shiftKey ? -1 : 1)) return;
        let activeTabset: TabSetNode | null = null;
        model.visitNodes(node => {
          if (node.getType() === 'tabset' && (node as TabSetNode).isActive()) {
            activeTabset = node as TabSetNode;
          }
        });
        if (activeTabset) {
          const children = (activeTabset as TabSetNode).getChildren() as TabNode[];
          const selectedNode = (activeTabset as TabSetNode).getSelectedNode();
          if (children.length > 1 && selectedNode) {
            const currentIdx = children.indexOf(selectedNode as TabNode);
            const nextIdx = e.shiftKey
              ? (currentIdx - 1 + children.length) % children.length
              : (currentIdx + 1) % children.length;
            model.doAction(Actions.selectTab(children[nextIdx].getId()));
            useDockStore.getState().bump();
          }
        }
        return;
      }

      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        if (jumpToChatTab(parseInt(e.key) - 1)) return;
        let activeTabset: TabSetNode | null = null;
        model.visitNodes(node => {
          if (node.getType() === 'tabset' && (node as TabSetNode).isActive()) {
            activeTabset = node as TabSetNode;
          }
        });
        if (activeTabset) {
          const children = (activeTabset as TabSetNode).getChildren() as TabNode[];
          const idx = parseInt(e.key) - 1;
          if (idx < children.length) {
            model.doAction(Actions.selectTab(children[idx].getId()));
            useDockStore.getState().bump();
          }
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [settings.shortcuts, actions, togglePalette, openSettings, saveProject, saveProjectAs]);

  useEffect(() => {
    const sub = window.spalestudio?.onShortcutTriggered;
    if (typeof sub !== 'function') return;

    const off = sub((id) => {
      const dock = useDockStore.getState();
      switch (id) {
        case 'toggleOverlay':
          void window.spalestudio?.overlayToggle?.();
          break;
        case 'openClaudeTerminal':
          try { void window.spalestudio?.claudeCodeLaunchTerminal?.(); } catch { }
          break;
        default:
          break;
      }
    });

    return off;
  }, []);

  useEffect(() => {
    const sub = window.spalestudio?.onTrayAction;
    if (typeof sub !== 'function') return;

    const off = sub((action) => {
      switch (action) {
        case 'openSpaleStudio':
          break;
        case 'openTerminal':
          try { void window.spalestudio?.claudeCodeLaunchTerminal?.(); } catch { }
          break;
        case 'openSettings':
          useSettingsStore.getState().openSettings();
          break;
        default:
          break;
      }
    });

    return off;
  }, []);
}
