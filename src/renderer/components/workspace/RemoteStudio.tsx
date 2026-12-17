import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, ChevronRight, MessagesSquare, Monitor, Pause, Play, Plus, RefreshCw, Send, SlidersHorizontal, SquareTerminal, Users, X } from 'lucide-react';
import type { SshComputer } from '../../lib/ssh-computers';
import type { OtherSpace } from '../../../shared/types';
import { useRemoteStudio, type RemotePick } from '../../stores/remote-studio-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useDestinationStore } from '../../stores/destination-store';
import { useOpenWorkspacesStore } from '../../stores/open-workspaces-store';
import { useSpaceStageStore } from '../../stores/space-stage-store';
import { lookForOtherSpaces, useOtherSpaces } from '../../lib/other-spaces';
import { newSpaceOn } from '../../lib/space-on-computer';
import { terminalClosePrompt } from '../layout/close-view';
import { KindMark } from '../layout/home-marks';
import { OpenMark, openMarkKind } from '../layout/open-marks';
import { ComputerMark } from '../layout/SidebarComputers';
import { RemotePrograms, RemoteScreen } from './RemoteDesk';
import { RemoteGrid, reason, showScreen, type Call, type ScreenEvent, type ThereSession } from './RemoteTiles';
import { RemoteSpaceEditor, canEditFully } from './RemoteSpaceEditor';
import './remote-studio.css';

export { useRemoteStudio };

interface Agent { id: string; label: string; role?: string; agentType?: string; status?: string; activityText?: string; sessionId?: string | null }
interface SwarmRow { workspaceId: string; name: string; goal?: string; status?: string; agents: Agent[] }
interface ChatRow { id: string; title?: string; provider?: string; status?: string }
interface SpaceRow { id: string; name: string; sessionIds: string[] }
interface Item { id: string; kind: string; text: string; title?: string | null }
interface Overview { swarms: SwarmRow[]; chats: ChatRow[] }
interface Options { providers: Array<{ id: string; name: string }>; folders: string[]; roles: string[]; clis: Array<{ id: string; name: string }> }
type Detail =
  | { kind: 'swarm'; id: string; swarm: SwarmRow & { messages: Array<{ id: string; fromAgentId?: string; toAgentId?: string; content: string; type?: string }> } }
  | { kind: 'chat'; id: string; title?: string; status?: string; items: Item[] };

const reachOf = (computer: SshComputer) => ({ id: computer.id, host: computer.host, user: computer.user, port: computer.port ?? 0, keyFile: useSettingsStore.getState().settings.sshKeyFile ?? '' });

/** The page of another computer, over the SpaleSpace that is open here, as Dashboard and Chat are. */
export const RemoteStudio: React.FC = () => {
  const computer = useRemoteStudio((state) => state.computer);
  const close = useRemoteStudio((state) => state.close);
  const shown = !!computer;
  // Going anywhere else here leaves it: to a page, to a SpaleSpace, or into setting one up.
  useEffect(() => {
    if (!shown) return undefined;
    const off = [
      useDestinationStore.subscribe((s) => { if (s.open) close(); }),
      useOpenWorkspacesStore.subscribe((s, was) => { if (s.activeKey !== was.activeKey) close(); }),
      useSpaceStageStore.subscribe((s, was) => { if (s.stage && !was.stage) close(); }),
    ];
    return () => off.forEach((end) => end());
  }, [shown, close]);
  if (!computer) return null;
  const host = document.querySelector('.app-main');
  const page = <RemoteStudioPage key={computer.id} computer={computer} floating={!host} />;
  return host ? createPortal(page, host) : page;
};

const VIEWS: Array<{ id: string; label: string; icon: React.ReactNode; pick: RemotePick; on: (pick: RemotePick) => boolean }> = [
  { id: 'terminals', label: 'Terminals', icon: <SquareTerminal size={14} />, pick: { kind: 'terminals' }, on: (p) => p.kind === 'terminals' },
  { id: 'swarms', label: 'Swarms', icon: <Users size={14} />, pick: { kind: 'swarm' }, on: (p) => p.kind === 'swarm' || (p.kind === 'new' && p.what === 'swarm') },
  { id: 'chats', label: 'Chats', icon: <MessagesSquare size={14} />, pick: { kind: 'chat' }, on: (p) => p.kind === 'chat' || (p.kind === 'new' && p.what === 'chat') },
  { id: 'programs', label: 'Programs', icon: <AppWindow size={14} />, pick: { kind: 'desk', what: 'programs' }, on: (p) => p.kind === 'desk' && p.what === 'programs' },
  { id: 'screen', label: 'Screen', icon: <Monitor size={14} />, pick: { kind: 'desk', what: 'screen' }, on: (p) => p.kind === 'desk' && p.what === 'screen' },
];

