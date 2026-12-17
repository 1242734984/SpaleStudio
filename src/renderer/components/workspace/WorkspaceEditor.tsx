import React, { useEffect, useMemo, useRef } from 'react';
import { FolderOpen, MessageSquareText, Monitor, SlidersHorizontal, SquareTerminal, X } from 'lucide-react';
import { AgentAllocator, FillBar, isCustomBucket, type CustomCommand } from './AgentAllocator';
import { SshSidePanel } from './SshSidePanel';
import { useAgentAvailability, useAgentsThere } from './use-agent-availability';
import { ensureStageStyles } from './workspace-stage-styles';
import { NameTaken } from '../common/NameTaken';
import { useSshPanelStore } from '../../stores/ssh-panel-store';
import { gridShape } from '../../stores/dock-store';
import { getAgentCli } from '../../../shared/agent-clis';
import { planSpaceEdit, type LiveShell } from '../../lib/space-edit-plan';
import type { SshComputer } from '../../lib/ssh-computers';
import { SHELL_DIGITS_MOST, SHELL_SIZES, isShellSize, shellCount } from '../../lib/shell-count';
import './workspace-editor.css';


/** A small picture of a larger grid than this shows nothing more. */
const MINI_MOST = 20;

export interface WorkspaceEditorProps {
  name: string;
  onNameChange: (name: string) => void;
  nameError: string | null;
  nameSuggestion: string | null;
  folder: string;
  onChangeFolder: () => void;
  layout: number;
  onLayoutChange: (count: number) => void;
  allocation: Record<string, number>;
  onAllocationChange: (next: Record<string, number>) => void;
  customCommands: CustomCommand[];
  onCustomCommandsChange: (next: CustomCommand[]) => void;
  live: LiveShell[];
  skipPermissions: boolean;
  onSkipPermissionsChange: (on: boolean) => void;
  approval: 'ask' | 'edits' | 'auto';
  onApprovalChange: (value: 'ask' | 'edits' | 'auto') => void;
  agentView: 'terminal' | 'chat';
  onAgentViewChange: (view: 'terminal' | 'chat') => void;
  progress: string | null;
  error: string | null;
  onApply: () => void;
  onCancel: () => void;
  /** It makes a new SpaleSpace instead of changing the one that is open. */
  creating?: boolean;
  /** The other computer its shells are all on: the agents, the folder and the commands are that one's. */
  there?: SshComputer | null;
  /** The computers a new one can be opened on, when there is a choice. */
  computers?: readonly SshComputer[];
  onComputer?: (id: string) => void;
  /** Lets shells of other computers stand beside these. */
  onMix?: () => void;
  /** It is open in the SpaleStudio of that computer, not here; `full` when that one can also rename it and take permissions. */
  openThere?: { full: boolean };
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || path;
}

const MiniGrid: React.FC<{ count: number; dashed?: boolean }> = ({ count: wanted, dashed }) => {
  const count = Math.min(MINI_MOST, Math.max(1, wanted));
  const { cols, rows } = gridShape(count);
  return (
    <span className="stg-mini" aria-hidden="true"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {Array.from({ length: cols * rows }, (_, i) => (i < count ? <i key={i} className={dashed ? 'stg-dash' : undefined} /> : <span key={i} style={{ visibility: 'hidden' }} />))}
    </span>
  );
};

