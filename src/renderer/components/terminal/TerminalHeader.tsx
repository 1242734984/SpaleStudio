import React, { useSyncExternalStore } from 'react';
import {
  X,
  Crosshair,
  Maximize2,
  Minimize2,
  Minus,
  Search,
  MessageSquareText,
  SquareTerminal,
  ShieldCheck,
  Shield,
  ExternalLink,
  Pin,
  PinOff,
  PanelLeft,
} from 'lucide-react';
import { AgentMark } from '../agents/AgentAvatar';
import { OpenMark, SshMark, openMarkKind } from '../layout/open-marks';
import { TerminalActions } from './menu/TerminalActions';
import { usePresenceStore, watchAgent } from '../../stores/presence-store';
import { usePairStore } from '../../stores/pair-store';
import { useTerminalRemoteStore } from '../../stores/terminal-remote-store';
import { remoteFolderLeaf, remoteSummary, remoteView } from '../../lib/terminal-remote';
import { sshComputers } from '../../stores/ssh-computers-store';
import { useSshLaunchStore } from '../../lib/ssh-launch';
import { openReviewPane } from '../right-panel/right-panel-store';
import { useNotificationStore } from '../../stores/notification-store';
import { subscribeTileConversations, tileTurnRunning } from '../../lib/tile-conversation';
import { terminalArchiveId } from '../../lib/terminal-io';
import { tileAutoOn } from '../../lib/agent-mode';
import { shownTitle, useTileTitle } from '../../lib/tile-titles';
import type { TerminalSession } from '../../../shared/types';

interface TerminalHeaderProps {
  session: TerminalSession;
  isFocused: boolean;
  isFullscreen: boolean;
  onClose: () => void;
  onMinimize: () => void;
  onToggleFullscreen: () => void;
  onSearchToggle: () => void;
  onToggleAutoAccept?: () => void;
  chatView?: boolean;
  onChatViewChange?: (chat: boolean) => void;
  onChatTabs?: () => void;
  chatTabsOpen?: boolean;
  onAllTerminals?: () => void;
  onDetach?: () => void;
  isFloating?: boolean;
  alwaysOnTop?: boolean;
  onTogglePin?: () => void;
  onDockBack?: () => void;
  onHeaderDragStart?: (e: React.DragEvent) => void;
  onHeaderDragEnd?: (e: React.DragEvent) => void;
  isRenaming?: boolean;
  renameValue?: string;
  onStartRename?: () => void;
  onRenameChange?: (value: string) => void;
  onRenameSubmit?: () => void;
  onRenameCancel?: () => void;
}

type HeaderState = 'working' | 'asking' | 'ended';
const STATE_WORD: Record<Exclude<HeaderState, 'working'>, string> = { asking: 'waiting for you', ended: 'ended' };

export function splitPath(cwd: string): { parent: string; leaf: string } {
  const trimmed = cwd.replace(/[\\/]+$/, '');
  const at = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (at <= 0 || at === trimmed.length - 1) return { parent: '', leaf: cwd };
  return { parent: trimmed.slice(0, at), leaf: trimmed.slice(at) };
}

