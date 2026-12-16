import React, { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { AppWindow, MessagesSquare, Monitor, Pause, Play, Plus, RefreshCw, Send, SquareTerminal, Users, X } from 'lucide-react';
import type { SshComputer } from '../../lib/ssh-computers';
import type { OtherSpace } from '../../../shared/types';
import { Terminal } from '@xterm/xterm';
import { WebglAddon } from '@xterm/addon-webgl';
import { useSettingsStore } from '../../stores/settings-store';
import { useThemeStore } from '../../stores/theme-store';
import { terminalPresentation } from '../terminal/terminal-palette';
import { PTY_HOST } from '../../lib/pty-host';
import { RemotePrograms, RemoteScreen } from './RemoteDesk';
import './remote-studio.css';

interface RemoteStudioState {
  computer: SshComputer | null;
  /** The SpaleSpace there that was pressed: the list starts with its terminals alone. */
  space: OtherSpace | null;
  open: (computer: SshComputer, space?: OtherSpace) => void;
  close: () => void;
}
export const useRemoteStudio = create<RemoteStudioState>((set) => ({
  computer: null,
  space: null,
  open: (computer, space) => set({ computer, space: space ?? null }),
  close: () => set({ computer: null, space: null }),
}));

interface ScreenEvent { kind: 'terminal' | 'terminal-data'; sessionId: string; screen?: string; data?: string; cols?: number; rows?: number }
const screenListeners = new Map<string, (event: ScreenEvent) => void>();

type Tab = 'swarms' | 'chats' | 'terminals';
interface Agent { id: string; label: string; role?: string; agentType?: string; status?: string; activityText?: string; sessionId?: string | null }
interface SwarmRow { workspaceId: string; name: string; goal?: string; status?: string; agents: Agent[] }
interface ChatRow { id: string; title?: string; provider?: string; status?: string }
interface TerminalRow { id: string; name?: string; type?: string; cliId?: string | null; isActive?: boolean }
interface Item { id: string; kind: string; text: string; title?: string | null }
interface Overview { swarms: SwarmRow[]; chats: ChatRow[] }
interface Options { providers: Array<{ id: string; name: string }>; folders: string[]; roles: string[]; clis: Array<{ id: string; name: string }> }
type Detail =
  | { kind: 'swarm'; swarm: SwarmRow & { messages: Array<{ id: string; fromAgentId?: string; toAgentId?: string; content: string; type?: string }> } }
  | { kind: 'chat'; id: string; title?: string; status?: string; items: Item[] }
  | { kind: 'terminal'; id: string; name: string; cliId?: string }
  | { kind: 'new'; what: 'swarm' | 'chat' }
  | { kind: 'desk'; what: 'programs' | 'screen' };
type Selected = { kind: 'swarm' | 'chat' | 'terminal'; id: string; name?: string; cliId?: string }
  | { kind: 'new'; what: 'swarm' | 'chat'; id?: undefined }
  | { kind: 'desk'; what: 'programs' | 'screen'; id?: undefined };

const reason = (failure: unknown) => String((failure as Error)?.message ?? failure).replace(/^Error:\s*/, '');
const reachOf = (computer: SshComputer) => ({ id: computer.id, host: computer.host, user: computer.user, port: computer.port ?? 0, keyFile: useSettingsStore.getState().settings.sshKeyFile ?? '' });
type Call = (method: string, params?: Record<string, unknown>) => Promise<any>;

export const RemoteStudio: React.FC = () => {
  const computer = useRemoteStudio((state) => state.computer);
  const space = useRemoteStudio((state) => state.space);
  if (!computer) return null;
  return <RemoteStudioWindow key={`${computer.id} ${space?.id ?? ''}`} computer={computer} from={space} />;
};

const RemoteStudioWindow: React.FC<{ computer: SshComputer; from: OtherSpace | null }> = ({ computer, from }) => {
  const close = useRemoteStudio((state) => state.close);
  const [phase, setPhase] = useState<'connecting' | 'ready' | 'failed'>('connecting');
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(from?.terminals.length ? 'terminals' : 'swarms');
  const [space, setSpace] = useState<OtherSpace | null>(from?.terminals.length ? from : null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [terminals, setTerminals] = useState<TerminalRow[] | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [big, setBig] = useState(false);
  const call: Call = useCallback((method, params = {}) => {
    if (!window.spalestudio.remoteCall) throw new Error('This build cannot reach another SpaleStudio yet.');
    return window.spalestudio.remoteCall(computer.name, method, params);
  }, [computer.name]);

  const readOverview = useCallback(async () => {
    try { setOverview(await call('overview')); setTerminals(await call('terminal.list')); } catch (failure) { setError(reason(failure)); }
  }, [call]);
  const readDetail = useCallback(async (which: Selected | null = selected) => {
    if (!which) { setDetail(null); return; }
    try {
      if (which.kind === 'new') setDetail({ kind: 'new', what: which.what });
      else if (which.kind === 'desk') setDetail({ kind: 'desk', what: which.what });
      else if (which.kind === 'terminal') setDetail({ kind: 'terminal', id: which.id, name: which.name ?? 'Terminal', cliId: which.cliId });
      else if (which.kind === 'swarm') setDetail({ kind: 'swarm', swarm: await call('swarm.read', { id: which.id }) });
      else setDetail({ kind: 'chat', ...(await call('chat.read', { id: which.id })) });
    } catch (failure) { setError(reason(failure)); }
  }, [call, selected]);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        if (!window.spalestudio.remoteConnect) throw new Error('This build cannot reach another SpaleStudio yet.');
        await window.spalestudio.remoteConnect(reachOf(computer), computer.name);
        if (!live) return;
        setPhase('ready');
        await readOverview();
      } catch (failure) { if (live) { setPhase('failed'); setError(reason(failure)); } }
    })();
    return () => { live = false; };
  }, [computer]);

  useEffect(() => {
    if (!window.spalestudio.onRemoteEvent) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = window.spalestudio.onRemoteEvent((message) => {
      if (message?.computer !== computer.name) return;
      const event = message.event as { kind: string; sessionId?: string };
      if (event?.kind === 'terminal' || event?.kind === 'terminal-data') {
        if (event.sessionId) screenListeners.get(`${computer.name}:${event.sessionId}`)?.(event as ScreenEvent);
        return;
      }
      if (event?.kind === 'closed') { setPhase('failed'); setError(`The connection to ${computer.name} ended.`); return; }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void readOverview(); if (selected && selected.kind !== 'terminal' && selected.kind !== 'new' && selected.kind !== 'desk') void readDetail(); }, 300);
    });
    return () => { off?.(); if (timer) clearTimeout(timer); };
  }, [computer.name, readOverview, readDetail, selected]);

  useEffect(() => { void readDetail(selected); }, [selected]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('.rst-term')) close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const pick = (next: Selected) => { setError(''); setSelected(next); };
  const run = async (fn: () => Promise<unknown>) => { setError(''); try { await fn(); await readDetail(); await readOverview(); } catch (failure) { setError(reason(failure)); } };
  const made = async (kind: 'swarm' | 'chat', id: string) => { await readOverview(); setTab(kind === 'swarm' ? 'swarms' : 'chats'); pick({ kind, id }); };
  const shown = space && terminals ? terminals.filter((t) => space.terminals.includes(t.id)) : terminals;
  const first = space && shown?.[0];
  const firstPicked = useRef(false);
  useEffect(() => {
    if (!first || firstPicked.current) return;
    firstPicked.current = true;
    pick({ kind: 'terminal', id: first.id, name: first.name || 'Terminal', cliId: first.cliId ?? undefined });
  }, [first]);
  const isOn = (kind: string, id: string) => selected?.kind === kind && selected.id === id;
  const deskOn = (what: 'programs' | 'screen') => selected?.kind === 'desk' && selected.what === what;

  return (
    <div className="rst-backdrop" role="dialog" aria-modal="true" aria-label={`SpaleStudio on ${computer.name}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className={`rst${big && detail?.kind === 'desk' && detail.what === 'screen' ? ' is-big' : ''}`}>
        <header className="rst-hd">
          <b>SpaleStudio on {computer.name}</b>
          <span className={`rst-phase is-${phase}`}>{phase === 'connecting' ? 'Connecting… (it opens there if it is closed)' : phase === 'ready' ? 'Connected' : 'Not connected'}</span>
          <button type="button" className="rst-icon" onClick={() => { void readOverview(); void readDetail(); }} disabled={phase !== 'ready'} aria-label="Read again"><RefreshCw size={14} /></button>
          <button type="button" className="rst-icon" onClick={close} aria-label="Close"><X size={15} /></button>
        </header>
        {error && <p className="rst-error" role="alert">{error}</p>}
        <div className="rst-body">
          <nav className="rst-side">
            <div className="rst-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'swarms'} className={tab === 'swarms' ? 'is-on' : ''} onClick={() => setTab('swarms')}><Users size={13} />Swarms</button>
              <button type="button" role="tab" aria-selected={tab === 'chats'} className={tab === 'chats' ? 'is-on' : ''} onClick={() => setTab('chats')}><MessagesSquare size={13} />Chats</button>
              <button type="button" role="tab" aria-selected={tab === 'terminals'} className={tab === 'terminals' ? 'is-on' : ''} onClick={() => setTab('terminals')} aria-label="Terminals"><SquareTerminal size={13} /></button>
            </div>
            {tab !== 'terminals' && phase === 'ready' && (
              <button type="button" className="rst-new" onClick={() => pick({ kind: 'new', what: tab === 'swarms' ? 'swarm' : 'chat' })}>
                <Plus size={13} />{tab === 'swarms' ? 'New Swarm' : 'New chat'} on {computer.name}
              </button>
            )}
            {tab === 'terminals' && space && (
              <div className="rst-space">
                <b title={space.name}>{space.name}</b>
                <button type="button" onClick={() => setSpace(null)}>All terminals</button>
              </div>
            )}
            <ul className="rst-list">
              {!overview && phase === 'ready' && <li className="rst-quiet">Reading…</li>}
              {overview && tab === 'swarms' && (overview.swarms.length ? overview.swarms.map((s) => (
                <li key={s.workspaceId}><button type="button" className={isOn('swarm', s.workspaceId) ? 'is-on' : ''} onClick={() => pick({ kind: 'swarm', id: s.workspaceId })}>
                  <b>{s.name || 'SpaleSwarm'}</b><i>{s.status ?? ''} · {s.agents.length} agents</i></button></li>
              )) : <li className="rst-quiet">No Swarm on {computer.name}.</li>)}
              {overview && tab === 'chats' && (overview.chats.length ? overview.chats.map((c) => (
                <li key={c.id}><button type="button" className={isOn('chat', c.id) ? 'is-on' : ''} onClick={() => pick({ kind: 'chat', id: c.id })}>
                  <b>{c.title || 'Chat'}</b><i>{[c.provider, c.status].filter(Boolean).join(' · ')}</i></button></li>
              )) : <li className="rst-quiet">No chat on {computer.name}.</li>)}
              {shown && tab === 'terminals' && (shown.length ? shown.map((t) => (
                <li key={t.id}><button type="button" className={isOn('terminal', t.id) ? 'is-on' : ''} onClick={() => pick({ kind: 'terminal', id: t.id, name: t.name || 'Terminal', cliId: t.cliId ?? undefined })}>
                  <b>{t.name || 'Terminal'}</b><i>{[t.cliId ?? t.type, t.isActive ? 'running' : 'ended'].filter(Boolean).join(' · ')}</i></button></li>
              )) : <li className="rst-quiet">No terminal open on {computer.name}.</li>)}
            </ul>
            {phase === 'ready' && (
              <div className="rst-desk">
                <span>{computer.name} itself</span>
                <div>
                  <button type="button" className={deskOn('programs') ? 'is-on' : ''} aria-pressed={deskOn('programs')} onClick={() => pick({ kind: 'desk', what: 'programs' })}><AppWindow size={14} />Programs</button>
                  <button type="button" className={deskOn('screen') ? 'is-on' : ''} aria-pressed={deskOn('screen')} onClick={() => pick({ kind: 'desk', what: 'screen' })}><Monitor size={14} />Screen</button>
                </div>
              </div>
            )}
          </nav>
          <section className="rst-main">
            {!detail && <p className="rst-quiet">Pick a Swarm, a chat or a terminal, or make a new one. It runs on {computer.name}; what you write here is sent there. Programs and Screen show {computer.name} itself.</p>}
            {detail?.kind === 'swarm' && <SwarmView swarm={detail.swarm} run={run} call={call} onTerminal={(agent) => agent.sessionId && pick({ kind: 'terminal', id: agent.sessionId, name: agent.label, cliId: agent.agentType })} />}
            {detail?.kind === 'chat' && <Conversation title={detail.title || 'Chat'} sub={detail.status} items={detail.items} onSend={(text) => run(() => call('chat.send', { id: detail.id, text }))} />}
            {detail?.kind === 'terminal' && <LiveTerminal key={detail.id} computer={computer.name} sessionId={detail.id} name={detail.name} cliId={detail.cliId} call={call} />}
            {detail?.kind === 'new' && <NewThing key={detail.what} what={detail.what} computer={computer.name} call={call} onMade={made} />}
            {detail?.kind === 'desk' && detail.what === 'programs' && <RemotePrograms computer={computer.name} call={call} />}
            {detail?.kind === 'desk' && detail.what === 'screen' && <RemoteScreen computer={computer.name} host={computer.host} call={call} big={big} onBig={setBig} />}
          </section>
        </div>
      </div>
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

const LiveTerminal: React.FC<{ computer: string; sessionId: string; name: string; cliId?: string; call: Call }> = ({ computer, sessionId, name, cliId, call }) => {
  const box = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const [error, setError] = useState('');
  const [live, setLive] = useState(false);
  const [size, setSize] = useState('');
  const theme = useThemeStore((state) => state.resolved);
  const look = useSettingsStore((state) => state.settings.terminal);
  const presentation = terminalPresentation(theme, look.terminalTheme, cliId);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const base = look.fontSize;
    const term = new Terminal({
      fontFamily: look.fontFamily, fontSize: base, lineHeight: look.lineHeight, customGlyphs: true,
      cursorStyle: look.cursorStyle, cursorBlink: false, scrollback: 5000, windowsPty: PTY_HOST,
      theme: presentation.palette, minimumContrastRatio: 4.5, allowProposedApi: true,
    });
    termRef.current = term;
    term.open(el);
    let webgl: WebglAddon | null = null;
    try { webgl = new WebglAddon(); term.loadAddon(webgl); webgl.onContextLoss(() => { webgl?.dispose(); webgl = null; }); } catch { webgl = null; }
    const quiet = () => true;
    const parser = [
      term.parser.registerCsiHandler({ final: 'n' }, quiet),
      term.parser.registerCsiHandler({ prefix: '?', final: 'n' }, quiet),
      term.parser.registerCsiHandler({ final: 'c' }, quiet),
      term.parser.registerCsiHandler({ prefix: '>', final: 'c' }, quiet),
      term.parser.registerCsiHandler({ prefix: '=', final: 'c' }, quiet),
      term.parser.registerCsiHandler({ prefix: '>', final: 'q' }, quiet),
      term.parser.registerCsiHandler({ final: 't' }, quiet),
      term.parser.registerCsiHandler({ intermediates: '$', final: 'p' }, quiet),
      term.parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, quiet),
      term.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, quiet),
      ...[4, 10, 11, 12, 104].map((code) => term.parser.registerOscHandler(code, (data) => data.includes('?'))),
    ];

    const fit = () => {
      const screen = el.querySelector<HTMLElement>('.xterm-screen');
      if (!screen || !screen.offsetWidth || !screen.offsetHeight) return;
      const now = term.options.fontSize ?? base;
      const ratio = Math.min((el.clientWidth - 4) / screen.offsetWidth, (el.clientHeight - 4) / screen.offsetHeight);
      const next = Math.max(7, Math.min(base, Math.floor(now * ratio * 4) / 4));
      if (Math.abs(next - now) >= 0.25) term.options.fontSize = next;
    };
    const resize = (cols?: number, rows?: number) => {
      if (!cols || !rows || (cols === term.cols && rows === term.rows)) return;
      term.resize(cols, rows);
      setSize(`${cols}×${rows}`);
      requestAnimationFrame(fit);
    };
    const observer = new ResizeObserver(() => requestAnimationFrame(fit));
    observer.observe(el);

    let started = false;
    const key = `${computer}:${sessionId}`;
    screenListeners.set(key, (event) => {
      if (event.kind === 'terminal') {
        started = true;
        term.reset();
        resize(event.cols, event.rows);
        term.write(event.screen ?? '', () => term.scrollToBottom());
        setLive(true);
        requestAnimationFrame(fit);
      } else if (started) {
        resize(event.cols, event.rows);
        if (event.data) term.write(event.data);
      }
    });

    let pending = '';
    let sending = false;
    const flush = async () => {
      if (sending || !pending) return;
      sending = true;
      const data = pending; pending = '';
      try { await call('terminal.write', { sessionId, data }); setError(''); } catch (failure) { setError(reason(failure)); }
      finally { sending = false; if (pending) void flush(); }
    };
    const type = (data: string) => {
      if (data === '\u001b[I' || data === '\u001b[O') return;
      pending += data;
      void flush();
    };
    const input = [term.onData(type), term.onBinary(type)];

    void call('terminal.watch', { sessionId }).catch((failure) => setError(reason(failure)));
    const renew = setInterval(() => { void call('terminal.watch', { sessionId }).catch(() => undefined); }, 20_000);
    term.focus();
    return () => {
      clearInterval(renew);
      void call('terminal.unwatch', { sessionId }).catch(() => undefined);
      screenListeners.delete(key);
      observer.disconnect();
      input.forEach((d) => d.dispose());
      parser.forEach((d) => d.dispose());
      webgl?.dispose();
      term.dispose();
      termRef.current = null;
    };
  }, [computer, sessionId, call]);

  useEffect(() => { if (termRef.current) termRef.current.options.theme = presentation.palette; }, [presentation.palette]);

  return (
    <div className="rst-detail">
      <div className="rst-detail-hd">
        <SquareTerminal size={14} /><b>{name}</b>
        <i>{live ? `live from ${computer}${size ? ` · ${size}` : ''}` : `connecting to ${computer}…`}</i>
        <span className="rst-grow" />
        <i>Click it and type; the keys go there</i>
      </div>
      {error && <p className="rst-error" role="alert">{error}</p>}
      <div className="rst-term" style={{ background: presentation.palette.background, filter: presentation.filter }}>
        <div ref={box} className="rst-term-box" onMouseDown={() => termRef.current?.focus()} />
      </div>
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
