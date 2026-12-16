import { toolPermissionSummary } from '../../lib/swarm/permission-policy';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSwarmStore } from '../../stores/swarm-store';
import { swarmController } from '../../lib/swarm/controller';
import { answerPromptOption, showPermissionTerminal, type PermissionNotification } from '../../lib/permission-consent';
import { useNotificationStore } from '../../stores/notification-store';
import { useTerminalStore } from '../../stores/terminal-store';
import { validChoiceAnswer, type ChoiceAnswer, type PendingChoice } from '../../lib/swarm/choice-requests';
import type { SwarmRecord } from '../../lib/swarm/types';
import { useOwnerDocument } from '../../lib/owner-document';
import { browserDevice } from '../../lib/browser-places';
import { BrowserAnswer, useBrowserAnswers } from '../notifications/BrowserAnswer';

const styles = `
.swchoice-veil { position:fixed; inset:0; z-index:var(--z-modal,1000); display:grid; place-items:center; background:color-mix(in srgb,var(--bg-primary) 80%,transparent); }
.swchoice-card { width:min(720px,92vw); max-height:85vh; overflow:auto; box-sizing:border-box; padding:24px; border:1px solid var(--border-primary); border-radius:var(--radius-xl,16px); background:var(--bg-secondary); color:var(--text-primary); font:inherit; font-size:var(--text-md,14px); line-height:1.5; box-shadow:0 24px 80px #0008; }
.swchoice-card h2 { margin:0 0 8px; font-size:1.25em; }
.swchoice-card p { margin:8px 0; color:var(--text-secondary); }
.swchoice-card fieldset { border:0; padding:0; margin:20px 0; min-width:0; }
.swchoice-card legend { font-weight:600; margin-bottom:10px; overflow-wrap:anywhere; }
.swchoice-card button,.swchoice-card textarea { font:inherit; color:inherit; border:1px solid var(--border-primary); background:var(--bg-primary); border-radius:var(--radius-sm,6px); padding:10px 12px; }
.swchoice-card button { cursor:pointer; }
.swchoice-card button:disabled { opacity:.55; cursor:default; }
.swchoice-card button:focus-visible,.swchoice-card textarea:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.swchoice-option { display:flex; gap:12px; width:100%; text-align:left; margin:8px 0; overflow-wrap:anywhere; }
.swchoice-option[aria-pressed=true] { border-color:var(--accent); background:color-mix(in srgb,var(--accent) 14%,var(--bg-primary)); }
.swchoice-option small { display:block; color:var(--text-secondary); }
.swchoice-browser { display:flex; flex:1; min-width:0; align-items:center; gap:12px; }
.swchoice-card textarea { box-sizing:border-box; width:100%; min-height:74px; resize:vertical; }
.swchoice-card pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:30vh; overflow:auto; padding:12px; background:var(--bg-primary); }
.swchoice-actions { display:flex; flex-wrap:wrap; gap:10px; justify-content:flex-end; margin-top:20px; }
`;

const BrowserOr: React.FC<{ option: { label: string; description?: string }; browsers: ReturnType<typeof useBrowserAnswers> }> = ({ option, browsers }) =>
  browsers && browserDevice(option)
    ? <span className="swchoice-browser"><BrowserAnswer option={{ index: 0, keys: '', ...option }} answers={browsers} /></span>
    : <span>{option.label}{option.description && <small>{option.description}</small>}</span>;

/** Questions put aside in the window that asks them first. The agent then asks in its terminal, where the same
 *  question is not brought up a second time. */
const putAside = new Map<string, number>();
const asideKey = (sessionId: string | undefined, question: string) => `${sessionId}\u0000${question.replace(/\s+/g, ' ').trim()}`;
const PUT_ASIDE_MS = 10 * 60_000;

export const SwarmChoiceDialog: React.FC<{ swarm: SwarmRecord; active: boolean }> = ({ swarm, active }) => {
  const requests = useSwarmStore((s) => s.choices);
  const notifications = useNotificationStore((s) => s.history);
  const sessions = useTerminalStore((s) => s.sessions);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active || !requests.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, requests.length]);
  const canAnswer = active && !swarmController.isWatchOnly(swarm.workspaceId);
  const request = canAnswer ? requests.find((r) => r.workspaceId === swarm.workspaceId && r.expiresAt > now
    && swarm.agents.some((a) => a.id === r.agentId && a.sessionId === r.sessionId && a.resourceNonce === r.nonce)) : undefined;
  if (request) return <HookChoiceCard key={request.id} request={request} />;
  const notification = canAnswer ? notifications.find((n) => n.prompt?.options?.length && n.promptId && !dismissed.includes(n.promptId)
    && now - (putAside.get(asideKey(n.sessionId, n.prompt.question)) ?? 0) > PUT_ASIDE_MS
    && sessions.some((s) => s.id === n.sessionId && s.isActive)
    && swarm.agents.some((a) => a.sessionId === n.sessionId)) : undefined;
  if (!notification) return null;
  const agent = swarm.agents.find((a) => a.sessionId === notification.sessionId)!;
  return <PtyChoiceCard key={notification.promptId} notification={notification} label={agent.label}
    dismiss={() => setDismissed((old) => [...old.slice(-99), notification.promptId!])} />;
};

