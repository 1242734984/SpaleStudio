import { useEffect, useSyncExternalStore } from 'react';
import type { TerminalSession } from '../../shared/types';
import { injectedOnly } from '../components/terminal/tile-chat-items';
import { terminalArchiveId } from './terminal-io';
import { useRemotePastStore } from './remote-past';
import { seedTileConversation, subscribeTileConversations, tileConversation, tileTurnEndedAt, tileTurnRunning, watchTileConversations } from './tile-conversation';


export const NAMES_ITS_CONVERSATIONS = new Set(['claude', 'codex', 'opencode']);
const UNREADABLE = /not supported|unsupported|unknown provider|no reader/i;
export const TITLE_TIMING = {
  retry: [0, 1_500, 4_000, 10_000, 25_000],
  again: 60_000,
  folder: 3_000,
  write: 5_000,
  wait: [15_000, 45_000, 120_000],
};
const PAGE = 40;
const KEEP = 600;
const MAX_SHOWN = 160;
const WRITE_TRIES = 2;
const STORAGE_KEY = 'spale.tile-titles.v1';
const KEEP_WRITTEN = 400;
const SAVE_MS = 400;

const WRAPPER = /^\s*(?:\[Group chat\.[^\]]*\]|\[Operator -> [^\]]*\]:)\s*/;
function unwrapped(raw: string): string {
  let text = raw;
  for (let pass = 0; pass < 3; pass++) {
    const next = text.replace(WRAPPER, '');
    if (next === text) break;
    text = next;
  }
  return text;
}

