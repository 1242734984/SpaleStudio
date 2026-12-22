import type { ChatItem, ChatThreadStatus } from '../../../shared/chat-types';
import { tr } from '../../lib/i18n-runtime';

// What the commands and other tools an agent used one after another are called in a conversation: one line for all of
// them, each one's own name when the line is opened, and what the agent is doing now. Pure, so every chat face says
// the same. SPX (the phone app) has the same words in `ui/remote/ToolRuns.kt`.

export type Work = 'command' | 'read' | 'edit' | 'search' | 'other';
const ORDER: readonly Work[] = ['command', 'read', 'edit', 'search', 'other'];

const NAMES: ReadonlyArray<[Work, RegExp]> = [
  ['command', /^(?:bash|powershell|shell|exec|run|run_shell_command|execute_command)$/i],
  ['read', /^(?:read|view|cat|open|read_file|read_many_files|view_image|notebookread)$/i],
  ['edit', /^(?:edit|write|update|patch|multiedit|notebookedit|apply_patch|write_file|create_file|replace|replace_in_file|write_to_file|str_replace_editor|str_replace_based_edit_tool)$/i],
  ['search', /^(?:grep|glob|search|find|websearch|web_search|toolsearch|search_files|search_file_content|codebase_search|list_files)$/i],
];

export function workOf(item: ChatItem): Work {
  if (item.kind === 'command') return 'command';
  const name = item.title ?? '';
  return NAMES.find(([, pattern]) => pattern.test(name))?.[0] ?? 'other';
}

const settled = (item: ChatItem): boolean => item.status === 'completed' || item.status === 'failed';
/** Whether a tool of a working agent has not answered yet. */
export const stillRuns = (item: ChatItem): boolean => !settled(item);

function words(work: Work, n: number, running: boolean): string {
  if (work === 'command') return running ? (n === 1 ? tr('running 1 command') : tr('running {0} commands', n)) : n === 1 ? tr('ran 1 command') : tr('ran {0} commands', n);
  if (work === 'read') return running ? (n === 1 ? tr('reading 1 file') : tr('reading {0} files', n)) : n === 1 ? tr('read 1 file') : tr('read {0} files', n);
  if (work === 'edit') return running ? (n === 1 ? tr('editing 1 file') : tr('editing {0} files', n)) : n === 1 ? tr('edited 1 file') : tr('edited {0} files', n);
  if (work === 'search') return running ? (n === 1 ? tr('making 1 search') : tr('making {0} searches', n)) : n === 1 ? tr('made 1 search') : tr('made {0} searches', n);
  return running ? (n === 1 ? tr('using 1 tool') : tr('using {0} tools', n)) : n === 1 ? tr('used 1 tool') : tr('used {0} tools', n);
}

const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** What a run of tools did in a few words: "Ran 2 commands, read 1 file". */
export function runWords(items: readonly ChatItem[], running: boolean): string {
  const counts = new Map<Work, number>();
  for (const item of items) counts.set(workOf(item), (counts.get(workOf(item)) ?? 0) + 1);
  const said = ORDER.filter(work => counts.has(work)).map(work => words(work, counts.get(work)!, running));
  return capital(said.join(', '));
}

/** A number of tokens as Claude Code writes it: 850, 1.2k. */
export const tokenCount = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** A command without the `cd` in front of it: where it runs says nothing of what it does. */
export function plainCommand(command: string): string {
  const CD = /^\s*(?:cd|pushd|Set-Location)\s+(?:"[^"]*"|'[^']*'|[^\s;&]+)\s*(?:&&|;|\n)\s*/i;
  let text = command;
  for (let at = 0; at < 4 && CD.test(text); at++) text = text.replace(CD, '');
  return text.trim() || command.trim();
}

/** What is put in a row's `detail` by the program, and is no name the agent gave its step. */
const NOT_A_NAME = /(?:^|\s·\s)… truncated\s*$/;

/** One step in words: what the agent called it, and the command or file it is of. */
export function stepWords(item: ChatItem): { title: string; of: string } {
  if (item.kind !== 'command') return { title: item.title || 'Tool', of: item.detail ?? '' };
  const line = plainCommand(item.title ?? '');
  const said = (item.detail ?? '').replace(NOT_A_NAME, '').trim();
  if (said === 'Declined') return { title: line, of: said };
  return said && said !== line ? { title: said, of: line } : { title: line, of: '' };
}

/** The lines the edits among these tools added and took out, as far as their rows say. */
export function changedLines(items: readonly ChatItem[]): { added: number; removed: number } {
  let added = 0, removed = 0;
  for (const item of items) {
    if (item.code?.language !== 'diff') continue;
    for (const line of item.code.text.split('\n')) {
      if (/^(?:\+\+\+|---|\*\*\*|@@)(?: |$)/.test(line)) continue;
      if (line.startsWith('+')) added += 1; else if (line.startsWith('-')) removed += 1;
    }
  }
  return { added, removed };
}

/** What a working agent does at this moment, for the bar over the message box. */
export function doingNow(items: readonly ChatItem[], status: ChatThreadStatus, doing?: string): string {
  if (status === 'waiting') return tr('Waiting for your answer');
  const last = items[items.length - 1];
  if (last && (last.kind === 'tool' || last.kind === 'command') && stillRuns(last)) {
    const { title, of } = stepWords(last);
    return capital(last.kind === 'tool' && of ? `${title} ${of}` : title);
  }
  if (last?.kind === 'reasoning' && last.streaming) return tr('Thinking');
  if (last?.kind === 'assistant' && last.streaming && last.text) return tr('Writing the answer');
  return doing || tr('Working');
}