const PtyChoiceCard: React.FC<{ notification: PermissionNotification; label: string; dismiss: () => void }> = ({ notification, label, dismiss }) => {
  const ownerDocument = useOwnerDocument();
  const card = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const prompt = notification.prompt!;
  const browsers = useBrowserAnswers(prompt.options);
  useEffect(() => {
    const previous = ownerDocument.activeElement as HTMLElement | null;
    card.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const send = async () => {
    if (pending || selected === null || error || notification.promptError) return;
    setPending(true);
    const result = await answerPromptOption(notification, selected);
    setPending(false);
    if (result === 'sent') { if (prompt.options[selected].typed) showPermissionTerminal(notification); dismiss(); }
    else setError(result === 'stale' ? 'The menu changed. Open the terminal and check what is being asked.'
      : 'The answer was not confirmed. Open the terminal before the next choice.');
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!pending) dismiss(); return; }
    if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    const focusable = Array.from(card.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    const target = e.target as HTMLElement;
    if (e.key === 'Tab') {
      if (e.shiftKey && (target === focusable[0] || target === card.current)) { e.preventDefault(); focusable.at(-1)?.focus(); }
      else if (!e.shiftKey && (target === focusable.at(-1) || target === card.current)) { e.preventDefault(); focusable[0]?.focus(); }
      return;
    }
    const options = focusable.filter((el) => el.classList.contains('swchoice-option'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const i = options.indexOf(target as HTMLButtonElement);
      options[(i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
    } else if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      const option = options.find(el => el.dataset.optionIndex === String(Number(e.key) - 1));
      option?.click(); option?.focus();
    }
  };
  return createPortal(<div className="swchoice-veil"><style>{styles}</style>
    <div ref={card} className="swchoice-card" role="dialog" aria-modal="true" aria-labelledby={`pty-${notification.id}`} tabIndex={-1} onKeyDown={onKey}>
      <h2 id={`pty-${notification.id}`}>{label}: {prompt.kind === 'permission' ? 'permission request' : 'choose an option'}</h2>
      {prompt.detail && <pre>{prompt.detail.split(' · ').join('\n')}</pre>}
      <fieldset><legend>{prompt.question}</legend>
        {prompt.options.map((o, i) => <button type="button" key={i} className="swchoice-option" data-option-index={i} aria-pressed={selected === i}
          disabled={pending || !!error || !!notification.promptError} onClick={() => setSelected(i)}><span>{i + 1}</span><BrowserOr option={o} browsers={browsers} /></button>)}
      </fieldset>
      {(error || notification.promptError) && <p role="alert">{error || notification.promptError}</p>}
      <div className="swchoice-actions">
        <button type="button" disabled={pending} onClick={() => { showPermissionTerminal(notification); dismiss(); }}>Open terminal</button>
        <button type="button" disabled={pending} onClick={dismiss}>Close</button>
        {!!prompt.options.length && <button type="button" disabled={pending || selected === null || !!error || !!notification.promptError} onClick={() => void send()}>
          {pending ? 'Sending…' : 'Send choice'}</button>}
      </div>
    </div>
  </div>, ownerDocument.body);
};

const PERMISSION_ANSWERS: Array<{ action: ChoiceAnswer['action']; label: string }> = [
  { action: 'allow', label: 'Allow once' },
  { action: 'allow-session', label: 'Allow for this session' },
  { action: 'deny', label: 'Deny this operation' },
];

const HookChoiceCard: React.FC<{ request: PendingChoice }> = ({ request }) => {
  const ownerDocument = useOwnerDocument();
  const card = useRef<HTMLDivElement>(null);
  const [answers, setAnswers] = useState(() => request.questions.map(() => ({ selected: [] as number[], other: '' })));
  const [permission, setPermission] = useState<ChoiceAnswer['action'] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const previous = ownerDocument.activeElement as HTMLElement | null;
    card.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const browsers = useBrowserAnswers(request.kind === 'question' ? request.questions.flatMap((q) => q.options.map((o) => ({ index: 0, keys: '', ...o }))) : undefined);
  const answer: ChoiceAnswer = request.kind === 'question' ? { action: 'answer', answers } : { action: permission ?? 'answer' };
  const send = async (response: ChoiceAnswer) => {
    if (pending) return;
    setPending(true); setError('');
    if (response.action === 'dismiss' && request.kind === 'question') {
      for (const q of request.questions) putAside.set(asideKey(request.sessionId, q.question), Date.now());
      while (putAside.size > 200) putAside.delete(putAside.keys().next().value!);
    }
    try { await swarmController.answerChoice(request.workspaceId, request.id, response); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(false); }
  };
  const choose = (question: number, index: number) => {
    setAnswers((old) => old.map((a, i) => i !== question ? a : {
      other: request.questions[i].multiSelect ? a.other : '',
      selected: request.questions[i].multiSelect ? (a.selected.includes(index) ? a.selected.filter((n) => n !== index) : [...a.selected, index]) : [index],
    }));
  };
  const openTerminal = async () => {
    await send({ action: 'dismiss' });
    showPermissionTerminal({ id: request.id, sessionId: request.sessionId });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); void send({ action: 'dismiss' }); return; }
    const target = e.target as HTMLElement;
    if (e.key === 'Tab') {
      const focusable = Array.from(card.current?.querySelectorAll<HTMLElement>('button:not(:disabled),textarea:not(:disabled)') ?? []);
      const first = focusable[0]; const last = focusable[focusable.length - 1];
      if (e.shiftKey && (target === first || target === card.current)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && (target === last || target === card.current)) { e.preventDefault(); first?.focus(); }
      return;
    }
    if (target.nodeName === 'TEXTAREA' || e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    const fieldset = target.closest('fieldset') ?? card.current?.querySelector('fieldset');
    const options = Array.from(fieldset?.querySelectorAll<HTMLButtonElement>('.swchoice-option') ?? []);
    const index = options.indexOf(target as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); options[(index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
    } else if (/^[1-9]$/.test(e.key)) { e.preventDefault(); options[Number(e.key) - 1]?.click(); options[Number(e.key) - 1]?.focus(); }
  };
  return createPortal(<div className="swchoice-veil">
    <style>{styles}</style>
    <div ref={card} className="swchoice-card" role="dialog" aria-modal="true" aria-labelledby={`choice-${request.id}`} tabIndex={-1} onKeyDown={onKey}>
      <h2 id={`choice-${request.id}`}>{request.agent}: {request.kind === 'question' ? 'question' : 'permission request'}</h2>
      {request.kind === 'permission' ? <>
        <p><strong>{toolPermissionSummary(request.tool).title}</strong></p><p>{toolPermissionSummary(request.tool).description}</p>
        {request.detail && <pre>{request.detail}</pre>}
        <fieldset><legend>Allow this operation?</legend>
          {PERMISSION_ANSWERS.map(({ action, label }, i) => <button type="button" className="swchoice-option" key={action}
            disabled={pending} aria-pressed={permission === action} onClick={() => setPermission(action)}>
            <span>{i + 1}</span><span>{label}</span>
          </button>)}
        </fieldset>
      </> : request.questions.map((q, i) => <fieldset key={i}>
        <legend>{q.header ? `${q.header}: ` : ''}{q.question}{q.multiSelect ? ' (more than one may be chosen)' : ''}</legend>
        {q.options.map((o, n) => <button type="button" key={n} className="swchoice-option" disabled={pending}
          aria-pressed={answers[i].selected.includes(n)} onClick={() => choose(i, n)}>
          <span>{n + 1}</span><BrowserOr option={o} browsers={browsers} />
        </button>)}
        <label>Other<textarea aria-label={`Other: ${q.question}`} value={answers[i].other} maxLength={4000} disabled={pending}
          onChange={(e) => setAnswers((old) => old.map((a, n) => n !== i ? a : { selected: q.multiSelect ? a.selected : [], other: e.target.value }))} /></label>
      </fieldset>)}
      {error && <p role="alert">{error}</p>}
      <div className="swchoice-actions">
        <button type="button" disabled={pending} onClick={() => void openTerminal()}>Open terminal</button>
        <button type="button" disabled={pending} onClick={() => void send({ action: 'dismiss' })}>Dismiss</button>
        <button type="button" disabled={pending || !validChoiceAnswer(request, answer)} onClick={() => void send(answer)}>{pending ? 'Sending…' : 'Send choice'}</button>
      </div>
    </div>
  </div>, ownerDocument.body);
};
