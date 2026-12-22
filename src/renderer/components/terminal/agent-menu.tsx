import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Download, Lock, Plus, SquareTerminal, X } from 'lucide-react';
import { AgentCliProgress, AgentCliUpdate, startAgentInstall } from '../agents/AgentCliCare';
import { Popover } from '../common/Popover';
import { AGENT_CLIS, AGENT_CLI_BY_ID } from '../../../shared/agent-clis';
import type { ChatModelChoice } from '../../../shared/chat-types';
import { useInstalledClis } from '../../lib/installed-clis';
import { sshComputer } from '../../stores/ssh-computers-store';
import { useCliCapsStore } from '../../stores/cli-caps-store';
import { addAgentShortcut, removeAgentShortcut, setAgentCliShown, shortcutStartedIn, useAgentShortcuts, type AgentShortcut } from '../../lib/agent-shortcuts';
import { modelLabel } from './tile-chat-items';

/** What the user picked in a tile's Agent menu. */
export interface AgentChoice { cli: string; model?: string; shortcutId?: string; label: string }

const cliName = (id: string): string => AGENT_CLI_BY_ID[id]?.name ?? id;
const FILTER_FROM = 9;

/** The agent CLIs a saved computer has, asked over ssh once `wanted` turns true. Null until known. */
function useRemoteClis(computerId: string | undefined, wanted: boolean): Record<string, boolean> | null {
  const [found, setFound] = useState<Record<string, boolean> | null>(null);
  useEffect(() => { setFound(null); }, [computerId]);
  useEffect(() => {
    const computer = sshComputer(computerId);
    if (!computer || !wanted) return undefined;
    let stop = false;
    void import('../../lib/ssh-remote').then(({ agentClisOn }) => agentClisOn(computer))
      .then(ids => { if (!stop) setFound(Object.fromEntries(ids.map(id => [id, true]))); }, () => { if (!stop) setFound({}); });
    return () => { stop = true; };
  }, [computerId, wanted]);
  return found;
}

/** The models `cli` lists, the same list its tile's Model chip shows. */
function useCliModels(cli: string | null): { models: ChatModelChoice[]; loading: boolean; launchable: boolean } {
  const caps = useCliCapsStore(state => (cli ? state.caps[cli] : undefined));
  const ensure = useCliCapsStore(state => state.ensure);
  useEffect(() => { if (cli) ensure(cli); }, [cli, ensure]);
  return useMemo(() => {
    const option = caps?.model;
    const listed = caps?.chat?.models ?? [];
    const ids = [...new Set([...(option?.choices ?? []), ...(option?.suggestions ?? [])].map(id => id.trim()).filter(Boolean))];
    const models = listed.length ? listed : ids.map(id => ({ id, label: modelLabel(id), efforts: [] }));
    return { models, loading: !caps || !!caps.pending, launchable: !!option?.flag && option.via !== 'env-config' };
  }, [caps]);
}

const Row: React.FC<{ title: string; tip?: string; detail?: string; model?: boolean; current?: boolean; onPick: () => void; onRemove?: () => void; removeLabel?: string; act?: string; beside?: React.ReactNode }> = ({ title, tip, detail, model, current, onPick, onRemove, removeLabel, act, beside }) =>
  <div className={`agent-menu-item${model ? ' agent-menu-item--model' : ''}${beside ? ' agent-menu-item--care' : ''}`}>
    <button type="button" className="asg-menu-row" aria-current={current || undefined} title={tip} onClick={onPick}>
      <span className="asg-menu-row-text"><span className="asg-menu-row-title">{title}</span>{detail && <span className="asg-menu-row-detail">{detail}</span>}</span>
      {act ? <span className="asg-menu-row-action">{act}</span> : <span className="asg-menu-row-check">{current && <Check size={13} strokeWidth={3} aria-hidden="true" />}</span>}
    </button>
    {beside}
    {onRemove && <button type="button" className="agent-menu-remove" aria-label={removeLabel} title={removeLabel} onClick={onRemove}><X size={12} aria-hidden="true" /></button>}
  </div>;

const Toggle: React.FC<{ title: string; tip?: string; on: boolean; badge?: string; onToggle: () => void }> = ({ title, tip, on, badge, onToggle }) =>
  <button type="button" role="checkbox" aria-checked={on} className="asg-menu-row agent-menu-toggle" title={tip} onClick={onToggle}>
    <span className="agent-menu-tick" aria-hidden="true">{on && <Check size={10} strokeWidth={3.5} />}</span>
    <span className="asg-menu-row-text"><span className="asg-menu-row-title">{title}</span></span>
    {badge && <span className="asg-menu-row-badge">{badge}</span>}
  </button>;

