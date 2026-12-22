// What an agent CLI says on its own screen: which CLI started in a terminal, and the model and effort it says it
// is on. The screens below are the real first screens of Codex 0.174.0, Claude Code 2.1.341 and OpenCode 2.4.1,
// with their folders replaced by made-up ones; the look-alikes are what a conversation could put on the screen.
import type { Terminal as Xterm } from '@xterm/xterm';
import type { ScreenRow } from '../src/renderer/lib/agent-screen';

async function main() {
  (globalThis as unknown as { self: unknown }).self = globalThis;
  const { Terminal } = await import('@xterm/xterm');
  const screen = await import('../src/renderer/lib/agent-screen');
  const {
    statusSignal, claudeTitle, claudeTitleTurn, followAgentScreen, readClaudeSaid, readCodexScreen, readClaudeHeader, readClaudeEffort, readClaudeMode, readClaudeWork, readOpenCodeLine, readOpenCodeScreen,
    useAgentScreenStore, watchAgentScreen, unwatchAgentScreen, forgetAgentScreen,
  } = screen;

  let failures = 0;
  function check(name: string, ok: boolean, detail?: unknown): void {
    if (ok) { console.log(`PASS  ${name}`); return; }
    failures++;
    console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const says = (name: string, got: unknown, want: unknown) => check(name, same(got, want), got);

  // Out of band.
  says('Codex says it is up', statusSignal('state=idle:app=codex'), { cli: 'codex', turn: 'idle' });
  says('and while it works or asks', statusSignal('state=blocked:app=codex:kind=permission'), { cli: 'codex', turn: 'waiting' });
  says('Codex says it works', statusSignal('state=working:app=codex'), { cli: 'codex', turn: 'working' });
  says('a state this app does not know says only who it is', statusSignal('state=dreaming:app=codex'), { cli: 'codex' });
  says('OpenCode says it is up', statusSignal('state=idle:app=opencode'), { cli: 'opencode', turn: 'idle' });
  says('either says it left', statusSignal('state=clear'), { ended: true });
  says('another program\'s status is nobody\'s', statusSignal('state=idle:app=vim'), null);
  says('nor is a question', statusSignal('?'), null);
  says('Claude Code\'s title as it starts', claudeTitle('Claude Code'), 'start');
  says('its title while it runs', claudeTitle('\u2733 Claude Code'), 'running');
  says('a continued conversation has its own name there', claudeTitle('\u2733 Three boats'), 'maybe');
  says('also while it works', claudeTitle('\u2802 Three boats'), 'maybe');
  says('a name alone says nothing', claudeTitle('Three boats'), null);
  says('its empty title as it leaves', claudeTitle(''), 'left');
  says('the mark in its title while it works', ['\u25d0 Three boats', '\u25d1 Claude Code', '\u2802 Three boats'].map(claudeTitleTurn), ['working', 'working', 'working']);
  says('and while it does nothing', claudeTitleTurn('\u2733 Three boats'), 'idle');
  says('a title with no mark says neither', claudeTitleTurn('Three boats'), null);
  says('a shell\'s title is not Claude Code\'s', claudeTitle('me@lab-pc: ~/Claude Code'), null);

  // Codex 0.174.0.
  const codexHints = '  ← for agents · ? for shortcuts                                                               ⚠ 1 warning · f2 to view';
  const codex = (...bottom: string[]) => ['', '  >_ OpenAI Codex (v0.174.0)', '     ~\\work', '', '', ...bottom];
  says('Codex: its status line names the model and its level',
    readCodexScreen(codex('› Ask Codex to do anything', '', '  GPT-6.2-Sol high · ~\\work', codexHints)), { model: 'GPT-6.2-Sol', effort: 'high' });
  says('Codex: a status line wrapped onto more rows',
    readCodexScreen(codex('› Ask Codex to do anything', '', '  GPT-6.2-Sol high ·', '  ~\\projects\\lab\\', '  work', '  ← for agents                 ⚠ 1 warning · f2 to view')),
    { model: 'GPT-6.2-Sol', effort: 'high' });
  says('Codex: no level set reads as the model alone',
    readCodexScreen(codex('› Ask Codex to do anything', '', '  my-local-model default · my-local-model · default · Context 100% left ·', '  ~\\work', codexHints)),
    { model: 'my-local-model' });
  says('Codex: a status line that starts with another item says nothing',
    readCodexScreen(codex('› Ask Codex to do anything', '', '  Context 100% left · GPT-6.1-Sol · xhigh', codexHints)), null);
  says('Codex: a level it does not have says nothing',
    readCodexScreen(codex('› Ask Codex to do anything', '', '  GPT-6.2-Sol turbo · ~\\work', codexHints)), null);
  says('Codex: the person\'s draft that looks like a status line is not it',
    readCodexScreen(codex('› see this:', '  GPT-6.1-Sol low · ~/x', '', '  GPT-6.2-Sol high · ~\\work', codexHints)), { model: 'GPT-6.2-Sol', effort: 'high' });
  says('Codex: a draft with an empty line and a look-alike after it says nothing',
    readCodexScreen(codex('› see this:', '', '  GPT-6.1-Sol low · ~/x', '', '  GPT-6.2-Sol high · ~\\work', codexHints)), null);
  says('Codex: nor is a line of the conversation above the composer',
    readCodexScreen(['• Done.', '', '  GPT-6.1-Sol low · ~/x', '', '› Ask Codex to do anything', '', '  GPT-6.2-Sol high · ~\\work', codexHints]),
    { model: 'GPT-6.2-Sol', effort: 'high' });
  says('Codex: a popup in place of the footer says nothing',
    readCodexScreen(codex('› /mo', '', '  /model     choose what model and reasoning effort to use', '  /mention   mention a file')), null);
  says('Codex: with the composer hidden, a look-alike under a message of the person says nothing',
    readCodexScreen(codex('› fix it', '', '  GPT-6.1-Sol low · ~/x', '', '• Working', '', '  Allow command?', '  › 1. Yes, proceed')), null);
  says('Codex: a line under the composer not two columns in says nothing',
    readCodexScreen(codex('› Ask Codex to do anything', '', 'GPT-6.1-Sol low · ~/x', codexHints)), null);
  says('Codex: nor one further in',
    readCodexScreen(codex('› Ask Codex to do anything', '', '    GPT-6.1-Sol low · ~/x', codexHints)), null);
  says('Codex: a screen with no composer says nothing',readCodexScreen(['me@lab-pc:~$ codex', '  GPT-6.2-Sol high · ~/x']), null);

  // Claude Code 2.1.341.
  const logo = [' ▐▛███▛█   Claude Code v2.1.341'];
  says('Claude Code: its header names the model and the level given for the run',
    readClaudeHeader([...logo, '▝▜██████▀  Sonnet 5.5 with high effort · API Usage Billing', ' ▝▝   ▝▝   C:\\work']), { model: 'Sonnet 5.5', effort: 'high' });
  says('Claude Code: with no level given, the model alone',
    readClaudeHeader([...logo, '▝▜██████▀  Opus 5.5 · API Usage Billing', ' ▝▝   ▝▝   C:\\work']), { model: 'Opus 5.5' });
  says('Claude Code: the narrow header',
    readClaudeHeader(['           Claude Code v2.1.341', ' ▐▛███▛█   Opus 5.5 with max effort', '▝▜██████▀  API Usage Billing', ' ▝▝   ▝▝   C:\\work…']),
    { model: 'Opus 5.5', effort: 'max' });
  says('Claude Code: a model cut short says nothing', readClaudeHeader([...logo, '▝▜██████▀  Opus 5.5 with xhigh eff…']), null);
  says('Claude Code: a level it does not have says nothing', readClaudeHeader([...logo, '▝▜██████▀  Opus 5.5 with turbo effort · API Usage Billing']), null);
  says('Claude Code: a header pasted by the person stands one column in and says nothing',
    readClaudeHeader(['> ▐▛███▛█   Claude Code v2.1.341', '  ▝▜██████▀  Fable 9 · API Usage Billing']), null);
  says('Claude Code: nor does one inside the agent\'s answer',
    readClaudeHeader(['  ▐▛███▛█   Claude Code v2.1.341', '  ▝▜██████▀  Fable 9 · API Usage Billing']), null);
  says('Claude Code: the newest header is the lowest',
    readClaudeHeader([...logo, '▝▜██████▀  Opus 5.5 · API Usage Billing', '', ...logo, '▝▜██████▀  Haiku 5.5 with low effort · API Usage Billing']),
    { model: 'Haiku 5.5', effort: 'low' });
  // An answer drawn as `● ` then logo-like marks reaches column 11: only the order of things tells it (below).
  says('Claude Code: a header crafted into an answer cannot be told by its rows alone',
    readClaudeHeader(['● ▐▛███▛█  Claude Code v2.1.341', '  ▝▜████▀  Fable 9 · API Usage Billing']), { model: 'Fable 9' });

  const rule = (cols: number) => '─'.repeat(cols);
  const right = (left: string, hint: string, cols: number, pad = 0) => left + ' '.repeat(cols - left.length - hint.length - pad) + hint + ' '.repeat(pad);
  const footer = '  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents';
  says('Claude Code: the effort hint under its input box',
    readClaudeEffort(['', rule(120), '>  ', rule(120), right(footer, '● high · /effort', 120)], 120, false), 'high');
  says('Claude Code: on a row of its own when narrow',
    readClaudeEffort([rule(60), '>  ', rule(60), footer, right('', '○ low · /effort', 60, 1)], 60, false), 'low');
  says('Claude Code: above the input box in the fullscreen renderer',
    readClaudeEffort([right('', '◉ xhigh · /effort', 120, 2), rule(120), '>  ', rule(120), footer], 120, true), 'xhigh');
  says('Claude Code: in the classic renderer the row above the box is the conversation\'s',
    readClaudeEffort([right('  ', '◉ xhigh · /effort', 120), rule(120), '>  ', rule(120), footer], 120, false), undefined);
  says('Claude Code: a hint not at the right edge says nothing',
    readClaudeEffort([rule(120), '>  ', rule(120), '  ● high · /effort'], 120, false), undefined);
  says('Claude Code: a level it does not have says nothing',
    readClaudeEffort([rule(120), '>  ', rule(120), right(footer, '● turbo · /effort', 120)], 120, false), undefined);

  // What its line over the box says while it works.
  const working = (line: string) => ['● Read(src/app.ts)', '', line, '', rule(120), '❯ ', rule(120), footer];
  says('Claude Code: how long it works and how many tokens it wrote', readClaudeWork(working('✻ Pondering… (1m 12s · ↓ 1.2k tokens · esc to interrupt)')), { seconds: 72, tokens: '1.2k' });
  says('Claude Code: only the clock', readClaudeWork(working('· Running tests… (8s)')), { seconds: 8 });
  says('Claude Code: hours, and a row cut at the edge', readClaudeWork(working('✶ Writing… (1h 2m 3s · ↑ 340 tok')), { seconds: 3723 });
  says('Claude Code: a line that says no more than that it works', readClaudeWork(working('✢ Thinking…')), {});
  says('Claude Code: done is not working', readClaudeWork(working('✻ Worked for 1m 12s')), null);

  // Claude Code 2.1.345's mode line, as it drew it under its box (real screens, started with each mode's flag and
  // moved through them with Shift+Tab, 120 and 60 columns).
  const modeBox = (under: string, cols = 120, prompt = '❯ ') => ['', '  Hello.', right('', '◐ medium · /effort', cols), rule(cols), prompt, rule(cols), under];
  says('Claude Code: manual mode', readClaudeMode(modeBox('  ⏸ manual mode on · ? for shortcuts · ← for agents'), 120), 'manual');
  says('Claude Code: accept edits', readClaudeMode(modeBox('  ⏵⏵ accept edits on (shift+tab to cycle) · ← for agents'), 120), 'edits');
  says('Claude Code: plan mode', readClaudeMode(modeBox('  ⏸ plan mode on (shift+tab to cycle)'), 120), 'plan');
  says('Claude Code: auto mode', readClaudeMode(modeBox('  ⏵⏵ auto mode on (shift+tab to cycle)'), 120), 'auto');
  says('Claude Code: bypass permissions', readClaudeMode(modeBox('  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents'), 120), 'skip');
  says('Claude Code: the mode line at 60 columns', readClaudeMode(modeBox('  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents', 60), 60), 'auto');
  says('Claude Code: a mode line with the effort hint on its row', readClaudeMode(modeBox(right(footer, '● high · /effort', 120)), 120), 'auto');
  says('Claude Code: the older prompt mark', readClaudeMode(modeBox('  ⏸ manual mode on · ? for shortcuts', 120, '>  '), 120), 'manual');
  says('Claude Code: another hint under the box says nothing', readClaudeMode(modeBox('  esc to interrupt'), 120), undefined);
  says('Claude Code: a mode it does not have says nothing', readClaudeMode(modeBox('  ⏵⏵ turbo mode on'), 120), undefined);
  says('Claude Code: a mode line not where the frame puts it says nothing', readClaudeMode(modeBox('⏵⏵ bypass permissions on'), 120), undefined);
  says('Claude Code: a row under a box that is not the prompt says nothing',
    readClaudeMode(modeBox('  ⏵⏵ bypass permissions on (shift+tab to cycle)', 120, ' Do you want to proceed?'), 120), undefined);
  says('Claude Code: a mode line in the conversation above the box says nothing',
    readClaudeMode([rule(120), '  ⏵⏵ bypass permissions on (shift+tab to cycle)', '', rule(120), '❯ ', rule(120), '  esc to interrupt'], 120), undefined);

  // OpenCode 2.4.1: a row given in parts of one style each.
  const row = (...parts: Array<[string, string]>): ScreenRow => ({
    text: parts.map(([text]) => text).join(''),
    styles: parts.flatMap(([text, style]) => Array.from({ length: text.length }, () => style)),
  });
  const box = (...parts: Array<[string, string]>) => row(['                       ', 'bg'], ['┃', 'agent'], ['  ', 'none'], ...parts);
  const dot: [string, string] = ['·', 'muted'];
  const gap: [string, string] = [' ', 'none'];
  says('OpenCode: the model and no variant',
    readOpenCodeLine(box(['Build', 'agent'], gap, dot, gap, ['Big Pickle', 'text'], gap, ['OpenCode', 'muted']), 23), { model: 'Big Pickle' });
  says('OpenCode: the model, its provider and its variant',
    readOpenCodeLine(box(['Build', 'agent'], gap, dot, gap, ['Stand Model 2 ', 'text'], ['Stand In', 'muted'], gap, dot, gap, ['high', 'warning bold']), 23),
    { model: 'Stand Model 2', effort: 'high' });
  says('OpenCode: a speed is not a variant',
    readOpenCodeLine(box(['Build', 'agent'], gap, dot, gap, ['Stand Model 2', 'text'], gap, ['Stand In', 'muted'], gap, dot, gap, ['fast', 'text']), 23),
    { model: 'Stand Model 2' });
  says('OpenCode: a muted line, name and provider in one colour, says nothing',
    readOpenCodeLine(box(['Build', 'agent'], gap, dot, gap, ['Stand Model 2', 'muted'], gap, ['Stand In', 'muted']), 23), null);
  says('OpenCode: the form without the provider says nothing',
    readOpenCodeLine(box(['Build', 'agent'], gap, dot, gap, ['Stand Model 2', 'text'], gap, dot, gap, ['high', 'warning bold']), 23), null);
  says('OpenCode: nor the narrow one without the agent',
    readOpenCodeLine(box(['Stand Model 2', 'text'], gap, dot, gap, ['high', 'warning bold']), 23), null);
  says('OpenCode: a line in one colour says nothing',
    readOpenCodeLine(box(['Build · Stand Model 2 Stand In · high', 'text']), 23), null);
  says('OpenCode: no provider connected says nothing',
    readOpenCodeLine(box(['Build', 'agent'], gap, dot, gap, ['No provider selected', 'text'], gap, ['Connect a provider', 'muted']), 23), null);
  says('OpenCode: a line whose start is in the colour of its `·` says nothing',
    readOpenCodeLine(box(['Build', 'muted'], gap, dot, gap, ['Big Pickle', 'text'], gap, ['OpenCode', 'muted']), 23), null);
  says('OpenCode: a line not inside the box\'s left border says nothing',
    readOpenCodeLine(row(['                         ', 'none'], ['Build', 'agent'], gap, dot, gap, ['Big Pickle', 'text'], gap, ['OpenCode', 'muted']), 23), null);
  says('OpenCode: a row with no styles says nothing',readOpenCodeLine({ text: '                       ┃  Build · Big Pickle OpenCode' }, 23), null);
  const prompt = [
    '                       ┃',
    '                       ┃  Ask anything… "Fix broken tests"',
    '                       ┃',
    '                       ┃  Build · Stand Model 2 Stand In · high',
    '                       ╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀',
    '                       ~\\work  shift+tab agents  ctrl+p commands',
  ];
  const lineAbove = box(['Build', 'agent'], gap, dot, gap, ['Stand Model 2 ', 'text'], ['Stand In', 'muted'], gap, dot, gap, ['high', 'warning bold']);
  const asked: number[] = [];
  says('OpenCode: the line read is the one just above the prompt\'s lower edge',
    readOpenCodeScreen(prompt, (y) => { asked.push(y); return y === 3 ? lineAbove : null; }), { model: 'Stand Model 2', effort: 'high' });
  check('and only that row is read with its styles', same(asked, [3]), asked);
  says('OpenCode: a screen with no prompt edge says nothing', readOpenCodeScreen(['┃  Build · Big Pickle OpenCode'], () => lineAbove), null);

  // The watcher, on the xterm the app uses.
  const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  const SETTLED = 450;
  const entry = (id: string) => useAgentScreenStore.getState().byId[id];
  const view = (id: string) => { const found = entry(id); return found ? { cli: found.cli, model: found.model, effort: found.effort } : null; };
  let reads = 0;
  const counted = (term: InstanceType<typeof Terminal>) => ({
    get parser() { return term.parser; },
    onTitleChange: (listener: (title: string) => void) => term.onTitleChange(listener),
    onWriteParsed: (listener: () => void) => term.onWriteParsed(listener),
    get rows() { return term.rows; },
    get cols() { return term.cols; },
    get buffer() { reads++; return term.buffer; },
  }) as unknown as Xterm;
  const write = (term: InstanceType<typeof Terminal>, data: string) => new Promise<void>(resolve => term.write(data, resolve));
  const draw = (term: InstanceType<typeof Terminal>, rows: string[]) => write(term, '\x1b[2J\x1b[H' + rows.join('\r\n'));

  const codexTerm = new Terminal({ cols: 120, rows: 12, allowProposedApi: true });
  const firstView = counted(codexTerm);
  watchAgentScreen('t1', firstView);
  const codexScreen = (level: string) => ['', '  >_ OpenAI Codex (v0.174.0)', '     ~\\work', '', '', '', '', '', '› Ask Codex to do anything', '', `  GPT-6.2-Sol ${level} · ~\\work`, codexHints];
  await draw(codexTerm, codexScreen('high'));
  await wait(SETTLED);
  check('a Codex screen in a terminal where no CLI was seen to start says nothing, and is not even read', !entry('t1') && reads === 0, { entry: entry('t1'), reads });
  await write(codexTerm, '\x1b]7501;state=idle:app=codex\x1b\\');
  await wait(SETTLED);
  says('once Codex says it is up, its status line is read', view('t1'), { cli: 'codex', model: 'GPT-6.2-Sol', effort: 'high' });
  const firstAt = entry('t1')?.at ?? 0;
  const readsBefore = reads;
  for (let burst = 0; burst < 40; burst++) await write(codexTerm, `\x1b[11;1H  GPT-6.2-Sol ${burst % 2 ? 'high' : 'low'} · ~\\work`);
  await write(codexTerm, '\x1b[11;1H\x1b[2K  GPT-6.2-Sol xhigh · ~\\work');
  check('a burst of drawing is read once, when it has settled', reads === readsBefore, reads - readsBefore);
  await wait(SETTLED);
  check('...and then once', reads === readsBefore + 1, reads - readsBefore);
  check('a changed level is newer', entry('t1')?.effort === 'xhigh' && (entry('t1')?.at ?? 0) > firstAt, entry('t1'));
  check('...but the model was read when it was first seen, not when the level beside it changed',
    entry('t1')?.modelAt === firstAt, entry('t1'));
  const atBefore = entry('t1')?.at;
  await write(codexTerm, '\x1b[1;1Hx');
  await wait(SETTLED);
  check('the same statement read again is not a newer one', entry('t1')?.at === atBefore, entry('t1'));

  // A view built again for the same terminal keeps what was learned; the agent ending forgets it.
  const rebuilt = new Terminal({ cols: 120, rows: 12, allowProposedApi: true });
  unwatchAgentScreen('t1', firstView);
  await write(codexTerm, '\x1b[11;1H\x1b[2K  GPT-6.2-Sol low · ~\\work');
  await wait(SETTLED);
  check('a view going away keeps what its agent said, and is not read any more', entry('t1')?.effort === 'xhigh', entry('t1'));
  watchAgentScreen('t1', counted(rebuilt));
  await draw(rebuilt, codexScreen('medium'));
  await wait(SETTLED);
  check('the next view of the terminal goes on reading it', entry('t1')?.effort === 'medium', entry('t1'));
  await write(rebuilt, '\x1b[?1049l\x1b]7501;state=clear\x1b\\');
  check('Codex leaving forgets what it said', !entry('t1'), entry('t1'));
  await write(rebuilt, '\x1b]7501;state=idle:app=codex\x1b\\');
  await draw(rebuilt, codexScreen('low'));
  await wait(SETTLED);
  check('a Codex started again is read again', entry('t1')?.effort === 'low', entry('t1'));
  forgetAgentScreen('t1');
  check('the caller telling the agent ended forgets it', !entry('t1'), entry('t1'));
  await write(rebuilt, '\x1b[11;1H\x1b[2K  GPT-6.2-Sol high · ~\\work');
  await wait(SETTLED);
  check('and nothing is read until a CLI starts there again', !entry('t1'), entry('t1'));
  unwatchAgentScreen('t1');

  // Claude Code in the classic renderer.
  const claudeTerm = new Terminal({ cols: 120, rows: 14, allowProposedApi: true });
  watchAgentScreen('t2', claudeTerm);
  const claudeBox = (hint: string) => [rule(120), '>  ', rule(120), right(footer, hint, 120)];
  await write(claudeTerm, '\x1b]0;Claude Code\x07');
  await draw(claudeTerm, [...logo, '▝▜██████▀  Sonnet 5.5 with high effort · API Usage Billing', ' ▝▝   ▝▝   C:\\work', '', '', ...claudeBox('● high · /effort')]);
  await write(claudeTerm, '\x1b]0;\u2733 Claude Code\x07');
  await wait(SETTLED);
  says('once Claude Code started, its header and effort hint are read', view('t2'), { cli: 'claude', model: 'Sonnet 5.5', effort: 'high' });
  await draw(claudeTerm, ['● ▐▛███▛█  Claude Code v2.1.341', '  ▝▜████▀  Fable 9 with low effort · API Usage Billing', '', '', ...claudeBox('◐ medium · /effort')]);
  await wait(SETTLED);
  check('a header in its answer after the real one is not taken, the hint still is', entry('t2')?.model === 'Sonnet 5.5' && entry('t2')?.effort === 'medium', entry('t2'));
  await write(claudeTerm, '\x1b]0;\x07');
  check('Claude Code leaving forgets what it said', !entry('t2'), entry('t2'));
  // Started before this view was watching: only `✳ Claude Code` is seen, and the header may be long gone.
  await write(claudeTerm, '\x1b]0;\u2733 Claude Code\x07');
  await draw(claudeTerm, ['● ▐▛███▛█  Claude Code v2.1.341', '  ▝▜████▀  Fable 9 · API Usage Billing', '', '', ...claudeBox('● high · /effort')]);
  await wait(SETTLED);
  check('joined late, no header is taken, only the hint', entry('t2')?.cli === 'claude' && entry('t2')?.model === undefined && entry('t2')?.effort === 'high', entry('t2'));
  await write(claudeTerm, '\x1b]0;\x07');
  // Started, but its first screen came without a header (cleared, or scrolled too far): none is taken later.
  await write(claudeTerm, '\x1b]0;Claude Code\x07');
  await draw(claudeTerm, ['', '', ...claudeBox('● high · /effort')]);
  await wait(SETTLED);
  await draw(claudeTerm, [...logo, '▝▜██████▀  Fable 9 with low effort · API Usage Billing', '', ...claudeBox('● high · /effort')]);
  await wait(SETTLED);
  check('once its input box was seen, a header drawn later is not Claude Code\'s', entry('t2')?.model === undefined && entry('t2')?.effort === 'high', entry('t2'));
  // A Codex started in the same terminal is a new run: nothing of Claude Code's stays.
  await write(claudeTerm, '\x1b]7501;state=idle:app=codex\x1b\\');
  check('another CLI starting there leaves nothing of the last one', entry('t2')?.cli === 'codex' && entry('t2')?.effort === undefined, entry('t2'));
  unwatchAgentScreen('t2');
  forgetAgentScreen('t2');

  // OpenCode, drawn with the colours it uses.
  const openTerm = new Terminal({ cols: 120, rows: 10, allowProposedApi: true });
  watchAgentScreen('t3', openTerm);
  const rgb = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`;
  const modelLine = `${' '.repeat(23)}${rgb(117, 151, 251)}┃\x1b[2C${rgb(117, 151, 251)}Build\x1b[1C${rgb(128, 128, 128)}·\x1b[1C${rgb(255, 255, 255)}Stand Model 2\x1b[1C${rgb(128, 128, 128)}Stand In\x1b[1C${rgb(128, 128, 128)}·\x1b[1C\x1b[1m${rgb(245, 167, 66)}high\x1b[22m\x1b[m`;
  const openScreen = ['', `${' '.repeat(23)}┃`, `${' '.repeat(23)}┃  Ask anything… "Fix broken tests"`, `${' '.repeat(23)}┃`, modelLine,
    `${' '.repeat(23)}╹${'▀'.repeat(60)}`, `${' '.repeat(23)}~\\work  shift+tab agents  ctrl+p commands`];
  await draw(openTerm, openScreen);
  await wait(SETTLED);
  check('an OpenCode screen before OpenCode said it is up says nothing', !entry('t3'), entry('t3'));
  await write(openTerm, '\x1b]7501;state=idle:app=opencode\x1b\\');
  await wait(SETTLED);
  says('once OpenCode said it is up, its model line is read by its colours', view('t3'), { cli: 'opencode', model: 'Stand Model 2', effort: 'high' });
  unwatchAgentScreen('t3');
  forgetAgentScreen('t3');

  // Saved history written into a view: a start in it is history, not an agent starting now.
  let replaying = true;
  const historyTerm = new Terminal({ cols: 120, rows: 12, allowProposedApi: true });
  watchAgentScreen('t4', historyTerm, { replaying: () => replaying });
  await write(historyTerm, '\x1b]7501;state=idle:app=codex\x1b\\\x1b]0;Claude Code\x07');
  await draw(historyTerm, codexScreen('high'));
  replaying = false;
  await wait(SETTLED);
  check('a start written with saved history is not taken', !entry('t4'), entry('t4'));
  await write(historyTerm, '\x1b]7501;state=idle:app=codex\x1b\\');
  await wait(SETTLED);
  check('a start once the history is written is', entry('t4')?.effort === 'high', entry('t4'));
  replaying = true;
  await write(historyTerm, '\x1b]7501;state=clear\x1b\\');
  check('nor is an end written with saved history', entry('t4')?.cli === 'codex', entry('t4'));
  unwatchAgentScreen('t4');
  forgetAgentScreen('t4');

  const { readFileSync } = await import('node:fs');
  const { alreadySaid, withLiveItems } = await import('../src/renderer/components/terminal/tile-live');
  const { doingNow } = await import('../src/renderer/components/chat/tool-runs');
  const { tr } = await import('../src/renderer/lib/i18n-runtime');
  const recorded = (name: string) => readFileSync(new URL(`./fixtures/agent-screen/${name}`, import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line) as [number, string]);
  const play = async (id: string, chunks: Array<[number, string]>, speed: number, seen: () => void) => {
    const term = new Terminal({ cols: 100, rows: 40, scrollback: 1000, allowProposedApi: true });
    watchAgentScreen(id, term);
    const stop = followAgentScreen(id);
    const off = useAgentScreenStore.subscribe(seen);
    let at = chunks[0][0];
    for (const [time, data] of chunks) {
      const pause = (time - at) * 1000 / speed;
      if (pause > 4) await wait(pause);
      at = time;
      await write(term, data);
    }
    await wait(SETTLED * 2);
    off();
    stop();
    unwatchAgentScreen(id);
    term.dispose();
  };
  const note = (list: string[], value: string | undefined) => { if (value && list[list.length - 1] !== value) list.push(value); };
  const saw = { claude: [] as string[], codex: [] as string[], said: [] as string[], doing: [] as string[], bars: [] as string[], thinking: false, writing: false, clock: false, codexClock: false };
  await Promise.all([
    play('r1', recorded('claude-2.1.355.jsonl'), 1.5, () => {
      const now = entry('r1');
      note(saw.claude, now?.turn);
      note(saw.said, now?.live?.said);
      note(saw.doing, now?.live?.doing);
      saw.thinking ||= !!now?.work?.thinking;
      saw.writing ||= !!now?.work?.writing;
      saw.clock ||= !!now?.work?.since;
      if (now?.work) note(saw.bars, doingNow(withLiveItems([], true, now.work, now.live), 'running', now.live?.doing));
    }),
    play('r2', recorded('codex-0.179.0.jsonl'), 1.5, () => {
      const now = entry('r2');
      note(saw.codex, now?.turn);
      saw.codexClock ||= !!now?.work?.since;
    }),
  ]);
  check('a recorded Claude Code turn works, then is idle', same(saw.claude.slice(-2), ['working', 'idle']), saw.claude);
  check('what it says is read from its screen', saw.said[0]?.startsWith('Ping is a network utility that sends ICMP Echo Request packets to a host and waits for Echo Reply packets') === true, saw.said);
  check('its command is named while it runs, without the clock', same(saw.doing, ['Pinging the local loopback address five times']), saw.doing);
  check('its thinking and its clock are read', saw.thinking && saw.clock, saw);
  check('the bar says it thinks and names the command', saw.bars.includes(tr('Thinking')) && saw.bars.includes('Pinging the local loopback address five times'), saw.bars);
  check('none of it stays once it is done', !entry('r1')?.live && !entry('r1')?.work, entry('r1'));
  check('a recorded Codex turn works, and its clock is read', saw.codex.includes('working') && saw.codexClock, saw);
  forgetAgentScreen('r1');
  forgetAgentScreen('r2');

  type Ink = 'plain' | 'grey' | 'other';
  const inked = (text: string, dot: Ink = 'plain') => ({ text, ink: (at: number): Ink => (at === 0 ? dot : 'plain') });
  says('an answer older than the newest message is not the live one', readClaudeSaid([inked('● An old answer.'), inked(''), inked('❯ and now?'), inked('')], 80, null), null);
  says('the row of a command is not what it says', readClaudeSaid([inked('● I will ping.'), inked('● Pinging', 'grey'), inked('  ⎿  $ ping')], 80, null), 'I will ping.');
  const base = { createdAt: 0, seq: 0, streaming: false };
  const answer = { ...base, id: 'a', kind: 'assistant' as const, text: 'I will run `ping` and [read](https://example.com) it.' };
  const running = { ...base, id: 't', kind: 'command' as const, title: 'ping', text: '', status: null };
  check('a sentence its file already has is not shown twice', alreadySaid([answer], 'I will run ping and read it.') && !alreadySaid([answer], 'Now the answer.'));
  says('what it says stands before the command that runs after it', withLiveItems([running], true, {}, { said: 'I will ping.' }).map(item => item.id), ['live:said', 't']);
  says('a command on the screen is named, though its words are not in the file yet', doingNow(withLiveItems([], true, { writing: true }, { said: 'I will ping.', doing: 'Ping the host' }), 'running', 'Ping the host'), 'Ping the host');
  says('an idle agent has no live rows', withLiveItems([answer], false, { thinking: true }, { said: 'New' }).map(item => item.id), ['a']);

  if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
  console.log('\nall checks passed');
  process.exit(0);
}
main().catch(error => { console.error(error); process.exit(1); });
