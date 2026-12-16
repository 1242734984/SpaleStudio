const CLAUDE_BASH = `
╭──────────────────────────────────────────────────────╮
│ Bash command                                         │
│                                                      │
│ npm install express                                  │
│ Install the express package                          │
│                                                      │
│ Do you want to proceed?                              │
│ ❯ 1. Yes                                             │
│   2. Yes, and don't ask again for npm install commands│
│   3. No, and tell Claude what to do differently (esc) │
│                                                      │
╰──────────────────────────────────────────────────────╯
`;

const CLAUDE_EDIT = `
╭─────────────────────────────────────────────╮
│ Edit file                                   │
│ src/main/main.ts                            │
│                                             │
│ Do you want to make this edit to main.ts?   │
│ ❯ 1. Yes                                    │
│   2. No, and tell Claude what to do differently (esc) │
╰─────────────────────────────────────────────╯
`;

const CLAUDE_MODEL_MENU = `
╭─────────────────────────────────────────────╮
│ Select model                                │
│ ❯ 1. Default (recommended)                  │
│   2. Opus                                   │
│   3. Sonnet                                 │
╰─────────────────────────────────────────────╯
`;

const REVERSED_ORDER = `
Allow this command?
  1. No, cancel
  2. Yes, run it
`;

const CHOICE_THAT_SOUNDS_AFFIRMATIVE = `
Some setup is incomplete.
❯ 1. Continue anyway
  2. Open settings
`;

const PERMISSION_WITH_EDIT_FIRST = `
Allow this command?
  1. Edit the command first
  2. Yes, run it
  3. No, cancel
`;

const AIDER_YN = `
Applied edit to main.py
Add src/util.py to the chat? (Y)es/(N)o [Yes]:
`;

const GEMINI_YN = `
Apply this change? [y/N]
`;

const OLD_THEN_NEW = `
Do you want to proceed?
  1. Yes
  2. No, and tell Claude what to do differently
● Ran npm install
● Now editing the config

Do you want to make this edit to vite.config.ts?
❯ 1. Yes
  2. Yes, and don't ask again for edits in this folder
  3. No, and tell Claude what to do differently
`;

const NO_PROMPT = `
● Read 4 files, ran 2 shell commands
  The build passes. Next I will wire the store.
`;


const POWERSHELL_APPROVAL_GLUED =
  'PowerShellcommandnpmrun-scheck:typesRunthetypecheckDoyouwanttoproceed?'
  + "❯1.Yes2.Yes,anddon'taskagainforpowershellcommandsinD:\\SpaleStudio"
  + '3.No,andtellClaudewhattododifferently(esc)';

const BYPASS_CONSENT =
  'WARNING: Claude Code running in Bypass Permissions mode\r\n\r\n'
  + 'By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.\r\n\r\n'
  + '❯ No, exit\r\n  Yes, I accept\r\n\r\nEnter to confirm · Esc to cancel\r\n';

const BYPASS_CONSENT_COLLAPSED =
  'uacceptallresponsibilityforactionstakenwhilerunninginBypassPermissionsmode.'
  + 'https://code.claude.com/docs/en/security❯No,exitYes,IacceptEntertoconfirm·Esctocancel';

const FOLDER_TRUST =
  'Quick safety check: Is this a project you created or one you trust?\r\n\r\n'
  + '❯ No, exit\r\n  Yes, I trust this folder\r\n\r\nEnter to confirm · Esc to cancel\r\n';

const MCP_SELECTOR =
  'New MCP server found in this project: spale-memory\r\n\r\n'
  + '  Use this MCP server\r\n❯ Continue without using this MCP server\r\n\r\n'
  + 'Enter to confirm · Esc to cancel\r\n';
const MCP_SELECTOR_COLLAPSED =
  'NewMCPserverfoundinthisproject:spale-memoryUsethisMCPserver'
  + '❯ContinuewithoutusingthisMCPserverEntertoconfirm·Esctocancel';

