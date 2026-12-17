// A tile keeps the permission mode its agent shows (lib/agent-mode-memory.ts), driven in the real TerminalPanel:
// Claude Code's mode line under its input box, as Claude Code 2.1.345 drew it, changed the way Shift+Tab in its
// own terminal changes it. What the tile keeps is what the project saves (`buildTerminalConfigs`) and a restore
// starts the agent with (`App.tsx`; the flags are checked in check-agent-permission-menu.ts).
// Run it on its own (node scripts/check-tile-mode-browser.cjs) or as check-terminal-panel-browser.cjs --tile-mode.
const assert = require('node:assert/strict');

module.exports = async function runTileMode({client,check,until,delay,results}) {
  const SETTLED = 700;
  await client.evaluate(`(async()=>{const f=__fixture;
    f.session={...f.session,type:'agent',cliId:'claude',name:'Claude'};f.chrome=true;
    f.store.setState({sessions:[f.session]});f.render();await f.frames();
    f.swarmStore=(await import('/stores/swarm-store.ts')).useSwarmStore;
    f.tile=()=>{const s=f.store.getState().sessions.find(x=>x.id===f.session.id);return JSON.stringify({autoAccept:!!s.autoAccept,permission:s.permission??null});};
    f.shield=()=>document.querySelector('[aria-label="Toggle auto mode"]')?.classList.contains('auto-accept-active')??null;
    const rule=()=>'\\u2500'.repeat(f.term().cols);
    // Claude Code's screen: what is above its box, the box with its prompt, and the row under the box.
    f.claude=(under,{above=[],prompt='\\u276f '}={})=>f.output('\\x1b[2J\\x1b[H'+['','  Hello.','',...above,rule(),prompt,rule(),under].join('\\r\\n'));
  })()`);
  await until('!!__fixture.term()&&__fixture.shield()!==null','Claude tile with its header');
  const line = {
    manual: '  ⏸ manual mode on · ? for shortcuts · ← for agents',
    edits: '  ⏵⏵ accept edits on (shift+tab to cycle) · ← for agents',
    plan: '  ⏸ plan mode on (shift+tab to cycle)',
    auto: '  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents',
    skip: '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents',
  };
  const show = async (under, options) => {
    await client.evaluate(`__fixture.claude(${JSON.stringify(under)},${JSON.stringify(options ?? {})});__fixture.frames()`);
    await delay(SETTLED);
  };
  const tile = (want) => JSON.stringify(want);

  await client.evaluate(`__fixture.output('\\x1b]0;Claude Code\\x07');__fixture.frames()`);
  await show(line.manual);
  await client.evaluate(`__fixture.output('\\x1b]0;\\u2733 Claude Code\\x07');__fixture.frames()`);
  await delay(SETTLED);
  await check('a Claude tile in manual mode keeps no automatic mode', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}&&__fixture.shield()===false`);

  await show(line.skip);
  await check('Shift+Tab to bypass in its terminal: the tile keeps bypass', `__fixture.tile()===${JSON.stringify(tile({autoAccept:true,permission:null}))}`);
  await check('its shield shows an automatic mode', '__fixture.shield()===true');

  await show('  esc to interrupt');
  await check('another line under the box changes nothing', `__fixture.tile()===${JSON.stringify(tile({autoAccept:true,permission:null}))}`);

  await show(line.auto);
  await check('auto mode is kept as auto, not as bypass', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'auto'}))}`);
  await check('the shield shows auto mode as automatic', '__fixture.shield()===true');

  await show(line.plan);
  await check('plan mode keeps the mode the tile had', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'auto'}))}`);

  await show(line.edits);
  await check('accept edits is kept', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'edits'}))}`);

  await show(line.manual);
  await check('back to manual: nothing automatic is kept', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}&&__fixture.shield()===false`);

  await show(line.manual, { above: [line.skip] });
  await check('a mode line in the conversation above the box is not taken', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}`);

  await show(line.skip, { prompt: '  Do you want to proceed?' });
  await check('a row under a box that is not the prompt is not taken', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}`);

  await client.evaluate(`__fixture.swarmStore.setState(s=>({swarms:{...s.swarms,fixture:{workspaceId:'fixture',agents:[{id:'a1',sessionId:__fixture.session.id}]}}}))`);
  await show(line.skip);
  await check('a Swarm agent\'s terminal is left to the Swarm', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}`);
  await client.evaluate(`__fixture.swarmStore.setState(s=>{const swarms={...s.swarms};delete swarms.fixture;return{swarms};})`);

  // Ctrl+C, then `claude` typed again in the same terminal: its mode is on the screen before the app knows that an
  // agent runs there (the runtime is asked once a second).
  await client.evaluate(`(async()=>{const f=__fixture;f.runtime=await import('/lib/terminal-runtime.ts');let process=100;
    const live=()=>f.store.getState().sessions.find(x=>x.id===f.session.id);
    f.shell=()=>f.runtime.applyTerminalRuntimeSnapshots([{id:f.session.id,archiveId:live().archiveId,state:'shell',processId:1}]);
    f.agent=()=>f.runtime.applyTerminalRuntimeSnapshots([{id:f.session.id,archiveId:live().archiveId,state:'agent',cliId:'claude',processId:++process}]);
    f.kind=()=>live().type;})()`);
  const retype = async (mode) => {
    await client.evaluate(`__fixture.output('\\x1b]0;PowerShell\\x07\\x1b[2J\\x1b[HPS> ');__fixture.frames()`); await delay(SETTLED);
    await client.evaluate('__fixture.shell()');
    await check('after Ctrl+C the terminal keeps no mode of the agent that left', `__fixture.kind()==='terminal'&&__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}`);
    await client.evaluate(`__fixture.output('\\x1b]0;Claude Code\\x07');__fixture.frames()`);
    await show(line[mode]);
    await client.evaluate('__fixture.agent()'); await delay(60);
  };
  await show(line.manual); await show(line.skip);
  await retype('auto');
  await check('claude typed again and starting in auto mode: the tile keeps auto', `__fixture.kind()==='agent'&&__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'auto'}))}`);
  await retype('auto');
  await check('typed again in the same mode: still auto', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'auto'}))}`);
  await retype('skip');
  await check('typed again with bypass permissions: the tile keeps bypass', `__fixture.tile()===${JSON.stringify(tile({autoAccept:true,permission:null}))}`);
  await retype('manual');
  await check('typed again in manual mode: nothing automatic is kept', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}`);

  // A conversation that is continued has its own name in the title from the start, never `Claude Code` (2.1.351).
  const proceed = async (mode) => {
    await client.evaluate(`__fixture.output('\\x1b]0;\\x07\\x1b[2J\\x1b[HPS> ');__fixture.frames()`); await delay(SETTLED);
    await client.evaluate('__fixture.shell()');
    await client.evaluate(`__fixture.output('\\x1b]0;Three boats\\x07');__fixture.agent();__fixture.output('\\x1b]0;\\u2733 Three boats\\x07');__fixture.frames()`);
    await show(line[mode]);
  };
  await proceed('auto');
  await check('a continued conversation in auto mode: the tile keeps auto', `__fixture.kind()==='agent'&&__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'auto'}))}`);
  await show(line.skip);
  await check('changed to bypass in it: the tile keeps bypass', `__fixture.tile()===${JSON.stringify(tile({autoAccept:true,permission:null}))}`);
  await show(line.manual);
  await check('changed to manual in it: manual is known, not just unsaid', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}&&__fixture.store.getState().sessions.find(x=>x.id===__fixture.session.id).modeRead===true`);
  await client.evaluate(`__fixture.output('\\x1b]0;\\x07\\x1b[2J\\x1b[HPS> ');__fixture.frames()`); await delay(SETTLED);
  await client.evaluate('__fixture.shell()');
  await client.evaluate(`__fixture.output('\\x1b]0;* notes.txt\\x07');__fixture.frames()`);
  await client.evaluate(`__fixture.output('\\x1b[2J\\x1b[Hnotes about boats');__fixture.frames()`); await delay(SETTLED);
  await check('another program with a title like that is not taken for Claude Code', `(async()=>(await import('/lib/agent-screen.ts')).useAgentScreenStore.getState().byId[__fixture.session.id]===undefined)()`);
  await retype('manual');

  // A working agent redraws without a pause: Shift+Tab is kept while it works, not only once it is done.
  await show(line.skip);
  await client.evaluate(`(()=>{const f=__fixture;let n=0;f.busy=setInterval(()=>f.claude(${JSON.stringify(line.auto + ' · esc to interrupt')},{above:['  Working… '+(++n)]}),80);})()`);
  await delay(2600);
  await check('a mode changed while the agent works is kept before it is done', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'auto'}))}`);
  await client.evaluate('clearInterval(__fixture.busy)');

  // Its saved SpaleSpace is told the mode it stays in: that record is what a Space closed and opened again starts from.
  await client.evaluate(`(()=>{const f=__fixture;f.told=[];window.spalestudio.workspaceTerminalMode=async(...args)=>{f.told.push(args);return true;};
    f.store.setState(s=>({sessions:s.sessions.map(x=>x.id===f.session.id?{...x,workspaceId:'space-one',historyKey:'key-one'}:x)}));})()`);
  await show(line.skip); await delay(700);
  await check('the saved Space is told of bypass', `JSON.stringify(__fixture.told)==='[["space-one","key-one",{"autoAccept":true,"modeRead":true}]]'`);
  await client.evaluate('__fixture.told.length=0');
  for (const mode of ['manual','edits']) { await client.evaluate(`__fixture.claude(${JSON.stringify(line[mode])});__fixture.frames()`); await delay(360); }
  await show(line.auto); await delay(700);
  await check('passing through the modes writes only the one it stays in', `JSON.stringify(__fixture.told)==='[["space-one","key-one",{"autoAccept":false,"permission":"auto","modeRead":true}]]'`);
  await client.evaluate('__fixture.told.length=0');
  await retype('manual'); await delay(700);
  await check('claude typed again in manual mode: the saved Space does not keep the mode before it', `JSON.stringify(__fixture.told)==='[["space-one","key-one",{"autoAccept":false,"modeRead":true}]]'`);

  // Claude Code on another computer runs inside a terminal here.
  await client.evaluate(`__fixture.store.setState(s=>({sessions:s.sessions.map(x=>x.id===__fixture.session.id?{...x,type:'terminal',cliId:undefined,ssh:{computer:'one',cli:'claude'},autoAccept:true,permission:undefined}:x)}))`);
  await show(line.manual); await show(line.auto);
  await check('Claude Code over ssh: the tile keeps the mode it was changed to', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:'auto'}))}`);
  await client.evaluate(`__fixture.store.setState(s=>({sessions:s.sessions.map(x=>x.id===__fixture.session.id?{...x,ssh:undefined,permission:undefined}:x)}))`);
  await show(line.skip);
  await check('a plain terminal keeps no mode', `__fixture.tile()===${JSON.stringify(tile({autoAccept:false,permission:null}))}`);

  // Continued after a restart: a mode that was never read is the one Claude Code wrote down last, a mode that was read stays.
  await client.evaluate(`(async()=>{const {withLastMode}=await import('/lib/agent-mode-memory.ts');const asked=[];
    __fixture.last=async(saved,says)=>{const kept=await withLastMode(saved,'conversation-one',async id=>{asked.push(id);return says;});
      return JSON.stringify([!!kept.autoAccept,kept.permission??null,asked.splice(0).length]);};})()`);
  const last = (name, saved, says, want) => check(name, `(async()=>await __fixture.last(${JSON.stringify(saved)},${JSON.stringify(says)})===${JSON.stringify(JSON.stringify(want))})()`);
  await last('never read, last in auto: continued in auto', { cliId: 'claude' }, 'auto', [false, 'auto', 1]);
  await last('never read, last in bypass: continued in bypass', { cliId: 'claude' }, 'bypassPermissions', [true, null, 1]);
  await last('never read, last in accept edits: continued so', {}, 'acceptEdits', [false, 'edits', 1]);
  await last('never read, last in manual or plan: continued in manual', { cliId: 'claude' }, 'plan', [false, null, 1]);
  await last('read as manual: the conversation is not asked', { cliId: 'claude', modeRead: true }, 'auto', [false, null, 0]);
  await last('kept as accept edits: nor here', { cliId: 'claude', permission: 'edits' }, 'bypassPermissions', [false, 'edits', 0]);
  await last('another CLI has no such record', { cliId: 'codex' }, 'auto', [false, null, 0]);

  assert.deepEqual(results.errors, [], 'No browser runtime exceptions');
  assert.deepEqual(results.failures, [], 'All tile mode assertions passed');
  results.pass = true;
};

if(require.main===module){
  const path=require('node:path');
  const {spawnSync}=require('node:child_process');
  const run=spawnSync(process.execPath,[path.join(__dirname,'check-terminal-panel-browser.cjs'),'--tile-mode',...process.argv.slice(2)],{stdio:'inherit',windowsHide:true});
  process.exitCode=run.status??1;
}