export const TerminalHeader: React.FC<TerminalHeaderProps> = ({
  session,
  isFocused,
  isFullscreen,
  onClose,
  onMinimize,
  onToggleFullscreen,
  onSearchToggle,
  onToggleAutoAccept,
  chatView,
  onChatViewChange,
  onChatTabs,
  chatTabsOpen,
  onAllTerminals,
  onDetach,
  isFloating,
  alwaysOnTop,
  onTogglePin,
  onDockBack,
  onHeaderDragStart,
  onHeaderDragEnd,
  isRenaming,
  renameValue,
  onStartRename,
  onRenameChange,
  onRenameSubmit,
  onRenameCancel,
}) => {
  const canReorder = !isFloating && !!onHeaderDragStart;
  const containerStyle: React.CSSProperties | undefined = isFloating
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;
  const noDragStyle: React.CSSProperties | undefined = isFloating
    ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
    : undefined;

  const watching = usePresenceStore((s) => s.following === session.id);
  const watchPath = usePresenceStore((s) => s.byAgent[session.id]?.path ?? '');
  const watchFile = watchPath ? watchPath.split(/[\\/]/).filter(Boolean).pop() ?? '' : '';

  const pairWord = usePairStore((s) => {
    for (const p of Object.values(s.pairs)) {
      if (!p) continue;
      if (p.mainSessionId === session.id) return 'main';
      if (p.reviewerSessionId === session.id) return 'reviewer';
    }
    return null;
  });

  const archive = terminalArchiveId(session.id) ?? session.archiveId;
  const turnRunning = useSyncExternalStore(
    subscribeTileConversations,
    () => !!session.cliId && tileTurnRunning(session.id, archive, session.cliId),
    () => false,
  );
  const asking = useNotificationStore((s) => s.notifications.some((n) => n.sessionId === session.id && !!n.prompt));
  const state: HeaderState | null = !session.isActive ? 'ended' : asking ? 'asking' : turnRunning ? 'working' : null;

  const remoteEntry = useTerminalRemoteStore((s) => s.byId[session.id]);
  const remote = remoteEntry && session.isActive ? remoteView(remoteEntry.remote, remoteEntry.seen) : null;
  const where = remote ? (remoteFolderLeaf(remote.folder, remoteEntry?.remote.user || remoteEntry?.seen.user) || remote.address) : (session.cwd ?? '');
  const path = remote ? { parent: '', leaf: where } : splitPath(where);
  const remoteHost = remote ? (remote.device.split('@').pop() ?? '') : '';
  const remoteDevice = remoteHost && (session.name ?? '').replace(/ \d+$/, '').toLowerCase() !== remoteHost.toLowerCase()
    && !sshComputers().some((c) => c.name === (session.name ?? '').replace(/ \d+$/, '') && c.host.toLowerCase() === (remoteEntry?.remote.host ?? '').toLowerCase())
    ? remoteHost : '';
  const remoteCli = useSshLaunchStore((s) => s.cliBySession[session.id]);
  const title = shownTitle(useTileTitle(session));
  const mark = (
    <span className={`terminal-header-avatar${state ? ` is-${state}` : ''}`}>
      {session.type === 'agent' && (session.cliId || session.agentAvatar)
        ? (session.cliId
          ? <OpenMark kind={openMarkKind(session.cliId)} size={14} />
          : <AgentMark mark={session.agentAvatar} size={14} />)
        : <OpenMark kind={remote && remoteCli ? openMarkKind(remoteCli) : 'terminal'} size={14} />}
    </span>
  );

  return (
    <div className="terminal-header" data-state={state ?? undefined} style={containerStyle}>
      <div
        className={`terminal-header-info${canReorder ? ' draggable' : ''}`}
        draggable={canReorder && !isRenaming}
        onDragStart={canReorder ? onHeaderDragStart : undefined}
        onDragEnd={canReorder ? onHeaderDragEnd : undefined}
        title={canReorder
          ? 'Drag onto another terminal — edges rearrange the grid; drop in the middle to hand over your prompts (upper half) or a summary of this whole session (lower half)'
          : undefined}
      >
        {remote
          ? <span className="terminal-header-link">{mark}<span className="terminal-header-link-far"><SshMark size={15} /></span></span>
          : mark}
        <span className="terminal-header-labels">
          {isRenaming ? (
            <input
              className="terminal-header-rename"
              autoFocus
              value={renameValue ?? ''}
              aria-label="Terminal name"
              onChange={(e) => onRenameChange?.(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') onRenameSubmit?.();
                else if (e.key === 'Escape') onRenameCancel?.();
              }}
              onBlur={() => onRenameSubmit?.()}
            />
          ) : (
            <span
              className="terminal-session-name"
              onDoubleClick={onStartRename}
              title={onStartRename ? 'Double-click to rename' : undefined}
            >
              {session.name}
            </span>
          )}
          {pairWord && !isFloating && (
            <button
              type="button"
              className="terminal-header-pair"
              onClick={(e) => { e.stopPropagation(); openReviewPane(); }}
              onMouseDown={(e) => e.stopPropagation()}
              title="Open the pair's review thread"
            >
              {pairWord}
            </button>
          )}
          {state && state !== 'working' && (
            <span className={`terminal-header-state terminal-header-state--${state}`} role="status">{STATE_WORD[state]}</span>
          )}
          {remote && (
            <span className="terminal-header-remote" title={remoteSummary(remote, session.cwd ?? '')}>
              <span className="terminal-header-remote-word">SSH</span>
              {remoteDevice && <span className="terminal-header-remote-device">{remoteDevice}</span>}
            </span>
          )}
          {where && (
            <span className="terminal-session-path" title={remote ? remoteSummary(remote, session.cwd ?? '') : session.cwd}>
              {path.parent && <span className="terminal-path-parent">{path.parent}</span>}
              <span className="terminal-path-leaf">{path.leaf}</span>
            </span>
          )}
          {title && <span className="terminal-session-title" title={title}>{title}</span>}
        </span>
      </div>

      <div className={`terminal-header-actions${isFloating ? ' terminal-header-actions--floating' : ''}`} style={noDragStyle}>
        <span className="terminal-header-group">
          {isFloating && onTogglePin && (
            <button
              className={`terminal-header-btn ${alwaysOnTop ? 'auto-accept-active' : ''}`}
              onClick={onTogglePin}
              title={alwaysOnTop ? 'Unpin (allow behind other windows)' : 'Pin (always on top)'}
              aria-label={alwaysOnTop ? 'Unpin window' : 'Pin window'}
              aria-pressed={!!alwaysOnTop}
            >
              {alwaysOnTop ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
          )}
          {isFloating && onDockBack && (
            <button
              className="terminal-header-btn"
              onClick={onDockBack}
              title="Dock back into main window"
              aria-label="Dock back"
            >
              <PanelLeft size={14} />
            </button>
          )}
        </span>
        <span className="terminal-header-group">
          {session.type === 'agent' && onToggleAutoAccept && (
            <button
              className={`terminal-header-btn ${tileAutoOn(session) ? 'auto-accept-active' : ''}`}
              onClick={onToggleAutoAccept}
              title={tileAutoOn(session)
                ? 'Auto mode ON (click to turn off)'
                : 'Auto mode OFF (click to turn on)'}
              aria-label="Toggle auto mode"
            >
              {tileAutoOn(session) ? <ShieldCheck size={14} /> : <Shield size={14} />}
            </button>
          )}
        </span>
        <span className="terminal-header-group">
          {onChatViewChange && (
            <div className="terminal-view-switch" role="group" aria-label="Agent view" data-chat={chatView ? 'true' : undefined}>
              <button type="button" aria-pressed={!chatView} aria-label="Show as terminal"
                title={onAllTerminals ? 'Terminal\nDouble-click: every agent back to its terminal' : 'Terminal'}
                onClick={() => onChatViewChange(false)} onDoubleClick={onAllTerminals}><SquareTerminal size={13} /></button>
              <button type="button" aria-pressed={!!chatView} aria-label="Show as chat"
                title={onChatTabs ? `Chat\nDouble-click: ${chatTabsOpen ? 'add this agent to the chat tabs' : 'every agent as chat tabs'} (Ctrl+Alt+C)` : 'Chat: the same agent, not saved as a chat'}
                onClick={() => onChatViewChange(true)} onDoubleClick={onChatTabs}><MessageSquareText size={13} /></button>
            </div>
          )}
        </span>
        <span className="terminal-header-group">
          {session.type === 'agent' && !isFloating && (
            <button
              className={`terminal-header-btn ${watching ? 'auto-accept-active' : ''}`}
              onClick={() => watchAgent(session.id)}
              title={watching
                ? `Following ${session.name}${watchFile ? ` — ${watchFile}` : ''}
Click to stop`
                : 'Watch where this agent is working'}
              aria-label="Watch where this agent is working"
              aria-pressed={watching}
            >
              <Crosshair size={14} />
            </button>
          )}
          <button
            className="terminal-header-btn"
            onClick={onSearchToggle}
            title="Search (Ctrl+F)"
            aria-label="Search in terminal"
          >
            <Search size={14} />
          </button>
          <TerminalActions session={session} isFloating={isFloating} />
        </span>
        <span className="terminal-header-group">
          {onDetach && !isFloating && (
            <button
              className="terminal-header-btn"
              onClick={onDetach}
              title="Detach to separate window"
              aria-label="Detach terminal to window"
            >
              <ExternalLink size={14} />
            </button>
          )}
          <button
            className="terminal-header-btn"
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'Restore' : 'Fullscreen'}
            aria-label="Toggle fullscreen"
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            className="terminal-header-btn"
            onClick={onMinimize}
            title="Minimize"
            aria-label="Minimize terminal"
          >
            <Minus size={14} />
          </button>
          <button
            className="terminal-header-btn terminal-header-btn--close"
            onClick={onClose}
            title="Close (Exit)"
            aria-label="Close terminal"
          >
            <X size={14} />
          </button>
        </span>
      </div>
    </div>
  );
};
