import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Terminal as TerminalIcon, Plus, X } from 'lucide-react';
import { AGENT_CLIS, type AgentCli } from '../../../shared/agent-clis';
import { installAgentCli } from '../../lib/install-agent-cli';
import { useCliInstallStore } from '../../stores/cli-install-store';
import { CliInstallProgress } from '../agents/CliInstallProgress';
import { OpenMark, PowerShellMark, openMarkKind } from '../layout/open-marks';
import { SshComputersSection } from './SshComputersSection';
import { sshLine } from '../../stores/ssh-computers-store';
import { SSH_PLAIN, type SshComputer } from '../../lib/ssh-computers';
import { CliName } from '../agents/CliName';
import { cliDisplayName, useCliNames } from '../../lib/cli-names';
import { ensureStageStyles } from './workspace-stage-styles';
import { CUSTOM_PREFIX } from '../../lib/space-edit-plan';
import { POWERSHELL_BUCKET, pickPowerShell } from '../../lib/powershell';
import { detectShellsOnce } from '../../lib/detected-shells';
import { SHELL_DIGITS_MOST, allocated as sumAllocation, oneFewer, oneMore, type ShellChange } from '../../lib/shell-count';


const BUILT_IN_AGENTS: AgentCli[] = AGENT_CLIS;

export interface CustomCommand {
  id: string;
  command: string;
  ssh?: { computer: string; cli: string };
}

export function sshRow(id: string, ssh: { computer: string; cli: string }, computers: SshComputer[]): CustomCommand {
  const computer = computers.find((c) => c.id === ssh.computer);
  return { id, command: computer ? sshLine(computer) : '', ssh };
}

export function sshRowLabel(row: CustomCommand, computers: SshComputer[], cliName: (id: string) => string): string {
  const where = computers.find((c) => c.id === row.ssh?.computer)?.name ?? 'a computer';
  return `${row.ssh && row.ssh.cli !== SSH_PLAIN ? cliName(row.ssh.cli) : 'Shell'} on ${where}`;
}
export { CUSTOM_PREFIX };
export const isCustomBucket = (id: string): boolean => id.startsWith(CUSTOM_PREFIX);
export const newCustomId = (existing: CustomCommand[]): string => {
  let n = 1;
  while (existing.some((c) => c.id === `${CUSTOM_PREFIX}${n}`)) n++;
  return `${CUSTOM_PREFIX}${n}`;
};


function distributableIds(
  customIds: string[],
  available: Record<string, boolean> | null,
): string[] {
  const ids = BUILT_IN_AGENTS
    .filter((a) => available === null || available[a.id] !== false)
    .map((a) => a.id);
  ids.push(...customIds);
  return ids;
}

function buildEnableAll(terminals: number, ids: string[]): Record<string, number> {
  const next: Record<string, number> = {};
  if (ids.length === 0 || terminals <= 0) {
    for (const id of ids) next[id] = 0;
    return next;
  }
  const base = Math.floor(terminals / ids.length);
  let remainder = terminals % ids.length;
  for (const id of ids) {
    next[id] = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
  }
  return next;
}

function buildOneOfEach(terminals: number, ids: string[]): Record<string, number> {
  const next: Record<string, number> = {};
  let left = terminals;
  for (const id of ids) {
    if (left > 0) {
      next[id] = 1;
      left -= 1;
    } else {
      next[id] = 0;
    }
  }
  return next;
}


function buildClear(ids: string[]): Record<string, number> {
  const next: Record<string, number> = {};
  for (const id of ids) next[id] = 0;
  return next;
}


interface StepperProps {
  value: number;
  canIncrement: boolean;
  /** Whether a shell has nothing in it yet: without one, one more agent opens a shell of its own. */
  free: boolean;
  max: number;
  label: string;
  onDecrement: () => void;
  onIncrement: () => void;
  onAll: () => void;
}

const Stepper: React.FC<StepperProps> = ({
  value, canIncrement, free, max, label, onDecrement, onIncrement, onAll,
}) => (
  <span className="stg-row-ctl">
    <button
      type="button"
      className="stg-all"
      onClick={onAll}
      disabled={!canIncrement || !free}
      title={`Give ${label} every shell that is still free`}
    >
      All
    </button>
    <span className="stg-step" role="group" aria-label={`${label} count`}>
      <button
        type="button"
        onClick={onDecrement}
        disabled={value <= 0}
        aria-label={`One fewer ${label}`}
      >
        −
      </button>
      <span className={`stg-v${value > 0 ? ' is-on' : ''}`} aria-live="polite" aria-label={`${value} of ${max}`}>
        {value}
      </span>
      <button
        type="button"
        onClick={onIncrement}
        disabled={!canIncrement}
        title={!canIncrement ? 'Every shell already has something in it' : free ? `One more ${label}` : `One more ${label}, in a new shell`}
        aria-label={`One more ${label}`}
      >
        +
      </button>
    </span>
  </span>
);


