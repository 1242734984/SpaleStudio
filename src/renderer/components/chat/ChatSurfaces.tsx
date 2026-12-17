import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileDiff, Files, Globe, Monitor, PanelRight, Smartphone, SquareTerminal } from 'lucide-react';
import { discoverRepository, getStatus } from '../right-panel/git-bridge';
import { useRightPanelStore, type RightPanelView } from '../right-panel/right-panel-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useRemoteStudio } from '../../stores/remote-studio-store';
import { useChatHost } from '../../lib/chat-host';
import './chat-surfaces.css';


type Surface = { view: RightPanelView; label: string; Icon: typeof Globe; hint: string };

const SURFACES: readonly Surface[] = [
  { view: 'git', label: 'Changes', Icon: FileDiff, hint: 'What changed in this folder: the diff, and the way to commit it' },
  { view: 'browser', label: 'Browser', Icon: Globe, hint: "This chat's own Browser" },
  { view: 'terminal', label: 'Terminal', Icon: SquareTerminal, hint: 'A shell in this folder' },
  { view: 'editor', label: 'Files', Icon: Files, hint: "The folder's files, and an editor for them" },
  { view: 'emulator', label: 'Emulator', Icon: Smartphone, hint: 'The Android emulator' },
  { view: 'computers', label: 'Computers', Icon: Monitor, hint: 'The files on your other computers: send, bring here, rename, delete' },
];

/** What can stand beside a chat on another computer: its terminals and files. The rest of the list is of this one. */
const THERE: readonly RightPanelView[] = ['browser', 'terminal', 'editor'];

const LIST_FROM = 1120;
const MARKS_FROM = 832;
const RECHECK_MS = 20_000;

interface FolderChanges { repo: boolean; branch: string | null; changed: number }

function useFolderChanges(folder: string | null, pulse: unknown): FolderChanges | null {
  const [state, setState] = useState<{ folder: string | null; value: FolderChanges | null }>({ folder, value: null });
  useEffect(() => {
    if (!folder) return undefined;
    let stopped = false;
    let running = false;
    const read = async (asked = true) => {
      if (running || stopped || document.visibilityState !== 'visible' || (!asked && !document.hasFocus())) return;
      running = true;
      try {
        const found = await discoverRepository(folder);
        const status = found.isRepository ? await getStatus(found.repoRoot ?? folder) : null;
        if (!stopped) setState({ folder, value: status ? { repo: true, branch: status.branch ?? found.branch, changed: status.files.length } : { repo: false, branch: null, changed: 0 } });
      } catch {
        if (!stopped) setState({ folder, value: { repo: false, branch: null, changed: 0 } });
      } finally { running = false; }
    };
    void read();
    const timer = window.setInterval(() => { void read(false); }, RECHECK_MS);
    const onLook = () => { void read(); };
    window.addEventListener('focus', onLook);
    document.addEventListener('visibilitychange', onLook);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onLook);
      document.removeEventListener('visibilitychange', onLook);
    };
  }, [folder, pulse]);
  return state.folder === folder ? state.value : null;
}

export function folderName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const at = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return (at >= 0 ? trimmed.slice(at + 1) : trimmed) || trimmed || path;
}

export function toggleSurface(view: RightPanelView): void {
  const panel = useRightPanelStore.getState();
  if (!panel.collapsed && panel.displayedView?.view === view) { panel.setCollapsed(true); return; }
  panel.setView(view);
  panel.setCollapsed(false);
}

export const ChatSurfaces: React.FC<{
  folder: string | null;
  pulse?: unknown;
}> = ({ folder, pulse }) => {
  const node = useRef<HTMLDivElement>(null);
  const [shape, setShape] = useState<'list' | 'marks' | 'button'>('button');
  const [open, setOpen] = useState(false);
  const shown = useRightPanelStore((s) => (s.collapsed ? null : s.displayedView?.view ?? null));
  const { computer, computerId } = useChatHost();
  const changes = useFolderChanges(computer ? null : folder, pulse);
  const hasComputers = useSettingsStore((s) => (s.settings.sshComputers?.length ?? 0) > 0);

  useLayoutEffect(() => {
    const pane = node.current?.parentElement;
    if (!pane) return undefined;
    const measure = () => {
      const width = pane.clientWidth;
      setShape(width >= LIST_FROM ? 'list' : width >= MARKS_FROM ? 'marks' : 'button');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (shape !== 'button') setOpen(false); }, [shape]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: PointerEvent) => { if (!node.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); };
  }, [open]);

  const press = (view: RightPanelView) => {
    setOpen(false);
    if (!computer || view === 'browser') { toggleSurface(view); return; }
    if (view === 'terminal') { useRemoteStudio.getState().go({ kind: 'terminals' }); return; }
    // Brought when it is used: the chats in terminals have this list too, and never another computer's files.
    void import('../workspace/RemoteExplorer').then(({ useRemoteExplorerStore }) => { useRemoteExplorerStore.getState().show(computerId); toggleSurface('computers'); });
  };
  const isShown = (view: RightPanelView) => shown === (computer && view === 'editor' ? 'computers' : view);
  const named = shape === 'list' || (shape === 'button' && open);
  const list = (shape !== 'button' || open) && (
    <div className="chs-list" role="group" aria-label="Beside this chat">
      {named && folder && (
        <div className="chs-where" title={folder}>
          <span className="chs-where-name">On {folderName(folder)}</span>
          {changes?.branch && <span className="chs-where-branch" title={`Branch ${changes.branch}`}>{changes.branch}</span>}
        </div>
      )}
      {SURFACES.filter((surface) => (computer ? THERE.includes(surface.view) : surface.view !== 'computers' || hasComputers)).map(({ view, label, Icon, hint }) => {
        const noRepo = view === 'git' && (!folder || changes?.repo === false);
        const count = view === 'git' && changes?.repo ? changes.changed : 0;
        const title = noRepo ? (folder ? 'This folder is not a git repository' : 'This chat has no folder yet')
          : count > 0 ? `${label}: ${count} ${count === 1 ? 'file differs' : 'files differ'} from the last commit` : `${label}: ${computer && view === 'terminal' ? `The terminals on ${computer}` : computer && view === 'editor' ? `The files on ${computer}` : hint}`;
        return (
          <button key={view} type="button" className={`chs-row${isShown(view) ? ' is-on' : ''}`} data-surface={view}
            aria-pressed={isShown(view)} aria-label={count > 0 ? `${label}, ${count} changed` : label} title={title} disabled={noRepo}
            onClick={() => press(view)}>
            <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
            {named && <span className="chs-row-name">{label}</span>}
            {count > 0 && <span className="chs-row-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
          </button>
        );
      })}
    </div>
  );

  return (
    <div ref={node} className={`chs chs--${shape}${open ? ' is-open' : ''}`} data-chat-surfaces={shape}>
      {shape === 'button' && (
        <button type="button" className={`chs-toggle${shown ? ' is-on' : ''}`} aria-expanded={open} aria-label="Changes, Browser, Terminal and Files for this chat"
          title="Beside this chat: Changes, Browser, Terminal, Files" onClick={() => setOpen((value) => !value)}>
          <PanelRight size={15} strokeWidth={1.75} aria-hidden="true" />
          {!!changes?.changed && <span className="chs-toggle-dot" aria-hidden="true" />}
        </button>
      )}
      {list}
    </div>
  );
};
