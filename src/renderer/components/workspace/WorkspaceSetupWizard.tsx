import { SPACE_SETUP_STEPS } from '../../lib/workspace-wizard-steps';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, Clock, ChevronLeft, ChevronRight, MessageSquareText, SquareTerminal } from 'lucide-react';
import { AgentAllocator, FillBar, sshRowLabel, type CustomCommand } from './AgentAllocator';
import { useSshComputers } from '../../stores/ssh-computers-store';
import { useSshPanelStore } from '../../stores/ssh-panel-store';
import { SshSidePanel } from './SshSidePanel';
import { SSH_PLAIN } from '../../lib/ssh-computers';
import { POWERSHELL_BUCKET } from '../../lib/powershell';
import { WorkspaceStage, type StageShell } from './WorkspaceStage';
import { WorkspaceStartStep } from './WorkspaceStartStep';
import { SpaceChooser } from './SpaceChooser';
import { ensureStageStyles } from './workspace-stage-styles';
import { NameTaken } from '../common/NameTaken';
import { useAgentAvailability } from './use-agent-availability';
import { SPACE_PRESETS, applyPreset, type SpacePresetId } from './space-presets';
import { SHELL_DIGITS_MOST, SHELL_SIZES, isShellSize, shellCount } from '../../lib/shell-count';
import {
  buildLaunchSummary, numberWord, shortCommand, summaryText,
  type SummaryPart,
} from './space-summary';
import { AGENT_CLIS, AGENT_CMD, getAgentCli } from '../../../shared/agent-clis';
import { cliDisplayName, isCliRenamed, useCliNames } from '../../lib/cli-names';
import { gridShape } from '../../stores/dock-store';



export interface WorkspaceSetupWizardProps {
  step: 'start' | 'open' | 'layout' | 'agents';
  mode?: 'create' | 'edit';
  workspaceName?: string;
  onWorkspaceNameChange?: (v: string) => void;
  workspaceNameError?: string | null;
  workspaceNameSuggestion?: string | null;
  folder: string;
  recentFolders?: string[];
  presets?: Array<{ id: string; name: string; terminals: number }>;
  layout: number;
  allocation: Record<string, number>;
  onStepChange: (s: 'start' | 'open' | 'layout' | 'agents') => void;
  onOpenSaved?: (workspaceId: string) => void;
  withStart?: boolean;
  onPickSpace?: () => void;
  onPickSwarm?: () => void;
  onQuickTerminal?: () => void;
  quickTerminalKeys?: string;
  onSshTerminal?: (computerId: string) => void;
  onSshSetup?: () => void;
  onPickFolder: () => void;
  onPickRecent: (p: string) => void;
  onPickPreset: (id: string) => void;
  onLayoutChange: (n: number) => void;
  onAllocationChange: (a: Record<string, number>) => void;
  onPairChange?: (pair: { mainIndex: number; reviewerIndex: number } | null) => void;
  customCommands?: CustomCommand[];
  onCustomCommandsChange?: (next: CustomCommand[]) => void;
  swarmGoal?: string;
  onSwarmGoalChange?: (v: string) => void;
  skipPermissions?: boolean;
  onSkipPermissionsChange?: (on: boolean) => void;
  approval?: 'ask' | 'edits' | 'auto';
  onApprovalChange?: (value: 'ask' | 'edits' | 'auto') => void;
  agentView?: 'terminal' | 'chat';
  onAgentViewChange?: (view: 'terminal' | 'chat') => void;
  launchProgress?: string | null;
  launchError?: string | null;
  onLaunch: () => void;
  onSkip: () => void;
  onBack: () => void;
}


/** A small picture of a larger grid than this shows nothing more. */
const MINI_MOST = 30;

