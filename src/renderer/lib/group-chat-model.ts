import { injectedOnly } from '../components/terminal/tile-chat-items';

export interface RoomMember { id: string; name: string; cli: string }

export const EVERYONE_TAGS = ['everyone', 'all', 'svi'] as const;

const WORD = /[\p{L}\p{N}_]/u;
const isWord = (char: string | undefined): boolean => !!char && WORD.test(char);
const fold = (value: string): string => value.toLocaleLowerCase();
const JOINS = new Set(['@', '/', String.fromCharCode(92), '.', '-']);
function standsAlone(lower: string, from: number, to: number): boolean {
  const before = lower[from - 1], after = lower[to];
  if (isWord(before) || isWord(after)) return false;
  if (before !== undefined && JOINS.has(before)) return false;
  return !(after !== undefined && JOINS.has(after) && isWord(lower[to + 1]));
}

export function roomMembers(sessions: readonly { id: string; name?: string; cliId?: string }[], cliName: (cli: string) => string = (cli) => cli): RoomMember[] {
  const taken = new Set<string>();
  return sessions.map((session) => {
    const cli = session.cliId ?? '';
    const base = (session.name ?? '').replace(/\s+/g, ' ').trim() || cliName(cli) || 'Agent';
    let name = base;
    for (let n = 2; taken.has(fold(name)); n++) name = `${base} ${n}`;
    taken.add(fold(name));
    return { id: session.id, name, cli };
  });
}

function callNames(member: RoomMember, members: readonly RoomMember[]): string[] {
  const full = fold(member.name);
  const names = [full];
  if (full.includes(' ')) names.push(full.replace(/ /g, '-'), full.replace(/ /g, ''));
  const first = full.split(' ')[0];
  const firstIsItsOwn = first.length >= 3 && first !== full && !members.some((other) => other !== member && fold(other.name).split(' ')[0] === first);
  if (firstIsItsOwn) names.push(first);
  return [...new Set(names)].sort((a, b) => b.length - a.length);
}

export interface Addressing {
  ids: string[];
  how: 'everyone' | 'tagged' | 'named' | 'unnamed';
}

export function addressees(text: string, members: readonly RoomMember[]): Addressing {
  const all = members.map((member) => member.id);
  const lower = fold(text);
  const tagged = new Set<string>();
  let everyone = false;
  for (let at = lower.indexOf('@'); at >= 0; at = lower.indexOf('@', at + 1)) {
    if (isWord(lower[at - 1])) continue;
    const rest = lower.slice(at + 1);
    if (EVERYONE_TAGS.some((tag) => rest.startsWith(tag) && !isWord(rest[tag.length]))) { everyone = true; continue; }
    let best: { id: string; length: number } | null = null;
    for (const member of members) {
      for (const name of callNames(member, members)) {
        if (rest.startsWith(name) && !isWord(rest[name.length]) && (!best || name.length > best.length)) best = { id: member.id, length: name.length };
      }
    }
    if (best) tagged.add(best.id);
  }
  if (!everyone && /^\s*(everyone|svi)\s*[,:!]/iu.test(text)) everyone = true;
  if (everyone) return { ids: all, how: 'everyone' };
  if (tagged.size) return { ids: all.filter((id) => tagged.has(id)), how: 'tagged' };

  const candidates = members.flatMap((member) => callNames(member, members).map((name) => ({ id: member.id, name })))
    .sort((a, b) => b.name.length - a.name.length);
  const called = new Set<string>();
  let at = lower.length - lower.trimStart().length;
  for (;;) {
    const hit = candidates.find(({ name }) => lower.startsWith(name, at) && standsAlone(lower, at, at + name.length));
    if (!hit) break;
    const joiner = /^\s*(?:[,:&]|and\b|i\b)\s*/u.exec(lower.slice(at + hit.name.length));
    if (!joiner && !called.size) break;
    called.add(hit.id);
    if (!joiner) break;
    at += hit.name.length + joiner[0].length;
  }
  if (called.size) return { ids: all.filter((id) => called.has(id)), how: 'named' };

  const named = new Set<string>();
  const claimed: Array<[number, number]> = [];
  for (const { id, name } of candidates) {
    for (let at = lower.indexOf(name); at >= 0; at = lower.indexOf(name, at + 1)) {
      const end = at + name.length;
      if (!standsAlone(lower, at, end)) continue;
      if (claimed.some(([from, to]) => at < to && end > from)) continue;
      claimed.push([at, end]);
      named.add(id);
    }
  }
  if (named.size) return { ids: all.filter((id) => named.has(id)), how: 'named' };
  return { ids: all, how: 'unnamed' };
}


export interface MentionSpot { from: number; query: string }

export function mentionAt(text: string, caret: number): MentionSpot | null {
  let from = caret;
  while (from > 0 && /[\p{L}\p{N}_-]/u.test(text[from - 1])) from--;
  if (text[from - 1] !== '@') return null;
  if (isWord(text[from - 2])) return null;
  return { from: from - 1, query: text.slice(from, caret) };
}

export interface MentionChoice { key: string; label: string; cli?: string; everyone?: boolean }

export function mentionChoices(query: string, members: readonly RoomMember[]): MentionChoice[] {
  const wanted = fold(query);
  const starts = (value: string) => fold(value).startsWith(wanted);
  const within = (value: string) => fold(value).includes(wanted) || fold(value).replace(/ /g, '-').includes(wanted);
  const out: MentionChoice[] = [];
  if (members.length > 1 && (!wanted || EVERYONE_TAGS.some(starts))) out.push({ key: '@everyone', label: 'everyone', everyone: true });
  const first = members.filter((member) => starts(member.name));
  const then = members.filter((member) => !first.includes(member) && within(member.name));
  for (const member of [...first, ...then]) out.push({ key: member.id, label: member.name, cli: member.cli });
  return out;
}

