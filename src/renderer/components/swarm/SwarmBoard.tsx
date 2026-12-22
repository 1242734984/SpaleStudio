import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Crosshair, MessageSquareText, Terminal } from 'lucide-react';
import type { SwarmAgent, SwarmGoal, SwarmRecord, SwarmTask } from '../../lib/swarm/types';
import { ROLE_LABEL, SYSTEM_LABEL } from '../../lib/swarm/types';
import { activityTextForDisplay } from '../../lib/swarm/activity-text';
import { SwarmSayNotes, saySwarmDeck } from './SayCard';
import { BranchMark, RoleMark, roleColor } from './SwarmMarks';
import { OpenMark, openMarkKind } from '../layout/open-marks';
import { cardActivityCaption, agentClock, agentWorkState, bubbleText, elapsed, isAgentLive, isWholeSentence, plainInk, relativeCwd, shownAgentStatus, speaks, statusColor, truncate } from './swarm-ui';
import type { AgentWorkKind } from './swarm-ui';
import { IDLE_FINISH_TEXT } from '../../lib/swarm/lifecycle';
import { useSubagentStore } from '../../stores/subagent-store';
import type { SubAgent } from '../../stores/subagent-store';
import { useSwarmStore } from '../../stores/swarm-store';
import { usePresenceStore, watchAgent } from '../../stores/presence-store';
import { memoryHubKey, subscribeMemoryChanges } from '../../lib/memory/changes';
import { memoryCardViewport, swarmMemoryEntry } from '../../lib/swarm/memory-feed';
import type { MemoryCardViewport } from '../../lib/swarm/memory-feed';
import { MemoryDeck, SwarmMemoryNotes } from './MemoryNoteCard';
import { useSwarmMemoryHub } from './SwarmMemoryPane';
import { SwarmGitNotes, type GitDeck } from './GitEventCard';
import { subscribeGitEvents, swarmGitEvent, gitRepoKey } from '../../lib/swarm/git-feed';
import type { MemoryBoardAgent } from './MemoryNoteCard';
import { isDomElement, isDomNode } from '../../lib/owner-document';
import { busPath, facingPath, inScreenOrder, mailRoute, spurPath, subBox } from './swarm-layout';
import type { BoardLayout, BoardLink, Box } from './swarm-layout';
import { CAPTION_MS, circleOf, isNews, signalsOf } from './board-signals';
import type { BoardSignal } from './board-signals';
import { standPop } from './board-room';
import { useTerminalTail } from './use-terminal-tail';


export const BOARD_SIZE = 1000;
export const ZOOM_MIN = 0.15;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 1.1;
const CENTER = BOARD_SIZE / 2;
const POP_OPEN_MS = 220;
const POP_CLOSE_MS = 150;
const POP_TAIL_LINES = 2;
const PAN_SLOP = 5;
const JUST_MADE_MS = 7000;
const LEAST_TEXT_PX = 7;
const SMALL_TEXT_PX = 12;

const SUB_SIGNAL_MS = 420;
const SUB_LEAD_MS = 90;
const SUB_STAGGER_MS = 110;
const SUB_BATCH_MS = 400;

export const clampZoom = (scale: number): number => (scale < ZOOM_MIN ? ZOOM_MIN : scale > ZOOM_MAX ? ZOOM_MAX : scale);


function cardClock(clock: string | null, state: string): string | null {
  if (!clock) return null;
  if (clock.startsWith(`${state} `)) return clock.slice(state.length + 1);
  if (clock.startsWith('done ')) return `last ran ${clock.slice(5)}`;
  return clock;
}

function stateWord(agent: SwarmAgent, kind: AgentWorkKind): string {
  if (isAgentLive(agent) && agent.providerState) return agent.providerState.replaceAll('-', ' ');
  if (agent.scheduling === 'queued') return 'queued';
  if (agent.scheduling === 'parked') return 'waiting';
  if (kind === 'halted') return 'error';
  if (agent.status === 'standby') return 'standby';
  if (kind === 'working') return agent.status === 'spawning' ? 'starting' : agent.status === 'idle' ? 'ready' : 'working';
  if (kind === 'waiting-resume') return 'waiting';
  return agent.finishedAt ? 'done' : 'waiting';
}

interface TileProps {
  agent: SwarmAgent;
  now: number;
  selected: boolean;
  core?: boolean;
  compact: boolean;
  width: number;
  onSelect: (id: string) => void;
  messageCount: number;
  task?: SwarmTask;
  goal?: SwarmGoal;
  rootPath: string;
  hasEscalation: boolean;
  onViewTerminal?: (id: string) => void;
  asChats?: boolean;
  dimmed: boolean;
  tileRef: (el: HTMLDivElement | null) => void;
  finishedLine?: string;
}

