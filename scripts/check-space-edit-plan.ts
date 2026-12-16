async function main() {
const { planSpaceEdit, bucketOfShell, PLAIN_BUCKET, CUSTOM_PREFIX } = await import('../src/renderer/lib/space-edit-plan');
const { POWERSHELL_BUCKET, isPowerShell, pickPowerShell } = await import('../src/renderer/lib/powershell');
const { spaceSetupPlan } = await import('../src/renderer/lib/space-setup-drafts');

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) { console.log(`PASS  ${name}`); return; }
  failures++;
  console.log(`FAIL  ${name}${detail === undefined ? '' : `\n      got: ${JSON.stringify(detail)}`}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const row = (n: number, command: string, ssh?: { computer: string; cli: string }) => ({ id: `${CUSTOM_PREFIX}${n}`, command, ...(ssh ? { ssh } : {}) });
const EMPTY = row(9, '');

{
  const rows = [row(1, 'npm run dev'), row(2, 'ssh office', { computer: 'office', cli: 'claude' }), row(3, 'ssh office', { computer: 'office', cli: 'plain' }), EMPTY];
  check('an agent here is its CLI', bucketOfShell({ id: 'a', cliId: 'codex' }, rows) === 'codex');
  check('a command is its row', bucketOfShell({ id: 'a', command: 'npm run dev' }, rows) === 'custom:1');
  check('an agent on a computer is that computer and agent', bucketOfShell({ id: 'a', ssh: { computer: 'office', cli: 'claude' } }, rows) === 'custom:2');
  check('a shell on the same computer is another row, though the ssh line is the same', bucketOfShell({ id: 'a', ssh: { computer: 'office', cli: 'plain' } }, rows) === 'custom:3');
  check('a shell with nothing in it is plain', bucketOfShell({ id: 'a' }, rows) === PLAIN_BUCKET);
  check('a computer no row asks for is nobody’s', bucketOfShell({ id: 'a', ssh: { computer: 'laptop', cli: 'plain' } }, rows).startsWith('gone:'));
  check('a command no row asks for is nobody’s', bucketOfShell({ id: 'a', command: 'make' }, rows).startsWith('gone:'));
}

{
  const live = [{ id: 't1', cliId: 'claude' }, { id: 't2' }, { id: 't3' }, { id: 't4', command: 'npm run dev' }];
  const rows = [row(1, 'npm run dev'), EMPTY];
  const plan = planSpaceEdit(live, 4, { claude: 1, 'custom:1': 1 }, rows);
  check('a Space described as it is stays as it is', same(plan, { close: [], open: [], plain: 0 }), plan);
}

{
  const live = [{ id: 't1' }, { id: 't2' }, { id: 't3' }, { id: 't4' }];
  const plan = planSpaceEdit(live, 4, { claude: 1 }, [EMPTY]);
  check('one more agent in a full grid of plain shells: the newest plain one goes', same(plan, { close: ['t4'], open: ['claude'], plain: 0 }), plan);
  const all = planSpaceEdit(live, 4, { claude: 2, codex: 2 }, [EMPTY]);
  check('every shell given an agent: all four plain ones go', same(all, { close: ['t1', 't2', 't3', 't4'], open: ['claude', 'claude', 'codex', 'codex'], plain: 0 }), all);
}

{
  const live = [{ id: 't1', cliId: 'claude' }, { id: 't2', cliId: 'claude' }, { id: 't3' }];
  check('a bigger grid is filled with plain shells', same(planSpaceEdit(live, 6, { claude: 2 }, [EMPTY]), { close: [], open: [], plain: 3 }));
  check('a smaller grid drops the plain shell first', same(planSpaceEdit(live, 2, { claude: 2 }, [EMPTY]), { close: ['t3'], open: [], plain: 0 }));
  check('fewer of an agent closes the newest', same(planSpaceEdit(live, 3, { claude: 1 }, [EMPTY]), { close: ['t2'], open: [], plain: 1 }));
  const over = planSpaceEdit(live, 2, { claude: 2, codex: 2 }, [EMPTY]);
  check('rows that ask for more than the grid holds are cut, in order', same(over, { close: ['t3'], open: [], plain: 0 }), over);
}

{
  const officeClaude = row(1, 'ssh me@office', { computer: 'office', cli: 'claude' });
  const officeShell = row(2, 'ssh me@office', { computer: 'office', cli: 'plain' });
  const live = [{ id: 't1', ssh: { computer: 'office', cli: 'claude' } }, { id: 't2', ssh: { computer: 'office', cli: 'plain' } }, { id: 't3' }];
  const kept = planSpaceEdit(live, 3, { 'custom:1': 1, 'custom:2': 1 }, [officeClaude, officeShell, EMPTY]);
  check('an agent and a shell on one computer are two rows, and both stay', same(kept, { close: [], open: [], plain: 0 }), kept);
  const removed = planSpaceEdit(live, 3, { 'custom:1': 1 }, [officeClaude, EMPTY]);
  check('a row taken away closes its shell, and the place becomes plain', same(removed, { close: ['t2'], open: [], plain: 1 }), removed);
  const changed = planSpaceEdit(live, 3, { 'custom:1': 1, 'custom:2': 1 }, [officeClaude, row(2, 'ssh me@office', { computer: 'office', cli: 'codex' }), EMPTY]);
  check('another agent chosen on a row: the old shell closes and the new agent opens', same(changed, { close: ['t2'], open: ['custom:2'], plain: 0 }), changed);
  const added = planSpaceEdit(live, 4, { 'custom:1': 1, 'custom:2': 1, 'custom:3': 1 }, [officeClaude, officeShell, row(3, 'ssh me@172.16.1.20', { computer: 'oray-pc', cli: 'plain' }), EMPTY]);
  check('a second computer added beside the first', same(added, { close: [], open: ['custom:3'], plain: 0 }), added);
}

{
  const live = [{ id: 't1', command: 'npm run dev' }, { id: 't2' }];
  const twice = planSpaceEdit(live, 3, { 'custom:1': 1, 'custom:2': 1 }, [row(1, 'npm run dev'), row(2, ' npm run dev '), EMPTY]);
  check('two rows with one command are one row: the shell stays, one more opens under the first', same(twice, { close: [], open: ['custom:1'], plain: 0 }), twice);
  const emptied = planSpaceEdit(live, 2, { 'custom:1': 1, 'custom:9': 3 }, [row(1, 'npm run dev'), EMPTY]);
  check('a count left on an empty row asks for nothing', same(emptied, { close: [], open: [], plain: 0 }), emptied);
  const orphan = planSpaceEdit(live, 2, { 'custom:1': 1, 'custom:7': 1 }, [row(1, 'npm run dev'), EMPTY]);
  check('a count left on a row that is gone asks for nothing', same(orphan, { close: [], open: [], plain: 0 }), orphan);
  const retyped = planSpaceEdit(live, 2, { 'custom:1': 1 }, [row(1, 'npm run build'), EMPTY]);
  check('a command retyped: the shell running the old one closes, the new one opens', same(retyped, { close: ['t1'], open: ['custom:1'], plain: 0 }), retyped);
}

{
  const PS = POWERSHELL_BUCKET;
  const found = (kind: string, isDefault = false) => ({ id: kind, name: kind, path: `C:\\x\\${kind}.exe`, kind, isDefault }) as never;
  check('PowerShell is told by its program, wherever it is', ['powershell.exe', 'pwsh', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'C:/WINDOWS/System32/WindowsPowerShell/v1.0/PowerShell.EXE'].every(isPowerShell));
  check('other shells are not PowerShell', !['', undefined, 'cmd.exe', 'C:\\Tools\\powershell-notes\\bash.exe', 'C:\\tools\\mypwsh.exe'].some(isPowerShell));
  check('the newest PowerShell opens, or the one that is the default shell', (pickPowerShell([found('powershell'), found('pwsh'), found('cmd', true)]) as { id?: string } | undefined)?.id === 'pwsh'
    && (pickPowerShell([found('powershell', true), found('pwsh')]) as { id?: string } | undefined)?.id === 'powershell' && pickPowerShell([found('cmd', true)]) === undefined);

  const live = [{ id: 't1', cliId: 'claude' }, { id: 't2', powershell: true }, { id: 't3' }];
  check('a PowerShell terminal has a row of its own, and a command in one is still that command', bucketOfShell(live[1], [EMPTY]) === PS && bucketOfShell({ id: 'a', powershell: true, command: 'npm run dev' }, [row(1, 'npm run dev')]) === 'custom:1');
  const as = planSpaceEdit(live, 3, { claude: 1, [PS]: 1 }, [EMPTY]);
  check('a Space with PowerShell in it stays as it is', same(as, { close: [], open: [], plain: 0 }), as);
  const more = planSpaceEdit(live, 4, { claude: 1, [PS]: 3 }, [EMPTY]);
  check('two more: the plain shell goes, the PowerShell one stays', same(more, { close: ['t3'], open: [PS, PS], plain: 0 }), more);
  const less = planSpaceEdit(live, 3, { claude: 1 }, [EMPTY]);
  check('none: it closes, and its place becomes plain', same(less, { close: ['t2'], open: [], plain: 1 }), less);
  const setup = spaceSetupPlan({ layout: 4, allocation: { claude: 1, [PS]: 2 }, customCommands: [EMPTY] } as never, () => 'Claude');
  check('a setup put aside says so in its row', setup === '1 Claude · 2 PowerShell · 1 shell', setup);
}

console.log(failures ? `\n${failures} failed` : '\nall checks passed');
if (failures) process.exitCode = 1;
}
void main();