export const WorkspaceEditor: React.FC<WorkspaceEditorProps> = ({
  name, onNameChange, nameError, nameSuggestion, folder, onChangeFolder,
  layout, onLayoutChange, allocation, onAllocationChange, customCommands, onCustomCommandsChange, live,
  skipPermissions, onSkipPermissionsChange, approval, onApprovalChange, agentView, onAgentViewChange,
  progress, error, onApply, onCancel, creating = false, there = null, computers = [], onComputer, onMix, openThere,
}) => {
  useEffect(() => { ensureStageStyles(); }, []);
  const here = useAgentAvailability();
  const elsewhere = useAgentsThere(there);
  const available = there ? elsewhere.available : here;
  const count = Math.max(1, layout);
  const shape = gridShape(count);
  const busy = !!progress;

  const countRef = useRef(count);
  useEffect(() => { countRef.current = count; }, [count]);
  const setCount = (next: number) => {
    const clamped = shellCount(next);
    if (clamped === null || clamped === countRef.current) return;
    countRef.current = clamped;
    onLayoutChange(clamped);
  };

  const custom = !isShellSize(count);
  const countInput = useRef<HTMLInputElement>(null);

  const sshPanel = useSshPanelStore((s) => s.panel);
  useEffect(() => () => useSshPanelStore.getState().close(), []);

  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => { nameRef.current?.select(); }, []);

  const plan = useMemo(() => planSpaceEdit(live, count, allocation, customCommands), [live, count, allocation, customCommands]);
  const opens = plan.open.length + plan.plain;
  const closes = plan.close.length;
  const level = skipPermissions ? 'skip' : approval;
  const pick = (value: 'ask' | 'edits' | 'auto' | 'skip') => {
    if (value === 'skip') { onSkipPermissionsChange(true); return; }
    onSkipPermissionsChange(false);
    onApprovalChange(value);
  };
  const added = plan.open.filter((bucket) => {
    const row = isCustomBucket(bucket) ? customCommands.find((c) => c.id === bucket) : undefined;
    return !!(row ? row.ssh && getAgentCli(row.ssh.cli) : getAgentCli(bucket));
  }).length;
  const LEVELS: Array<{ id: 'ask' | 'edits' | 'auto' | 'skip'; label: string; what: string }> = [
    { id: 'ask', label: 'Safe', what: 'Agents ask before privileged file or command actions.' },
    { id: 'edits', label: 'Accept edits', what: 'File edits go through; commands still ask.' },
    { id: 'auto', label: 'Auto', what: 'The CLI’s own reviewer approves safe actions and asks about risky ones.' },
    { id: 'skip', label: 'Skip', what: 'Skip Permissions: each CLI starts with its own approval bypass. Only for your own projects.' },
  ];
  const canApply = !busy && !nameError;

  return (
    <div className="wed-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div className="wed" role="dialog" aria-modal="true" aria-labelledby="wed-title" aria-busy={busy}>
        <header className="wed-hd">
          <span className="wed-hd-mark" aria-hidden="true">{creating && there ? <Monitor size={16} strokeWidth={2} /> : <SlidersHorizontal size={16} strokeWidth={2} />}</span>
          <span className="wed-hd-txt">
            <h2 id="wed-title">{creating ? (there ? `New SpaleSpace on ${there.name}` : 'New SpaleSpace') : 'Edit SpaleSpace'}</h2>
            <span>{creating && there ? `Its terminals run on ${there.name} and stand here like any others.` : 'Shells that already match stay open, with what they are doing.'}</span>
          </span>
          {there && !creating && <span className="wed-where"><Monitor size={13} strokeWidth={2} aria-hidden="true" /><span>On {there.name}</span></span>}
          <button type="button" className="wed-x" onClick={onCancel} disabled={busy} aria-label="Close"><X size={16} strokeWidth={2} /></button>
        </header>

        {sshPanel ? (
          <div className="wed-task"><SshSidePanel panel={sshPanel} /></div>
        ) : (
          <div className="wed-body">
            <fieldset className="wed-fields" disabled={busy}>
            <div className="wed-side">
              {creating && there && computers.length > 1 && (
                <div className="wed-sec">
                  <span className="wed-label">Computer</span>
                  <div className="wed-seg" role="radiogroup" aria-label="Which computer it opens on">
                    {computers.map((one) => (
                      <button key={one.id} type="button" role="radio" aria-checked={one.id === there.id} className={`wed-seg-btn${one.id === there.id ? ' is-on' : ''}`} onClick={() => onComputer?.(one.id)}>
                        <Monitor size={13} aria-hidden="true" />{one.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="wed-sec">
                <label className="wed-label" htmlFor="wed-name">Name</label>
                <input id="wed-name" ref={nameRef} className="wed-input" value={name} spellCheck={false} autoComplete="off"
                  placeholder={creating ? 'SpaleSpace' : 'Not named yet'} readOnly={openThere?.full === false} onChange={(e) => onNameChange(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && canApply) { e.preventDefault(); onApply(); } }}
                  aria-invalid={!!nameError || undefined} aria-describedby={nameError ? 'wed-name-taken' : undefined} />
                <NameTaken id="wed-name-taken" message={nameError} suggestion={nameSuggestion} onUse={onNameChange} />
                {openThere?.full === false && there && <p className="wed-note">Update SpaleStudio on {there.name} to rename it from here.</p>}
              </div>

              <div className="wed-sec">
                <span className="wed-label">Working folder{there && <em className="wed-label-on">on {there.name}</em>}</span>
                <div className="wed-folder">
                  <FolderOpen size={15} strokeWidth={1.8} aria-hidden="true" />
                  {folder
                    ? <span className="wed-folder-txt" title={folder}><b>{basename(folder)}</b><span><bdi>{folder}</bdi></span></span>
                    : there ? <span className="wed-folder-txt"><b>Home</b><span className="is-said">{`Where a terminal opens on ${there.name}`}</span></span>
                    : <span className="wed-folder-txt"><span>No folder yet</span></span>}
                  <button type="button" className="wed-btn" onClick={onChangeFolder}>{creating ? 'Choose…' : 'Change…'}</button>
                </div>
                {there && !creating && <p className="wed-note">Terminals added now open in it. The ones open stay where they are.</p>}
              </div>

              <div className="wed-sec">
                <span className="wed-label">Shells <em>{shape.cols}×{shape.rows}</em></span>
                <div className="wed-tiles" role="radiogroup" aria-label="How many shells">
                  {SHELL_SIZES.map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={n === count} aria-label={`${n} shell${n === 1 ? '' : 's'}`}
                      className={`stg-tile wed-tile${n === count ? ' is-on' : ''}`} onClick={() => setCount(n)}>
                      <MiniGrid count={n} />
                      <span className="stg-n">{n}</span>
                    </button>
                  ))}
                  <button type="button" role="radio" aria-checked={custom} aria-label={custom ? `Custom: ${count} shells` : 'Custom: any number of shells'}
                    className={`stg-tile wed-tile${custom ? ' is-on' : ''}`} title="Any number of shells"
                    onClick={() => { if (!custom) setCount(countRef.current + 1); countInput.current?.focus(); countInput.current?.select(); }}>
                    <MiniGrid count={custom ? count : 5} dashed={!custom} />
                    <span className="stg-n is-word">Custom</span>
                  </button>
                </div>
                <div className="wed-count">
                  <span>Any number you like</span>
                  <span className="stg-step">
                    <button type="button" onClick={() => setCount(countRef.current - 1)} disabled={count <= 1} aria-label="One fewer shell">−</button>
                    <input ref={countInput} className="stg-count-input" type="number" inputMode="numeric" min={1} max={SHELL_DIGITS_MOST} value={count} aria-label="Number of shells"
                      onChange={(e) => { const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) setCount(n); }} />
                    <button type="button" onClick={() => setCount(countRef.current + 1)} disabled={count >= SHELL_DIGITS_MOST} aria-label="One more shell">+</button>
                  </span>
                </div>
              </div>

              {openThere?.full === false ? null : <div className="wed-sec">
                <span className="wed-label">{creating ? 'Agents start' : 'Agents added now start'}</span>
                <div className="wed-seg" role="radiogroup" aria-label="Permissions for agents added now">
                  {LEVELS.map((l) => (
                    <button key={l.id} type="button" role="radio" aria-checked={level === l.id} title={l.what}
                      className={`wed-seg-btn${level === l.id ? ' is-on' : ''}${l.id === 'skip' ? ' is-warn' : ''}`} onClick={() => pick(l.id)}>
                      {l.label}
                    </button>
                  ))}
                </div>
                <p className={`wed-note${level === 'skip' ? ' is-warn' : ''}`}>
                  {LEVELS.find((l) => l.id === level)?.what}
                  {creating ? '' : added === 0 ? ' Nothing here starts a new agent yet; the ones running keep how they started.' : ' The ones running keep how they started.'}
                </p>
                {!openThere && <div className="wed-seg" role="radiogroup" aria-label="Agents added now open as">
                  <button type="button" role="radio" aria-checked={agentView !== 'chat'} className={`wed-seg-btn${agentView !== 'chat' ? ' is-on' : ''}`}
                    title="Each agent works in its own terminal." onClick={() => onAgentViewChange('terminal')}>
                    <SquareTerminal size={13} aria-hidden="true" />Terminal
                  </button>
                  <button type="button" role="radio" aria-checked={agentView === 'chat'} className={`wed-seg-btn${agentView === 'chat' ? ' is-on' : ''}`}
                    title="Each agent opens as a chat. Any tile switches to its terminal from its header." onClick={() => onAgentViewChange('chat')}>
                    <MessageSquareText size={13} aria-hidden="true" />Chat
                  </button>
                </div>}
              </div>}
            </div>

            <div className="wed-main">
              {there && (elsewhere.asking || elsewhere.error) && (
                <p className={`wed-asking${elsewhere.error ? ' is-bad' : ''}`} role="status">
                  {elsewhere.error ? `${there.name} did not say which agents it has: ${elsewhere.error}` : `Asking ${there.name} which agents it has…`}
                </p>
              )}
              <FillBar terminals={count} allocation={allocation} onChange={onAllocationChange} customCommands={customCommands} available={available} />
              <AgentAllocator terminals={count} onTerminalsChange={setCount} allocation={allocation} onChange={onAllocationChange}
                customCommands={customCommands} onCustomCommandsChange={onCustomCommandsChange} available={available} there={there?.name} />
              {there && onMix && (
                <button type="button" className="wed-mix" onClick={onMix}>Add shells from this computer or another one too</button>
              )}
            </div>
            </fieldset>
          </div>
        )}

        <footer className="wed-ft">
          <span className="wed-change" role="status">
            {error ? <span className="wed-error" role="alert">{error}</span>
              : progress ? progress
              : creating ? <b>{there ? `Opens ${count} on ${there.name}` : `Opens ${count}`}</b>
              : opens === 0 && closes === 0 ? 'The shells stay as they are.'
              : (
                <>
                  {opens > 0 && <b>Opens {opens}</b>}
                  {opens > 0 && closes > 0 && ' · '}
                  {closes > 0 && <b className="is-closing">{opens > 0 ? 'closes' : 'Closes'} {closes}, the newest first</b>}
                </>
              )}
          </span>
          <button type="button" className="stg-btn is-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="stg-btn is-primary" onClick={onApply} disabled={!canApply} title={nameError ?? undefined}>
            {busy ? 'Working…' : !creating ? 'Apply changes' : there ? `Open on ${there.name}` : 'Open'}
          </button>
        </footer>
      </div>
    </div>
  );
};