export const AgentTile: React.FC<TileProps> = React.memo(({ agent, now, selected, core = false, compact, width, onSelect, messageCount, task, goal, rootPath, hasEscalation, onViewTerminal, asChats, dimmed, tileRef, finishedLine }) => {
  const [hover, setHover] = useState(false);
  const tileEl = useRef<HTMLDivElement | null>(null);
  const popEl = useRef<HTMLDivElement | null>(null);
  const popTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPop = useCallback(() => { if (popTimer.current) { clearTimeout(popTimer.current); popTimer.current = null; } }, []);
  const popLater = (open: boolean, ms: number) => {
    cancelPop();
    if (open !== hover) popTimer.current = setTimeout(() => { popTimer.current = null; setHover(open); }, ms);
  };
  useEffect(() => cancelPop, [cancelPop]);
  const openedByHand = useRef(false);
  useEffect(() => {
    if (!hover) return undefined;
    const away = (e: MouseEvent) => { if (!isDomNode(e.target) || !tileEl.current?.contains(e.target)) { cancelPop(); setHover(false); } };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !openedByHand.current || !popEl.current) return;
      e.preventDefault();
      e.stopPropagation();
      cancelPop();
      setHover(false);
    };
    const view = tileEl.current?.ownerDocument.defaultView ?? window;
    view.addEventListener('mousedown', away, true);
    view.addEventListener('keydown', onKey, true);
    return () => { openedByHand.current = false; view.removeEventListener('mousedown', away, true); view.removeEventListener('keydown', onKey, true); };
  }, [hover, cancelPop]);
  const small = compact && !selected;
  const tail = useTerminalTail(agent.sessionId, POP_TAIL_LINES, hover && !selected);
  const cwd = relativeCwd(agent.cwd, rootPath);
  const shownCwd = cwd && cwd !== '.' ? cwd : null;
  const work = agentWorkState(agent, task?.title);
  const shown = shownAgentStatus(agent);
  const activity = activityTextForDisplay(agent.activityText);
  const state = stateWord(agent, work.kind);
  const tool = work.kind === 'working' && task?.title && activity && speaks(activity, state) ? truncate(activity, 60) : null;
  const fromTerminal = work.kind === 'working' && !task?.title && work.text === activity;
  const taskOpen = !!task?.title && task.status !== 'done' && task.status !== 'cancelled';
  const resting = state === 'ready' && !taskOpen
    ? (finishedLine ? (agent.role === 'coordinator' ? finishedLine : `Done · ${finishedLine}`) : IDLE_FINISH_TEXT)
    : '';
  const said = (state === 'done' && finishedLine)
    || resting
    || cardActivityCaption(work.text, state, fromTerminal)
    || (state === 'waiting' && work.kind === 'waiting-task' ? IDLE_FINISH_TEXT : '');
  const free = !tool && !taskOpen && said !== IDLE_FINISH_TEXT
    && (state === 'standby' || state === 'queued' || state === 'ready' || state === 'waiting');
  const pending = !said && !tool && work.kind === 'working'
    ? (agent.status === 'spawning' ? 'Starting the agent…' : 'Waiting for the first activity…') : '';
  const idle = free ? IDLE_FINISH_TEXT : pending;
  const clockText = cardClock(agentClock(agent, now), state);
  const accent = roleColor(agent.role);
  const popSaid = !task && activity && speaks(activity, state) && isWholeSentence(activity) ? activity : null;
  const canTerminal = !!onViewTerminal && !!agent.sessionId;
  const canFollow = isAgentLive(agent);
  const followed = usePresenceStore((s) => !!agent.sessionId && s.following === agent.sessionId);
  useLayoutEffect(() => {
    const tile = tileEl.current;
    const board = tile?.closest<HTMLElement>('.ssb-canvas');
    if (tile && board && popEl.current) standPop(popEl.current, tile, board);
  }, [hover, tail.length, task?.id, popSaid, shownCwd]);
  const count = messageCount > 99 ? '99+' : String(messageCount);
  const mark = <span className="ssb-tile-mark"><RoleMark role={agent.role} size={core ? 16 : 14} /></span>;
  const label = <span className="ssb-tile-name">{agent.label}</span>;
  const cli = <span className="ssb-tile-cli"><OpenMark kind={openMarkKind(agent.agentType)} size={core ? 15 : 13} /></span>;
  const status = (
    <>
      <span className="ssb-tile-state"><i className="ssb-tile-dot" style={{ background: statusColor(shown) }} aria-hidden />{state}</span>
      {clockText && <span className="ssb-tile-clock">{clockText}</span>}
    </>
  );
  const facts = (messageCount > 0 || shownCwd) && (
    <span className="ssb-tile-facts">
      {messageCount > 0 && <span>{count} msg</span>}
      {shownCwd && <span className="ssb-tile-cwd">{shownCwd}</span>}
    </span>
  );
  return (
    <div
      ref={(el) => { tileRef(el); tileEl.current = el; }}
      className="ssb-tile"
      data-status={shown}
      data-state={state}
      data-graph-node={agent.id}
      data-lead={core || undefined}
      data-picked={selected || undefined}
      data-alarm={hasEscalation || undefined}
      data-small={small || undefined}
      data-dim={dimmed || undefined}
      style={{ width, '--tile-accent': accent, opacity: dimmed ? 0.6 : 1 } as React.CSSProperties}
      role="button"
      tabIndex={0}
      aria-label={`${agent.label}, ${agent.role}, ${state}`}
      title={agent.label}
      onClick={() => onSelect(agent.id)}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); cancelPop(); openedByHand.current = true; setHover(true); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(agent.id); } }}
      onMouseEnter={() => popLater(true, POP_OPEN_MS)}
      onMouseLeave={() => popLater(false, POP_CLOSE_MS)}
    >
      <div className="ssb-tile-face">
        {core ? (
          <>
            {mark}
            <div className="ssb-tile-body">
              {label}
              {(said || tool || pending) && (
                <div className="ssb-tile-line">
                  {said && <span className="ssb-tile-said">{said}</span>}
                  {tool && <span className="ssb-tile-tool">{tool}</span>}
                  {pending && <span className="ssb-tile-tool" data-idle>{pending}</span>}
                </div>
              )}
            </div>
            <div className="ssb-tile-side">{facts}{cli}{status}</div>
          </>
        ) : (
          <>
            <div className="ssb-tile-head">
              {mark}
              {label}
              {status}
              {small && messageCount > 0 && <span className="ssb-tile-count">{count}</span>}
            </div>
            <div className="ssb-tile-body">
              {said && <span className="ssb-tile-said">{said}</span>}
              <div className="ssb-tile-now">
                {cli}
                {tool
                  ? <span className="ssb-tile-tool">{tool}</span>
                  : <span className="ssb-tile-tool" data-idle>{idle}</span>}
                {facts}
              </div>
            </div>
          </>
        )}
      </div>
      {hover && (task || popSaid || shownCwd || tail.length > 0 || canTerminal || canFollow) && (
        <div ref={popEl} className="ssb-pop" data-keeps-wheel onClick={(e) => e.stopPropagation()}>
          <div className="ssb-pop-read">
            <div className="ssb-pop-head"><span className="ssb-pop-name">{agent.label}</span>{!agent.label.startsWith(ROLE_LABEL[agent.role]) && <span className="ssb-pop-role">{ROLE_LABEL[agent.role]}</span>}{isAgentLive(agent) && <span className="ssb-pop-status">{shown}</span>}</div>
            {task && (
              <div className="ssb-pop-task">
                <span className="ssb-pop-task-status">{task.status}</span>
                <div>{task.title}</div>
                {goal && <em>{goal.title}</em>}
              </div>
            )}
            {popSaid && <div className="ssb-pop-activity">{popSaid}</div>}
            {shownCwd && <div className="ssb-pop-cwd">{shownCwd}</div>}
            {tail.length > 0 && <div className="ssb-pop-tail">{tail.map((l, i) => <div key={i}>{l || ' '}</div>)}</div>}
          </div>
          {(canTerminal || canFollow) && (
            <div className="ssb-pop-actions">
              {canTerminal && (
                <button type="button" className="ssv-press" onClick={(e) => { e.stopPropagation(); onViewTerminal(agent.id); }}>{asChats ? <><MessageSquareText size={11} /> Chat</> : <><Terminal size={11} /> Terminal</>}</button>
              )}
              {canFollow && agent.sessionId && (
                <button
                  type="button"
                  className={`ssv-press${followed ? ' success' : ''}`}
                  onClick={(e) => { e.stopPropagation(); watchAgent(agent.sessionId as string); }}
                  title={followed
                    ? 'The editor is following this agent. Click to stop.'
                    : 'Open the editor on what this agent is reading or writing, and move with it'}
                  aria-pressed={followed}
                >
                  <Crosshair size={11} /> {followed ? 'Following' : 'Follow'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
AgentTile.displayName = 'AgentTile';


interface MemoryWatch { workspaceId: string; hub: string; deck: MemoryDeck; off: (() => void) | null }

const memoryWatches = new Map<string, MemoryWatch>();

function dropMemoryWatch(key: string): void {
  const watch = memoryWatches.get(key);
  if (!watch) return;
  memoryWatches.delete(key);
  watch.off?.();
  watch.deck.clear();
}

function watchSwarmMemory(workspaceId: string, resolvedHub: string | null): MemoryWatch {
  const hub = (resolvedHub ?? '').trim();
  const key = `${workspaceId}::${memoryHubKey(hub)}`;
  const swarms = useSwarmStore.getState().swarms;
  for (const [k, w] of Array.from(memoryWatches)) {
    if (k === key) continue;
    if (w.workspaceId === workspaceId || !swarms[w.workspaceId]) dropMemoryWatch(k);
  }
  const existing = memoryWatches.get(key);
  if (existing) return existing;
  const watch: MemoryWatch = { workspaceId, hub, deck: new MemoryDeck(), off: null };
  memoryWatches.set(key, watch);
  if (hub) {
    watch.off = subscribeMemoryChanges(hub, (change) => {
      const s = useSwarmStore.getState().swarms[workspaceId];
      if (!s || change.when < s.createdAt) return;
      const entry = swarmMemoryEntry(change, s.agents);
      if (!entry?.agentId) return;
      watch.deck.push(entry.agentId, entry);
    });
  }
  return watch;
}

useSwarmStore.subscribe((state) => {
  if (memoryWatches.size === 0) return;
  for (const [k, w] of Array.from(memoryWatches)) if ((!state.swarms[w.workspaceId]||state.swarms[w.workspaceId].historyCold)) dropMemoryWatch(k);
});

interface GitWatch { workspaceId: string; root: string; deck: GitDeck; off: (() => void) | null }

const gitWatches = new Map<string, GitWatch>();

function dropGitWatch(key: string): void {
  const watch = gitWatches.get(key);
  if (!watch) return;
  gitWatches.delete(key);
  watch.off?.();
  watch.deck.clear();
}

function watchSwarmGit(workspaceId: string, rootPath: string): GitWatch {
  const root = (rootPath ?? '').trim();
  const key = `${workspaceId}::${gitRepoKey(root)}`;
  const swarms = useSwarmStore.getState().swarms;
  for (const [k, w] of Array.from(gitWatches)) {
    if (k === key) continue;
    if (w.workspaceId === workspaceId || !swarms[w.workspaceId]) dropGitWatch(k);
  }
  const existing = gitWatches.get(key);
  if (existing) return existing;
  const watch: GitWatch = { workspaceId, root, deck: new MemoryDeck(), off: null };
  gitWatches.set(key, watch);
  if (root) {
    watch.off = subscribeGitEvents(root, (record) => {
      const swarm = useSwarmStore.getState().swarms[workspaceId];
      if (!swarm) return;
      const event = swarmGitEvent(record, swarm.agents);
      if (event.when < swarm.createdAt) return;
      const slot = event.agentId
        ?? swarm.agents.find((a) => a.role === 'coordinator')?.id
        ?? swarm.agents[0]?.id;
      if (!slot) return;
      watch.deck.push(slot, event);
    });
  }
  return watch;
}

useSwarmStore.subscribe((state) => {
  if (gitWatches.size === 0) return;
  for (const [k, w] of Array.from(gitWatches)) if ((!state.swarms[w.workspaceId]||state.swarms[w.workspaceId].historyCold)) dropGitWatch(k);
});

function startChannelAnimation(node: SVGAnimationElement | null): void {
  node?.beginElementAt(Number(node.getAttribute('data-delay') || 0) / 1000);
}

const onBareField = (target: EventTarget, canvas: EventTarget): boolean =>
  target === canvas || (isDomElement(target) && target.matches('.ssb-stage, .ssb-world, .ssb-lane-head, .ssb-lane-head *'));

export interface SwarmBoardProps {
  swarm: SwarmRecord;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  zoom: number;
  pan: { x: number; y: number };
  settling?: boolean;
  onSettled?: () => void;
  onPan: (p: { x: number; y: number }) => void;
  onReveal?: (target: Element) => void;
  compact: boolean;
  layout: BoardLayout;
  onTileHeights: (heights: Record<string, number>) => void;
  boardRef: React.RefObject<HTMLDivElement>;
  onViewTerminal?: (agentId: string) => void;
  asChats?: boolean;
  onOpenGit?: () => void;
  onOpenMessage?: (messageId: string) => void;
  celebrate: boolean;
  covered?: object;
}

export const SwarmBoard: React.FC<SwarmBoardProps> = ({ swarm, selectedId, onSelect, zoom, pan, settling, onSettled, onPan, onReveal, compact, layout, onTileHeights, boardRef, onViewTerminal, asChats, onOpenGit, onOpenMessage, celebrate, covered }) => {
  const nowRef = useRef(Date.now());
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => { nowRef.current = Date.now(); tick((n) => n + 1); }, 1000); return () => clearInterval(t); }, []);

  const mountedAt = useRef(Date.now());
  const fresh = mountedAt.current - swarm.createdAt < JUST_MADE_MS;

  const onScreen = useMemo(() => inScreenOrder(swarm.agents, layout), [swarm.agents, layout]);

  const taskById = useMemo(() => new Map(swarm.tasks.map((t) => [t.id, t])), [swarm.tasks]);
  const goalById = useMemo(() => new Map(swarm.goals.map((g) => [g.id, g])), [swarm.goals]);
  const mailCount = useMemo(() => {
    const counts = new Map<string, number>();
    const add = (label: string | null | undefined) => { if (label) counts.set(label, (counts.get(label) ?? 0) + 1); };
    for (const { fromAgentLabel: from, toAgentLabel: to } of swarm.messages) { add(from); if (to !== from) add(to); }
    return counts;
  }, [swarm.messages]);
  const escalated = useMemo(() => new Set(swarm.messages.filter((m) => m.type === 'escalation' && !m.read).map((m) => m.fromAgentLabel)), [swarm.messages]);
  const tally = useMemo(() => {
    const live = swarm.tasks.filter((t) => t.status !== 'cancelled');
    return { done: live.filter((t) => t.status === 'done').length, total: live.length };
  }, [swarm.tasks]);

  const finishedLines = useMemo(() => {
    const byLabel = new Map<string, { count: number; at: number; last: string }>();
    for (const t of swarm.tasks) {
      if (t.status !== 'done' || !t.ownerAgentLabel) continue;
      const at = t.completedAt ?? t.updatedAt;
      const cur = byLabel.get(t.ownerAgentLabel);
      if (!cur) byLabel.set(t.ownerAgentLabel, { count: 1, at, last: t.title });
      else { cur.count += 1; if (at >= cur.at) { cur.at = at; cur.last = t.title; } }
    }
    const out = new Map<string, string>();
    for (const a of swarm.agents) {
      if (a.role === 'coordinator') {
        if (tally.total === 0) continue;
        const open = tally.total - tally.done;
        out.set(a.id, open === 0 ? 'All tasks done' : `${open} task${open === 1 ? '' : 's'} still open`);
        continue;
      }
      const mine = byLabel.get(a.label);
      if (!mine) continue;
      out.set(a.id, mine.count === 1 ? truncate(mine.last, 52) : `${truncate(mine.last, 44)} · ${mine.count} tasks`);
    }
    return out;
  }, [swarm.agents, swarm.tasks, tally]);

  const related = useMemo(() => {
    const picked = swarm.agents.find((a) => a.id === selectedId);
    return picked ? circleOf(picked.label, swarm.messages, swarm.agents.map((a) => a.label)) : null;
  }, [selectedId, swarm.agents, swarm.messages]);

  const subsByParent = useSubagentStore((s) => s.byParent);
  const [cardRects, setCardRects] = useState<Record<string, Box>>({});
  const subDelays = useRef(new Map<string, number>());
  const subNodes = useMemo(() => {
    const out: Array<{ sub: SubAgent; box: Box; parentId: string; delay: number; color: string; cli: string; dim: boolean }> = [];
    const live = new Set<string>();
    for (const a of swarm.agents) {
      const list = subsByParent[a.id];
      if (!list || list.length === 0) continue;
      const tile = layout.tiles.get(a.label);
      if (!tile) continue;
      const dim = related !== null && !related.has(a.label);
      const color = roleColor(a.role);
      list.forEach((sub, i) => {
        live.add(sub.id);
        let delay = subDelays.current.get(sub.id);
        if (delay === undefined) {
          const together = list.filter((x) => x.startedAt <= sub.startedAt && sub.startedAt - x.startedAt < SUB_BATCH_MS && x.id !== sub.id).length;
          delay = together * SUB_STAGGER_MS;
          subDelays.current.set(sub.id, delay);
        }
        out.push({ sub, box: subBox(tile, i), parentId: a.id, delay, color, cli: a.agentType, dim });
      });
    }
    for (const id of subDelays.current.keys()) if (!live.has(id)) subDelays.current.delete(id);
    return out;
  }, [swarm.agents, subsByParent, layout, related]);

  const tileEls = useRef(new Map<string, HTMLDivElement>());
  const refFor = useCallback((id: string) => (el: HTMLDivElement | null) => { if (el) tileEls.current.set(id, el); else tileEls.current.delete(id); }, []);

  const idByLabel = useMemo(() => new Map(swarm.agents.map((a) => [a.label, a.id])), [swarm.agents]);
  useLayoutEffect(() => {
    const root = boardRef.current;
    const svg = root?.querySelector('svg.ssb-svg');
    if (!root || !(svg instanceof SVGSVGElement)) return undefined;
    let frame = 0;
    let disposed = false;
    const movingSelector = '.ssb-slot, .ssb-sub-slot, .ssb-lane-head, .ssb-tile, .ssb-tile-face, .ssb-arrive, .ssb-arrive-lead';
    const read = () => {
      const matrix = svg.getScreenCTM();
      if (!matrix || !matrix.a || !matrix.d) return;
      const inverse = matrix.inverse();
      const next: Record<string, Box> = {};
      for (const [id, el] of tileEls.current) {
        const rect = (el.querySelector('.ssb-tile-face') ?? el).getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const first = new DOMPoint(rect.left, rect.top).matrixTransform(inverse);
        const last = new DOMPoint(rect.right, rect.bottom).matrixTransform(inverse);
        next[id] = { x: first.x, y: first.y, w: last.x - first.x, h: last.y - first.y };
      }
      setCardRects((prev) => {
        const ids = Object.keys(next);
        if (ids.length === Object.keys(prev).length && ids.every((id) => {
          const a = prev[id]; const b = next[id];
          return a && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.w - b.w) < 0.01 && Math.abs(a.h - b.h) < 0.01;
        })) return prev;
        return next;
      });
      const heights: Record<string, number> = {};
      for (const a of swarm.agents) {
        const h = tileEls.current.get(a.id)?.offsetHeight;
        if (h) heights[a.label] = h;
      }
      onTileHeights(heights);
    };
    const moving = () => Array.from(root.querySelectorAll(movingSelector)).some((el) =>
      el.getAnimations().some((animation) => animation.playState === 'running' && animation.effect instanceof KeyframeEffect
        && animation.effect.getKeyframes().some((keyframe) => ['transform', 'translate', 'scale', 'left', 'top', 'width', 'height'].some((key) => key in keyframe))));
    const follow = () => {
      frame = 0;
      if (disposed) return;
      flushSync(read);
      if (!disposed && moving()) frame = requestAnimationFrame(follow);
    };
    const schedule = () => { if (!disposed && !frame) frame = requestAnimationFrame(follow); };
    const onMotion = (event: Event) => {
      if (isDomElement(event.target) && event.target.matches(movingSelector)) schedule();
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    for (const el of tileEls.current.values()) observer?.observe(el.querySelector('.ssb-tile-face') ?? el);
    observer?.observe(root);
    const events = ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel'];
    for (const name of events) root.addEventListener(name, onMotion, true);
    read();
    schedule();
    return () => {
      disposed = true;
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      for (const name of events) root.removeEventListener(name, onMotion, true);
    };
  }, [swarm.agents, subNodes, compact, selectedId, layout, onTileHeights, zoom, pan.x, pan.y, boardRef]);

  const nodeId = useCallback((key: string) => (layout.tiles.has(key) ? idByLabel.get(key) ?? key : key), [layout, idByLabel]);
  const linkPath = useCallback((link: BoardLink): string | null => {
    const a = cardRects[nodeId(link.from)];
    const b = cardRects[nodeId(link.to)];
    if (!a || !b) return null;
    return link.kind === 'facing' ? facingPath(a, b) : busPath(a, b, { fromTop: link.fromTop, firstBus: layout.busY[0], trunkX: layout.trunkX });
  }, [cardRects, nodeId, layout]);
  const routeBetween = useCallback((from: string, to: string) => mailRoute(layout, from, to, (label) => cardRects[idByLabel.get(label) ?? '']), [layout, cardRects, idByLabel]);
  const linkAgents = useCallback((link: BoardLink): string[] => {
    if (layout.tiles.has(link.to)) return [link.from, link.to];
    return Array.from(layout.tiles.values()).filter((t) => `lane:${t.lane}` === link.to).map((t) => t.label);
  }, [layout]);

  const { hub: memoryHub } = useSwarmMemoryHub(swarm.rootPath);
  const memory = useMemo(() => watchSwarmMemory(swarm.workspaceId, memoryHub), [swarm.workspaceId, memoryHub]);
  const git = useMemo(() => watchSwarmGit(swarm.workspaceId, swarm.rootPath), [swarm.workspaceId, swarm.rootPath]);
  const say = useMemo(() => saySwarmDeck(), [swarm.workspaceId]);
  const memoryAgents = useMemo<MemoryBoardAgent[]>(() => swarm.agents.map((a) => {
    const box = cardRects[a.id] ?? layout.tiles.get(a.label) ?? { x: CENTER, y: CENTER, w: 0, h: 0 };
    return { id: a.id, label: a.label, role: a.role, x: box.x + box.w / 2, y: box.y + box.h / 2, half: { hw: box.w / 2, hh: box.h / 2 } };
  }), [swarm.agents, layout, cardRects]);

  const [stage, setStage] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return undefined;
    const read = () => {
      const r = el.getBoundingClientRect();
      setStage((prev) => (prev && prev.w === r.width && prev.h === r.height ? prev : { w: r.width, h: r.height }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [boardRef]);
  const memoryView = useMemo<MemoryCardViewport | null>(
    () => (stage ? memoryCardViewport(stage, BOARD_SIZE, zoom, pan) : null),
    [stage, zoom, pan],
  );

  const [signals, setSignals] = useState<BoardSignal[]>([]);
  const [heard] = useState(() => new Set(swarm.messages.map((m) => m.id)));
  const routes = useRef(routeBetween);
  routes.current = routeBetween;
  const signalTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of signalTimers.current) clearTimeout(t); }, []);
  useEffect(() => {
    const now = Date.now();
    const born: BoardSignal[] = [];
    for (const m of swarm.messages) {
      if (heard.has(m.id)) continue;
      heard.add(m.id);
      if (!isNews(m, mountedAt.current, now) || !layout.tiles.has(m.fromAgentLabel)) continue;
      const reported = m.type === 'escalation' || m.type === 'worker_done' || m.type === 'swarm_complete';
      const sender = swarm.agents.find((a) => a.label === m.fromAgentLabel);
      const gist = reported && !m.unverified && m.fromAgentLabel !== SYSTEM_LABEL ? bubbleText(m.content) : null;
      if (sender && gist) {
        const ink = plainInk(m.content);
        const rest = ink.startsWith(gist.headline) ? ink.slice(gist.headline.length).replace(/^[\s:.—-]+/, '') : ink;
        say.push(sender.id, { key: m.id, msgId: m.id, from: m.fromAgentLabel, type: m.type, ...gist, full: truncate(rest, 600) });
      }
      born.push(...signalsOf(m, plainInk(m.content), layout.tiles.keys(), routes.current));
    }
    if (born.length === 0) return;
    setSignals((live) => [...live, ...born]);
    const gone = new Set(born.map((s) => s.key));
    const timer = setTimeout(() => {
      signalTimers.current.delete(timer);
      setSignals((live) => live.filter((s) => !gone.has(s.key)));
    }, Math.max(...born.map((s) => s.ms)) + CAPTION_MS);
    signalTimers.current.add(timer);
  }, [swarm.messages, swarm.agents, layout, say, heard]);
  const inkOf = (s: BoardSignal) => { const role = layout.tiles.get(s.from)?.role; return role ? roleColor(role) : undefined; };

  const drag = useRef<{ id: number; x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !onBareField(e.target, e.currentTarget)) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: pan.x, oy: pan.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x; const dy = e.clientY - d.y;
    d.moved ||= Math.hypot(dx, dy) > PAN_SLOP;
    if (d.moved) onPan({ x: d.ox + dx, y: d.oy + dy });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d.moved) onSelect(null);
  };

  useLayoutEffect(() => {
    const board = boardRef.current;
    const pop = board?.querySelector<HTMLElement>('.ssb-pop');
    const tile = pop?.closest<HTMLElement>('.ssb-tile');
    if (board && pop && tile) standPop(pop, tile, board);
  }, [zoom, pan.x, pan.y, boardRef]);

  const now = nowRef.current;
  const namesOnly = zoom * SMALL_TEXT_PX < LEAST_TEXT_PX;
  const slotAt = (label: string): React.CSSProperties => {
    const tile = layout.tiles.get(label);
    return tile ? { left: tile.x, top: tile.y } : { left: CENTER, top: CENTER };
  };
  const tileProps = (a: SwarmAgent) => {
    const task = a.currentTaskId ? taskById.get(a.currentTaskId) : undefined;
    return {
      agent: a, now, selected: selectedId === a.id, compact, onSelect, messageCount: mailCount.get(a.label) ?? 0, task,
      goal: task ? goalById.get(task.goalId) : undefined, rootPath: swarm.rootPath, hasEscalation: escalated.has(a.label),
      onViewTerminal, asChats, dimmed: related !== null && !related.has(a.label), tileRef: refFor(a.id),
      finishedLine: finishedLines.get(a.id), width: layout.tiles.get(a.label)?.w ?? 260,
    };
  };

  const subTile = (s: (typeof subNodes)[number]) => {
    const done = s.sub.endedAt !== undefined;
    return (
      <div
        key={s.sub.id}
        className="ssb-sub-slot"
        data-leaving={done || undefined}
        data-dim={s.dim || undefined}
        style={{ left: s.box.x, top: s.box.y, '--sub-delay': `${s.delay + SUB_SIGNAL_MS - SUB_LEAD_MS}ms` } as React.CSSProperties}
      >
        <div ref={refFor(`sub:${s.sub.id}`)} data-graph-node={`sub:${s.sub.id}`} className="ssb-tile ssb-sub-tile" data-sub data-status={done ? 'done' : 'running'} data-state={done ? 'done' : 'working'} role="group" tabIndex={0} aria-label={`${s.sub.label}, sub-agent, ${done ? 'done' : 'working'}`} title={s.sub.label} style={{ width: s.box.w, '--tile-accent': s.color } as React.CSSProperties}>
          <div className="ssb-tile-face">
            <div className="ssb-tile-body">
              <span className="ssb-tile-mark"><BranchMark size={12} /></span>
              <span className="ssb-tile-cli"><OpenMark kind={openMarkKind(s.cli)} size={12} /></span>
              <span className="ssb-tile-name">{s.sub.label}</span>
              <span className="ssb-tile-state"><i className="ssb-tile-dot" style={{ background: statusColor(done ? 'done' : 'running') }} aria-hidden />{done ? 'done' : 'working'}</span>
              <span className="ssb-tile-clock">{elapsed(s.sub.startedAt, now)}</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div ref={boardRef} {...covered} className={`ssb-canvas${celebrate ? ' is-celebrate' : ''}`} style={{ cursor: drag.current ? 'grabbing' : 'grab' }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onFocus={(e) => { if (e.target.matches(':focus-visible')) onReveal?.(e.target); }}>
      <div className="ssb-stage">
        <div className="ssb-world" data-detail={namesOnly ? 'names' : undefined} data-settling={settling || undefined} onTransitionEnd={(e) => { if (e.target === e.currentTarget) onSettled?.(); }} style={{ width: BOARD_SIZE, height: BOARD_SIZE, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <svg className="ssb-svg" style={{ overflow: 'visible' }} aria-hidden>
            {layout.links.map((link) => {
              const d = linkPath(link);
              if (!d) return null;
              const dim = related !== null && !linkAgents(link).some((label) => related.has(label));
              return (
                <g key={`${link.from}->${link.to}`} className="ssb-wire" data-graph-from={nodeId(link.from)} data-graph-to={nodeId(link.to)} data-dim={dim || undefined}>
                  <path className={`ssb-chan-line${fresh ? ' ssb-wire-in' : ''}`} d={d} />
                </g>
              );
            })}
            {subNodes.map((s) => {
              const parent = cardRects[s.parentId];
              const tile = cardRects[`sub:${s.sub.id}`];
              if (!parent || !tile) return null;
              const d = spurPath(parent, tile);
              const leaving = s.sub.endedAt !== undefined;
              return (
                <g key={`sub-${s.sub.id}`} className="ssb-wire" data-graph-from={s.parentId} data-graph-to={`sub:${s.sub.id}`} data-dim={s.dim || undefined} data-leaving={leaving || undefined}>
                  <path className="ssb-sub-spur" d={d} />
                  {!leaving && (
                    <circle className="ssb-sub-spark" r={2.4} opacity={0} fill={s.color}>
                      <animateMotion ref={startChannelAnimation} data-delay={s.delay} dur={`${SUB_SIGNAL_MS}ms`} begin="indefinite" path={d} fill="remove" calcMode="spline" keySplines="0.3 0.1 0.25 1" keyTimes="0;1" />
                      <animate ref={startChannelAnimation} data-delay={s.delay} attributeName="opacity" values="0;1;0" keyTimes="0;0.2;1" dur={`${SUB_SIGNAL_MS}ms`} begin="indefinite" fill="remove" />
                    </circle>
                  )}
                </g>
              );
            })}
            {signals.map((s) => (
              <path key={s.key} className="ssb-run" d={s.route.d} pathLength={100} data-tone={s.tone} style={{ '--run-ink': inkOf(s), animationDuration: `${s.ms}ms` } as React.CSSProperties} />
            ))}
          </svg>

          {layout.lanes.map((lane) => (
            <div key={lane.key} ref={refFor(`lane:${lane.key}`)} className="ssb-lane-head" data-graph-node={`lane:${lane.key}`} style={{ left: lane.x, top: lane.y, width: lane.w, height: lane.h }}>
              <span className="ssb-lane-title">{lane.title}</span>
              <em>{lane.count}</em>
            </div>
          ))}

          {onScreen.map((a, i) => {
            const lead = a.role === 'coordinator';
            return (
              <React.Fragment key={a.id}>
                <div className={`ssb-slot${lead ? ' is-core' : ''}`} style={slotAt(a.label)}>
                  <div className={fresh ? (lead ? 'ssb-arrive-lead' : 'ssb-arrive') : undefined} style={fresh && !lead ? { animationDelay: `${120 + i * 45}ms` } : undefined}>
                    <AgentTile {...tileProps(a)} core={lead} />
                  </div>
                </div>
                {subNodes.filter((s) => s.parentId === a.id).map(subTile)}
              </React.Fragment>
            );
          })}

          <div className="ssb-fx" aria-hidden>
            {signals.filter((s) => s.caption !== null).map((s) => (
              <div key={s.key} className="ssb-caption" data-tone={s.tone} style={{ left: s.route.end.x, top: s.route.end.y, animationDelay: `${s.ms}ms`, animationDuration: `${CAPTION_MS}ms` }}>
                <b>{s.from}</b>
                {s.caption && <span>{s.caption}</span>}
              </div>
            ))}
          </div>
          <SwarmMemoryNotes deck={memory.deck} agents={memoryAgents} board={BOARD_SIZE} view={memoryView} />
          <SwarmGitNotes deck={git.deck} agents={memoryAgents} board={BOARD_SIZE} view={memoryView} onOpenGit={onOpenGit} />
          <SwarmSayNotes deck={say} agents={memoryAgents} board={BOARD_SIZE} view={memoryView} onOpenMessage={onOpenMessage} />
        </div>
      </div>
    </div>
  );
};
