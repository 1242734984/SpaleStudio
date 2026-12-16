import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { LayoutGrid } from 'lucide-react';
import { Actions } from 'flexlayout-react';
import { useOpenWorkspacesStore, type ToolKind } from '../../stores/open-workspaces-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useEnhancedWorkspaceStore } from '../../stores/enhanced-workspace-store';
import { useTerminalStore } from '../../stores/terminal-store';
import { useToastStore } from '../../stores/toast-store';
import { useDestinationStore } from '../../stores/destination-store';
import { usePresence } from '../../hooks/usePresence';
import { Mark as HomeMark } from './home-marks';
import { currentPlace, type Place } from './places';
import { toggleFullScreen } from '../../lib/full-screen';


const STYLE_ID = 'spale-navigate-styles';
const stylesheet = `
  .nav-menu { position: fixed; z-index: 1200; min-width: 262px; padding: 8px; border-radius: var(--radius-lg); background: var(--bg-secondary); border: 1px solid var(--border-primary); box-shadow: 0 18px 44px -18px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(var(--accent-rgb), 0.06); animation: nav-in 140ms var(--ease-out); transform-origin: top right; }
  @keyframes nav-in { from { opacity: 0; transform: translateY(-4px) scale(0.98); } to { opacity: 1; transform: none; } }
  .nav-menu.is-leaving { animation: nav-out var(--dur-fast) var(--ease-in) both; pointer-events: none; }
  @keyframes nav-out { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateY(-3px) scale(0.985); } }
  .nav-item { animation: nav-item-in var(--dur-quick) var(--ease-out) both; animation-delay: calc(var(--i, 0) * 22ms); }
  @keyframes nav-item-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .nav-menu, .nav-menu.is-leaving, .nav-item { animation: none; } }
  .nav-eyebrow { padding: 6px 10px 8px; font-size: 10px; font-weight: 600; letter-spacing: var(--tracking-caps, 0.08em); text-transform: uppercase; color: var(--text-quaternary); }
  .nav-item { display: grid; grid-template-columns: 26px 1fr auto; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: none; border-radius: var(--radius-md); background: transparent; color: var(--text-secondary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; transition: background-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out); }
  .nav-item:hover, .nav-item:focus-visible { background: var(--bg-hover); color: var(--text-primary); outline: none; }
  .nav-item.is-on { background: rgba(var(--accent-rgb), 0.12); color: var(--text-primary); }
  .nav-item.is-on .nav-mark { color: var(--text-accent); background: rgba(var(--accent-rgb), 0.14); border-color: rgba(var(--accent-rgb), 0.3); }
  .nav-mark { width: 26px; height: 26px; border-radius: 7px; display: grid; place-items: center; color: var(--text-tertiary); background: var(--bg-tertiary); border: 1px solid var(--border-secondary); transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out); }
  .nav-item:hover .nav-mark { color: var(--text-primary); }
  .nav-keys { font-family: var(--font-mono); font-size: 10px; color: var(--text-quaternary); padding: 2px 6px; border-radius: 5px; border: 1px solid var(--border-secondary); background: var(--bg-primary); }
  .nav-rule { height: 1px; margin: 6px 4px; background: var(--border-secondary); }
  .topbar-nav-btn { width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border: none; background: none; color: var(--text-secondary); border-radius: var(--radius-md); cursor: pointer; transition: color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out); }
  .topbar-nav-btn:hover, .topbar-nav-btn.active { color: var(--text-primary); background: var(--bg-hover); }
`;

const Mark = {
  terminal: (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2" /><path d="M5 6.2 7.2 8 5 9.8" /><path d="M8.6 9.8h2.6" />
    </svg>
  ),
  board: (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="3.2" height="11" rx="1" /><rect x="6.4" y="2.5" width="3.2" height="7.5" rx="1" /><rect x="10.8" y="2.5" width="3.2" height="9.2" rx="1" />
    </svg>
  ),
  memory: (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="4" cy="4.5" r="1.6" /><circle cx="12" cy="4.5" r="1.6" /><circle cx="8" cy="12" r="1.6" /><path d="M5.4 5.4 7 10.4M10.6 5.4 9 10.4M5.6 4.5h4.8" />
    </svg>
  ),
  fullscreen: (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
    </svg>
  ),
};

function keysFor(id: string): string | null {
  const s = useSettingsStore.getState().settings.shortcuts?.find((x) => x.id === id);
  return s?.keys ?? null;
}

export const NavigateMenu: React.FC = () => {
  useEffect(() => {
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement('style');
    el.id = STYLE_ID; el.textContent = stylesheet;
    document.head.appendChild(el);
  }, []);

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { mounted, leaving } = usePresence(open, 160);
  const place = mounted ? currentPlace() : 'terminal';

  const openMenu = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
    setOpen((v) => !v);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const go = (fn: () => void) => () => { setOpen(false); fn(); };
  const go2 =(kind: ToolKind) => useOpenWorkspacesStore.getState().goToTool(kind);
  const toTerminal = () => {
    const hasWorkspace = !!useEnhancedWorkspaceStore.getState().currentWorkspaceId
      || useTerminalStore.getState().sessions.some((s) => !s.background);
    if (!hasWorkspace) {
      useToastStore.getState().addToast('error', 'No workspace is open. Make one first — the + in the sidebar, or SpaleSpace.');
      return;
    }
    useDestinationStore.getState().close();
    window.dispatchEvent(new CustomEvent('spalestudio:new-terminal'));
  };

  const items: Array<{ id: Place | 'fullscreen' | 'space'; label: string; mark: React.ReactNode; keys: string | null; run: () => void }> = [
    { id: 'terminal', label: 'Terminal', mark: Mark.terminal, keys: keysFor('nextTerminal'), run: toTerminal },
    { id: 'space', label: 'SpaleSpace', mark: HomeMark.space, keys: null, run: () => { window.dispatchEvent(new CustomEvent('spalestudio:new-workspace')); } },
    { id: 'board', label: 'SpaleBoard', mark: Mark.board, keys: null, run: () => { void go2('board'); } },
    { id: 'memory', label: 'SpaleMemory', mark: Mark.memory, keys: null, run: () => { void go2('memory'); } },
    { id: 'emulator', label: 'Emulator', mark: HomeMark.emulator, keys: null, run: () => { void go2('emulator'); } },
  ];

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`topbar-nav-btn no-drag${open ? ' active' : ''}`}
        onClick={openMenu}
        title="Navigate"
        aria-label="Navigate"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <LayoutGrid size={16} />
      </button>
      {mounted && ReactDOM.createPortal(
        <div ref={menuRef} className={`nav-menu${leaving ? ' is-leaving' : ''}`} role="menu" style={{ top: pos.top, right: pos.right }}>
          <div className="nav-eyebrow">Navigate</div>
          {items.map((it, i) => (
            <button key={it.id} type="button" role="menuitem" className={`nav-item${place === it.id ? ' is-on' : ''}`} style={{ '--i': i } as React.CSSProperties} onClick={go(it.run)}>
              <span className="nav-mark">{it.mark}</span>
              <span>{it.label}</span>
              {it.keys && <span className="nav-keys">{it.keys}</span>}
            </button>
          ))}
          <div className="nav-rule" />
          <button type="button" role="menuitem" className="nav-item" style={{ '--i': items.length } as React.CSSProperties} onClick={go(() => { void toggleFullScreen(); })}>
            <span className="nav-mark">{Mark.fullscreen}</span><span>Toggle fullscreen</span>
            <span className="nav-keys">F11</span>
          </button>
        </div>,
        document.body,
      )}
    </>
  );
};