export interface FillBarProps {
  terminals: number;
  allocation: Record<string, number>;
  onChange: (next: Record<string, number>) => void;
  customCommands?: CustomCommand[];
  available: Record<string, boolean> | null;
}

export const FillBar: React.FC<FillBarProps> = ({ terminals, allocation, onChange, customCommands, available }) => {
  const total = Math.max(0, Math.floor(terminals) || 0);
  const filled = sumAllocation(allocation);
  const ids = distributableIds((customCommands ?? []).filter((c) => c.command.trim()).map((c) => c.id), available);
  if (total <= 0) return null;
  return (
    <div className="stg-fill">
      {total <= 12 && (
        <span className="stg-fill-cells" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => <i key={i} className={i < filled ? 'is-on' : undefined} />)}
        </span>
      )}
      <span className="stg-fill-count" aria-live="polite">
        {filled === 0 ? `${total === 1 ? 'The shell is' : `All ${total} are`} plain terminals`
          : filled >= total ? `All ${total} filled` : `${filled} of ${total} filled`}
      </span>
      <span className="stg-quick">
        <button type="button" onClick={() => onChange(buildEnableAll(total, ids))}>Fill all</button>
        <button type="button" onClick={() => onChange(buildOneOfEach(total, ids))}>One each</button>
        <button type="button" onClick={() => onChange(buildClear(ids))} disabled={filled === 0}>Clear</button>
      </span>
    </div>
  );
};


export interface AgentAllocatorProps {
  terminals: number;
  /** The number of shells follows the agents: one more agent than there are shells opens one more shell. */
  onTerminalsChange?: (count: number) => void;
  allocation: Record<string, number>;
  onChange: (next: Record<string, number>) => void;
  customCommands?: CustomCommand[];
  onCustomCommandsChange?: (next: CustomCommand[]) => void;
  available: Record<string, boolean> | null;
  /** The shells are all on another computer, by this name: these are its agents, its PowerShell and commands typed there. */
  there?: string;
}