const Adder: React.FC<{ clis: string[]; start: string; hidden: string[]; shortcuts: AgentShortcut[]; onDone: () => void }> = ({ clis, start, hidden, shortcuts, onDone }) => {
  const [cli, setCli] = useState<string | null>(clis.includes(start) ? start : clis[0] ?? null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const { models, loading, launchable } = useCliModels(cli);
  if (!cli) return null;
  const name = cliName(cli);
  const wanted = filter.trim().toLowerCase();
  const shown = wanted ? models.filter(m => `${m.label} ${m.id}`.toLowerCase().includes(wanted)) : models;
  const toggle = (m: ChatModelChoice) => {
    setError('');
    const saved = shortcuts.find(s => s.cli === cli && s.model === m.id);
    if (saved) removeAgentShortcut(saved.id);
    else setError(addAgentShortcut(cli, m.id, m.label) ?? '');
  };
  const note = loading && !models.length ? `Loading ${name} models…`
    : !models.length ? `${name} gives no model list here.`
      : !launchable ? `${name} cannot be started on a chosen model.` : '';
  return <div className="agent-menu-adder" role="group" aria-label="Add shortcuts">
    <div className="agent-menu-adder-head">
      <span>Pick an agent, then its models</span>
      <button type="button" className="agent-menu-done" onClick={onDone}>Done</button>
    </div>
    <div className="agent-menu-clis" role="radiogroup" aria-label="Agent CLI">
      {clis.map((id, i) => <button key={id} ref={i === 0 ? first : undefined} type="button" role="radio" aria-checked={id === cli} className="agent-menu-cli"
        onClick={() => { setCli(id); setFilter(''); setError(''); }}>{cliName(id)}</button>)}
    </div>
    {models.length >= FILTER_FROM && launchable && <input className="asg-menu-filter agent-menu-filter" value={filter} placeholder={`Filter ${name} models`} aria-label={`Filter ${name} models`}
      spellCheck={false} onChange={e => setFilter(e.target.value)} />}
    <div className="agent-menu-models">
      <Toggle title={`${name}, default model`} tip={`Shows ${name} itself in the list`} on={!hidden.includes(cli)} onToggle={() => setAgentCliShown(cli, hidden.includes(cli))} />
      {launchable && shown.map(m => <Toggle key={m.id} title={m.label} tip={m.id} badge={m.isDefault ? 'Default' : undefined}
        on={shortcuts.some(s => s.cli === cli && s.model === m.id)} onToggle={() => toggle(m)} />)}
      {launchable && wanted && !shown.length && <p className="asg-menu-empty">No matches</p>}
    </div>
    {note && <p className="agent-menu-note">{note}</p>}
    {error && <p className="agent-menu-note agent-menu-note--error" role="alert">{error}</p>}
  </div>;
};

const AgentMenu: React.FC<{ anchor: React.RefObject<HTMLButtonElement | null>; provider: string; started?: string; computerId?: string; where?: string; onSwitch: (choice: AgentChoice) => void; onClose: () => void }> = ({ anchor, provider, started, computerId, where, onSwitch, onClose }) => {
  const local = useInstalledClis(!computerId);
  const remote = useRemoteClis(computerId, true);
  const installed = computerId ? remote : local;
  const { shortcuts, hidden } = useAgentShortcuts();
  const [adding, setAdding] = useState(false);
  const [missing, setMissing] = useState(false);
  const absent = !computerId && installed ? AGENT_CLIS.filter(cli => !installed[cli.id] && cli.id !== provider) : [];
  const clis = useMemo(() => AGENT_CLIS.filter(cli => cli.id === provider || installed?.[cli.id]).map(cli => cli.id), [installed, provider]);
  const groups = clis.map(cli => ({ cli, shown: cli === provider || !hidden.includes(cli), shortcuts: shortcuts.filter(s => s.cli === cli) }))
    .filter(group => group.shown || group.shortcuts.length);
  const choose = (choice: AgentChoice, current: boolean) => { onClose(); if (!current) onSwitch(choice); };
  return <Popover anchorRef={anchor} gap={6} className="asg-menu agent-menu" role="dialog" arrowItems=".asg-menu-row" aria-label={where ? `Agents on ${where}` : 'Agent in this tile'} onClose={onClose}>
    <div className="asg-menu-head">
      <span className="asg-menu-title">{where ? `Agents on ${where}` : 'Agent in this tile'}</span>
      <span className="asg-menu-detail">{where ? `The choice carries on with this conversation on ${where}, in this tile.` : 'The choice carries on with this conversation, here in the same folder.'}</span>
    </div>
    <div className="asg-menu-rows">
      {groups.map(group => {
        const name = cliName(group.cli);
        const plainCurrent = group.cli === provider && !shortcuts.some(s => s.id === started && s.cli === provider);
        return <React.Fragment key={group.cli}>
          {group.shown
            ? <Row title={name} detail={group.cli === provider ? 'Running in this tile' : undefined} current={plainCurrent}
              onPick={() => choose({ cli: group.cli, label: name }, plainCurrent)}
              onRemove={group.cli === provider ? undefined : () => setAgentCliShown(group.cli, false)} removeLabel={`Take ${name} off this list`}
              beside={computerId ? undefined : <AgentCliUpdate cliId={group.cli} />} />
            : <span className="agent-menu-group">{name}</span>}
          {!computerId && <AgentCliProgress cliId={group.cli} />}
          {group.shortcuts.map(s => {
            const current = s.id === started && s.cli === provider;
            return <Row key={s.id} model title={s.label} tip={s.model} current={current}
              onPick={() => choose({ cli: s.cli, model: s.model, shortcutId: s.id, label: `${name} · ${s.label}` }, current)}
              onRemove={current ? undefined : () => removeAgentShortcut(s.id)} removeLabel={`Remove ${name} · ${s.label}`} />;
          })}
        </React.Fragment>;
      })}
      {missing && absent.map(cli => <React.Fragment key={cli.id}>
        <Row title={cli.name} detail="Not installed" act="Install" onPick={() => startAgentInstall(cli.id)} />
        <AgentCliProgress cliId={cli.id} />
      </React.Fragment>)}
      {!installed && <p className="asg-menu-empty">{where ? `Looking on ${where}…` : 'Looking for other agent CLIs…'}</p>}
    </div>
    {adding
      ? <Adder clis={clis} start={provider} hidden={hidden} shortcuts={shortcuts} onDone={() => setAdding(false)} />
      : <>
        <button type="button" className="agent-menu-add" onClick={() => setAdding(true)}><Plus size={12} aria-hidden="true" /> Add shortcut</button>
        {absent.length > 0 && <button type="button" className="agent-menu-add agent-menu-add--install" aria-expanded={missing} onClick={() => setMissing(value => !value)}><Download size={12} aria-hidden="true" /> {missing ? 'Hide agents that are not installed' : 'Install another agent'}</button>}
      </>}
  </Popover>;
};

/** The Agent chip in a tile's chat: the CLI running there, and a menu to start another CLI or one of its models in the same tile. */
export const AgentChip: React.FC<{ sessionId: string; provider: string; providerName: string; computerId?: string; onSwitch?: (choice: AgentChoice) => void }> = ({ sessionId, provider, providerName, computerId, onSwitch }) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const button = useRef<HTMLButtonElement>(null);
  const where = computerId ? sshComputer(computerId)?.name : undefined;
  const help = !onSwitch ? 'The agent running in this tile' : where ? `Switch the agent on ${where}` : 'Switch the agent in this tile';
  return <>
    <button ref={button} type="button" className={`asg-chip${open ? ' asg-chip--open' : ''}`} aria-haspopup="dialog" aria-expanded={open} aria-label="Agent" title={help}
      disabled={!onSwitch} onClick={() => setOpen(value => !value)}>
      <span className="asg-chip-icon" aria-hidden="true"><SquareTerminal size={12} /></span>
      <span className="asg-chip-label">{providerName}</span>
      {onSwitch ? <ChevronDown size={10} className="asg-chip-chevron" aria-hidden="true" /> : <Lock size={9} className="asg-chip-lock" aria-hidden="true" />}
    </button>
    {open && onSwitch && <AgentMenu anchor={button} provider={provider} started={shortcutStartedIn(sessionId)} computerId={computerId} where={where}
      onSwitch={onSwitch} onClose={close} />}
  </>;
};
