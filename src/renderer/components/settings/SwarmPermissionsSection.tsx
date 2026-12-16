import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ShieldCheck, LockKeyhole, FolderOpen, ArrowRight, X, CircleHelp, Settings2, Clock3, Cpu, Workflow, ChevronRight, Terminal, Copy } from 'lucide-react';
import catalogue from '../../../shared/swarm-permissions.json';
import type { SwarmPermissionRequest } from '../../../shared/swarm-permission-types';
import { useSwarmStore } from '../../stores/swarm-store';
import { useSettingsStore } from '../../stores/settings-store';
import { permissionView, permissionSubscribe, loadSwarmPermissions, acceptPermissionSnapshot, setSwarmPermission, decideSwarmPermission, showPermissionRequests } from '../../lib/swarm/permission-policy';
import { setSwarmDebugEnabled } from '../../lib/swarm/debug-log';
import { AllowButton } from '../common/AllowButton';
import './swarm-permissions.css';

const label = (key: string, value: string) => catalogue.find(d => d.key === key)?.options.find(o => o.value === value)?.label ?? value;
const definition = (r: SwarmPermissionRequest) => catalogue.find(d => d.key === r.key);
const title = (r: SwarmPermissionRequest) => r.kind === 'external' ? 'External terminal connection' : r.kind === 'storage' ? 'Access another folder' : definition(r)?.label ?? 'Workspace permission';
function RequestSummary({ request }: { request: SwarmPermissionRequest }) {
  const d = definition(request);
  if (request.kind === 'external') return <div className="swperm-change swperm-external-summary">
    <div><small>From</small><strong>{request.clientName || 'External terminal'}</strong></div>
    <ArrowRight size={18} aria-hidden="true" />
    <div><small>To</small><strong>{request.agentName}</strong><span>{request.workspaceName}</span></div>
  </div>;
  return <div className="swperm-change">
    <div className="swperm-change-title">{request.kind === 'storage' ? <FolderOpen size={18} /> : <Settings2 size={18} />}<strong>{title(request)}</strong></div>
    <p>{request.kind === 'storage' ? 'Allow Studio to access this folder. Protected system locations stay restricted.' : d?.description}</p>
    {request.target && <div className="swperm-target">{request.target}</div>}
    {request.kind === 'setting' ? <div className="swperm-comparison">
      <div><small>Current setting</small><span>{label(request.key, request.previous)}</span></div><ArrowRight size={18} aria-hidden="true" />
      <div className="swperm-proposed"><small>Requested setting</small><span>{label(request.key, request.value)}</span></div>
    </div> : <div className="swperm-scope"><Clock3 size={14} />{request.kind === 'storage' ? 'Saved folder access, until you revoke it in Settings' : 'This action only. Your permission settings stay the same.'}</div>}
    {request.kind === 'setting' && <div className="swperm-scope"><Workflow size={14} />{request.key.startsWith('resources.') ? 'Studio resource settings / all workspaces' : request.key.startsWith('memory.') ? 'Automatic memory processing / all sessions' : 'Applies to all Swarms'}</div>}
  </div>;
}
const waitsHere = (r: { status: string; key?: string }) => r.status === 'pending' && r.key !== 'workspace.browserControl';