export const AgentAllocator: React.FC<AgentAllocatorProps> = ({
  terminals,
  onTerminalsChange,
  allocation,
  onChange,
  customCommands,
  onCustomCommandsChange,
  available,
  there,
}) => {
  useEffect(() => { ensureStageStyles(); }, []);

  const [showMore, setShowMore] = useState(false);
  // Windows comes with one, so its row stands there at once: finding the shells may wait two seconds for WSL.
  const [powerShell, setPowerShell] = useState(() => /Windows/i.test(navigator.userAgent));
  useEffect(() => {
    let here = true;
    void detectShellsOnce().then((shells) => { if (here && shells.length > 0) setPowerShell(!!pickPowerShell(shells)); });
    return () => { here = false; };
  }, []);
  const installs = useCliInstallStore((s) => s.installs);

  const isMissing = (id: string) => available !== null && available[id] === false;

  const handleInstall = useCallback(async (agent: AgentCli) => {
    await installAgentCli(agent);
  }, []);

  const names = useCliNames();
  const safeTerminals = Math.max(0, Math.floor(terminals) || 0);
  const filled = useMemo(() => sumAllocation(allocation), [allocation]);
  const isFull = filled >= safeTerminals && safeTerminals > 0;
  const canIncrementAny = safeTerminals > 0 && (!isFull || (!!onTerminalsChange && safeTerminals < SHELL_DIGITS_MOST));

  const customEnabled = typeof onCustomCommandsChange === 'function';
  const customRows = useMemo<CustomCommand[]>(
    () => (customEnabled ? (customCommands ?? []) : []),
    [customEnabled, customCommands],
  );
  const customIds = useMemo(
    () => customRows.filter((c) => c.command.trim()).map((c) => c.id),
    [customRows],
  );
  const ownRows = useMemo(() => customRows.filter((c) => !c.ssh), [customRows]);

  const hasActiveExtra = useMemo(
    () => BUILT_IN_AGENTS.some((a) => a.extra && (allocation[a.id] ?? 0) > 0),
    [allocation],
  );
  const expanded = showMore || hasActiveExtra;
  const extraCount = useMemo(() => BUILT_IN_AGENTS.filter((a) => a.extra).length, []);
  const visibleAgents = useMemo(
    () => BUILT_IN_AGENTS.filter((a) => !a.extra || expanded),
    [expanded],
  );

  const allocationRef = useRef(allocation);
  useEffect(() => { allocationRef.current = allocation; }, [allocation]);

  const setCount = (id: string, raw: number) => {
    const current = allocationRef.current;
    const others = Object.entries(current).reduce(
      (sum, [key, n]) => (key === id ? sum : sum + n), 0,
    );
    const clamped = Math.max(0, Math.min(raw, Math.max(0, safeTerminals - others)));
    if (clamped === (current[id] ?? 0)) return;
    allocationRef.current = { ...current, [id]: clamped };
    onChange(allocationRef.current);
  };

  // How many shells the person chose, while there are more than that because of agents added here. A number set
  // anywhere else is a new choice.
  const grown = useRef<{ chosen: number; shells: number } | null>(null);
  if (grown.current && grown.current.shells !== safeTerminals) grown.current = null;
  const shellsRef = useRef(safeTerminals);
  shellsRef.current = safeTerminals;
  const apply = (next: ShellChange) => {
    const shells = shellsRef.current;
    if (next.shells !== shells) {
      grown.current = { chosen: grown.current?.chosen ?? shells, shells: next.shells };
      shellsRef.current = next.shells;
      onTerminalsChange?.(next.shells);
    }
    allocationRef.current = next.allocation;
    onChange(next.allocation);
  };

  const increment = (id: string) => {
    const now = { shells: shellsRef.current, allocation: allocationRef.current };
    if (now.shells <= 0 || (sumAllocation(now.allocation) >= now.shells && !onTerminalsChange)) return;
    apply(oneMore(now, id));
  };

  const fillAll = (id: string) => {
    const live = allocationRef.current;
    const others = Object.entries(live).reduce((sum, [key, n]) => (key === id ? sum : sum + n), 0);
    setCount(id, Math.max(0, safeTerminals - others));
  };

  const decrement = (id: string) => {
    const now = { shells: shellsRef.current, allocation: allocationRef.current };
    apply(oneFewer(now, id, onTerminalsChange ? grown.current?.chosen ?? now.shells : now.shells));
  };

  const applyAction = (
    builder: (terminals: number, ids: string[]) => Record<string, number>,
  ) => {
    onChange(builder(safeTerminals, distributableIds(customIds, available)));
  };

  // One that is already in the Space keeps its row, also where PowerShell is no longer found.
  const powerShellCount = allocation[POWERSHELL_BUCKET] ?? 0;
  const canPowerShell = powerShell || !!there;
  const hasPowerShell = canPowerShell || powerShellCount > 0;

  if (safeTerminals <= 0) {
    return (
      <p className="stg-empty">
        No shells yet. Go back and pick a layout, then come here to fill them.
      </p>
    );
  }

  return (
    <div>
      <div className="stg-roster">
        {visibleAgents.map((agent) => {
          const count = allocation[agent.id] ?? 0;
          const missing = isMissing(agent.id);
          const busy = !!installs[agent.id] && installs[agent.id].phase !== 'failed';
          const hint = agent.id === 'antigravity' ? agent.installHint : agent.installCmd || agent.installHint;
          return (
            <div
              key={agent.id}
              className={`stg-row${count > 0 ? ' is-used' : ''}${missing ? ' is-off' : ''}`}
            >
              <OpenMark kind={openMarkKind(agent.id)} size={22} className="stg-row-logo" />
              <span className="stg-row-txt">
                <span className="stg-row-name"><CliName id={agent.id} className="stg-row-title" inputClassName="stg-row-rename" /></span>
                {missing ? (
                  <>
                    <span className="stg-miss">{there ? `Not on ${there}` : 'Not on this machine'}</span>
                    <span
                      className={`stg-hint${agent.installCmd && agent.id !== 'antigravity' ? '' : ' is-prose'}`}
                      title={hint}
                    >
                      {hint}
                    </span>
                  </>
                ) : (
                  <span>{agent.blurb ?? agent.tag}</span>
                )}
              </span>
              {busy && !there ? (
                <span className="stg-progress">
                  <CliInstallProgress cliId={agent.id} />
                </span>
              ) : missing && there ? null : missing ? (
                <button
                  type="button"
                  className="stg-inst"
                  onClick={() => void handleInstall(agent)}
                  title={agent.id === 'antigravity' ? 'Install the latest Antigravity CLI' : agent.installCmd ? `Run ${agent.installCmd}` : agent.installHint}
                >
                  {agent.installCmd ? 'Install' : 'Open docs'}
                </button>
              ) : (
                <Stepper
                  value={count}
                  max={safeTerminals}
                  canIncrement={canIncrementAny}
                  free={!isFull}
                  label={cliDisplayName(agent.id, names)}
                  onDecrement={() => decrement(agent.id)}
                  onIncrement={() => increment(agent.id)}
                  onAll={() => fillAll(agent.id)}
                />
              )}
            </div>
          );
        })}
      </div>

      {!hasActiveExtra && extraCount > 0 && (
        <button
          type="button"
          className="stg-more"
          onClick={() => setShowMore((v) => !v)}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {expanded ? `Show ${extraCount} fewer agents` : `Show ${extraCount} more agents`}
        </button>
      )}

      {customEnabled && (
        <div className="stg-own">
          <div className="stg-rule" />
          <span className="stg-label">{hasPowerShell ? 'PowerShell and your own commands' : 'Your own commands'}</span>
          <div className="stg-roster">
            {hasPowerShell && (
              <div className={`stg-cust${powerShellCount > 0 ? ' is-used' : ''}`}>
                <PowerShellMark size={17} className="stg-cust-ps" />
                <span className="stg-cust-name"><span className="stg-cust-title">PowerShell</span></span>
                <span className="stg-cust-what">A terminal, no agent</span>
                <Stepper
                  value={powerShellCount}
                  max={safeTerminals}
                  canIncrement={canIncrementAny && canPowerShell}
                  free={!isFull}
                  label="PowerShell"
                  onDecrement={() => decrement(POWERSHELL_BUCKET)}
                  onIncrement={() => increment(POWERSHELL_BUCKET)}
                  onAll={() => fillAll(POWERSHELL_BUCKET)}
                />
              </div>
            )}
            {ownRows.map((row, i) => {
              const count = allocation[row.id] ?? 0;
              const setCommand = (command: string) =>
                onCustomCommandsChange?.(customRows.map((c) => (c.id === row.id ? { ...c, command } : c)));
              const remove = () => {
                onCustomCommandsChange?.(customRows.filter((c) => c.id !== row.id));
                if (allocation[row.id]) {
                  const next = { ...allocation };
                  delete next[row.id];
                  onChange(next);
                }
              };
              return (
                <div key={row.id} className={`stg-cust${count > 0 ? ' is-used' : ''}`}>
                  <TerminalIcon size={14} strokeWidth={1.9} />
                  <span className="stg-cust-name">
                    <CliName id={row.id} fallback={`Command ${i + 1}`} className="stg-cust-title" inputClassName="stg-cust-rename" />
                  </span>
                  <input
                    type="text"
                    className="stg-cust-input"
                    placeholder="e.g. aider"
                    value={row.command}
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                    onChange={(e) => setCommand(e.target.value)}
                    aria-label={`Command ${i + 1}`}
                  />
                  <Stepper
                    value={count}
                    max={safeTerminals}
                    canIncrement={canIncrementAny && !!row.command.trim()}
                    free={!isFull}
                    label={cliDisplayName(row.id, names, row.command.trim() || `command ${i + 1}`)}
                    onDecrement={() => decrement(row.id)}
                    onIncrement={() => increment(row.id)}
                    onAll={() => fillAll(row.id)}
                  />
                  {ownRows.length > 1 && (
                    <button
                      type="button"
                      className="stg-cust-x"
                      onClick={remove}
                      title="Remove this command"
                      aria-label={`Remove command ${i + 1}`}
                    >
                      <X size={13} strokeWidth={2} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="stg-add"
            onClick={() => onCustomCommandsChange?.([...customRows, { id: newCustomId(customRows), command: '' }])}
          >
            <Plus size={14} strokeWidth={2} />
            Add a command
          </button>
        </div>
      )}

      {customEnabled && !there && (
        <SshComputersSection
          rows={customRows}
          onRowsChange={(next) => onCustomCommandsChange?.(next)}
          allocation={allocation}
          onDropShells={(ids) => {
            if (!ids.some((id) => allocationRef.current[id])) return;
            const next = { ...allocationRef.current };
            for (const id of ids) delete next[id];
            allocationRef.current = next;
            onChange(next);
          }}
          names={names}
          isMissing={isMissing}
          onAddShell={increment}
          renderStepper={(row, label, enabled) => (
            <Stepper
              value={allocation[row.id] ?? 0}
              max={safeTerminals}
              canIncrement={canIncrementAny && enabled}
              free={!isFull}
              label={label}
              onDecrement={() => decrement(row.id)}
              onIncrement={() => increment(row.id)}
              onAll={() => fillAll(row.id)}
            />
          )}
        />
      )}
    </div>
  );
};

export default AgentAllocator;
