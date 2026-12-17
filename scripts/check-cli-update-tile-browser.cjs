// "View terminals" while an agent's CLI is being updated: the agent has its tile in the grid, which shows what the
// updater reported and nothing it did not, and the terminal that opens takes that tile's place. The grid is laid out
// by the effect of App.tsx itself, on the real dock.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { inBrowser } = require('./fixture-browser.cjs');

const source = ts.createSourceFile('App.tsx', fs.readFileSync(path.join(__dirname, '../src/renderer/App.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let effect;
(function walk(node) { if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect' && node.arguments[0]?.getText(source).includes('const detachedIds')) effect = node.arguments[0]; ts.forEachChild(node, walk); })(source);
if (!effect) throw Error('the effect that lays out the grid was not found in App.tsx');
const layOut = ts.transpileModule('(' + effect.getText(source) + ')()', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/terminal.css';
const f=window.__fixture={};
window.spalestudio=new Proxy({getSettings:async()=>null},{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {useTerminalStore}=await import('/stores/terminal-store.ts');
const {useDockStore}=await import('/stores/dock-store.ts');
const space=await import('/stores/space-launch-store.ts');
const cli=await import('/stores/cli-preparation-store.ts');
const deck=await import('/lib/chat-deck.ts');
const {CliUpdateTile}=await import('/components/workspace/CliUpdateTile.tsx');
const names=['sessions','activeId','detachedPanels','prevSessionIdsRef','useDockStore','syncChatDeckBlock','useSpaceLaunchStore','withWaitingTiles','waitingTileTakenBy'];
const effect=new Function(...names,'return '+${JSON.stringify(layOut)});
const previous={current:[]};let key=null;
const sync=()=>{const s=useTerminalStore.getState(),k=space.waitingTilesKey(space.useSpaceLaunchStore.getState().launch);if(key&&key[0]===s.sessions&&key[1]===s.activeId&&key[2]===k)return;key=[s.sessions,s.activeId,k];f.laid=(f.laid||0)+1;effect(s.sessions,s.activeId,{},previous,useDockStore,deck.syncChatDeckBlock,space.useSpaceLaunchStore,space.withWaitingTiles,space.waitingTileTakenBy);};
// As React runs the effect: once what was changed together stands.
let due=false;const later=()=>{if(due)return;due=true;queueMicrotask(()=>{due=false;sync();});};
useTerminalStore.subscribe(later);space.useSpaceLaunchStore.subscribe(later);
const agent=(id,name,cliId)=>({id,type:'agent',name,cliId,cwd:'C:/work',shell:'pwsh.exe',createdAt:1,isActive:true});
f.open=(slot,id,name,cliId)=>{const s=agent(id,name,cliId);space.bindSpaceTerminal(f.token,String(slot),s);const all=useTerminalStore.getState().sessions;useTerminalStore.setState({sessions:[...all,s],activeId:id});return true;};
f.tiles=()=>{const out=[];useDockStore.getState().model.visitNodes(n=>{const c=n.getConfig?.();if(c?.sessionId)out.push(space.isWaitingTile(c.sessionId)?'(waiting)':c.sessionId);});return out.join();};
f.weigh=()=>{const out=[];useDockStore.getState().model.visitNodes(n=>{if(n.getType()==='tabset'||n.getType()==='row')out.push(n.getWeight());});return out.join();};
f.resize=()=>{const json=useDockStore.getState().model.toJson();const row=(function find(n){return n.children?.filter(c=>c.type==='tabset').length>1?n:(n.children||[]).map(find).find(Boolean)})(json.layout);row.children[0].weight=31;row.children[1].weight=69;useDockStore.getState().fromJson(json);return true;};
f.begin=rows=>{f.token=space.beginSpaceLaunch({workspaceId:null,projectId:null,name:'Harbour',rows});return true;};
let at=Date.now()-60000;
f.report=(state,phase,more={},later=1000)=>{at+=later;const p={agent:'codex',state,phase,progress:null,progressKind:null,installed:true,updatedAt:at,...more};cli.publishCliPreparation('codex',p);space.updateSpaceCliPreparation(f.token,p,'1');return true;};
f.view=()=>{space.viewSpaceTerminals(f.token);return true;};
// Both ways a SpaleSpace opens put the terminals in the order they were asked for before the launch is over.
f.finish=()=>{useTerminalStore.setState(s=>({sessions:space.inOrderOf(s.sessions,['rey','pip','bee'],x=>x.id)}));space.finishSpaceLaunch(f.token,null);return true;};
f.launch=()=>space.useSpaceLaunchStore.getState().launch;
f.waitingId=()=>space.waitingTileId(f.token,'1');
const root=createRoot(document.getElementById('root'));
f.draw=()=>{root.render(React.createElement('div',{id:'tile',style:{width:620,height:380,display:'flex'}},React.createElement(CliUpdateTile,{tileId:f.waitingId()})));return true;};
f.lines=()=>[...document.querySelectorAll('.cut-steps li')].map(n=>n.className.replace('is-','')+':'+n.querySelector('.cut-what').textContent);
f.text=()=>document.querySelector('.cut-tile').textContent;
f.ready=true;`;

void inBrowser({ name: 'cli-update-tile', port: 5293, module: module_, viewport: [800, 500], packages: ['flexlayout-react'], run: async ({ check, evaluate, settle, shot, theme }) => {
  await evaluate(`__fixture.begin([{key:'0',name:'Rey',cliId:'claude'},{key:'1',name:'Pip',cliId:'codex'},{key:'2',name:'Bee',cliId:'claude'}])`);
  await evaluate(`__fixture.report('checking','checking',{version:'0.174.0'})`);
  await evaluate(`__fixture.open(0,'rey','Rey','claude')`);
  await check('An agent whose CLI is only being checked has no tile yet: most checks find nothing', `__fixture.tiles()==='rey'||__fixture.tiles()`);
  await evaluate(`__fixture.report('updating','downloading',{version:'0.178.0',downloadedBytes:0,totalBytes:169600000})`);
  await evaluate(`__fixture.open(2,'bee','Bee','claude')`);
  await check('An update gives it one, in the place it was asked for, between the ones already open', `__fixture.tiles()==='rey,(waiting),bee'||__fixture.tiles()`);
  await evaluate(`__fixture.view()`);
  await check('"View terminals" takes the loading screen away and the opening goes on', `__fixture.launch()?.viewed===true&&__fixture.launch().opening===true&&__fixture.tiles()==='rey,(waiting),bee'`);
  await evaluate(`__fixture.draw()`);
  await settle(`!!document.querySelector('.cut-tile')`);
  await evaluate(`(()=>{__fixture.before=__fixture.laid;for(let n=1;n<=5;n++)__fixture.report('updating','downloading',{version:'0.178.0',downloadedBytes:n*2000000,totalBytes:169600000});return true})()`);
  await settle(`__fixture.text().includes('10.0 MB of 169.6 MB')`);
  await check('It says which version it goes to, how much has arrived and how fast', `(()=>{const t=__fixture.text();return (t.includes('Updating Codex 0.174.0 \u2192 0.178.0')&&t.includes('10.0 MB of 169.6 MB')&&t.includes('2.0 MB/s')&&document.querySelector('[role=progressbar]').getAttribute('aria-valuenow')==='5')||t})()`);
  await check('What is done, what runs and what is still to come are told apart', `JSON.stringify(__fixture.lines())===JSON.stringify(['done:Checked for updates','running:Downloading','next:Installing','next:Verifying'])||__fixture.lines()`);
  await check('A report does not lay the grid out again', `__fixture.laid===__fixture.before`);
  await shot('downloading', '#tile');
  await evaluate(`new Promise(r=>setTimeout(()=>r(true),1300))`);
  await check('With no new report the numbers stand still', `__fixture.text().includes('10.0 MB of 169.6 MB')&&document.querySelector('[role=progressbar]').getAttribute('aria-valuenow')==='5'`);
  await evaluate(`__fixture.resize()`);
  const weights = await evaluate(`__fixture.weigh()`);
  await evaluate(`__fixture.report('updating','installing',{version:'0.178.0'})`);
  await settle(`__fixture.lines()[2]==='running:Installing'`);
  await check('The next step closes the one before it, with what it downloaded', `(__fixture.lines()[1]==='done:Downloaded'&&!document.querySelector('[role=progressbar]'))||__fixture.lines()`);
  await evaluate(`__fixture.report('updating','verifying',{version:'0.178.0'})`);
  await evaluate(`__fixture.report('ready','ready',{version:'0.178.0'})`);
  await settle(`__fixture.lines().every(l=>l.startsWith('done'))`);
  await shot('done', '#tile');
  await evaluate(`__fixture.open(1,'pip','Pip','codex')`);
  await check('The terminal takes the place of its tile, and the tiles keep the sizes they were given', `(__fixture.tiles()==='rey,pip,bee'&&__fixture.weigh()===${JSON.stringify(weights)})||[__fixture.tiles(),__fixture.weigh(),${JSON.stringify(weights)}].join(' ')`);
  await evaluate(`__fixture.finish()`);
  await check('When all are open nothing is left of the launch, and no tile has moved', `(__fixture.launch()===null&&__fixture.tiles()==='rey,pip,bee'&&__fixture.weigh()===${JSON.stringify(weights)})||[JSON.stringify(__fixture.launch()),__fixture.tiles()].join(' ')`);
  await evaluate(`__fixture.report('checking','checking',{version:'0.178.0'},1000)`);
  await evaluate(`__fixture.report('updating','downloading',{version:'0.179.0',downloadedBytes:1000000,totalBytes:null})`);
  await evaluate(`__fixture.report('failed','failed',{message:'The download ended early.'})`);
  await settle(`__fixture.text().includes('The download ended early.')`);
  await check('A failed update says why, and no step after it looks done', `(()=>{const l=__fixture.lines();return (l[1].startsWith('failed')&&l[2].startsWith('next')&&!!document.querySelector('.cut-note[role=alert]'))||l})()`);
  await theme('light');
  await shot('failed-light', '#tile');
} });