export function completeMention(text: string, spot: MentionSpot, caret: number, label: string): { text: string; caret: number } {
  const tag = `@${label} `;
  const after = text.slice(caret).replace(/^ /, '');
  return { text: text.slice(0, spot.from) + tag + after, caret: spot.from + tag.length };
}


export type AgentState =
  | 'queued'
  | 'working'
  | 'done'
  | 'failed'
  | 'elsewhere';

export interface YouEntry { id: string; kind: 'you'; at: number; text: string; toIds: string[]; toNames: string[]; everyone: boolean }
export interface AgentEntry { id: string; kind: 'agent'; at: number; memberId: string; name: string; cli: string; ref: string; text: string; state: AgentState; error?: string; command?: boolean }
export type RoomEntry = YouEntry | AgentEntry;

export interface RoomThread { id: string; scope: string; title: string; createdAt: number; updatedAt: number; entries: RoomEntry[] }

const oneLine = (value: string, limit: number): string => {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat;
};

export function threadTitle(text: string): string {
  const said = text.replace(/(^|\s)@[\p{L}\p{N}_-]+/gu, ' ');
  return oneLine(said, 64) || oneLine(text, 64) || 'Group chat';
}

const CATCH_UP_LINES = 8;
const CATCH_UP_LINE = 420;

export function catchUp(entries: readonly RoomEntry[], name: string): string[] {
  let heard = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.kind === 'you' && entry.toNames.includes(name)) { heard = i; break; }
  }
  const lines: string[] = [];
  for (const entry of entries.slice(heard + 1)) {
    if (entry.kind === 'you') lines.push(`The user, to ${entry.everyone ? 'everyone' : entry.toNames.join(', ')}: ${oneLine(entry.text, CATCH_UP_LINE)}`);
    else if (entry.name !== name && entry.text.trim()) lines.push(`${entry.name}: ${oneLine(entry.text, CATCH_UP_LINE)}`);
  }
  return lines.slice(-CATCH_UP_LINES);
}

export interface Delivery {
  me: RoomMember;
  members: readonly RoomMember[];
  toIds: readonly string[];
  everyone: boolean;
  text: string;
  ref: string;
  since: readonly string[];
  cliName?: (cli: string) => string;
}

export function deliveryText({ me, members, toIds, everyone, text, ref, since, cliName = (cli) => cli }: Delivery): string {
  const others = members.filter((member) => member.id !== me.id).map((member) => (member.cli ? `${member.name} (${cliName(member.cli)})` : member.name));
  const alsoTo = members.filter((member) => member.id !== me.id && toIds.includes(member.id)).map((member) => member.name);
  const to = everyone && others.length ? 'everyone' : alsoTo.length ? `you and ${alsoTo.join(', ')}` : 'you';
  const head = `[Group chat. Your name here is ${me.name}.${others.length ? ` Also in the room: ${others.join(', ')}.` : ''} This message is for ${to}. Ref ${ref}]`;
  const heard = since.length ? `\nSaid in the room since you last heard from it:\n${since.map((line) => `- ${line}`).join('\n')}\n` : '';
  return `${head}${heard}\n${text.trim()}`;
}

export function deliveryRef(random: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(random() * 31)];
  return `g-${out}`;
}

export interface HeardMessage { role: string; text: string }

const askedAt = (history: readonly HeardMessage[], ref: string): number => {
  for (let i = history.length - 1; i >= 0; i--) if (history[i].role === 'user' && history[i].text.includes(ref)) return i;
  return -1;
};

export function sinceAsked<T extends HeardMessage>(history: readonly T[], ref: string): T[] {
  const at = askedAt(history, ref);
  return at < 0 ? [] : history.slice(at + 1).filter((message) => message.role !== 'user');
}

export function answerTo(history: readonly HeardMessage[], ref: string): { heard: boolean; text: string } {
  const at = askedAt(history, ref);
  if (at < 0) return { heard: false, text: '' };
  const said: string[] = [];
  for (const message of history.slice(at + 1)) {
    if (message.role === 'user') {
      if (!message.text.trim() || injectedOnly(message.text)) continue;
      if (/^\[Answer from [^\]\n]{1,60}\]/.test(message.text.trimStart())) continue;
      break;
    }
    if (message.role === 'assistant' && message.text.trim()) said.push(message.text.trim());
  }
  return { heard: true, text: said.join('\n\n') };
}

export function settled(thread: RoomThread): RoomThread {
  if (!thread.entries.some((entry) => entry.kind === 'agent' && (entry.state === 'queued' || entry.state === 'working'))) return thread;
  return {
    ...thread,
    entries: thread.entries.map((entry) => {
      if (entry.kind !== 'agent') return entry;
      if (entry.state === 'queued') return { ...entry, state: 'failed', error: 'The app was closed before this message reached its agent.' };
      if (entry.state === 'working') return { ...entry, state: entry.text.trim() ? 'done' : 'elsewhere' };
      return entry;
    }),
  };
}

export const threadBusy = (thread: RoomThread | null | undefined): boolean =>
  !!thread?.entries.some((entry) => entry.kind === 'agent' && (entry.state === 'queued' || entry.state === 'working'));