function basename(p: string): string {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

const MiniGrid: React.FC<{ count: number; dashed?: boolean }> = ({ count: wanted, dashed }) => {
  const count = Math.min(MINI_MOST, Math.max(1, wanted));
  const { cols, rows } = gridShape(count);
  const total = cols * rows;
  return (
    <span
      className="stg-mini"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
      }}
      aria-hidden="true"
    >
      {Array.from({ length: total }, (_, i) =>
        i < count ? (
          <i key={i} className={dashed ? 'stg-dash' : undefined} />
        ) : (
          <span key={i} style={{ visibility: 'hidden' }} />
        ),
      )}
    </span>
  );
};

const Summary: React.FC<{ parts: SummaryPart[] }> = ({ parts }) => (
  <div className="stg-summary" title={summaryText(parts)}>
    {parts.map((p, i) => {
      if (p.kind === 'cli') return <i key={i}>{p.text}</i>;
      if (p.kind === 'name') return <u key={i}>{p.text}</u>;
      if (p.kind === 'count') return <b key={i}>{p.text}</b>;
      if (p.kind === 'path') return <span key={i} className="stg-mono">{p.text}</span>;
      return <React.Fragment key={i}>{p.text}</React.Fragment>;
    })}
  </div>
);


export const WorkspaceSetupWizard: React.FC<WorkspaceSetupWizardProps> = ({
  withStart, onPickSpace, onPickSwarm, onQuickTerminal, quickTerminalKeys, onSshTerminal, onSshSetup,
  step,
  mode = 'create',
  swarmGoal,
  onSwarmGoalChange,
  skipPermissions = false,
  onSkipPermissionsChange,
  approval = 'ask',
  onApprovalChange,
  agentView = 'terminal',
  onAgentViewChange,
  workspaceName = '',
  onWorkspaceNameChange,
  folder,
  recentFolders = [],
  presets = [],
  layout,
  allocation,
  onStepChange,
  onOpenSaved,
  onPickFolder,
  onPickRecent,
  onPickPreset,
  onLayoutChange,
  onAllocationChange,
  onPairChange,
  customCommands,
  onCustomCommandsChange,
  launchProgress,
  launchError,
  onLaunch,
  onSkip,
  onBack,
  workspaceNameError = null,
  workspaceNameSuggestion = null,
}) => {
  useEffect(() => { ensureStageStyles(); }, []);
  const nameTaken = mode === 'create' && !!workspaceNameError;

  const available = useAgentAvailability();
  const isAgents = step === 'agents';
  const isStart = step === 'start';
  const creates = mode === 'create';
  const count = Math.max(1, layout);
  const shape = gridShape(count);

  const [presetId, setPresetId] = useState<SpacePresetId | null>(null);
  const [reviewer, setReviewer] = useState(false);
  const [customOpen, setCustomOpen] = useState(!isShellSize(count));
  const customActive = customOpen || !isShellSize(count);

  const countRef = useRef(count);
  useEffect(() => { countRef.current = count; }, [count]);

  const changeLayout = (n: number) => {
    setPresetId(null);
    setReviewer(false);
    onPairChange?.(null);
    if (n !== countRef.current) {
      countRef.current = n;
      onLayoutChange(n);
    }
  };

  const changeAllocation = (next: Record<string, number>) => {
    setPresetId(null);
    setReviewer(false);
    onPairChange?.(null);
    onAllocationChange(next);
  };

  const commitCustom = (n: number) => {
    const clamped = shellCount(n);
    if (clamped !== null) changeLayout(clamped);
  };

  const takePreset = (id: SpacePresetId) => {
    const preset = SPACE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    const next = applyPreset(preset, available);
    setCustomOpen(false);
    countRef.current = next.shells;
    onLayoutChange(next.shells);
    onAllocationChange(next.allocation);
    setPresetId(id);
    setReviewer(next.reviewer);
    onPairChange?.(next.pair);
  };

  const names = useCliNames();
  const computers = useSshComputers();
  const sshPanel = useSshPanelStore((s) => s.panel);
  useEffect(() => { if (step !== 'agents') useSshPanelStore.getState().close(); }, [step]);
  useEffect(() => () => useSshPanelStore.getState().close(), []);
  const buckets = useMemo(() => {
    const rows: Array<{
      id: string; label: string; title: string; count: number;
      cliId?: string; command: string; role?: string;
      remote?: string; powershell?: boolean;
    }> = [];
    for (const cli of AGENT_CLIS) {
      const n = allocation[cli.id] ?? 0;
      if (n > 0) {
        const shown = cliDisplayName(cli.id, names);
        rows.push({ id: cli.id, label: shown, title: shown, count: n, cliId: cli.id, command: AGENT_CMD[cli.id] });
      }
    }
    const powershells = allocation[POWERSHELL_BUCKET] ?? 0;
    if (powershells > 0) rows.push({ id: POWERSHELL_BUCKET, label: 'PowerShell', title: 'PowerShell', count: powershells, command: '', powershell: true });
    for (const row of customCommands ?? []) {
      const n = allocation[row.id] ?? 0;
      const text = row.command.trim();
      if (n > 0 && text && row.ssh) {
        const computer = computers.find((c) => c.id === row.ssh!.computer)?.name ?? 'a computer';
        const agent = row.ssh.cli !== SSH_PLAIN ? cliDisplayName(row.ssh.cli, names) : '';
        rows.push({
          id: row.id, label: sshRowLabel(row, computers, (id) => cliDisplayName(id, names)),
          title: agent || computer, count: n, command: text, remote: computer,
          ...(agent ? { cliId: row.ssh.cli } : {}),
        });
        continue;
      }
      if (n > 0 && text) {
        const named = isCliRenamed(row.id, names) ? cliDisplayName(row.id, names, text) : null;
        const program = shortCommand(text.split(/\s+/)[0] ?? text, 22);
        rows.push({
          id: row.id,
          label: named ? shortCommand(named) : shortCommand(text),
          title: named ? shortCommand(named, 22) : program,
          count: n, command: text, role: 'your command',
        });
      }
    }
    return rows;
  }, [allocation, customCommands, names, computers]);

  const cast = buckets.reduce((sum, b) => sum + ((b.remote && !b.cliId) || b.powershell ? 0 : b.count), 0);
  const plain = Math.max(0, count - cast);
  const skippable = Object.entries(allocation).reduce((n, [bucket, k]) => {
    const cli = getAgentCli(bucket);
    return n + (cli?.autoApproveFlag || cli?.autoApproveEnv ? k : 0);
  }, 0);
  const offerSkip = mode === 'create' && !!onSkipPermissionsChange;
  const noSkip = Object.entries(allocation).flatMap(([bucket, k]) => {
    const cli = getAgentCli(bucket);
    return k > 0 && cli && !cli.autoApproveFlag && !cli.autoApproveEnv ? [cli.name] : [];
  });
  const chosenClis = Object.entries(allocation).flatMap(([bucket, k]) => { const cli = getAgentCli(bucket); return k > 0 && cli ? [cli] : []; });
  const hasEdits = (cli: (typeof chosenClis)[number]) => !!(cli.acceptEditsFlag || cli.acceptEditsEnv);
  const autoToEdits = chosenClis.filter(cli => !cli.autoModeFlag && hasEdits(cli)).map(cli => cli.name);
  const noEdits = chosenClis.filter(cli => !hasEdits(cli)).map(cli => cli.name);
  const autoToAsk = chosenClis.filter(cli => !cli.autoModeFlag && !hasEdits(cli)).map(cli => cli.name);
  const level = skipPermissions ? 'skip' : approval;
  const pick = (value: 'ask' | 'edits' | 'auto' | 'skip') => {
    if (value === 'skip') { onSkipPermissionsChange!(true); return; }
    onSkipPermissionsChange!(false); onApprovalChange?.(value);
  };
  const [confirmSkip, setConfirmSkip] = useState(false);
  useEffect(() => { setConfirmSkip(false); }, [skipPermissions, step, allocation]);
  const askToConfirm = offerSkip && skipPermissions && skippable > 0 && !confirmSkip;

  const shells = useMemo<StageShell[]>(() => {
    const out: StageShell[] = [];
    const named = new Map<string, number>();
    for (const b of buckets) {
      for (let i = 0; i < b.count && out.length < count; i++) {
        const nth = (b.remote && !b.cliId) || b.powershell ? (named.get(b.title) ?? 0) + 1 : 0;
        if (nth) named.set(b.title, nth);
        out.push({
          key: `${b.id}-${i}`,
          cliId: b.cliId,
          title: nth > 1 ? `${b.title} ${nth}` : b.title,
          command: b.command,
          ...(b.remote ? { remote: b.remote } : {}),
          ...(b.powershell ? { powershell: true } : {}),
          role: reviewer ? (out.length === 0 ? 'main' : out.length === 1 ? 'reviewer' : b.role) : b.role,
        });
      }
    }
    let n = out.length;
    while (out.length < count) {
      n += 1;
      out.push({ key: `free-${n}`, title: `Shell ${n}`, role: buckets.length > 0 ? 'no agent' : undefined });
    }
    return out;
  }, [buckets, count, reviewer]);

  const summary = useMemo(
    () => buildLaunchSummary({
      count,
      name: workspaceName,
      folder,
      buckets: buckets.map((b) => ({ label: b.label, count: b.count, ...(b.remote ? { remote: b.remote, plainRemote: !b.cliId } : {}) })),
      mode,
    }),
    [count, workspaceName, folder, buckets, mode],
  );

  if (step === 'open') {
    return (
      <SpaceChooser
        onNew={() => onStepChange('layout')}
        onOpen={(id) => onOpenSaved?.(id)}
        onBack={withStart ? () => onStepChange('start') : undefined}
      />
    );
  }

  const stagePlaceholder = mode === 'edit' ? 'This workspace' : 'SpaleSpace';
  const tally = isAgents ? (
    cast > 0 && plain > 0 ? (
      <>
        <u>{cast}</u>
        {' with agents · '}
        {plain}
        {' plain'}
      </>
    ) : cast > 0 ? (
      <>
        <u>{cast}</u>
        {' with agents'}
      </>
    ) : (
      <>{plain}{' plain'}</>
    )
  ) : (
    <>
      <u>{count}</u>
      {count === 1 ? ' shell · ' : ' shells · '}
      {shape.cols}×{shape.rows}
    </>
  );

  const title = isStart ? 'Create a workspace' : isAgents
    ? (onSwarmGoalChange ? 'What is the swarm for?' : mode === 'edit' ? 'Agents in this workspace' : 'Fill your shells')
    : (mode === 'edit' ? 'Change this workspace' : 'New workspace');
  const subtitle = isStart ? 'Pick how you want to work. You can change this later.' : isAgents
    ? (onSwarmGoalChange
      ? 'One goal, then the agents that will work on it together.'
      : mode === 'edit'
        ? 'Change how many of each agent fills the grid. Shells that already match are left running.'
        : 'Give each shell an agent, your own command, or another computer. The rest stay plain terminals.')
    : (mode === 'edit'
      ? 'Resize the grid. Shells you already have stay open.'
      : 'Name it, point it at a folder, and say how many shells you want open.');

  return (
    <div className="stg-root">
      <div className="stg-page" aria-busy={!!launchProgress}>
        <fieldset disabled={!!launchProgress} style={{ display: 'contents', border: 0, padding: 0, margin: 0, minWidth: 0 }}>

        <div className="stg-hd">
          <div>
            <h1 className="stg-title">{title}</h1>
            <p className="stg-sub">{subtitle}</p>
          </div>
          {isStart ? (
            <div className="stg-steps" aria-label="Workspace type"><b>Workspace type</b></div>
          ) : (
            <div className="stg-steps" aria-label={`Step ${isAgents ? (creates ? 3 : 2) : (creates ? 2 : 1)} of ${creates ? 3 : 2}`}>
              {(creates ? SPACE_SETUP_STEPS : SPACE_SETUP_STEPS.slice(1)).map((label, index) => (
                <React.Fragment key={label}>
                  {index > 0 && <i />}
                  {label === (isAgents ? 'Agents' : 'Layout') ? <b>{label}</b> : <span>{label}</span>}
                </React.Fragment>
              ))}
            </div>
          )}
        </div>

        {isStart ? (
          <WorkspaceStartStep
            onPickSpace={onPickSpace ?? (() => onStepChange('layout'))}
            onPickSwarm={onPickSwarm ?? onBack}
            onQuickTerminal={onQuickTerminal ?? onBack}
            quickTerminalKeys={quickTerminalKeys}
            onSshTerminal={onSshTerminal}
            onSshSetup={onSshSetup}
          />
        ) : (<>
        {isAgents && !sshPanel && (
          <FillBar terminals={count} allocation={allocation} onChange={changeAllocation} customCommands={customCommands} available={available} />
        )}
        <div className={`stg-main${sshPanel && isAgents ? ' is-task' : ''}`}>

          <div className="stg-rail">
            {isAgents ? (
              <>
                {onSwarmGoalChange && (
                  <div className="stg-sec">
                    <label className="stg-label" htmlFor="stg-goal">The goal</label>
                    <textarea
                      id="stg-goal"
                      className="stg-goal-input"
                      value={swarmGoal ?? ''}
                      onChange={(e) => onSwarmGoalChange(e.target.value)}
                      rows={3}
                      placeholder="Port the MCP module into SpaleStudio, then review it."
                      spellCheck={false}
                    />
                    <p className="stg-note">
                      Sent to every agent as its first message, once each one is up.
                      Leave it empty to start them idle.
                    </p>
                  </div>
                )}

                <AgentAllocator
                  terminals={count}
                  onTerminalsChange={changeLayout}
                  allocation={allocation}
                  onChange={changeAllocation}
                  customCommands={customCommands}
                  onCustomCommandsChange={onCustomCommandsChange}
                  available={available}
                />

                {mode === 'create' && onAgentViewChange && (
                  <div className="stg-sec stg-perms">
                    <span className="stg-label">Agents open as</span>
                    <div className="stg-modes">
                      <button type="button" className={`stg-mode${agentView === 'chat' ? '' : ' is-on'}`} aria-pressed={agentView !== 'chat'} onClick={() => onAgentViewChange('terminal')}>
                        <b><SquareTerminal size={13} aria-hidden="true" />Terminal</b><span>Each agent works in its own terminal, as you see it now.</span>
                      </button>
                      <button type="button" className={`stg-mode${agentView === 'chat' ? ' is-on' : ''}`} aria-pressed={agentView === 'chat'} onClick={() => onAgentViewChange('chat')}>
                        <b><MessageSquareText size={13} aria-hidden="true" />Chat</b><span>Each agent opens as a chat. Any tile switches to its terminal from its header.</span>
                      </button>
                    </div>
                  </div>
                )}

                {offerSkip && (
                  <div className="stg-sec stg-perms">
                    <span className="stg-label">Permissions</span>
                    <div className="stg-modes">
                      <button type="button" className={`stg-mode${level === 'ask' ? ' is-on' : ''}`} aria-pressed={level === 'ask'} onClick={() => pick('ask')}>
                        <b>Safe</b><span>Agents ask before privileged file or command actions.</span>
                      </button>
                      {onApprovalChange && <button type="button" className={`stg-mode${level === 'edits' ? ' is-on' : ''}`} aria-pressed={level === 'edits'} onClick={() => pick('edits')}>
                        <b>Accept edits</b><span>File edits go through; commands still ask.</span>
                      </button>}
                      {onApprovalChange && <button type="button" className={`stg-mode${level === 'auto' ? ' is-on' : ''}`} aria-pressed={level === 'auto'} onClick={() => pick('auto')}>
                        <b>Auto</b><span>The CLI's own reviewer approves safe actions and asks about risky ones.</span>
                      </button>}
                      <button type="button" className={`stg-mode warn${skipPermissions ? ' is-on' : ''}`} aria-pressed={skipPermissions} onClick={() => pick('skip')}>
                        <b>Skip Permissions</b><span>Only for your own local projects. Each CLI starts with its own approval bypass.</span>
                      </button>
                    </div>
                    {level === 'auto' && (autoToEdits.length > 0 || autoToAsk.length > 0) && (
                      <p className="stg-note">
                        {autoToEdits.length > 0 && `${autoToEdits.join(', ')} ${autoToEdits.length === 1 ? 'has' : 'have'} no Auto mode and ${autoToEdits.length === 1 ? 'starts' : 'start'} with Accept edits. `}
                        {autoToAsk.length > 0 && `${autoToAsk.join(', ')} ${autoToAsk.length === 1 ? 'keeps' : 'keep'} asking.`}
                      </p>
                    )}
                    {level === 'edits' && noEdits.length > 0 && (
                      <p className="stg-note">{`${noEdits.join(', ')} ${noEdits.length === 1 ? 'has' : 'have'} no Accept edits mode and ${noEdits.length === 1 ? 'keeps' : 'keep'} asking.`}</p>
                    )}
                    {skipPermissions && (
                      <p className="stg-warn">
                        Every agent in this SpaleSpace runs edits and commands without asking. The tiles remember it:
                        they start the same way when you open this project again.
                        {noSkip.length > 0 && ` ${noSkip.join(', ')} has no skip mode and keeps asking.`}
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {mode === 'create' && onWorkspaceNameChange && (
                  <div className="stg-sec">
                    <label className="stg-label" htmlFor="stg-name">Name</label>
                    <input
                      id="stg-name"
                      className="stg-name"
                      value={workspaceName}
                      onChange={(e) => onWorkspaceNameChange(e.target.value)}
                      placeholder="e.g. API + frontend"
                      spellCheck={false}
                      autoComplete="off"
                      aria-invalid={nameTaken || undefined}
                      aria-describedby={nameTaken ? 'stg-name-taken' : undefined}
                    />
                    <NameTaken id="stg-name-taken" message={nameTaken ? workspaceNameError : null}
                      suggestion={workspaceNameSuggestion} onUse={onWorkspaceNameChange} />
                  </div>
                )}

                <div className="stg-sec">
                  <span className="stg-label">Working folder</span>
                  <div className="stg-folder-row">
                    <div className="stg-folder">
                      <FolderOpen size={16} strokeWidth={1.7} />
                      {folder ? (
                        <span className="stg-folder-meta">
                          <span className="stg-folder-name">{basename(folder)}</span>
                          <span className="stg-folder-path" title={folder}><bdi>{folder}</bdi></span>
                        </span>
                      ) : (
                        <span className="stg-folder-empty">No folder yet</span>
                      )}
                    </div>
                    <button type="button" className="stg-btn" onClick={onPickFolder}>Choose…</button>
                  </div>
                  <p className="stg-note">Every shell opens here.</p>
                </div>

                <div className="stg-sec">
                  <span className="stg-label">Recent folders</span>
                  {recentFolders.length > 0 ? (
                    <div className="stg-recents">
                      {recentFolders.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className="stg-recent"
                          onClick={() => onPickRecent(p)}
                          title={p}
                        >
                          <Clock size={13} strokeWidth={2} />
                          <b>{basename(p)}</b>
                          <span><bdi>{p}</bdi></span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="stg-empty">No recent folders yet.</p>
                  )}
                </div>

                <div className="stg-sec">
                  <span className="stg-label">Presets</span>
                  <div className="stg-chips">
                    {SPACE_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`stg-chip${presetId === p.id ? ' is-on' : ''}`}
                        onClick={() => takePreset(p.id)}
                        title={p.what}
                        aria-pressed={presetId === p.id}
                      >
                        <b>{p.name}</b>
                        <em>{p.shells}</em>
                      </button>
                    ))}
                  </div>
                  <p className="stg-note">
                    {SPACE_PRESETS.find((p) => p.id === presetId)?.what
                      ?? 'A shape to start from — it sets the shells and who is in them.'}
                  </p>
                </div>

                <div className="stg-sec">
                  <span className="stg-label">From a saved workspace</span>
                  {presets.length > 0 ? (
                    <div className="stg-chips">
                      {presets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className="stg-chip"
                          onClick={() => { setPresetId(null); setReviewer(false); onPairChange?.(null); setCustomOpen(false); onPickPreset(preset.id); }}
                          title={`${preset.name} — ${preset.terminals} shells`}
                        >
                          <b>{preset.name}</b>
                          <em>{preset.terminals}</em>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="stg-empty">No saved workspaces yet.</p>
                  )}
                </div>

                <div className="stg-sec">
                  <span className="stg-label">How many shells</span>
                  <div className="stg-tiles" role="radiogroup" aria-label="Shell layout">
                    {SHELL_SIZES.map((n) => {
                      const on = n === count && !customActive;
                      return (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={`stg-tile${on ? ' is-on' : ''}`}
                          aria-label={`${n} shell${n === 1 ? '' : 's'}`}
                          onClick={() => { setCustomOpen(false); changeLayout(n); }}
                        >
                          <MiniGrid count={n} />
                          <span className="stg-n">{n}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={customActive}
                      className={`stg-tile${customActive ? ' is-on' : ''}`}
                      aria-label="Any number of shells"
                      onClick={() => {
                        setCustomOpen(true);
                        if (isShellSize(count)) commitCustom(count + 1);
                      }}
                    >
                      <MiniGrid count={customActive ? count : 5} dashed={!customActive} />
                      <span className="stg-n is-word">Custom</span>
                    </button>
                  </div>
                  {customActive && (
                    <div className="stg-count-row">
                      <span>How many? Any number you like</span>
                      <span className="stg-step" style={{ marginLeft: 'auto' }}>
                        <button
                          type="button"
                          onClick={() => commitCustom(countRef.current - 1)}
                          disabled={count <= 1}
                          aria-label="One fewer shell"
                        >
                          −
                        </button>
                        <input
                          className="stg-count-input"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={SHELL_DIGITS_MOST}
                          value={count}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') return;
                            const n = Number(raw);
                            if (Number.isFinite(n)) commitCustom(n);
                          }}
                          aria-label="Number of shells"
                        />
                        <button
                          type="button"
                          onClick={() => commitCustom(countRef.current + 1)}
                          disabled={count >= SHELL_DIGITS_MOST}
                          aria-label="One more shell"
                        >
                          +
                        </button>
                      </span>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="stg-col">
            {sshPanel && isAgents ? <SshSidePanel panel={sshPanel} /> : (<>
            <WorkspaceStage
              name={workspaceName}
              folder={folder}
              shells={shells}
              tally={tally}
              placeholder={stagePlaceholder}
            />
            {isAgents ? (
              <Summary parts={summary} />
            ) : (
              <p className="stg-cap">
                {count === 1 ? (
                  <>
                    <b>1</b> shell, filling the window.
                  </>
                ) : (
                  <>
                    <b>{count}</b> shells, tiled <b>{shape.cols}×{shape.rows}</b> — row by row,
                    exactly the way the dock will lay them out.
                  </>
                )}
                {folder ? (
                  mode === 'edit' ? (
                    <>
                      {' '}{count === 1 ? 'It is' : 'They are'} already open in{' '}
                      <span className="stg-mono">{folder}</span>.
                    </>
                  ) : cast === 0 ? (
                    <>
                      {' '}Nothing is running yet: {count === 1 ? 'it opens' : 'each one opens'} a shell in{' '}
                      <span className="stg-mono">{folder}</span> and waits.
                    </>
                  ) : plain === 0 ? (
                    <>
                      {' '}{count === 1 ? 'It opens' : 'Each one opens'} in{' '}
                      <span className="stg-mono">{folder}</span> and starts its agent.
                    </>
                  ) : (
                    <>
                      {' '}All of them open in <span className="stg-mono">{folder}</span>;{' '}
                      {numberWord(cast)} {cast === 1 ? 'starts' : 'start'} an agent, the{' '}
                      {plain === 1 ? 'other one waits' : `other ${numberWord(plain)} wait`}.
                    </>
                  )
                ) : (
                  <>{' '}Choose a folder and every shell will open there.</>
                )}
                {' '}Pick <b>Custom</b> for any other number.
              </p>
            )}
            </>)}
          </div>
        </div>
        </>)}

        {launchProgress && <p role="status" style={{ margin: '12px 0' }}>{launchProgress}</p>}
        {launchError && <p role="alert" style={{ margin: '12px 0', color: 'var(--error)', overflowWrap: 'anywhere' }}>{launchError}</p>}
        {isAgents && confirmSkip && (
          <p className="stg-warn" role="alert">
            {skippable === 1 ? 'The agent' : `All ${skippable} agents`} will run without asking inside <code>{folder}</code>. Press Confirm launch to go ahead.
          </p>
        )}
        <div className="stg-ft">
          {isAgents ? (
            <button type="button" className="stg-btn is-ghost" onClick={() => onStepChange('layout')}>
              <ChevronLeft size={14} strokeWidth={2.2} />
              Back
            </button>
          ) : creates && !isStart ? (
            <button type="button" className="stg-btn is-ghost" onClick={() => onStepChange('open')}>
              <ChevronLeft size={14} strokeWidth={2.2} />
              Back
            </button>
          ) : (
            <button type="button" className="stg-btn is-ghost" onClick={onBack}>Cancel</button>
          )}
          <div className="stg-ft-gap" />
          {isAgents ? (
            <>
              {mode === 'create' && (
                <button type="button" className="stg-btn is-ghost" onClick={onSkip} disabled={nameTaken}
                  title={nameTaken ? workspaceNameError ?? undefined : undefined}>Skip — no agents</button>
              )}
              <button type="button" className="stg-btn is-primary" disabled={nameTaken}
                title={nameTaken ? workspaceNameError ?? undefined : undefined}
                onClick={() => { if (askToConfirm) setConfirmSkip(true); else onLaunch(); }}>
                {launchProgress ? 'Working…' : mode === 'edit'
                  ? 'Apply changes'
                  : confirmSkip
                    ? 'Confirm launch'
                    : onSwarmGoalChange
                      ? `Start ${count} ${count === 1 ? 'agent' : 'agents'}`
                      : `Launch ${count} ${count === 1 ? 'shell' : 'shells'}`}
              </button>
            </>
          ) : isStart ? null : (
            <button
              type="button"
              className="stg-btn is-primary"
              onClick={() => onStepChange('agents')}
              disabled={!folder || nameTaken}
              title={nameTaken ? workspaceNameError ?? undefined : folder ? undefined : 'Choose a working folder first'}
            >
              Next — agents
              <ChevronRight size={14} strokeWidth={2.2} />
            </button>
          )}
        </div>

        </fieldset>
      </div>
    </div>
  );
};

export default WorkspaceSetupWizard;