export function SwarmPermissionsSection() {
  const { snapshot, loaded, busy, error } = useSyncExternalStore(permissionSubscribe, permissionView);
  useEffect(() => { void loadSwarmPermissions().catch(() => {}); }, []);
  const [connectionError, setConnectionError] = useState('');
  const [copied, setCopied] = useState(false);
  const pending = snapshot.requests.filter(waitsHere);
  const groups = [...new Set(catalogue.map(d => d.group))];
  return <section className="swperm-settings" id="swarm-permissions" aria-label="Swarm permissions">
    <header className="swperm-heading"><div className="swperm-icon"><ShieldCheck size={23} /></div><div><div className="swperm-eyebrow">Permissions</div><h3>Swarm permissions</h3><p>You decide what your agents may change.</p></div></header>
    <div className="swperm-consent"><LockKeyhole size={17} /><div><strong>Permission changes always need you</strong><p>Every CLI can ask. Only the Operator can approve, including in Skip mode.</p></div><span className="swperm-pill">Always on</span></div>
    <div className="swperm-consent" data-protection="account-boundary"><LockKeyhole size={17} /><div><strong>Accounts, billing and API credentials</strong><p>These permissions give agents no direct access to account sessions, payments, private server keys or application source files.</p></div><span className="swperm-pill">No bridge access</span></div>
    <div className="swperm-consent" data-protection="operation-review"><ShieldCheck size={17} /><div><strong>Review tool operations in their terminal</strong><p>Code-free summaries cannot approve a hidden command. Open the agent terminal to inspect and approve it, or decline the request.</p></div><span className="swperm-pill">Always on</span></div>
    {loaded && snapshot.connection && <div className="swperm-connection" role="status"><span className={'swperm-status ' + (snapshot.connection.available ? 'is-approved' : 'is-denied')}>{snapshot.connection.available ? 'Agent requests are ready' : 'Agent requests are unavailable'}</span><p>{snapshot.connection.available ? 'Agents can ask for the access they need. Requests stay on this computer and wait for your decision.' : 'Agents cannot send permission requests right now. Their existing access has not increased. Restart Studio when your current work is saved.'}</p></div>}
    {pending.length > 0 && <button className="swperm-review" onClick={() => showPermissionRequests(true)}><span><span className="swperm-count">{pending.length}</span>Waiting for your decision</span><span>Review requests <ChevronRight size={16} /></span></button>}
    {error && <div className="swperm-error" role="alert">{error}<button onClick={() => void loadSwarmPermissions().catch(() => {})}>Retry</button></div>}
    {!loaded && !error && <p className="swperm-muted" role="status">Loading permissions...</p>}
    {groups.map(group => <div className="swperm-group" key={group}><h4>{group === 'Resources' ? <Cpu size={15} /> : group === 'Storage & memory' ? <FolderOpen size={15} /> : <Workflow size={15} />}{group}</h4>
      {catalogue.filter(d => d.group === group).map(d => <div className="swperm-row" key={d.key}><div><label htmlFor={'permission-' + d.key}>{d.label}</label><p>{d.description}</p></div>
        <select id={'permission-' + d.key} disabled={!loaded || busy || d.options.length === 1} value={snapshot.values[d.key] ?? d.default} onChange={e => void setSwarmPermission(d.key, e.target.value)}>{d.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>)}
    </div>)}
    {snapshot.external?.available && <div className="swperm-external-tools">
      <div><Terminal size={17} /><div><strong>Connect an outside terminal</strong><p>Copy the local command for your agent. Finding agents and waiting for replies use no model calls.</p></div>
        <button onClick={() => { const p = snapshot.external!.helperPath; const quoted = /^[A-Za-z]:/.test(p) ? p.replaceAll("'", "''") : p.replaceAll("'", "'\"'\"'"); window.spalestudio.clipboardWriteText(`node '${quoted}' list`); setCopied(true); }}><Copy size={14} />{copied ? 'Copied' : 'Copy command'}</button>
      </div>
      {snapshot.external.connections.map(c => <div className="swperm-external-link" key={c.id}><div><strong>{c.name}</strong><p>{c.workspace} / {c.agent} · {c.status === 'denied' ? 'Blocked for this session' : c.remembered ? 'Allowed for this session' : c.canSend ? 'One message allowed' : 'Next message needs approval'}</p></div>
        <button disabled={busy} onClick={() => { setConnectionError(''); void window.spalestudio.externalAgentRevoke?.(c.id).then(r => { if (!r.ok) throw Error(r.error); return loadSwarmPermissions(); }).catch(() => setConnectionError('The connection could not be revoked. Try again.')); }}>Revoke</button></div>)}
      {connectionError && <p className="swperm-error" role="alert">{connectionError}</p>}
    </div>}
    <div className="swperm-footnote"><CircleHelp size={16} /><p>These controls apply to Studio-managed actions. File access, network access and tool execution inside a CLI also follow that provider's own sandbox and your operating system. A blocked action does not grant extra access.</p></div>
    {snapshot.requests.some(r => r.status !== 'pending') && <details className="swperm-history"><summary>Recent decisions</summary>{snapshot.requests.filter(r => r.status !== 'pending').slice(0,12).map(r => <div key={r.id}><span>{title(r)}</span><span className={'swperm-status is-' + r.status}>{r.status === 'cancelled' ? 'Session or setting changed' : r.status}</span></div>)}</details>}
  </section>;
}
export function SwarmPermissionCenter() {
  const { snapshot, loaded, busy, error, show } = useSyncExternalStore(permissionSubscribe, permissionView);
  useEffect(() => {
    if (loaded) setSwarmDebugEnabled(snapshot.values['swarm.diagnostics'] === 'true');
  }, [loaded, snapshot.values['swarm.diagnostics']]);
  const swarms = useSwarmStore(s => s.swarms);
  const ref = useRef<HTMLDivElement>(null);
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    if (!window.spalestudio.externalAgentSync) return;
    let disposed = false, stop: (() => void) | undefined;
    void import('../../lib/swarm/external-agents').then(m => m.startExternalTransport()).then(off => { if (disposed) off(); else stop = off; }).catch(() => {});
    return () => { disposed = true; stop?.(); };
  }, []);
  useEffect(() => {
    void loadSwarmPermissions().catch(() => {});
    const off = window.spalestudio.onSwarmPermissionsChanged?.(acceptPermissionSnapshot);
    const timer = setInterval(() => { void loadSwarmPermissions({ background: true }).catch(() => {}); }, 5000);
    return () => { off?.(); clearInterval(timer); };
  }, []);
  const pending = snapshot.requests.filter(waitsHere);
  const request = show ? pending[pending.length - 1] : undefined;
  useEffect(() => {
    setRemember(false);
    if (!request) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    return () => { document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
  }, [request?.id, request?.createdAt]);
  if (!request) return pending.length ? createPortal(<button className="swperm-floating" onClick={() => showPermissionRequests(true)}><ShieldCheck size={17} /><span>{pending.length} permission {pending.length === 1 ? 'request' : 'requests'} waiting</span><ChevronRight size={15} /></button>, document.body) : null;
  const agent = Object.values(swarms).flatMap(s => s.agents).find(a => a.sessionId === request.from);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!busy) showPermissionRequests(false); }
    if (e.key !== 'Tab') return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? []);
    const first = items[0], last = items.at(-1);
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || document.activeElement === ref.current)) { e.preventDefault(); first?.focus(); }
  };
  return createPortal(<div className="swperm-veil"><div ref={ref} className="swperm-dialog" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="swperm-title" onKeyDown={onKey}>
    <header><div className="swperm-icon"><ShieldCheck size={25} /></div><button className="swperm-close" aria-label="Review later" disabled={busy} onClick={() => showPermissionRequests(false)}><X size={18} /></button></header>
    <div className="swperm-eyebrow">Operator approval{pending.length > 1 ? ' / ' + pending.length + ' requests' : ''}</div>
    <h2 id="swperm-title">{request.kind === 'external' ? 'Allow messages from this terminal?' : request.kind === 'setting' ? 'Allow this permission change?' : 'Allow this action?'}</h2>
    <p className="swperm-agent"><span className="swperm-dot" />{request.kind === 'external' ? 'External connection' : agent?.label || 'An agent CLI'}<span>is waiting for your decision</span></p>
    <RequestSummary request={request} />
    {request.kind === 'external' && <label className="swperm-remember"><input type="checkbox" checked={remember} disabled={busy} onChange={e => setRemember(e.target.checked)} /><span><strong>Remember for this session</strong><small>{remember ? 'Keep this answer for this connection until the agent session closes.' : 'Allow lets one message through. The next one asks again.'}</small></span></label>}
    <div className="swperm-assurance"><LockKeyhole size={15} /><p>{request.kind === 'external' ? 'Messages with this agent only. No direct access to files, settings or API keys.' : 'Nothing changes until you approve. Other work can continue.'}</p></div>
    {error && <div className="swperm-error" role="alert">{error}<button disabled={busy} onClick={() => void loadSwarmPermissions().catch(() => {})}>Refresh</button></div>}
    <footer><button className="swperm-settings-link" disabled={busy} onClick={() => { showPermissionRequests(false); useSettingsStore.getState().openSettings('ai-agents'); setTimeout(() => document.getElementById('swarm-permissions')?.scrollIntoView({ block:'start' }),100); }}><Settings2 size={15} />Settings</button>
      <div><button className="swperm-deny" disabled={busy} onClick={() => void decideSwarmPermission(request,false,remember)}>Don’t allow</button>
        <AllowButton key={request.id} busy={busy} what={title(request)} scopes={request.kind === 'action' ? ['once', 'session', 'always'] : undefined}
          onAllow={scope => void decideSwarmPermission(request, true, request.kind === 'action' ? scope : remember)} /></div></footer>
  </div></div>,document.body);
}
