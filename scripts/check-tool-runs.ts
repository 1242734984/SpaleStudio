import assert from 'node:assert/strict';
import type { ChatItem } from '../src/shared/chat-types';
import { changedLines, doingNow, plainCommand, runWords, stepWords, tokenCount, workOf } from '../src/renderer/components/chat/tool-runs';

// What the tools an agent used one after another are called in every chat face.

let checks = 0;
const check = (name: string, got: unknown, wanted: unknown) => { assert.deepEqual(got, wanted, name); checks++; console.log('PASS', name); };
const item = (kind: ChatItem['kind'], title: string, more: Partial<ChatItem> = {}): ChatItem => ({ id: title, kind, title, text: '', status: 'completed', streaming: false, createdAt: 0, seq: 0, ...more });

check('each tool has its kind, whichever agent calls it', ['Bash', 'Read', 'read_file', 'apply_patch', 'Write', 'Grep', 'WebSearch', 'mcp__maps__route', 'Task'].map((name) => workOf(item('tool', name))),
  ['command', 'read', 'read', 'edit', 'edit', 'search', 'search', 'other', 'other']);
const some = [item('command', 'npm test'), item('tool', 'Read'), item('command', 'git status'), item('tool', 'Grep')];
check('a run says how much of each it did, commands first', runWords(some, false), 'Ran 2 commands, read 1 file, made 1 search');
check('and while one still runs, what it does', runWords(some, true), 'Running 2 commands, reading 1 file, making 1 search');
check('several of one kind are counted', runWords([item('tool', 'Edit'), item('tool', 'Write'), item('tool', 'Skill'), item('tool', 'Glob'), item('tool', 'Grep')], false), 'Edited 2 files, made 2 searches, used 1 tool');

check('where a command runs is left out of it', ['cd /c/work && npm test', 'cd "C:\\my work"; cd sub && git status', 'Set-Location C:\\x; dir', 'cd work', 'echo cd x && ls'].map(plainCommand),
  ['npm test', 'git status', 'dir', 'cd work', 'echo cd x && ls']);
check('a command goes by what the agent called it, with the command after it', stepWords(item('command', 'cd work && npm test', { detail: 'Run the tests' })), { title: 'Run the tests', of: 'npm test' });
check('without a name it is the command', stepWords(item('command', 'cd work && npm test')), { title: 'npm test', of: '' });
check('what the program notes of a command is not its name', [stepWords(item('command', 'npm test', { detail: '… truncated' })), stepWords(item('command', 'npm test', { detail: 'Run the tests · … truncated' })), stepWords(item('command', 'rm x', { detail: 'Declined' }))],
  [{ title: 'npm test', of: '' }, { title: 'Run the tests', of: 'npm test' }, { title: 'rm x', of: 'Declined' }]);

const diff = (text: string) => item('tool', 'Edit', { code: { language: 'diff', text } });
check('the lines of all edits are added up, without the heads of a diff', changedLines([diff('--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n+more\n same'), diff('+one'), item('tool', 'Read', { code: { language: 'typescript', text: '+x' } })]), { added: 3, removed: 1 });

check('the bar says the step that runs now', doingNow([item('user', ''), item('command', 'cd a && npm test', { status: 'inProgress', detail: 'run the tests' })], 'running'), 'Run the tests');
check('a file tool with its file', doingNow([item('tool', 'Read', { status: null, detail: 'src/app.ts' })], 'running'), 'Read src/app.ts');
check('between steps that it works, and what it writes or waits for', [doingNow(some, 'running'), doingNow([item('reasoning', '', { streaming: true })], 'running'), doingNow([item('assistant', '', { streaming: true, text: 'Hel' })], 'running'), doingNow(some, 'waiting')],
  ['Working', 'Thinking', 'Writing the answer', 'Waiting for your answer']);
check('tokens as Claude Code counts them', [850, 1234, 23_456].map(tokenCount), ['850', '1.2k', '23.5k']);
console.log(`${checks} checks passed`);