export function shownTitle(raw: unknown): string {
  const text = unwrapped(typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim();
  return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN - 1).trimEnd()}…` : text;
}

/** Room for two lines of the sidebar at its usual width. */
const MAX_SIDEBAR = 50;
/** A title as the sidebar writes it: whole, over two lines if it must; a longer one ends at a word, with no dots. */
export function sidebarTitle(raw: unknown): string {
  const text = unwrapped(typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim();
  if (text.length <= MAX_SIDEBAR) return text;
  const cut = text.slice(0, MAX_SIDEBAR + 1);
  const word = cut.lastIndexOf(' ');
  return (word > MAX_SIDEBAR / 2 ? cut.slice(0, word) : text.slice(0, MAX_SIDEBAR)).replace(/[\s.,:;!?…·–—-]+$/, '');
}

type Said = { role: string; text: string };
export function openingExchange(messages: readonly Said[]): { user: string; reply: string } | null {
  let user = '';
  for (const message of messages) {
    const text = typeof message.text === 'string' ? message.text.trim() : '';
    if (!text) continue;
    if (!user) {
      if (message.role !== 'user' || injectedOnly(text) || /^\[Request interrupted/.test(text)) continue;
      const asked = unwrapped(text).trim();
      if (asked && !asked.startsWith('/')) user = asked;
    } else if (message.role === 'assistant') return { user, reply: text };
  }
  return null;
}

const firsts = new Map<string, string>();
const written = new Map<string, string>(loadWritten());
const listeners = new Set<() => void>();
const turnedDown = new Set<string>();
interface Look { tries: number; at: number; reading: boolean; timer?: ReturnType<typeof setTimeout> }
const looks = new Map<string, Look>();
const folders = new Map<string, { at: number; pending?: Promise<void> }>();
interface Writing { tries: number; at: number; queued: boolean; waits: number; timer?: ReturnType<typeof setTimeout> }
const writings = new Map<string, Writing>();
const queue: Array<{ provider: string; nativeId: string }> = [];
let working = false;
let dirty = false;
let cannotWrite = false;

const keyOf = (provider: string, nativeId: string) => `${provider}\u0000${nativeId}`;
const folderOf = (provider: string, cwd: string) => `${provider}\u0000${cwd.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}`;
const unreadable = (error: unknown) => UNREADABLE.test(error instanceof Error ? error.message : String(error));

function loadWritten(): Array<[string, string]> {
  try {
    const read = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as unknown;
    if (!Array.isArray(read)) return [];
    return read.filter((row): row is [string, string] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'string' && !!row[1].trim()).slice(-KEEP_WRITTEN);
  } catch { return []; }
}
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveSoon(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...written])); } catch { }
  }, SAVE_MS);
}

function setFirst(provider: string, nativeId: unknown, title: unknown): void {
  if (typeof nativeId !== 'string' || !nativeId || typeof title !== 'string' || !title.trim()) return;
  const key = keyOf(provider, nativeId);
  if (firsts.get(key) === title) return;
  firsts.delete(key);
  firsts.set(key, title);
  while (firsts.size > KEEP) firsts.delete(firsts.keys().next().value!);
  if (!written.has(key)) dirty = true;
}
function setWritten(key: string, title: string): void {
  written.delete(key);
  written.set(key, title);
  while (written.size > KEEP_WRITTEN) written.delete(written.keys().next().value!);
  dirty = true;
  saveSoon();
}
function flush(): void {
  if (!dirty) return;
  dirty = false;
  for (const listener of [...listeners]) listener();
}

function readFolder(provider: string, cwd: string): Promise<void> {
  const key = folderOf(provider, cwd);
  let folder = folders.get(key);
  if (!folder) { folder = { at: 0 }; folders.set(key, folder); if (folders.size > KEEP) folders.delete(folders.keys().next().value!); }
  if (folder.pending) return folder.pending;
  if (Date.now() - folder.at < TITLE_TIMING.folder) return Promise.resolve();
  const state = folder;
  state.pending = (async () => {
    try {
      const result = await window.spalestudio.providerHistoryList({ provider, ...(cwd ? { cwd } : {}), offset: 0, limit: PAGE });
      for (const entry of result.entries ?? []) setFirst(provider, entry.id, entry.title);
    } catch (error) {
      if (unreadable(error)) turnedDown.add(provider);
    } finally {
      state.at = Date.now();
      state.pending = undefined;
    }
  })();
  return state.pending;
}

async function read(provider: string, cwd: string, nativeId: string): Promise<void> {
  await readFolder(provider, cwd);
  if (!firsts.has(keyOf(provider, nativeId)) && !turnedDown.has(provider)) {
    try {
      const result = await window.spalestudio.providerHistoryRead({ provider, id: nativeId });
      setFirst(provider, nativeId, result.title);
    } catch (error) {
      if (unreadable(error)) turnedDown.add(provider);
    }
  }
  flush();
}


/** The first exchange of a conversation that is on another computer: it cannot be read from here to name it. */
const opened = new Map<string, { user: string; reply: string }>();

async function exchangeOf(provider: string, nativeId: string): Promise<{ user: string; reply: string } | null> {
  const there = opened.get(keyOf(provider, nativeId));
  if (there) return there;
  const said: Said[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 4; page++) {
    const result = await window.spalestudio.providerHistoryRead({ provider, id: nativeId, ...(cursor ? { cursor } : {}) });
    said.push(...(result.messages ?? []));
    const found = openingExchange(said);
    if (found) return found;
    if (!result.more || !result.nextCursor) return null;
    cursor = result.nextCursor;
  }
  return null;
}

async function writeOne(provider: string, nativeId: string): Promise<void> {
  const key = keyOf(provider, nativeId);
  const state = writings.get(key);
  if (!state) return;
  state.queued = false;
  state.at = Date.now();
  if (cannotWrite || written.has(key)) return;
  try {
    const exchange = await exchangeOf(provider, nativeId);
    if (!exchange) {
      if (state.waits < TITLE_TIMING.wait.length && !state.timer) {
        state.timer = setTimeout(() => { state.timer = undefined; writeLater(provider, nativeId); }, TITLE_TIMING.wait[state.waits]);
        state.waits += 1;
      }
      return;
    }
    state.tries += 1;
    const result = await window.spalestudio.nameConversation?.({ user: exchange.user.slice(0, 4_000), reply: exchange.reply.slice(0, 4_000) });
    const title = result && result.ok === true && typeof result.title === 'string' ? result.title.replace(/\s+/g, ' ').trim() : '';
    if (title) { setWritten(key, title.slice(0, 80)); flush(); }
  } catch (error) {
    state.tries += 1;
    if (unreadable(error)) turnedDown.add(provider);
    if (/not available in this build/i.test(error instanceof Error ? error.message : String(error))) cannotWrite = true;
  }
}
async function work(): Promise<void> {
  if (working) return;
  working = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) await writeOne(job.provider, job.nativeId);
  } finally { working = false; }
}
function writeLater(provider: string, nativeId: string, reported = false): void {
  const key = keyOf(provider, nativeId);
  if (cannotWrite || written.has(key) || !firsts.has(key) || turnedDown.has(provider)) return;
  let state = writings.get(key);
  if (!state) {
    state = { tries: 0, at: 0, queued: false, waits: 0 };
    writings.set(key, state);
    if (writings.size > KEEP) { const oldest = writings.keys().next().value!; clearTimeout(writings.get(oldest)?.timer); writings.delete(oldest); }
  }
  if (reported) state.waits = 0;
  if (state.queued || state.tries >= WRITE_TRIES || Date.now() - state.at < TITLE_TIMING.write) return;
  state.queued = true;
  queue.push({ provider, nativeId });
  void work();
}

export function followTitle(provider: string, cwd: string, nativeId: string, reported = false): void {
  if (!NAMES_ITS_CONVERSATIONS.has(provider) || turnedDown.has(provider) || !nativeId) return;
  const key = keyOf(provider, nativeId);
  if (written.has(key)) return;
  let look = looks.get(key);
  if (!look) {
    look = { tries: 0, at: 0, reading: false };
    looks.set(key, look);
    if (looks.size > KEEP) { const oldest = looks.keys().next().value!; clearTimeout(looks.get(oldest)?.timer); looks.delete(oldest); }
  }
  if (look.reading || look.timer) return;
  const named = firsts.has(key);
  if (named) writeLater(provider, nativeId, reported);
  if (named && (!reported || Date.now() - look.at < TITLE_TIMING.again)) return;
  if (!named && look.tries >= TITLE_TIMING.retry.length) { if (!reported) return; look.tries = 0; }
  const state = look;
  const go = () => {
    state.timer = undefined;
    state.reading = true;
    state.at = Date.now();
    void read(provider, cwd, nativeId).finally(() => {
      state.reading = false;
      if (firsts.has(key)) { state.tries = 0; writeLater(provider, nativeId); return; }
      state.tries += 1;
      if (state.tries < TITLE_TIMING.retry.length && !turnedDown.has(provider)) state.timer = setTimeout(go, TITLE_TIMING.retry[state.tries]);
    });
  };
  state.timer = setTimeout(go, named ? 0 : TITLE_TIMING.retry[state.tries]);
}

/** Names a conversation that another computer holds, from what was brought of it. */
export function nameRemoteConversation(provider: string, nativeId: string, title: string, messages: readonly Said[]): void {
  const exchange = openingExchange(messages);
  setFirst(provider, nativeId, title || exchange?.user || messages.find((message) => message.role === 'user' && !injectedOnly(message.text))?.text);
  if (exchange) {
    const key = keyOf(provider, nativeId);
    opened.set(key, exchange);
    if (opened.size > KEEP) opened.delete(opened.keys().next().value!);
    writeLater(provider, nativeId);
  }
  flush();
}

/** Whether a conversation has the title that was written for it, not only its first words. */
export const conversationIsNamed = (provider: string, nativeId: string): boolean => written.has(keyOf(provider, nativeId));

export function conversationTitle(provider: string, nativeId: string | null | undefined): string {
  if (!nativeId) return '';
  const key = keyOf(provider, nativeId);
  return written.get(key) ?? firsts.get(key) ?? '';
}

export function subscribeTileTitles(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const asked = new Set<string>();

type Titled = Pick<TerminalSession, 'id' | 'type' | 'cliId' | 'cwd' | 'archiveId'>;

export function useTileTitle(session: Titled | null | undefined): string {
  const id = session?.id ?? '';
  const provider = session ? session.cliId ?? (session.type === 'agent' ? 'claude' : '') : '';
  const named = !!id && NAMES_ITS_CONVERSATIONS.has(provider);
  const archive = named ? terminalArchiveId(id) ?? session?.archiveId ?? null : null;
  const cwd = session?.cwd ?? '';
  useEffect(() => { if (named) watchTileConversations(); }, [named]);
  const conversation = () => (named ? tileConversation(id, archive, provider) : null);
  const nativeId = useSyncExternalStore(subscribeTileConversations, conversation, conversation);

  useEffect(() => {
    if (!named || !archive || nativeId) return;
    const run = `${id}\u0000${archive}\u0000${provider}`;
    if (asked.has(run)) return;
    asked.add(run);
    if (asked.size > KEEP) asked.delete(asked.values().next().value!);
    void window.spalestudio.agentSessionHistory?.('get', { id: archive }).then((result) => {
      const entry = result?.entry;
      if (entry?.id === archive && entry.provider === provider) seedTileConversation(id, archive, provider, entry.nativeSessionId);
    }).catch(() => { });
  }, [named, id, archive, provider, nativeId]);

  useEffect(() => {
    if (!named || !nativeId) return undefined;
    followTitle(provider, cwd, nativeId);
    const turn = () => `${tileTurnRunning(id, archive, provider)}:${tileTurnEndedAt(id, archive, provider)}`;
    let seen = turn();
    return subscribeTileConversations(() => {
      const now = turn();
      if (now === seen) return;
      seen = now;
      followTitle(provider, cwd, nativeId, true);
    });
  }, [named, id, archive, provider, cwd, nativeId]);

  const remote = useRemotePastStore((state) => state.byId[id]?.conversation);
  const title = () => (remote ? conversationTitle('claude', remote) : conversationTitle(provider, nativeId));
  return useSyncExternalStore(subscribeTileTitles, title, title);
}