const READ_AGAIN_MS = 300;

const RemoteStudioPage: React.FC<{ computer: SshComputer; floating: boolean }> = ({ computer, floating }) => {
  const { space, pick, go, close, everySpace } = useRemoteStudio();
  const told = useOtherSpaces((s) => s.computers.find((one) => one.id === computer.id));
  const [phase, setPhase] = useState<'connecting' | 'ready' | 'failed'>('connecting');
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [spaces, setSpaces] = useState<SpaceRow[] | null>(null);
  const [sessions, setSessions] = useState<ThereSession[] | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [editing, setEditing] = useState(false);
  const [big, setBig] = useState(false);
  const call: Call = useCallback((method, params = {}) => {
    if (!window.spalestudio.remoteCall) throw new Error('This build cannot reach another SpaleStudio yet.');
    return window.spalestudio.remoteCall(computer.name, method, params);
  }, [computer.name]);

  const readTerminals = useCallback(async () => {
    try {
      const [listed, open] = await Promise.all([call('sessions.list') as Promise<{ sessions: ThereSession[] }>, call('workspaces.list') as Promise<{ workspaces: SpaceRow[] }>]);
      setSessions(listed.sessions);
      setSpaces(open.workspaces);
    } catch (failure) { setError(reason(failure)); }
  }, [call]);
  const readOverview = useCallback(async () => {
    try { setOverview(await call('overview')); } catch (failure) { setError(reason(failure)); }
  }, [call]);
  const swarmId = pick.kind === 'swarm' ? pick.id : undefined;
  const chatId = pick.kind === 'chat' ? pick.id : undefined;
  const readDetail = useCallback(async () => {
    try {
      if (swarmId) { const swarm = await call('swarm.read', { id: swarmId }); setDetail({ kind: 'swarm', id: swarmId, swarm }); }
      else if (chatId) { const chat = await call('chat.read', { id: chatId }); setDetail({ kind: 'chat', ...chat, id: chatId }); }
      else setDetail(null);
    } catch (failure) { setError(reason(failure)); }
  }, [call, swarmId, chatId]);

  useEffect(() => {
    let live = true;
    setPhase('connecting'); setError('');
    void (async () => {
      try {
        if (!window.spalestudio.remoteConnect) throw new Error('This build cannot reach another SpaleStudio yet.');
        await window.spalestudio.remoteConnect(reachOf(computer), computer.name);
        if (!live) return;
        setPhase('ready');
        void call('sessions.watch').catch(() => undefined);
        await Promise.all([readTerminals(), readOverview()]);
      } catch (failure) { if (live) { setPhase('failed'); setError(reason(failure)); } }
    })();
    return () => { live = false; void Promise.resolve().then(() => call('sessions.unwatch')).catch(() => undefined); };
  }, [computer, tries]);

  useEffect(() => {
    if (!window.spalestudio.onRemoteEvent) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wanted = new Set<'terminals' | 'rest'>();
    const off = window.spalestudio.onRemoteEvent((message) => {
      if (message?.computer !== computer.name) return;
      const event = message.event as { kind: string; sessionId?: string };
      if (event?.kind === 'terminal' || event?.kind === 'terminal-data') { if (event.sessionId) showScreen(computer.name, event as ScreenEvent); return; }
      if (event?.kind === 'transcript') return;
      if (event?.kind === 'closed') { setPhase('failed'); setError(`The connection to ${computer.name} ended.`); return; }
      wanted.add(event?.kind === 'session' || event?.kind === 'session-closed' ? 'terminals' : 'rest');
      if (timer) return;
      timer = setTimeout(() => {
        const now = wanted; wanted = new Set(); timer = null;
        if (now.has('terminals')) void readTerminals();
        if (now.has('rest')) { void readOverview(); void readDetail(); }
      }, READ_AGAIN_MS);
    });
    return () => { off?.(); if (timer) clearTimeout(timer); };
  }, [computer.name, readTerminals, readOverview, readDetail]);

  useEffect(() => { if (phase === 'ready') void readDetail(); }, [phase, readDetail]);
  useEffect(() => { setError(''); if (pick.kind !== 'desk') setBig(false); }, [pick.kind]);
  useEffect(() => { setEditing(false); }, [space?.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || editing) return;
      if ((e.target as HTMLElement | null)?.closest?.('.rst-term, .rst-screen, input, textarea, select')) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, editing]);

  const run = async (fn: () => Promise<unknown>) => { setError(''); try { await fn(); await Promise.all([readDetail(), readOverview()]); } catch (failure) { setError(reason(failure)); } };
  const made = async (kind: 'swarm' | 'chat', id: string) => { go({ kind, id }); await readOverview(); void lookForOtherSpaces(true); };
  const here = space && spaces ? spaces.find((one) => one.id === space.id) : undefined;
  const gone = !!space && !!spaces && !here;
  const shown = useMemo(() => (!sessions ? null : !space ? sessions : sessions.filter((one) => (here?.sessionIds ?? space.terminals).includes(one.id))), [sessions, space, here]);
  const focusedId = pick.kind === 'terminals' ? (shown?.find((one) => one.id === pick.id) ?? shown?.[0])?.id ?? null : null;
  const title = space ? here?.name || space.name : computer.name;
  const closeTerminal = async (session: ThereSession) => {
    const ask = terminalClosePrompt(session.name, session.state === 'working' ? true : session.state === 'ended' ? false : null);
    if (ask && !(await window.spalestudio.showConfirmDialog(ask.title, ask.body, ask.confirmLabel))) return;
    try { await call('session.close', { sessionId: session.id }); await readTerminals(); void lookForOtherSpaces(true); } catch (failure) { setError(reason(failure)); }
  };
  const makeSpace = () => { close(); newSpaceOn(computer.id); };

  return (
    <div className={`rst${floating ? ' is-floating' : ''}${big && pick.kind === 'desk' && pick.what === 'screen' ? ' is-big' : ''}`} role="region" aria-label={`SpaleStudio on ${computer.name}`}>
      <header className="rst-hd">
        <ComputerMark state={phase === 'ready' ? 'on' : phase === 'connecting' ? 'asking' : 'off'} />
        <div className="rst-title">
          {space && pick.kind === 'terminals' ? (
            <span className="rst-crumbs">
              <button type="button" onClick={everySpace} title={`Everything on ${computer.name}`}>{computer.name}</button>
              <ChevronRight size={13} aria-hidden="true" />
              <b title={title}>{title}</b>
            </span>
          ) : <b>{computer.name}</b>}
          <span className={`rst-phase is-${phase}`}>{phase === 'connecting' ? 'Connecting… (it opens there if it is closed)' : phase === 'ready' ? (told?.version ? `Connected · SpaleStudio ${told.version}` : 'Connected') : 'Not connected'}</span>
        </div>
        <div className="rst-views" role="tablist" aria-label={`What to show of ${computer.name}`}>
          {VIEWS.map((view) => (
            <button key={view.id} type="button" role="tab" aria-selected={view.on(pick)} className={view.on(pick) ? 'is-on' : ''} title={view.label} aria-label={view.label} onClick={() => go(view.pick)}>{view.icon}<span>{view.label}</span></button>
          ))}
        </div>
        <div className="rst-acts">
          {space && pick.kind === 'terminals' && (
            <button type="button" className="rst-btn" disabled={phase !== 'ready' || !shown || gone} onClick={() => setEditing(true)} title="Name, shells and agents of this SpaleSpace"><SlidersHorizontal size={13} /><span>Edit SpaleSpace</span></button>
          )}
          {!space && pick.kind === 'terminals' && (
            <button type="button" className="rst-btn" onClick={makeSpace}><Plus size={13} /><span>New SpaleSpace</span></button>
          )}
          <button type="button" className="rst-icon" onClick={() => { void readTerminals(); void readOverview(); void readDetail(); }} disabled={phase !== 'ready'} title="Read again" aria-label="Read again"><RefreshCw size={14} /></button>
          <button type="button" className="rst-icon" onClick={close} title="Back to this computer" aria-label="Close"><X size={15} /></button>
        </div>
      </header>
      {error && <p className="rst-error" role="alert"><span>{error}</span>{phase === 'failed' && <button type="button" className="rst-btn" onClick={() => setTries((n) => n + 1)}>Try again</button>}</p>}
      <div className="rst-body">
        {pick.kind === 'terminals' && (
          !shown ? phase !== 'failed' && <div className="rst-wait"><RefreshCw size={16} className="rst-spin" /><span>{phase === 'connecting' ? `Reaching ${computer.name}…` : `Reading the terminals on ${computer.name}…`}</span></div>
          : shown.length === 0 ? (
            <div className="rst-none">
              <span className="rst-none-mark" aria-hidden="true"><KindMark kind="space" size={22} /></span>
              <b>{gone ? `${space?.name ?? 'This SpaleSpace'} is closed on ${computer.name}` : space ? 'Nothing is open in it' : `No terminal is open on ${computer.name}`}</b>
              <span>{space && !gone ? 'Edit it to open terminals and agents there.' : `Open a SpaleSpace whose terminals run on ${computer.name}.`}</span>
              {space && !gone
                ? <button type="button" className="rst-btn is-primary" onClick={() => setEditing(true)}><SlidersHorizontal size={13} />Edit SpaleSpace</button>
                : <button type="button" className="rst-btn is-primary" onClick={makeSpace}><Plus size={13} />New SpaleSpace on {computer.name}</button>}
            </div>
          ) : <RemoteGrid computer={computer.name} sessions={shown} focusedId={focusedId} call={call} onFocus={(id) => { if (id !== focusedId || pick.kind !== 'terminals' || pick.id !== id) go({ kind: 'terminals', id }); }} onClose={(one) => void closeTerminal(one)} />
        )}
        {(pick.kind === 'swarm' || pick.kind === 'chat' || pick.kind === 'new') && (() => {
          const swarms = pick.kind === 'swarm' || (pick.kind === 'new' && pick.what === 'swarm');
          return (
            <div className="rst-two">
              <nav className="rst-side" aria-label={swarms ? `Swarms on ${computer.name}` : `Chats on ${computer.name}`}>
                <button type="button" className={`rst-new${pick.kind === 'new' ? ' is-on' : ''}`} disabled={phase !== 'ready'} onClick={() => go({ kind: 'new', what: swarms ? 'swarm' : 'chat' })}><Plus size={14} />{swarms ? 'New Swarm' : 'New chat'}</button>
                <ul className="rst-list">
                  {!overview && phase !== 'failed' && <li className="rst-quiet">Reading…</li>}
                  {overview && swarms && (overview.swarms.length ? overview.swarms.map((s) => (
                    <li key={s.workspaceId}><button type="button" className={swarmId === s.workspaceId ? 'is-on' : ''} onClick={() => go({ kind: 'swarm', id: s.workspaceId })}>
                      <span className="rst-list-mark" aria-hidden="true"><KindMark kind="swarm" size={15} /></span>
                      <span><b>{s.name || 'SpaleSwarm'}</b><i>{[s.status, `${s.agents.length} agents`].filter(Boolean).join(' · ')}</i></span></button></li>
                  )) : <li className="rst-quiet">No Swarm on {computer.name}.</li>)}
                  {overview && !swarms && (overview.chats.length ? overview.chats.map((c) => (
                    <li key={c.id}><button type="button" className={chatId === c.id ? 'is-on' : ''} onClick={() => go({ kind: 'chat', id: c.id })}>
                      <span className="rst-list-mark" aria-hidden="true"><OpenMark kind={openMarkKind(c.provider)} size={15} /></span>
                      <span><b>{c.title || 'Chat'}</b><i>{[c.provider, c.status].filter(Boolean).join(' · ')}</i></span></button></li>
                  )) : <li className="rst-quiet">No chat on {computer.name}.</li>)}
                </ul>
              </nav>
              <section className="rst-main">
                {pick.kind !== 'new' && !pick.id && (
                  <div className="rst-none">
                    <span className="rst-none-mark" aria-hidden="true"><KindMark kind={swarms ? 'swarm' : 'chat'} size={22} /></span>
                    <b>{swarms ? 'Pick a Swarm' : 'Pick a chat'}</b>
                    <span>{swarms ? `It runs on ${computer.name}; what you write here goes to its agents.` : `It is on ${computer.name}; what you write here is sent there.`}</span>
                  </div>
                )}
                {detail?.kind === 'swarm' && detail.id === swarmId && <SwarmView swarm={detail.swarm} run={run} call={call} onTerminal={(agent) => { if (agent.sessionId) { everySpace(); go({ kind: 'terminals', id: agent.sessionId }); } }} />}
                {detail?.kind === 'chat' && detail.id === chatId && <Conversation key={detail.id} title={detail.title || 'Chat'} sub={detail.status} items={detail.items ?? []} onSend={(text) => run(() => call('chat.send', { id: detail.id, text }))} />}
                {pick.kind === 'new' && phase === 'ready' && <NewThing key={pick.what} what={pick.what} computer={computer.name} call={call} onMade={made} />}
              </section>
            </div>
          );
        })()}
        {pick.kind === 'desk' && phase === 'ready' && (
          <section className="rst-main">
            {pick.what === 'programs' ? <RemotePrograms computer={computer.name} call={call} /> : <RemoteScreen computer={computer.name} host={computer.host} call={call} big={big} onBig={setBig} />}
          </section>
        )}
      </div>
      {editing && space && shown && (
        <RemoteSpaceEditor computer={computer} space={{ id: space.id, name: title }} sessions={shown} full={canEditFully(told?.version)} call={call}
          onCancel={() => { setEditing(false); void readTerminals(); }}
          onDone={() => { setEditing(false); void readTerminals(); void lookForOtherSpaces(true); }} />
      )}
    </div>
  );
};

