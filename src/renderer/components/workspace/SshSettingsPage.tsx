import React, { useCallback, useEffect, useState } from 'react';
import { Folder, Globe, KeyRound, Monitor, Network, Plus, RefreshCw, Server, ShieldCheck, Smartphone, SquareTerminal, Trash2, Users, Zap } from 'lucide-react';
import { useSshComputers, forgetSshComputer, setSshComputerUser } from '../../stores/ssh-computers-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useSshPanelStore } from '../../stores/ssh-panel-store';
import { useTerminalRemoteStore } from '../../stores/terminal-remote-store';
import { useDestinationStore } from '../../stores/destination-store';
import { computerAddress, type SshComputer } from '../../lib/ssh-computers';
import { openRemotePage } from '../../lib/ssh-remote';
import { cardNetworksHere, devicesCounted } from '../../lib/ssh-card-networks';
import type { PhoneTrustStatus, SshFound, SshHostStatus } from '../../../shared/types';
import { SshComputerForm } from './SshComputerForm';
import { SshAccountAsk } from './SshAccountAsk';
import { RemoteFiles } from './RemoteComputers';
import { useRemoteStudio } from './RemoteStudio';
import { SshSidePanel } from './SshSidePanel';
import { AdminChoices, SshSessions } from './SshSessions';
import { LOOKING, sameComputer, useSshDiscovery } from './SshFinder';
import { WebLinkSection } from './WebLinkSection';
import { TypedPasswordsSection } from './TypedPasswordsSection';
import { OtherSpacesSection } from './OtherSpacesSection';
import './ssh-settings.css';

const reason = (failure: unknown) => String((failure as Error)?.message ?? failure).replace(/^Error:\s*/, '');
const phone = (os?: string | null) => /android|ios/i.test(os ?? '');