async function main() {
const { parseAgentPrompt, pickAutoAcceptOption, isNegativeOption, permissionMenuMarker, promptForTail, claudeQuestion, FOLDER_TRUST_QUESTION } =
  await import('../src/shared/agent-prompt');
const { permissionPatternFor } = await import('../src/shared/agent-clis');
const { readFileSync } = await import('node:fs');
const { join } = await import('node:path');

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) { console.log(`PASS  ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
}

{
  const p = parseAgentPrompt(CLAUDE_BASH);
  check('a bash permission is read as a permission', p?.kind === 'permission', p?.kind);
  check('...with its question', p?.question === 'Do you want to proceed?', p?.question);
  check('...and what it is about', !!p?.detail?.includes('npm install express'), p?.detail);
  check('...and all three options', p?.options.length === 3, p?.options);
  check('...worded as the CLI worded them',
    p?.options[1].label.startsWith("Yes, and don't ask again"), p?.options[1].label);

  const pick = pickAutoAcceptOption(p);
  check('auto-accept prefers "and don\'t ask again"', pick?.index === 2, pick);
  check('...and types exactly that', pick?.keys === '2\r', pick?.keys);
}

{
  const p = parseAgentPrompt(CLAUDE_EDIT);
  check('an edit permission is a permission', p?.kind === 'permission');
  check('...with two options', p?.options.length === 2, p?.options);
  const pick = pickAutoAcceptOption(p);
  check('auto-accept takes the plain Yes', pick?.index === 1 && pick?.keys === '1\r', pick);
}

{
  const p = parseAgentPrompt(CLAUDE_MODEL_MENU);
  check('a model picker is a choice, not a permission', p?.kind === 'choice', p?.kind);
  check('auto-accept refuses to answer a menu', pickAutoAcceptOption(p) === null, pickAutoAcceptOption(p));
  check('...but it is still readable, so it can be offered', p?.options.length === 3, p?.options);
}

{
  const p = parseAgentPrompt(REVERSED_ORDER);
  const pick = pickAutoAcceptOption(p);
  check('with the refusal listed first, auto-accept still says yes',
    pick?.label === 'Yes, run it' && pick?.keys === '2\r', pick);
  check('...and knows which option is the refusal',
    !!p && isNegativeOption(p.options[0]) && !isNegativeOption(p.options[1]));
}

{
  const p = parseAgentPrompt(CHOICE_THAT_SOUNDS_AFFIRMATIVE);
  check('a setup menu is still a menu, however its options read', p?.kind === 'choice', p?.kind);
  check('...so auto-accept does not "continue anyway" on its own',
    pickAutoAcceptOption(p) === null, pickAutoAcceptOption(p));
}

{
  const p = parseAgentPrompt(PERMISSION_WITH_EDIT_FIRST);
  const pick = pickAutoAcceptOption(p);
  check('auto-accept takes the YES, not merely the first non-refusal',
    pick?.label === 'Yes, run it', pick);
}

{
  const p = parseAgentPrompt(AIDER_YN);
  check('a (Y)es/(N)o line is a permission', p?.kind === 'permission', p?.kind);
  check('...offering two answers', p?.options.length === 2, p?.options);
  check('...answered with y', pickAutoAcceptOption(p)?.keys === 'y\r', pickAutoAcceptOption(p));

  const g = parseAgentPrompt(GEMINI_YN);
  check('a [y/N] line is read the same way', g?.kind === 'permission' && g.options.length === 2, g);
}

{
  const p = parseAgentPrompt(OLD_THEN_NEW);
  check('an answered prompt higher in the scrollback is ignored',
    p?.question === 'Do you want to make this edit to vite.config.ts?', p?.question);
  check('...and the live one is the one answered',
    pickAutoAcceptOption(p)?.label.startsWith("Yes, and don't ask again"), pickAutoAcceptOption(p));
}

{
  const p = parseAgentPrompt(POWERSHELL_APPROVAL_GLUED);
  check('a glued PowerShell approval is still a permission', p?.kind === 'permission', p?.kind);
  check('...its question respaced from the shared wording table',
    p?.question === 'Do you want to proceed?', p?.question);
  check('...all three options answering by number',
    p?.options.map((o) => o.keys).join(' ') === '1\r 2\r 3\r', p?.options);
  check('...with labels a notification can show, not glued bytes',
    p?.options[1].label === "Yes, and don't ask again"
    && p.options[2].label === 'No, and tell Claude what to do differently', p?.options);
  const pick = pickAutoAcceptOption(p);
  check('auto-accept works through the eaten spacing', pick?.keys === '2\r', pick);
  check('...and the refusal is still known', !!p && isNegativeOption(p.options[2]));
}

{
  const p = parseAgentPrompt(BYPASS_CONSENT);
  check('the bypass consent dialog is read, not skipped', p?.kind === 'permission', p?.kind);
  check("...with the dialog's own sentence as the question",
    !!p?.question.includes('Bypass Permissions mode'), p?.question);
  check('...both options in their drawn order',
    p?.options[0].label === 'No, exit' && p.options[1].label === 'Yes, I accept', p?.options);
  check('...explicitly reselects refusal; Down then Enter accepts',
    p?.options[0].keys === '\x1b[B\x1b[A\r' && p.options[1].keys === '\x1b[B\r', p?.options);
  check('auto-accept never signs a consent', pickAutoAcceptOption(p) === null, pickAutoAcceptOption(p));
  check('...though the refusal is styled as one', !!p && isNegativeOption(p.options[0]));
}

{
  const p = parseAgentPrompt(BYPASS_CONSENT_COLLAPSED);
  check('the consent survives a rendererless draw', p?.kind === 'permission', p?.kind);
  check('...same two options, respaced for display',
    p?.options[0].label === 'No, exit' && p.options[1].label === 'Yes, I accept', p?.options);
  check('...same caret keys as the spaced draw',
    p?.options[0].keys === '\x1b[B\x1b[A\r' && p.options[1].keys === '\x1b[B\r', p?.options);
  check('...and a readable question, never the glued bytes',
    !!p?.question.includes(' ') && !p.question.includes('uaccept'), p?.question);
  check('auto-accept refuses the collapsed consent too', pickAutoAcceptOption(p) === null);
}

{
  const p = parseAgentPrompt(FOLDER_TRUST);
  check('the folder-trust dialog is a permission with its question',
    p?.kind === 'permission' && p.question.endsWith('one you trust?'), p?.question);
  check("trusting a folder is yours to say, never auto-accept's",
    pickAutoAcceptOption(p) === null, pickAutoAcceptOption(p));
}

{
  const p = parseAgentPrompt(MCP_SELECTOR);
  check('an unknown Enter-to-confirm selector still reads from its lines',
    p?.options.length === 2 && p.options[1].label === 'Continue without using this MCP server', p?.options);
  check('...as a choice: nothing about it is a yes', p?.kind === 'choice', p?.kind);
  check('...whose caret sits on the second option, so Up reaches the first',
    p?.options[0].keys === '\x1b[A\r' && p.options[1].keys === '\x1b[A\x1b[B\r', p?.options);
}

{
  check('a selector wearing unknown wordings, glued, stays unreadable',
    parseAgentPrompt(MCP_SELECTOR_COLLAPSED) === null, parseAgentPrompt(MCP_SELECTOR_COLLAPSED));
  check('...but the permission pattern still sees it, which is what stamps the marker',
    permissionPatternFor('claude').test(MCP_SELECTOR_COLLAPSED)
    && permissionPatternFor(undefined).test(MCP_SELECTOR_COLLAPSED));

  const marker = permissionMenuMarker('Claude');
  check('the marker is a permission naming its CLI',
    marker.kind === 'permission' && marker.question === 'Claude is waiting on a permission menu', marker);
  check('...with no options: nothing here may guess a keystroke', marker.options.length === 0, marker.options);
  check('...so auto-accept has nothing to take', pickAutoAcceptOption(marker) === null);
  check('a CLI the roster cannot name still gets an honest sentence',
    permissionMenuMarker(undefined).question === 'The agent is waiting on a permission menu',
    permissionMenuMarker(undefined).question);

  check('a menu the parser CAN read comes back parsed, not as a marker',
    promptForTail(CLAUDE_BASH, 'claude')?.options.length === 3,
    promptForTail(CLAUDE_BASH, 'claude'));
  for (const [name, tail] of [
    ['the PowerShell approval', POWERSHELL_APPROVAL_GLUED],
    ['the bypass consent', BYPASS_CONSENT],
    ['the consent drawn with no renderer', BYPASS_CONSENT_COLLAPSED],
    ['the folder-trust dialog', FOLDER_TRUST],
  ] as const) {
    const got = promptForTail(tail, 'claude');
    check(`${name} is never nothing: a menu on screen is a prompt`,
      got !== null && got.kind === 'permission', got);
  }
  check('a tail that matches the permission wording but parses to nothing is the marker',
    promptForTail('Do you want to proceed', 'claude')?.question === 'Claude is waiting on a permission menu',
    promptForTail('Do you want to proceed', 'claude'));
  check('...and its options stay empty, so nothing guesses a keystroke',
    promptForTail('Do you want to proceed', 'claude')?.options.length === 0);
  check('ordinary output is still no prompt at all',
    promptForTail(NO_PROMPT, 'claude') === null, promptForTail(NO_PROMPT, 'claude'));
  check('a CLI the roster cannot name is still answered honestly',
    promptForTail('Do you want to proceed', undefined)?.question
      === 'The agent is waiting on a permission menu');

  const monitor = readFileSync(join(__dirname, '..', 'src', 'renderer', 'hooks', 'useAgentMonitor.ts'), 'utf8');
  check('the monitor asks promptForTail and nothing else',
    /const screen = permissionScreen\(id\) \?\? accumulated;/.test(monitor)
    && /const prompt = permits \? promptForTail\(screen, cliOf\(id\)\) : claudeQuestion\(screen\);/.test(monitor)
    && !monitor.includes('parseAgentPrompt('));
  check('...and exactly one notification carries the prompt',
    monitor.split('extra: { prompt').length === 2);
}

{
  check('a glued digit list without a known menu wording is not a menu',
    parseAgentPrompt('1.Foo2.Bar') === null, parseAgentPrompt('1.Foo2.Bar'));
  check('version numbers never become options',
    parseAgentPrompt('Installed v2.1.251, then 1.2beta and 3.4followed') === null);
}

{
  const gemini = promptForTail('Allow execution of: npm test?\n● 1. Allow once\n  2. Allow always\n  3. Deny', 'gemini');
  check('Gemini radio marker and all three choices are readable', gemini?.options.length === 3, gemini);
  check('Gemini numeric shortcuts submit without a trailing Enter', gemini?.options.map((o) => o.keys).join(',') === '1,2,3');
  check('Gemini yes/no still uses explicit y and n', promptForTail(GEMINI_YN, 'gemini')?.options[1].keys === 'n\r');
  const codex = promptForTail('Would you like to run this command?\n› 1. Yes, proceed (y)\n  2. Yes, and approve this session\n  3. No, and tell Codex what to do differently (esc)', 'codex');
  check('Codex exposes every numbered choice', codex?.options.length === 3, codex);
  check('Codex arrows select the exact row before confirming', codex?.options[2].keys === '\x1b[B\x1b[B\r');
  check('No parser fixture offers a bare Enter', [gemini, codex, parseAgentPrompt(BYPASS_CONSENT), parseAgentPrompt(MCP_SELECTOR)]
    .every((p) => !!p && p.options.every((o) => o.keys !== '\r')));
}


{
  for (const text of [
    'Approved the patch. All checks passed.',
    'The UI will only show active review when it is paired with an available running reviewer.',
    'Use Approve in the settings. No operation is waiting.',
  ]) {
    check('Codex report is not an approval request: ' + text, promptForTail(text, 'codex') === null);
    check('Codex report does not trigger permission monitoring', !permissionPatternFor('codex').test(text));
  }
  const wrapped = `Would you like to run the following command?

  $ npm run check:types

› 1. Yes, proceed (y)
  2. Yes, and don't ask again for commands
     that start with npm run check:types (p)
  3. No, and tell Codex what to do
     differently (esc)

Press enter to confirm or esc to cancel`;
  const p = promptForTail(wrapped, 'codex');
  check('Codex actual approval question triggers monitoring', permissionPatternFor('codex').test(wrapped));
  check('wrapped Codex options stay one complete three-row menu', p?.kind === 'permission' && p.options.length === 3, p);
  check('wrapped Codex option keeps its full label', p?.options[1].label.endsWith('that start with npm run check:types (p)'));
  check('wrapped Codex refusal uses its actual position', p?.options[2].keys === '\x1b[B\x1b[B\r');
  check('Codex retains the specific command in the request identity', p?.detail?.includes('npm run check:types'));
  const moved = promptForTail(wrapped.replace('› 1.', '  1.').replace('  2.', '› 2.'), 'codex');
  check('Codex changed selection recomputes exact refusal keys', moved?.options[2].keys === '\x1b[B\r');
  const ambiguous = promptForTail(wrapped.replace('  2.', '› 2.'), 'codex');
  check('ambiguous Codex carets cannot fall back to guessed option keys', ambiguous?.options.length === 0);
  const incomplete = promptForTail(wrapped.replace('› 1. Yes, proceed (y)\n', ''), 'codex');
  check('missing Codex option cannot fall back to a shorter menu', incomplete?.options.length === 0);
  const partial = promptForTail('› previous prompt\nWould you like to run the following command?', 'codex');
  check('partial real Codex menu remains a blocking marker without guessed choices', partial?.kind === 'permission' && partial.options.length === 0);
  check('old menu above the next Codex input is retired', promptForTail(wrapped + '\n› Implement the next feature', 'codex') === null);
  check('old menu above an empty Codex input is retired', promptForTail(wrapped + '\n› ', 'codex') === null);
}

{
  check('ordinary output is not a prompt', parseAgentPrompt(NO_PROMPT) === null, parseAgentPrompt(NO_PROMPT));
  check('empty text is not a prompt', parseAgentPrompt('') === null);
  check('one lone option is not a menu', parseAgentPrompt('1. Yes') === null);
  check('nothing to pick from nothing', pickAutoAcceptOption(null) === null);
}

{
  const wrapped = [
    'Accessing workspace:', 'C:\\Users\\alex', '',
    'Quick safety check: Is this a project you created or one you trust? (Like your own code, a',
    'well-known open source project, or work from your team). If not, take a',
    "moment to review what's in this folder first.", '',
    "Claude Code'll be able to read, edit, and execute files here.", '', 'Security guide', '',
    '❯ 1. Yes, I trust this folder', '  2. No, exit', '', 'Enter to confirm · Esc to cancel',
  ].join('\n');
  const t = promptForTail(wrapped, 'claude');
  check('a wrapped folder-trust dialog asks its own question', t?.question === FOLDER_TRUST_QUESTION, t?.question);
  check('...and takes nothing from its paragraph for the action', t?.detail === undefined, t?.detail);
  const later = promptForTail(`${wrapped}\n\nBash command\n  npm test\nDo you want to proceed?\n❯ 1. Yes\n  2. No`, 'claude');
  check('a later permission keeps its own question', later?.question === 'Do you want to proceed?', later?.question);
}

{
  // Claude Code's own questions, as 2.1.348 draws them: each choice with its explanation under it, wrapped by width.
  const A = '1a2b3c4d-0000-4000-8000-00000000000a', B = '1a2b3c4d-0000-4000-8000-00000000000b';
  const wide = [
    '❯ which browser?', '', '─'.repeat(110), '  Ask · Browser', '', '  Which browser should I open the page in?',
    '  ❯ 1. Browser 1', `       Windows (${A})`, '    2. Browser 2', `       Windows (${B})`,
    '    3. Open a confirmation screen in every connected Chrome extension and let me select the right one there.  ',
    "       A 'Connect' button appears in each browser; click it in the right one.", '    4. Type something else',
    '', '  ↑/↓ to navigate · enter to select · esc to cancel',
  ].join('\n');
  const narrow = wide.replace('every connected Chrome extension and let me', 'every connected Chrome\n       extension and let me')
    .replace('click it in the right one.', 'click it in  \n       the right one.').replace('─'.repeat(110), '─'.repeat(64));
  for (const [name, screen] of [['wide', wide], ['narrow', narrow]] as const) {
    const asked = promptForTail(screen, 'claude');
    check(`${name}: a question of Claude Code is read with its four choices`, asked?.question === 'Which browser should I open the page in?' && asked.options.length === 4, asked);
    check(`${name}: the explanation under a choice is its own, so the browser's id is found`, asked?.options[0].label === 'Browser 1' && asked.options[0].description === `Windows (${A})` && asked.options[1].description === `Windows (${B})`, asked?.options);
    check(`${name}: a choice that goes over the line is one choice`, asked?.options[2].label.endsWith('select the right one there.') && asked.options[2].description === "A 'Connect' button appears in each browser; click it in the right one.", asked?.options[2]);
    check(`${name}: one key answers, and the last choice asks for words`, asked?.options.map((option) => option.keys).join() === '1,2,3,4' && asked.options[3].typed === true && !asked.options[0].typed, asked?.options);
  }
  check('a question with answers to tick is not answered with one key', claudeQuestion(wide.replace('enter to select', 'space to toggle · enter to confirm').replace('❯ 1. Browser 1', '❯ 1. [ ] Browser 1').replace('2. Browser 2', '2. [ ] Browser 2')) === null);
  check('another menu with the same line under it is not a question', !claudeQuestion('  Select model\n  ❯ 1. Default\n    2. Opus\n\n  ↑/↓ to navigate · enter to select · esc to cancel'));
}

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