const SwarmView: React.FC<{
  swarm: Extract<Detail, { kind: 'swarm' }>['swarm'];
  run: (fn: () => Promise<unknown>) => Promise<void>;
  call: Call;
  onTerminal: (agent: Agent) => void;
}> = ({ swarm, run, call, onTerminal }) => {
  const [target, setTarget] = useState('all');
  const label = (id?: string) => (id ? swarm.agents.find((a) => a.id === id)?.label ?? id : 'you');
  return (
    <div className="rst-detail">
      <div className="rst-detail-hd">
        <b>{swarm.name || 'SpaleSwarm'}</b><i>{swarm.status}</i>
        <span className="rst-grow" />
        <button type="button" className="rst-btn" onClick={() => void run(() => call('swarm.resume', { id: swarm.workspaceId }))}><Play size={13} />Resume</button>
        <button type="button" className="rst-btn" onClick={() => void run(() => call('swarm.stop', { id: swarm.workspaceId }))}><Pause size={13} />Stop</button>
      </div>
      {swarm.goal && <p className="rst-goal">{swarm.goal}</p>}
      <ul className="rst-agents">
        {swarm.agents.map((a) => (
          <li key={a.id}>
            <button type="button" disabled={!a.sessionId} onClick={() => onTerminal(a)} title={a.sessionId ? `Watch ${a.label}'s terminal live` : 'No terminal yet'}>
              <b>{a.label}</b><span>{[a.role, a.agentType].filter(Boolean).join(' · ')}</span><i>{a.activityText || a.status}</i>
            </button>
          </li>
        ))}
      </ul>
      <ol className="rst-items">
        {swarm.messages.map((m) => (
          <li key={m.id} className="rst-item"><span className="rst-who">{label(m.fromAgentId)} → {m.toAgentId ? label(m.toAgentId) : 'all'}</span><p>{m.content}</p></li>
        ))}
      </ol>
      <Composer onSend={(text) => run(() => call('swarm.send', { id: swarm.workspaceId, target, text }))}>
        <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Send to">
          <option value="all">Everyone</option>
          {swarm.agents.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      </Composer>
    </div>
  );
};

const NewThing: React.FC<{ what: 'swarm' | 'chat'; computer: string; call: Call; onMade: (kind: 'swarm' | 'chat', id: string) => Promise<void> }> = ({ what, computer, call, onMade }) => {
  const [options, setOptions] = useState<Options | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState('');
  const [provider, setProvider] = useState('');
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [agents, setAgents] = useState<Array<{ label: string; role: string; agentType: string; model: string }>>([
    { label: 'Lead', role: 'coordinator', agentType: 'claude', model: '' },
    { label: 'Builder', role: 'builder', agentType: 'claude', model: '' },
  ]);
  useEffect(() => {
    void call('create.options').then((o: Options) => {
      setOptions(o);
      setFolder(o.folders[0] ?? '');
      setProvider(o.providers[0]?.id ?? '');
    }).catch((failure) => setError(reason(failure)));
  }, [call]);
  const make = async () => {
    setBusy(true); setError('');
    try {
      if (what === 'chat') { const r = await call('chat.create', { provider, cwd: folder, title: name, text }); await onMade('chat', r.id); }
      else { const r = await call('swarm.create', { name, goal: text, rootPath: folder, agents }); await onMade('swarm', r.id); }
    } catch (failure) { setError(reason(failure)); } finally { setBusy(false); }
  };
  if (!options) return <div className="rst-detail"><p className="rst-quiet">{error || `Reading what ${computer} can run…`}</p></div>;
  const title = what === 'swarm' ? 'New Swarm' : 'New chat';
  return (
    <div className="rst-detail">
      <div className="rst-detail-hd"><b>{title}</b><i>on {computer}</i></div>
      <div className="rst-form">
        <label><span>Folder there</span>
          {options.folders.length
            ? <select value={folder} onChange={(e) => setFolder(e.target.value)}>{options.folders.map((f) => <option key={f} value={f}>{f}</option>)}</select>
            : <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={`A folder path on ${computer}`} />}
        </label>
        {what !== 'swarm' && (
          <label><span>Agent</span>
            <select value={provider} onChange={(e) => setProvider(e.target.value)}>{options.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </label>
        )}
        <label><span>{what === 'chat' ? 'Title (optional)' : 'Name'}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={what === 'swarm' ? 'SpaleSwarm' : ''} /></label>
        <label><span>{what === 'swarm' ? 'What it should do' : 'First message (optional)'}</span>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        {what === 'swarm' && (
          <div className="rst-agents-form">
            <span>Agents</span>
            {agents.map((agent, index) => (
              <div key={index} className="rst-agent-row">
                <input value={agent.label} onChange={(e) => setAgents(agents.map((a, i) => (i === index ? { ...a, label: e.target.value } : a)))} placeholder="Name" />
                <select value={agent.role} onChange={(e) => setAgents(agents.map((a, i) => (i === index ? { ...a, role: e.target.value } : a)))}>{options.roles.map((r) => <option key={r} value={r}>{r}</option>)}</select>
                <select value={agent.agentType} onChange={(e) => setAgents(agents.map((a, i) => (i === index ? { ...a, agentType: e.target.value } : a)))}>{options.clis.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                <input value={agent.model} onChange={(e) => setAgents(agents.map((a, i) => (i === index ? { ...a, model: e.target.value } : a)))} placeholder="Model (its default)" />
                <button type="button" className="rst-icon" disabled={agents.length <= 1} onClick={() => setAgents(agents.filter((_, i) => i !== index))} aria-label="Remove agent"><X size={13} /></button>
              </div>
            ))}
            {agents.length < 8 && <button type="button" className="rst-btn" onClick={() => setAgents([...agents, { label: `Agent ${agents.length + 1}`, role: 'builder', agentType: options.clis[0]?.id ?? 'claude', model: '' }])}><Plus size={13} />Add an agent</button>}
          </div>
        )}
        {error && <p className="rst-error" role="alert">{error}</p>}
        <div><button type="button" className="rst-btn is-primary" disabled={busy || !folder} onClick={() => void make()}><Plus size={13} />{busy ? 'Making it there' : `Make it on ${computer}`}</button></div>
      </div>
    </div>
  );
};

const Conversation: React.FC<{ title: string; sub?: string; items: Item[]; onSend: (text: string) => Promise<void> }> = ({ title, sub, items, onSend }) => (
  <div className="rst-detail">
    <div className="rst-detail-hd"><b>{title}</b>{sub && <i>{sub}</i>}</div>
    <ol className="rst-items">
      {items.filter((item) => item.text.trim()).map((item) => (
        <li key={item.id} className={`rst-item is-${item.kind}`}>
          <span className="rst-who">{item.kind === 'user' ? 'You' : item.kind === 'assistant' ? 'Agent' : (item.title || item.kind)}</span>
          <p>{item.text}</p>
        </li>
      ))}
    </ol>
    <Composer onSend={onSend} />
  </div>
);

const Composer: React.FC<{ onSend: (text: string) => Promise<void>; children?: React.ReactNode }> = ({ onSend, children }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try { await onSend(text); setText(''); } finally { setBusy(false); }
  };
  return (
    <div className="rst-compose">
      {children}
      <textarea value={text} rows={2} placeholder="Write here; it is sent to that computer" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
      <button type="button" className="rst-btn is-primary" disabled={busy || !text.trim()} onClick={() => void send()}><Send size={13} />{busy ? 'Sending' : 'Send'}</button>
    </div>
  );
};