export const SshSettingsPage: React.FC = () => {
  const computers = useSshComputers();
  const disco = useSshDiscovery(true);
  const panel = useSshPanelStore((s) => s.panel);
  const openPanel = useSshPanelStore((s) => s.open);
  const sessions = useTerminalRemoteStore((s) => Object.keys(s.byId).length);
  const remembered = useSettingsStore((s) => Object.keys(s.settings.sshAdminChoices ?? {}).length);
  const keyFile = useSettingsStore((s) => s.settings.sshKeyFile ?? '');
  const [host, setHost] = useState<SshHostStatus | null>(null);
  const [key, setKey] = useState<{ name: string | null; protected: boolean } | null | undefined>(undefined);
  const [adding, setAdding] = useState<{ name: string; address: string } | 'typed' | null>(null);

  const readState = useCallback(() => {
    void window.spalestudio.sshHostStatus?.().then(setHost).catch(() => setHost(null));
    void window.spalestudio.sshKeyPassphraseNeeded?.(keyFile).then((k) => setKey(k ?? null)).catch(() => setKey(null));
  }, [keyFile]);
  useEffect(() => { readState(); }, [readState]);
  useEffect(() => { if (!panel) readState(); }, [panel, readState]);
  useEffect(() => () => useSshPanelStore.getState().close(), []);

  const found = disco.found ?? [];
  const unsaved = found.filter((f) => !computers.some((c) => sameComputer(c, f)));
  const online = found.length;

  const reachable = !!host?.server.running && host.rules.length > 0;
  const tail = host?.tailscale;
  const tailOn = !!tail?.running;
  const tailCount = (tail?.peers ?? []).filter((p) => p.online).length;
  const cards = cardNetworksHere(host).filter((card) => card.there);
  const showTail = cards.length === 0 || !!tail?.installed;
  const tiles = 2 + (showTail ? 1 : 0) + cards.length;

  return (
    <div className="sss">
      <div className={`sss-tiles${tiles === 4 ? ' is-four' : ''}`}>
        <Tile icon={<Server size={16} />} title="This computer" tone={host === null ? 'wait' : reachable ? 'on' : 'off'}
          state={host === null ? 'Checking…' : reachable ? 'Open to your devices' : host.server.installed ? 'SSH server off' : 'Not set up'}
          action={reachable ? 'Change' : 'Set up'} onAction={() => openPanel('host')} />
        {showTail && (
          <Tile icon={<Network size={16} />} title="Tailscale" tone={host === null ? 'wait' : tailOn ? 'on' : 'off'}
            state={host === null ? 'Checking…' : tailOn ? `${devicesCounted(tailCount)} on now` : tail?.installed ? 'Off' : 'Not installed'} />
        )}
        {cards.map((card) => (
          <Tile key={card.id} icon={<Network size={16} />} title={card.name} tone={card.on ? 'on' : 'off'}
            state={!card.on ? 'Signed out' : card.peers ? `${devicesCounted(card.peers.filter((peer) => peer.online).length)} on now` : `On · ${card.address}`} />
        ))}
        <Tile icon={<KeyRound size={16} />} title="Your key" tone={key === undefined ? 'wait' : key ? 'on' : 'off'}
          state={key === undefined ? 'Checking…' : key ? `${key.name ?? 'Key'}${key.protected ? ' · passphrase' : ''}` : 'No key yet'}
          action={key ? 'Show' : 'Make one'} onAction={() => openPanel('key')} />
      </div>

      {panel && <div className="sss-panel"><SshSidePanel panel={panel} /></div>}

      <section className="sss-sec">
        <header className="sss-sec-hd">
          <h3>Computers</h3>
          <span className="sss-meta">{computers.length} saved{disco.found ? ` · ${online} on now` : ''}</span>
          <span className="sss-hd-acts">
            <button type="button" className="sss-btn is-ghost" disabled={disco.looking} onClick={() => void disco.look()}>
              <RefreshCw size={13} className={disco.looking ? 'is-spinning' : undefined} />{disco.looking ? 'Looking…' : 'Look again'}
            </button>
            <button type="button" className="sss-btn" onClick={() => setAdding('typed')}>
              <Plus size={13} />Add by address
            </button>
          </span>
        </header>

        {adding && (
          <div className="sss-form">
            <SshComputerForm key={adding === 'typed' ? 'typed' : adding.address} initial={adding === 'typed' ? undefined : adding}
              onSaved={() => setAdding(null)} onCancel={() => setAdding(null)} />
          </div>
        )}

        <ul className="sss-list">
          {computers.map((c) => <SavedRow key={c.id} computer={c} found={found.find((f) => sameComputer(c, f))} />)}
          {unsaved.map((f) => (
            <li key={`${f.source}:${f.address}`} className="sss-row is-found">
              <Glyph phoneLike={phone(f.os)} on={f.ssh} />
              <span className="sss-id">
                <span className="sss-name"><b>{f.name || f.address}</b><Tags found={f} /></span>
                <code>{f.user ? `${f.user}@` : ''}{f.address} · {f.network}</code>
              </span>
              <button type="button" className="sss-btn" onClick={() => setAdding({ name: f.name || f.address, address: f.user ? `${f.user}@${f.address}` : f.address })}
                title={f.ssh ? `Save ${f.name || f.address}` : 'Its ssh server is off: set up This computer there first.'}>
                <Plus size={13} />Add
              </button>
            </li>
          ))}
          {computers.length === 0 && unsaved.length === 0 && (
            <li className="sss-empty">{disco.looking ? LOOKING : disco.note || 'No computer yet. Add one by its address.'}</li>
          )}
        </ul>
      </section>

      {computers.length > 0 && <OtherSpacesSection />}

      {sessions > 0 && (
        <section className="sss-sec">
          <header className="sss-sec-hd"><h3>Open now</h3></header>
          <SshSessions title={false} />
        </section>
      )}

      <section className="sss-sec">
        <header className="sss-sec-hd"><h3>Real terminals here</h3></header>
        <RealTerminals />
      </section>

      <TypedPasswordsSection />
      <WebLinkSection />

      <PhoneMessages />

      {remembered > 0 && (
        <section className="sss-sec">
          <header className="sss-sec-hd"><h3>Administrator answers</h3></header>
          <AdminChoices />
        </section>
      )}
    </div>
  );
};

const Tile: React.FC<{ icon: React.ReactNode; title: string; state: string; tone: 'on' | 'off' | 'wait'; action?: string; onAction?: () => void }> = ({ icon, title, state, tone, action, onAction }) => (
  <div className={`sss-tile is-${tone}`}>
    <span className="sss-tile-icon" aria-hidden="true">{icon}</span>
    <span className="sss-tile-txt">
      <b>{title}</b>
      <span><i className="sss-dot" aria-hidden="true" />{state}</span>
    </span>
    {action && onAction && <button type="button" className="sss-btn" onClick={onAction}>{action}</button>}
  </div>
);

const Glyph: React.FC<{ phoneLike?: boolean; on?: boolean }> = ({ phoneLike, on }) => (
  <span className={`sss-glyph${on ? ' is-on' : ''}`} aria-hidden="true">
    {phoneLike ? <Smartphone size={14} strokeWidth={1.8} /> : <Monitor size={14} strokeWidth={1.8} />}
    <i />
  </span>
);

const Tags: React.FC<{ found?: SshFound }> = ({ found }) => !found ? null : (
  <>
    {found.studio && <span className="sss-tag is-studio">SpaleStudio</span>}
    {!found.ssh && <span className="sss-tag">ssh off</span>}
  </>
);

