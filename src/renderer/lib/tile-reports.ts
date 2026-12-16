import { withoutHandoff } from '../components/terminal/tile-handoff-format';
import type { HistoryMessage } from '../components/terminal/tile-chat-items';

export interface ReportedMessage { id: string; role: 'user' | 'assistant'; text: string; at: number }

const NONE: readonly ReportedMessage[] = [];
const logs = new Map<string, readonly ReportedMessage[]>();
const listeners = new Set<() => void>();
const KEEP = 240;
const MAX_LOGS = 256;
const ECHO_MS = 45_000;
let serial = 0;

const keyOf = (terminalId: string, archive: string) => `${terminalId}\u0000${archive}`;
const emit = () => { for (const listener of [...listeners]) listener(); };
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

function add(key: string, role: ReportedMessage['role'], text: string, at: number): boolean {
  const said = (role === 'user' ? withoutHandoff(text) : text).trim();
  if (!said) return false;
  const log = logs.get(key) ?? NONE;
  const last = log[log.length - 1];
  if (last && last.role === role && same(last.text, said) && (role === 'assistant' || at - last.at < ECHO_MS)) return false;
  const next = [...log, { id: `rep-${++serial}`, role, text: said, at }];
  logs.delete(key);
  logs.set(key, next.length > KEEP ? next.slice(-KEEP) : next);
  while (logs.size > MAX_LOGS) logs.delete(logs.keys().next().value!);
  emit();
  return true;
}

export function observeTileReport(agentId: unknown, event: Record<string, unknown> | null | undefined, now = Date.now()): boolean {
  if (!event) return false;
  const terminalId = String(agentId ?? '').split('.')[0];
  const archive = typeof event.spale_archive_id === 'string' ? event.spale_archive_id : '';
  if (!terminalId || !archive) return false;
  if (typeof event.parent_session_id === 'string' && event.parent_session_id) return false;
  const name = String(event.hook_event_name ?? '');
  if (name === 'UserPromptSubmit' && typeof event.prompt === 'string') return add(keyOf(terminalId, archive), 'user', event.prompt, now);
  if (name === 'Stop' && typeof event.last_assistant_message === 'string') return add(keyOf(terminalId, archive), 'assistant', event.last_assistant_message, now);
  return false;
}

export function noteSaid(terminalId: string, archive: string | null | undefined, text: string, now = Date.now()): void {
  if (terminalId && archive) add(keyOf(terminalId, archive), 'user', text, now);
}

// An agent on another computer reports nothing of what was said before this app followed it. That is read from that
// computer instead (`ssh-conversation.ts`) and stands before the reports here.
interface Past { conversation: string; messages: readonly HistoryMessage[]; from: number; to: number }
const pasts = new Map<string, Past>();
interface Joined { log: readonly ReportedMessage[]; past: Past; said: readonly ReportedMessage[]; full: readonly HistoryMessage[] }
const joined = new Map<string, Joined>();
/** What was said this long before the past was read may not have been written down there yet. */
const LAG_MS = 60_000;

/** The conversation of a terminal's agent as another computer keeps it, read between `from` and `to` (this clock). */
export function setPast(terminalId: string, archive: string, conversation: string, messages: readonly HistoryMessage[], from: number, to = Date.now()): void {
  if (!terminalId || !archive) return;
  const key = keyOf(terminalId, archive);
  const before = pasts.get(key);
  pasts.delete(key);
  pasts.set(key, { conversation, messages, from, to });
  while (pasts.size > MAX_LOGS) { const oldest = pasts.keys().next().value!; pasts.delete(oldest); joined.delete(oldest); }
  if (before?.conversation !== conversation || before.messages !== messages) emit();
}

function join(key: string, past: Past): Joined {
  const log = logs.get(key) ?? NONE;
  const have = joined.get(key);
  if (have && have.log === log && have.past === past) return have;
  const told = past.messages.filter((message) => message.role === 'user' || message.role === 'assistant');
  // Newest first, so that the same words said twice are two messages: each one there answers for one report here.
  let next = told.length;
  const newer: ReportedMessage[] = [];
  for (const report of [...log].reverse()) {
    if (report.at <= past.to && past.messages.length) {
      let at = next - 1;
      while (at >= 0 && !(told[at].role === report.role && same(told[at].text, report.text))) at--;
      if (at >= 0) { next = at; continue; }
      if (report.at < past.from - LAG_MS) continue;
    }
    newer.unshift(report);
  }
  const said = [...told.slice(-KEEP).map((message): ReportedMessage => ({ id: message.id, role: message.role as ReportedMessage['role'], text: message.text, at: message.time ?? 0 })), ...newer];
  const full = [...past.messages, ...newer.map((report): HistoryMessage => ({ id: report.id, role: report.role, text: report.text, time: report.at }))];
  const made = { log, past, said, full };
  joined.set(key, made);
  return made;
}

/** What was said to a terminal's agent and what it answered, oldest first. */
export function reportedMessages(terminalId: string, archive: string | null | undefined): readonly ReportedMessage[] {
  if (!archive) return NONE;
  const key = keyOf(terminalId, archive);
  const past = pasts.get(key);
  return past ? join(key, past).said : logs.get(key) ?? NONE;
}

/** The same with what the agent did in between, where its own conversation could be read; null where it could not. */
export function pastMessages(terminalId: string, archive: string | null | undefined): readonly HistoryMessage[] | null {
  const key = archive ? keyOf(terminalId, archive) : '';
  const past = archive ? pasts.get(key) : undefined;
  return past ? join(key, past).full : null;
}

export function subscribeTileReports(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