const SavedRow: React.FC<{ computer: SshComputer; found?: SshFound }> = ({ computer, found }) => {
  const [open, setOpen] = useState<'page' | 'files' | null>(null);
  const [port, setPort] = useState('3000');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return undefined;
    const timer = setTimeout(() => setConfirm(false), 3500);
    return () => clearTimeout(timer);
  }, [confirm]);
  const toggle = (what: 'page' | 'files') => { setOpen((v) => (v === what ? null : what)); setError(''); };
  const openPage = async () => {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1 || n > 65535) { setError('Write the port the page is served on there, such as 3000.'); return; }
    setBusy(true); setError('');
    try { await openRemotePage(computer, n); } catch (failure) { setError(reason(failure)); } finally { setBusy(false); }
  };
  return (
    <li className={`sss-row${found ? ' is-live' : ''}`}>
      <div className="sss-row-main">
        <Glyph phoneLike={phone(found?.os)} on={!!found?.ssh} />
        <span className="sss-id">
          <span className="sss-name"><b>{computer.name}</b><Tags found={found} />{computer.admin && <span className="sss-tag">admin</span>}</span>
          <code>{computerAddress(computer)}{found ? '' : ' · not seen now'}</code>
        </span>
        <span className="sss-acts">
          <button type="button" className={`sss-icon${open === 'page' ? ' is-on' : ''}`} onClick={() => toggle('page')} title="Open a page it serves on its own localhost" aria-label={`A page on ${computer.name}`}><Globe size={14} /></button>
          <button type="button" className="sss-icon" onClick={() => { useDestinationStore.getState().close(); useRemoteStudio.getState().open(computer); }}
            title={`SpaleStudio there: its Swarms and Chats, and that computer’s programs and screen`} aria-label={`SpaleStudio on ${computer.name}`}><Users size={14} /></button>
          <button type="button" className={`sss-icon${open === 'files' ? ' is-on' : ''}`} onClick={() => toggle('files')} title="Its files" aria-label={`Files on ${computer.name}`}><Folder size={14} /></button>
          <button type="button" className={`sss-icon is-danger${confirm ? ' is-confirm' : ''}`}
            onClick={() => { if (!confirm) { setConfirm(true); return; } setConfirm(false); void forgetSshComputer(computer.id); }}
            title={confirm ? 'Press again to forget it' : `Forget ${computer.name}`} aria-label={`Forget ${computer.name}`}>
            {confirm ? <span className="sss-confirm">Forget?</span> : <Trash2 size={14} />}
          </button>
        </span>
      </div>
      {!computer.user && <div className="sss-sub"><SshAccountAsk computer={computer} /></div>}
      {found?.studio && found.user && computer.user && found.user !== computer.user && (
        <div className="sss-sub is-note">
          <span>SpaleStudio on {computer.name} says the account there is <b>{found.user}</b>, not {computer.user}.</span>
          <button type="button" className="sss-btn" onClick={() => void setSshComputerUser(computer.id, found.user!)}>Use {found.user}</button>
        </div>
      )}
      {open === 'page' && (
        <div className="sss-sub">
          <label className="sss-port"><span>localhost:</span>
            <input value={port} inputMode="numeric" maxLength={5} autoFocus aria-label={`Port of a page on ${computer.name}`}
              onChange={(e) => { setPort(e.target.value.replace(/\D/g, '')); setError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') void openPage(); }} />
          </label>
          <button type="button" className="sss-btn" disabled={busy} onClick={() => void openPage()}><Globe size={13} />{busy ? 'Opening…' : 'Open in the Browser'}</button>
        </div>
      )}
      {open === 'files' && <div className="sss-sub is-files"><RemoteFiles computer={computer} /></div>}
      {error && <p className="sss-error" role="alert">{error}</p>}
    </li>
  );
};

type HostState = { running: boolean; opens: boolean; admin: boolean; autoStart: boolean };

const PhoneMessages: React.FC = () => {
  const [state, setState] = useState<PhoneTrustStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const read = useCallback(() => {
    void window.spalestudio.phoneTrustStatus?.().then(setState).catch(() => setState(null));
  }, []);
  useEffect(() => { read(); }, [read]);
  if (!state) return null;
  const set = async (on: boolean) => {
    if (busy || !window.spalestudio.phoneTrustSet) return;
    setBusy(true); setError('');
    try { setState(await window.spalestudio.phoneTrustSet(on)); }
    catch (failure) { setError(reason(failure)); read(); }
    finally { setBusy(false); }
  };
  return (
    <section className="sss-sec">
      <header className="sss-sec-hd"><h3>Messages from your phone</h3></header>
      <div className="sss-list">
        <div className="sss-line is-toggle">
          <span className="sss-glyph" aria-hidden="true"><Smartphone size={14} strokeWidth={1.8} /></span>
          <span className="sss-id">
            <b>What you write from spx counts as yours</b>
            <span className="sss-hint">
              {!state.claude ? 'Claude Code has not been used on this computer yet.'
                : state.on ? 'Claude Code takes what you write to a session here from spx on your phone as typed here, so a push or a release you ask for there is done. It is changed only here, never from the phone.'
                : state.keptOff ? 'Claude Code takes them as messages from another session and refuses a push or a release they ask for. spx does not turn this on again.'
                : 'Not on yet. spx turns it on the first time you write to a session here from the phone.'}
            </span>
          </span>
          {state.claude && !state.on && !state.keptOff
            ? <button type="button" className="sss-btn is-ghost" disabled={busy} onClick={() => void set(false)}>Keep it off</button>
            : null}
          <input type="checkbox" className="sss-switch" checked={state.on} disabled={busy || !state.claude}
            aria-label="What you write from spx counts as yours" onChange={(e) => void set(e.target.checked)} />
        </div>
        {error && <p className="sss-error" role="alert">{error}</p>}
      </div>
    </section>
  );
};

const RealTerminals: React.FC = () => {
  const [state, setState] = useState<HostState | null>(null);
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const read = useCallback(() => {
    void window.spalestudio.terminalHostStatus?.().then((next) => {
      const value = { running: !!next?.running, opens: !!next?.opens, admin: !!next?.admin, autoStart: next?.autoStart !== false };
      setState(value);
      setAdmin(value.admin);
    }).catch(() => setState({ running: false, opens: false, admin: false, autoStart: true }));
  }, []);
  useEffect(() => { read(); }, [read]);
  if (!state) return null;
  const prepare = async (withAdmin: boolean) => {
    if (busy || !window.spalestudio.terminalHostPrepare) return;
    setBusy(true); setError('');
    try { await window.spalestudio.terminalHostPrepare(withAdmin); read(); }
    catch (failure) { setError(reason(failure)); setAdmin(state.admin); }
    finally { setBusy(false); }
  };
  const setAutoStart = async (on: boolean) => {
    setState((s) => s && { ...s, autoStart: on });
    try { await window.spalestudio.terminalHostAutoStart?.(on); } catch (failure) { setError(reason(failure)); }
    read();
  };
  return (
    <div className="sss-list">
      <div className="sss-line">
        <span className={`sss-glyph${state.running ? ' is-on' : ''}`} aria-hidden="true"><SquareTerminal size={14} strokeWidth={1.8} /><i /></span>
        <span className="sss-id">
          <span className="sss-name"><b>Terminals from your other computers</b><span className={`sss-tag${state.running ? ' is-ok' : ''}`}>{state.running ? 'Ready' : 'Off'}</span></span>
          <span className="sss-hint">They run in your own session here, with your sign-ins, programs and windows.</span>
        </span>
      </div>
      {state.opens ? (
        <label className="sss-line is-toggle">
          <span className="sss-glyph" aria-hidden="true"><Zap size={14} strokeWidth={1.8} /></span>
          <span className="sss-id">
            <b>Start SpaleStudio here by itself</b>
            <span className="sss-hint">When one of your computers connects and it is closed. Off: they connect only while it is open.</span>
          </span>
          <input type="checkbox" className="sss-switch" checked={state.autoStart} onChange={(e) => void setAutoStart(e.target.checked)} />
        </label>
      ) : (
        <div className="sss-line">
          <span className="sss-glyph" aria-hidden="true"><Zap size={14} strokeWidth={1.8} /></span>
          <span className="sss-id">
            <b>Start SpaleStudio here by itself</b>
            <span className="sss-hint">So your computers can connect while it is closed. Windows asks once, here.</span>
          </span>
          <button type="button" className="sss-btn" disabled={busy} onClick={() => void prepare(admin)}>
            <ShieldCheck size={13} />{busy ? 'Waiting for Windows' : 'Allow'}
          </button>
        </div>
      )}
      <div className="sss-line is-toggle">
        <span className="sss-glyph" aria-hidden="true"><ShieldCheck size={14} strokeWidth={1.8} /></span>
        <span className="sss-id">
          <b>Administrator terminals</b>
          <span className="sss-hint">"As administrator" from your computers runs elevated here without asking. Only for computers that are yours.</span>
        </span>
        {admin !== state.admin && state.opens
          ? <button type="button" className="sss-btn" disabled={busy} onClick={() => void prepare(admin)}><ShieldCheck size={13} />{busy ? 'Waiting for Windows' : 'Save'}</button>
          : null}
        <input type="checkbox" className="sss-switch" checked={admin} disabled={busy} aria-label="Administrator terminals" onChange={(e) => setAdmin(e.target.checked)} />
      </div>
      {error && <p className="sss-error" role="alert">{error}</p>}
    </div>
  );
};
