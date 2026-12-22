const fixtureHtml = `<!doctype html><html data-theme="graphite" data-low-cpu="true"><head><meta charset="utf-8"><title>Swarm board fit regression</title><style>html,body,#root{height:100%;margin:0;overflow:hidden}</style></head><body><main id="root"></main><script type="module">
import React from 'react';import{createRoot}from'react-dom/client';import{create}from'zustand';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/motion.css';import '/styles/global.css';import '/styles/components.css';import '/styles/primitives.css';
window.__fixture={bridge:[],controller:[]};const f=window.__fixture;
f.store=create(()=>({swarms:{},sessions:[],floatingPanels:{},entries:[],activeKey:null,following:null,followMode:'pinned',followPaused:false,resolved:'dark',mode:'dark',
 // Read at module load by lib/cli-names.ts and friends: a store whose state is
 // missing these is an undefined dereference before the board ever renders.
 settings:{},loaded:true,snapshot:{settings:{}},byParent:{},sub:{}}));
// The bridge: subscriptions hand back a no-op unsubscribe and saved history is ready and empty; every other method is absent, the way an old shell's would be, so the feeds take their guarded paths.
window.spalestudio=new Proxy({},{get:(_,k)=>{if(typeof k!=='string'||k==='then')return undefined;f.bridge.push(k);if(k==='boardTasksGet')return async()=>f.cards||[];if(k==='terminalContinuation')return async key=>({historyKey:key,archiveIds:[]});if(k==='agentSessionHistory')return async()=>({ok:true});if(/^on[A-Z]/.test(k))return()=>()=>{};return undefined;}});
const now=Date.now();
const mkAgent=(i,role,extra)=>({id:'a'+i,workspaceId:'ws',label:role==='coordinator'?'Coordinator':role[0].toUpperCase()+role.slice(1)+' '+i,role,agentType:'claude',autoApprove:false,launchMode:'normal',status:'running',paneId:'p'+i,sessionId:'s'+i,historyKey:'history-'+i,startedAt:now-60000,...extra});
f.mk=(n,o={})=>{const roles=['builder','reviewer','scout'];const agents=[];
 if(o.pair){agents.push(mkAgent(1,'builder',{currentTaskId:'t1',activityText:'Editing the parser and running its checks'}),mkAgent(2,'reviewer',{currentTaskId:'t2',activityText:'Reading the diff against the acceptance criteria'}));}
 else{agents.push(mkAgent(0,'coordinator',{currentTaskId:'t0',activityText:'Reading the plan and handing out the first tasks'}));
  for(let i=1;i<n;i++){const role=roles[(i-1)%3];const extra=i%4===0?{status:'standby',sessionId:undefined}:i%5===0?{status:'done',sessionId:undefined,finishedAt:now-5000}:{currentTaskId:'t'+i,activityText:'Editing src/renderer/components/swarm/SwarmView.tsx and running the checks'};agents.push(mkAgent(i,role,extra));}}
 if(o.handoff){const live=agents.filter(a=>a.role!=='coordinator'&&a.sessionId);if(live[0]){live[0].cooperativeHandoff=false;live[0].handoffReason='This CLI has no cooperative handoff.';}if(live[1]){live[1].scheduling='queued';}}
 const tasks=agents.filter(a=>a.currentTaskId).map(a=>({id:a.currentTaskId,workspaceId:'ws',goalId:'g1',title:'Task for '+a.label,status:'building',ownerAgentLabel:a.label,ownedFiles:[],acceptanceCriteria:[],dependsOn:[],notes:[],createdAt:now-30000,updatedAt:now-1000}));
 return{workspaceId:'ws',name:o.name||'Board fit',rootPath:'C:/fixture/project',goal:o.goal||'Make the SpaleSwarm board fit the stage for any roster at any window size, header first, and prove it with a check that measures the cards where they stand.',supportingKnowledge:[],selectedSkills:[],status:'active',createdAt:now-120000,agents,messages:[],goals:[{id:'g1',workspaceId:'ws',title:'Fit the board',status:'active',createdAt:now-120000,updatedAt:now-120000}],tasks,planEventIds:[]};};
const{SwarmView}=await import('/components/swarm/SwarmView.tsx');
const{SwarmPlanPane}=await import('/components/swarm/SwarmPlanPane.tsx');
function Fixture(){const[swarm,setSwarm]=React.useState(()=>f.mk(5,{handoff:true}));f.setSwarm=setSwarm;f.swarm=swarm;return React.createElement('div',{className:'ssv-panel-view',style:{height:'100%'}},React.createElement(SwarmView,{swarm,isActive:true}));}
function PlanFixture(){const[state,setState]=React.useState(()=>{
 const swarm=f.mk(1);swarm.tasks=Array.from({length:25},(_,i)=>({...swarm.tasks[0],id:'reveal-'+i,title:'Reveal task '+i,createdAt:i,description:'Task details. '.repeat(i===12?400:4)}));
 swarm.boardProjectId='fixture-board';swarm.boardTaskIds=Object.fromEntries([0,12,24].map(i=>['reveal-'+i,'card-'+i]));
 f.cards=[0,12,24].map((i,n)=>({id:'card-'+i,title:'Reveal task '+i,projectId:swarm.boardProjectId,status:['todo','doing','review'][n],sortOrder:n}));
 return{swarm,focusTask:undefined};});f.setPlan=setState;f.planState=state;
 return React.createElement('div',{id:'plan-ancestor',style:{height:'100%',overflow:'auto'}},React.createElement('div',{style:{paddingTop:80,height:1000}},React.createElement('div',{style:{height:600,width:680,display:'flex'}},React.createElement(SwarmPlanPane,{...state,onSelectAgent:()=>{}}))));}
f.mountPlan=()=>f.root.render(React.createElement(PlanFixture,{key:f.planMount=(f.planMount||0)+1}));
f.planMeasure=id=>{const body=document.querySelector('.ssg-plan'),row=[...document.querySelectorAll('.ssg-task')].find(e=>e.querySelector('.ssg-task-title').textContent==='Reveal task '+id),heading=row?.querySelector('.ssg-task-row');const b=body.getBoundingClientRect(),h=heading?.getBoundingClientRect();return{scroll:body.scrollTop,ancestor:document.getElementById('plan-ancestor').scrollTop,top:h?.top,bottom:h?.bottom,viewTop:b.top,viewBottom:b.bottom,visible:!!h&&h.top>=b.top-1&&h.bottom<=b.bottom+1,open:row?.hasAttribute('data-open'),highlight:row?.hasAttribute('data-hi')}};
const rect=e=>{if(!e)return null;const b=e.getBoundingClientRect();return{left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height}};
f.measure=()=>{const q=s=>document.querySelector(s);const cr=rect(q('.ssb-canvas'));const overlays=['.ssv-dockbar','.ssv-camera'].map(s=>rect(q(s))).filter(o=>o&&o.height>0);
 const tiles=[...document.querySelectorAll('.ssb-tile')].map(rect);const hit=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
 const inside=tiles.every(c=>c.left>=cr.left-0.5&&c.right<=cr.right+0.5&&c.top>=cr.top-0.5&&c.bottom<=cr.bottom+0.5);const clear=tiles.every(c=>overlays.every(o=>!hit(c,o)));
 let overlaps=0;for(let i=0;i<tiles.length;i++)for(let j=i+1;j<tiles.length;j++){const a=tiles[i],b=tiles[j];if(a.left<b.right-4&&a.right>b.left+4&&a.top<b.bottom-4&&a.bottom>b.top+4)overlaps++;}
 const bb=tiles.reduce((b,c)=>({left:Math.min(b.left,c.left),top:Math.min(b.top,c.top),right:Math.max(b.right,c.right),bottom:Math.max(b.bottom,c.bottom)}),{left:1e9,top:1e9,right:-1e9,bottom:-1e9});
 const roomBottom=rect(q('.ssv-dockbar')).top;const roomTop=rect(q('.ssv-stagebar')).bottom;const fillW=(bb.right-bb.left)/cr.width;const fillH=(bb.bottom-bb.top)/(roomBottom-roomTop);
 const zoom=parseInt(q('.ssv-readout').textContent,10)/100;const row=q('.ssv-bar');const tally=q('.ssv-tally');
 const header={identity:rect(q('.ssv-who')).width,mission:rect(q('.ssv-mission-text'))?.height??0,name:rect(q('.ssv-name')).height,row:rect(row).height,center:rect(q('.ssv-run'))?.height??0,actions:rect(q('.ssv-acts'))?.height??0,identityH:rect(q('.ssv-who')).height,overflow:row.scrollWidth-row.clientWidth,tallyClipped:tally.scrollWidth>tally.clientWidth+1,note:!!q('.ssv-tally-note')};
 const worldH=[...new Set(tiles.map(c=>Math.round(c.height/zoom)))].sort((a,b)=>a-b);
 return{tiles:tiles.length,inside,clear,overlaps,worldH,fillW:+fillW.toFixed(3),fillH:+fillH.toFixed(3),zoom,header,stage:{w:Math.round(cr.width),h:Math.round(cr.height)},roomH:Math.round(roomBottom-roomTop),bar:Math.round(rect(q('.ssv-dockbar')).height)};};
f.onStage=()=>{const cr=rect(document.querySelector('.ssb-canvas'));const tiles=[...document.querySelectorAll('.ssb-tile')].map(rect);return{of:tiles.length,seen:tiles.filter(c=>Math.max(0,Math.min(c.right,cr.right)-Math.max(c.left,cr.left))*Math.max(0,Math.min(c.bottom,cr.bottom)-Math.max(c.top,cr.top))>c.width*c.height/2).length,top:Math.min(...tiles.map(c=>c.top)),stageTop:cr.top,zoom:parseInt(document.querySelector('.ssv-readout').textContent,10)/100,transform:getComputedStyle(document.querySelector('.ssb-world')).transform}};
f.composer=()=>{const q=s=>document.querySelector(s);const a=rect(q('.ssk-attach')),s=rect(q('.ssk-send')),p=rect(q('.ssk-panel'));if(!a||!s||!p)return null;
 const mid=r=>r.top+r.height/2;
 return{attach:{w:Math.round(a.width),h:Math.round(a.height)},send:{w:Math.round(s.width),h:Math.round(s.height)},centreOffset:+(mid(a)-mid(s)).toFixed(2),gap:+(s.left-a.right).toFixed(2),belowPanel:+(a.bottom-p.bottom).toFixed(2),insidePanel:a.bottom<=p.bottom+0.5&&a.top>=p.top-0.5};};
f.tileHeight=label=>{for(const c of document.querySelectorAll('.ssb-tile')){if(c.querySelector('.ssb-tile-name')?.textContent===label)return c.getBoundingClientRect().height;}return null;};
const root=createRoot(document.getElementById('root'));f.root=root;root.render(React.createElement(Fixture));f.ready=true;
</script></body></html>`;
const storeStub = "const hook=window.__fixture.store;export const useSwarmStore=hook,useTerminalStore=hook,usePresenceStore=hook,useThemeStore=hook,useDockStore=hook,useOpenWorkspacesStore=hook,useFileExplorerStore=hook,useProjectStore=hook,useNotificationStore=hook,useToastStore=hook,useSettingsStore=hook;export const SWARM_SELECT_AGENT_EVENT='spalestudio:swarm-select-agent';export const watchAgent=()=>{};export const useCliCaps=()=>null;export const currentSwarmWorkspaceId=()=>'ws';export const stepStage=(label,step,total)=>label+' '+step+'/'+total;";
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
function storeStubFor(file) {
  let src = '';
  try { src = fs.readFileSync(file, 'utf8'); } catch { return 'export {};'; }
  const names = new Set();
  for (const m of src.matchAll(/^export\s+(?:declare\s+)?(?:const|let|var|function|async function|class)\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]);
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm))
    for (const part of m[1].split(','))
      { const n = part.split(/\s+as\s+/i).pop().trim(); if (/^[A-Za-z0-9_$]+$/.test(n)) names.add(n); }
  const overrides = { SWARM_SELECT_AGENT_EVENT: JSON.stringify('spalestudio:swarm-select-agent') };
  const body = [...names].map(n => {
    if (Object.prototype.hasOwnProperty.call(overrides, n)) return `export const ${n}=${overrides[n]};`;
    if (/^use[A-Z]/.test(n)) return `export const ${n}=hook;`;
    if (/^[A-Z0-9_]+$/.test(n)) return `export const ${n}=${JSON.stringify('fixture:' + n)};`;
    return `export const ${n}=()=>undefined;`;
  }).join('');
  return 'const hook=Object.assign((pick)=>window.__fixture.store(pick instanceof Function?pick:(state=>state)),window.__fixture.store);' + body;
}
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const os = require('node:os');
const repo = path.resolve(__dirname, '..');
const artifactArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-swarm-board-'));
const stageOnly = process.argv.includes('--stage-only');
const port = 5197;
let cdpPort;
const candidates = process.platform === 'win32' ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')] : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome))
    throw Error('No Chromium browser found. Set CHROME_PATH to its executable; this check never installs a browser.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
fs.mkdirSync(artifact, { recursive: true });
const results = { at: new Date().toISOString(), scope: 'Real SwarmView/header/board/command bar and styles in isolated Chromium; roster, resize, zoom, provider and blocked-reason checks. Real SwarmPlanPane/SwarmPlanBoard detail and reveal checks in a separate mount. Controller, dock shell, terminals, stores and native IO are mocked.', checks: [], measurements: [], errors: [], cleanup: {} };
let server, browser, client;
let browserExited = false;
async function connect(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = e => { const packet = JSON.parse(e.data); if (packet.id) {
        const waiter = pending.get(packet.id);
        if (waiter) {
            pending.delete(packet.id);
            clearTimeout(waiter.timer);
            packet.error ? waiter.reject(Error(packet.error.message)) : waiter.resolve(packet.result);
        }
    }
    else if (packet.method === 'Runtime.exceptionThrown')
        results.errors.push(packet.params.exceptionDetails); };
    const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout ' + method)); }, 15000); pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => { const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (response.exceptionDetails)
        throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text); return response.result?.value; };
    return { call, evaluate, close: () => ws.close() };
}
async function until(expression, label) { for (let n = 0; n < 100; n++) {
    if (await client.evaluate(expression))
        return;
    await delay(100);
} throw Error('Timeout: ' + label); }
function check(name, ok, detail) { assert.equal(ok, true, name + ' [' + JSON.stringify(detail) + ']'); results.checks.push({ name, pass: true }); console.log('PASS ' + name); }
async function measure() { return JSON.parse(await client.evaluate('JSON.stringify(__fixture.measure())')); }
async function viewport(width, height) { await client.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); }
const historyClosed = () => until("!document.querySelector('[data-swarm-history-loading]')", 'the saved history sheet closes');
async function screenshot(name) { await historyClosed(); const shot = await client.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(artifact, name), Buffer.from(shot.data, 'base64')); }
async function layoutFrames() {
    await client.evaluate('new Promise(resolve=>{let n=8;function step(){if(--n)requestAnimationFrame(step);else resolve(true)}requestAnimationFrame(step)})');
}
async function resizeCycles() {
    let restored;
    for (let cycle = 0; cycle < 3; cycle++) {
        for (const [w, h] of [[1600, 900], [1000, 700], [800, 700], [600, 700], [480, 700], [320, 640], [1600, 900]]) {
            await viewport(w, h);
            await layoutFrames();
            const m = await measure();
            results.measurements.push({ tag: `resize ${cycle} at ${w}`, ...m });
            const wrapAllowance = w <= 600 ? Math.min(60, Math.max(0, m.header.center - 30)) : 0;
            check(`resize ${cycle} at ${w}: title and controls remain bounded and readable`, m.header.identity >= Math.min(240, w - 30) && m.header.name <= 40 && m.header.row < 180 + wrapAllowance && m.header.overflow <= 1, m.header);
            if (w >= 1000) check(`resize ${cycle} at ${w}: cards fit final visible dimensions`, m.inside && m.clear, m);
            if (cycle === 0 && w === 600) await screenshot('resize-600.png');
        }
        const before = await measure();
        await client.evaluate("document.getElementById('root').style.display='none';true");
        await layoutFrames();
        const hidden = await client.evaluate("({w:document.querySelector('.ssb-canvas').clientWidth,h:document.querySelector('.ssb-canvas').clientHeight,zoom:parseInt(document.querySelector('.ssv-readout').textContent,10)/100})");
        check(`resize ${cycle}: zero container preserves the last fit`, hidden.w === 0 && hidden.h === 0 && hidden.zoom === before.zoom, hidden);
        await client.evaluate("document.getElementById('root').style.display='';true");
        await layoutFrames();
        const after = await measure();
        check(`resize ${cycle}: restore returns to the final visible size`, after.inside && after.clear && after.zoom === before.zoom && JSON.stringify(after.stage) === JSON.stringify(before.stage), after);
        if (restored) check(`resize ${cycle}: no accumulated drift`, after.zoom === restored.zoom && JSON.stringify(after.stage) === JSON.stringify(restored.stage), after);
        restored = after;
    }
    await client.evaluate("document.querySelector('.ssv-panel-view').style.width='600px';true");
    await layoutFrames();
    const pane = await measure();
    check('resizing the panel without the window reflows the header', pane.header.identity >= 240 && pane.header.name <= 40 && pane.header.overflow <= 1, pane.header);
    await client.evaluate("document.querySelector('.ssv-panel-view').style.width='';true");
    await layoutFrames();
    for (const scale of [0.8, 1.25, 1]) {
        await client.evaluate(`document.body.style.zoom=${scale};true`);
        await layoutFrames();
        const m = await measure();
        results.measurements.push({ scale, ...m });
        check(`app scale ${scale}: header and cards stay in their room`, m.header.overflow <= 1 && m.header.name <= 50 && m.inside && m.clear, m);
    }
}
async function handView() {
    const zoomIn = () => client.evaluate('document.querySelector(".ssv-camera button[aria-label=\'Zoom in\']").click();true');
    const refit = () => client.evaluate('document.querySelector(".ssv-camera button[aria-label=\'Fit to content\']").click();true');
    const seen = () => client.evaluate('__fixture.onStage()');
    await viewport(1500, 900);
    await client.evaluate('__fixture.setSwarm(__fixture.mk(5,{handoff:true}));true');
    await layoutFrames();
    await refit();
    await delay(SETTLE_MS);
    const start = await seen();
    for (let press = 0; press < 3; press++) { await zoomIn(); await layoutFrames(); }
    const three = await seen();
    check(`three presses of Zoom in reach ${three.zoom} with every card still more than half on the stage`, Math.abs(three.zoom - start.zoom * 1.1 ** 3) <= 0.011 && three.seen === three.of, three);
    check('and the top of the board stays where it stood', Math.abs(three.top - start.top) <= 1, { start, three });
    for (let press = 0; press < 5; press++) { await zoomIn(); await layoutFrames(); }
    const most = await seen();
    check(`at the top of the zoom (${most.zoom}) the board has not climbed out of the stage`, most.zoom === 2 && most.top >= most.stageTop && most.seen >= 2, most);
    await refit();
    await delay(SETTLE_MS);
    for (let press = 0; press < 3; press++) { await zoomIn(); await layoutFrames(); }
    const held = await seen();
    await viewport(1300, 900);
    await delay(SETTLE_MS);
    const resized = await seen();
    check('a zoom made by hand outlives a resize of the window', resized.zoom === held.zoom, { held, resized });
    await client.evaluate('__fixture.setSwarm(__fixture.mk(6,{handoff:true}));true');
    await delay(SETTLE_MS);
    const grown = await seen();
    check('and an agent joining the swarm', grown.of === 6 && grown.zoom === held.zoom, { held, grown });
    await refit();
    await delay(SETTLE_MS);
    const fitted = await seen();
    check('Fit takes the board back after all of that', fitted.zoom <= 1 && fitted.seen === fitted.of, fitted);
    await historyClosed();
    const air = await client.evaluate("(()=>{const c=document.querySelector('.ssb-canvas').getBoundingClientRect();const low=Math.max(...[...document.querySelectorAll('.ssb-tile')].map(e=>e.getBoundingClientRect().bottom));return{x:c.left+c.width/2,y:low+14}})()");
    await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...air });
    await client.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...air, button: 'left', clickCount: 1 });
    await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: air.x + 100, y: air.y - 60, button: 'left', buttons: 1 });
    await client.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: air.x + 100, y: air.y - 60, button: 'left', clickCount: 1 });
    await delay(150);
    const panned = await seen();
    await viewport(1400, 900);
    await delay(SETTLE_MS);
    const panResized = await seen();
    const shift = t => t.match(/matrix\((.+)\)/)[1].split(',').slice(4).map(Number);
    check('a pan made by hand outlives a resize of the window', Math.hypot(shift(panned.transform)[0] - shift(panResized.transform)[0], shift(panned.transform)[1] - shift(panResized.transform)[1]) < 1, { panned, panResized });
    await refit();
    await delay(SETTLE_MS);
    for (let press = 0; press < 3; press++) { await zoomIn(); await layoutFrames(); }
    await client.evaluate('__fixture.setSwarm({...__fixture.mk(5,{handoff:true}),createdAt:Date.now()});true');
    await delay(SETTLE_MS);
    const another = await seen();
    check('another swarm opening in the view starts from a fit, not from the last hand zoom', another.zoom <= 1 && another.seen === another.of, another);
    await client.evaluate('__fixture.setSwarm(__fixture.mk(5,{handoff:true}));true');
    await viewport(320, 640);
    await layoutFrames();
}
async function tightBoards() {
    await client.evaluate(`(()=>{const ta=document.querySelector('.ssk-input-wrap textarea');const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;set.call(ta,'');ta.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    await layoutFrames();
    for (const [w, h] of [[1100, 900], [1500, 500]]) {
        await viewport(w, h);
        await client.evaluate('__fixture.setSwarm(__fixture.mk(30,{handoff:true}));true');
        await delay(SETTLE_MS);
        const cut = await client.evaluate("[...document.querySelectorAll('.ssb-tile-name')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)");
        check(`thirty agents at ${w}x${h} all keep their names whole`, cut.length === 0, cut);
    }
    check('a tile says its own name however tight it is', await client.evaluate("[...document.querySelectorAll('.ssb-tile[data-graph-node]')].every(c=>c.title===c.querySelector('.ssb-tile-name').textContent)"));
    await viewport(1500, 900);
    await client.evaluate('__fixture.setSwarm(__fixture.mk(5,{handoff:true}));true');
    await delay(SETTLE_MS);
    await historyClosed();
    const tiles = await client.evaluate("[...document.querySelectorAll('.ssb-tile')].map(c=>{const r=c.getBoundingClientRect();return{name:c.querySelector('.ssb-tile-name').textContent,x:r.left+r.width/2,y:r.top+r.height/2}})");
    let opened = 0;
    for (const t of tiles) {
        await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: t.x, y: t.y });
        await delay(260);
        const pop = await client.evaluate("(()=>{const p=document.querySelector('.ssb-pop');if(!p)return null;const r=p.getBoundingClientRect(),c=document.querySelector('.ssb-canvas').getBoundingClientRect();return{left:r.left,right:r.right,stageLeft:c.left,stageRight:c.right,text:p.textContent}})()");
        if (pop) {
            opened++;
            check(`the pop of ${t.name} stays on the stage`, pop.left >= pop.stageLeft && pop.right <= pop.stageRight, pop);
            check(`and it names ${t.name}`, pop.text.includes(t.name), pop);
        }
        await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
        await delay(190);
    }
    check('the pops were really opened', opened >= 3, opened);
    for (const [w, h] of [[480, 500], [480, 460], [480, 420]]) {
        await viewport(w, h);
        await delay(SETTLE_MS);
        const m = await measure();
        check(`at ${w}x${h} the board stands in the free room, clear of the composer`, m.inside && m.clear, m);
    }
    await viewport(1500, 900);
    await layoutFrames();
}
async function menuKeys() {
    const press = async (key, code, vk, text) => {
        await client.call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
        await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
        await layoutFrames();
    };
    const open = async () => {
        await client.evaluate("[...document.querySelectorAll('.ssv-acts button')].find(b=>b.textContent.includes('Stop')).focus();true");
        await press('Enter', 'Enter', 13, '\r');
    };
    const item = () => client.evaluate("document.activeElement?.closest?.('[role=menu]')?document.activeElement.querySelector('b').textContent:null");
    const onStop = "!document.querySelector('[aria-label=\"Stop options\"]')&&document.activeElement.textContent.includes('Stop')";
    await open();
    check('a menu opened from the keyboard takes the focus on its first item', (await item()) === 'Let writes finish', await item());
    await press('ArrowDown', 'ArrowDown', 40);
    check('the down arrow walks it', (await item()) === 'Stop now', await item());
    await press('ArrowDown', 'ArrowDown', 40);
    check('and comes back round', (await item()) === 'Let writes finish', await item());
    await press('End', 'End', 35);
    check('End reaches the last item', (await item()) === 'Stop now', await item());
    await press('Home', 'Home', 36);
    check('Home reaches the first', (await item()) === 'Let writes finish', await item());
    await press('Escape', 'Escape', 27);
    check('Escape closes it and hands the focus back to its button', await client.evaluate(onStop));
    await open();
    await press('Tab', 'Tab', 9);
    check('Tab leaves the menu and closes it', await client.evaluate("!document.querySelector('[aria-label=\"Stop options\"]')"));
    await client.evaluate("document.activeElement?.blur?.();true");
}
async function blockedReasons() {
    await viewport(320, 640);
    await client.evaluate("__fixture.store.setState({sessions:[{id:'s0',isActive:true,pid:1}]});true");
    await client.evaluate(`(()=>{const s=__fixture.mk(5);s.tasks=s.tasks.map((t,i)=>i<2?{...t,status:'blocked',blockedReason:i===0?'Waiting for the parser ownership decision':undefined,notes:[{id:'unrelated',agentLabel:t.ownerAgentLabel,text:'An unrelated old progress note',timestamp:Date.now()-5000}]}:t);__fixture.setSwarm(s);return true})()`);
    await layoutFrames();
    await client.evaluate("document.querySelector('.ssv-blocked-count').focus();true");
    check('the blocked count is keyboard focusable', await client.evaluate("document.activeElement===document.querySelector('.ssv-blocked-count')"));
    await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until("!!document.querySelector('.ssv-blocked-dialog')", 'blocked reasons open from keyboard');
    const popup = await client.evaluate(`(()=>{const e=document.querySelector('.ssv-blocked-dialog'),r=e.getBoundingClientRect();return{text:e.textContent,left:r.left,right:r.right,bottom:r.bottom,focused:e.contains(document.activeElement)}})()`);
    check('blocked reveal names the task, owner and recorded reason', popup.text.includes('Task for Coordinator') && popup.text.includes('Coordinator') && popup.text.includes('Waiting for the parser ownership decision'), popup);
    check('missing blocking reason is explicit and an unrelated note is never guessed', popup.text.includes('Nobody said why this is blocked.') && !popup.text.includes('An unrelated old progress note'), popup);
    check('blocked reveal fits a narrow panel and receives keyboard focus', popup.left >= 0 && popup.right <= 320 && popup.bottom <= 640 && popup.focused, popup);
    await screenshot('blocked-reasons-320.png');
    await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await layoutFrames();
    check('Escape dismisses the reveal and returns focus to the count', await client.evaluate("!document.querySelector('.ssv-blocked-dialog') && document.activeElement===document.querySelector('.ssv-blocked-count')"));
    await client.evaluate("document.querySelector('.ssv-blocked-count').click();true");
    await layoutFrames();
    await client.evaluate("document.querySelector('.ssv-blocked-list button').click();true");
    await layoutFrames();
    check('the owner link selects that agent in the terminal view', await client.evaluate("!document.querySelector('.ssv-blocked-dialog') && !!document.querySelector('.ssv-terminals:not(.is-parked) .ssv-tile.is-selected')"));
    await client.evaluate("document.querySelector('[data-view=board]').click();__fixture.store.setState({sessions:[]});__fixture.setSwarm(__fixture.mk(5,{handoff:true}));true");
    await viewport(1600, 900);
    await layoutFrames();
    check('zero blocked tasks is plain text with no dead control', await client.evaluate("!document.querySelector('.ssv-blocked-count') && document.querySelector('.ssv-tasks').textContent.includes('0 blocked')"));
    const spaced = await client.evaluate("(()=>{const t=document.querySelector('.ssv-tally'),rest=[...t.children].slice(1),tasks=document.querySelector('.ssv-tasks');return{dots:rest.filter(e=>getComputedStyle(e,'::before').content!=='none').length,gaps:rest.map(e=>Math.round(e.getBoundingClientRect().left-e.previousElementSibling.getBoundingClientRect().right)),taskGap:getComputedStyle(tasks).columnGap,text:t.textContent+tasks.textContent}})()");
    check('the counts stand apart by a gap, with no dot between them', spaced.dots === 0 && spaced.gaps.length > 0 && spaced.gaps.every(g => g === 14) && spaced.taskGap === '14px' && !spaced.text.includes('·'), spaced);
}
async function resourceTally() {
    await viewport(480, 700);
    await client.evaluate(`(()=>{const s=__fixture.mk(3);s.agents[0]={...s.agents[0],status:'waiting',scheduling:'parked',cooperativeHandoff:false,handoffReason:'This CLI has no cooperative handoff.'};s.agents[1]={...s.agents[1],sessionId:undefined,scheduling:'queued',resourceReason:'Windows commit reserve needs 768 MiB more headroom'};s.agents[2]={...s.agents[2],sessionId:undefined,scheduling:'parked'};__fixture.setSwarm(s);return true})()`);
    await layoutFrames();
    const tally = await client.evaluate(`(()=>{const e=document.querySelector('.ssv-tally'),note=e.querySelector('[role="status"]');return{text:e.textContent,note:note?.textContent,title:note?.title}})()`);
    check('resource banner identifies the queued worker and actual admission constraint', tally.note.includes('Builder 1: Windows commit reserve needs 768 MiB more headroom'), tally);
    check('resource banner describes automatic retry and resident memory honestly', tally.note.includes('Studio keeps checking') && tally.title.includes('Open sessions still use memory') && !/to exit|stop its CLI|supported provider/.test(tally.text), tally);
    check('resident parked sessions wait while detached checkpoints count separately', tally.text.includes('1 waiting') && tally.text.includes('1 on disk') && tally.text.includes('1 queued') && !tally.text.includes('working'), tally);
    await screenshot('resource-queue-480.png');
}
async function statusTicker() {
    await viewport(1600, 900);
    await client.evaluate("(()=>{const s=__fixture.mk(3);s.agents[0]={...s.agents[0],sessionId:undefined,scheduling:'queued',resourceReason:'Waiting for assigned work. '+ 'Full admission detail. '.repeat(35)+'END OF COMPLETE REASON'};s.agents[1].usage={total:1500,output:500};__fixture.store.setState({sessions:s.agents.slice(1).map(a=>({id:a.sessionId,isActive:true,pid:1}))});__fixture.setSwarm(s);return true})()");
    await layoutFrames();
    const bounds = await client.evaluate("(()=>{const e=document.querySelector('.ssv-tally-note'),v=e.querySelector('.ssv-status-viewport'),t=e.querySelector('.ssv-status-track'),c=e.querySelector('.ssv-status-copy');return{width:e.getBoundingClientRect().width,full:c.textContent,title:e.title,overflow:getComputedStyle(v).overflowX,ellipsis:getComputedStyle(v).textOverflow,animation:getComputedStyle(t).animationName,duplicate:e.querySelectorAll('[aria-hidden=true]').length,tabIndex:v.tabIndex,lowCpu:document.documentElement.hasAttribute('data-low-cpu'),row:document.querySelector('.ssv-run').getBoundingClientRect().height}})()");
    check('status keeps the entire long reason and admission sentence in one accessible copy', bounds.full===bounds.title && bounds.full.includes('END OF COMPLETE REASON') && bounds.full.endsWith('Open sessions still use memory.') && bounds.duplicate===1, bounds);
    check('ticker clips a bounded viewport without ellipsis and animates even in low-CPU mode', bounds.width<=300 && bounds.overflow==='hidden' && bounds.ellipsis!=='ellipsis' && bounds.animation==='ssv-status-scroll' && bounds.lowCpu, bounds);
    const timeline = await client.evaluate("(()=>{const t=document.querySelector('.ssv-status-track'),a=t.getAnimations()[0],copies=t.children;const tiles=()=>[...document.querySelector('.ssv-tally').children].filter(e=>!e.classList.contains('ssv-tally-note')).map(e=>({text:e.textContent,x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y}));a.pause();const d=a.effect.getTiming().duration;const x=()=>new DOMMatrixReadOnly(getComputedStyle(t).transform).m41;a.currentTime=0;const start=x(),before=tiles();a.currentTime=d/2;const middle=x();a.currentTime=d-1;const last=x();return{start,middle,last,half:t.getBoundingClientRect().width/2,copy:copies[0].getBoundingClientRect().width,same:JSON.stringify(before)===JSON.stringify(tiles())}})()");
    check('full phrase moves right to left and repeat joins at exactly one copy width', timeline.middle<timeline.start && timeline.last<timeline.middle && Math.abs(timeline.half-timeline.copy)<1 && Math.abs(timeline.last+timeline.copy)<1, timeline);
    check('working and generated counts stay fixed throughout the animation', timeline.same, timeline);
    await screenshot('status-ticker-1600.png');
    await client.call('Emulation.setFocusEmulationEnabled', {enabled: true});
    await client.evaluate("document.querySelector('.ssv-status-viewport').focus();true");
    await layoutFrames();
    const focus = await client.evaluate("(()=>{const v=document.querySelector('.ssv-status-viewport'),t=v.querySelector('.ssv-status-track');v.scrollLeft=v.scrollWidth;return{animation:getComputedStyle(t).animationName,scroll:v.scrollLeft,duplicate:getComputedStyle(t.children[1]).display,focused:document.activeElement===v,row:document.querySelector('.ssv-run').getBoundingClientRect().height}})()");
    check('keyboard focus stops motion and can scroll to the end without moving the row', focus.focused && focus.animation==='none' && focus.scroll>0 && focus.duplicate==='none' && focus.row===bounds.row, focus);
    await client.evaluate("document.activeElement.blur();true");
    await client.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await layoutFrames();
    const reduced = await client.evaluate("(()=>{const v=document.querySelector('.ssv-status-viewport'),t=v.querySelector('.ssv-status-track');v.scrollLeft=v.scrollWidth;return{animation:getComputedStyle(t).animationName,overflow:getComputedStyle(v).overflowX,scroll:v.scrollLeft,duplicate:getComputedStyle(t.children[1]).display}})()");
    check('reduced motion exposes the full static sentence through horizontal scrolling', reduced.animation==='none' && reduced.overflow==='auto' && reduced.scroll>0 && reduced.duplicate==='none', reduced);
    await screenshot('status-ticker-reduced-motion.png');
    await client.call('Emulation.setEmulatedMedia',{features:[]});
    for (const width of [1000, 480, 320]) {
        await viewport(width, 700);
        await layoutFrames();
        const fit=await client.evaluate("(()=>{const e=document.querySelector('.ssv-tally-note'),v=e.querySelector('.ssv-status-viewport'),b=v.getBoundingClientRect(),t=document.querySelector('.ssv-tally'),r=t.getBoundingClientRect(),h=document.querySelector('.ssv-bar');return{width:b.width,left:b.left,right:b.right,tallyRight:r.right,tallyOverflow:t.scrollWidth-t.clientWidth,headerOverflow:h.scrollWidth-h.clientWidth}})()");
        check('queued status remains visible and counts fit at '+width+'px', fit.width>=40 && fit.right<=fit.tallyRight+1 && fit.left>=0 && fit.right<=width && fit.tallyOverflow<=1 && fit.headerOverflow<=1, fit);
        await screenshot('status-ticker-'+width+'.png');
    }
}
async function providerTally() {
    await viewport(1000, 700);
    await client.evaluate(`(()=>{const s=__fixture.mk(4);s.agents[0]={...s.agents[0],scheduling:'queued',providerState:'rate-limited',providerReason:'Usage limit reached'};s.agents[1]={...s.agents[1],providerState:'awaiting-input',providerReason:'Approve the pending prompt'};s.agents[2]={...s.agents[2],status:'idle',scheduling:'parked'};s.agents[3]={...s.agents[3],status:'idle',scheduling:'queued'};__fixture.store.setState({sessions:s.agents.map(a=>({id:a.sessionId,isActive:true,pid:1}))});__fixture.setSwarm(s);return true})()`);
    await layoutFrames();
    const state = await client.evaluate(`({runtime:document.querySelector('.ssv-runtime').textContent,tally:document.querySelector('.ssv-tally').textContent,tiles:[...document.querySelectorAll('.ssv-tile-head span')].map(e=>e.textContent)})`);
    check('provider and scheduler pauses override stale running counts', state.tally.includes('1 rate limited') && state.tally.includes('1 awaiting input') && state.tally.includes('1 waiting') && state.tally.includes('1 queued') && !state.tally.includes('working') && !state.tally.includes('Coordinator:'), state);
    check('header explains the provider limit instead of claiming running', state.runtime === 'Waiting on provider limit', state);
    check('terminal tiles use the shared provider and scheduler projection', JSON.stringify(state.tiles) === JSON.stringify(['rate limited', 'awaiting input', 'parked', 'Waiting for resources']), state);
    await screenshot('provider-pauses.png');
    await client.evaluate(`(()=>{const s=__fixture.swarm;__fixture.setSwarm({...s,agents:s.agents.map((a,i)=>i===0?{...a,providerState:'awaiting-input'}:a)});return true})()`);
    await layoutFrames();
    check('awaiting input has its own runtime wording', await client.evaluate("document.querySelector('.ssv-runtime').textContent==='Awaiting input'"));
    await client.evaluate(`(()=>{const s=__fixture.swarm;__fixture.setSwarm({...s,agents:s.agents.map((a,i)=>i===0?{...a,providerState:null,scheduling:'admitted'}:a)});return true})()`);
    await layoutFrames();
    check('clearing provider state restores a genuinely running count', await client.evaluate("document.querySelector('.ssv-runtime').textContent==='Running' && document.querySelector('.ssv-tally').textContent.includes('1 working')"));
}
async function taskDetail() {
    await viewport(1000, 760);
    await client.evaluate('__fixture.mountPlan();true');
    await until('document.querySelectorAll(".sspb-card").length===3', 'board detail fixture mounted');
    await client.evaluate(`(()=>{
      const f=__fixture;
      f.detailTitle='Complete task title '+ 'long-title-'.repeat(30)+' TITLE-END';
      f.detailDescription=Array.from({length:100},(_,i)=>'Paragraph '+i+': '+'Full description text '.repeat(8)).join('\\n\\n')+' DESCRIPTION-END';
      f.detailAcceptance='Acceptance line one\\n'+ 'All requirements remain readable. '.repeat(90)+' ACCEPTANCE-END';
      f.detailNotes=[4,1,3,0,2].map(i=>({id:'note-'+i,agentLabel:'Builder '+i,text:'Note '+i+'\\n'+'Complete note text '.repeat(40)+' NOTE-END-'+i,timestamp:100+i}));
      f.setPlan(s=>({...s,swarm:{...s.swarm,tasks:s.swarm.tasks.map(t=>t.id==='reveal-12'?{...t,title:f.detailTitle,status:'blocked',description:f.detailDescription,acceptanceCriteria:[f.detailAcceptance],blockedReason:'Waiting for the recorded dependency decision.',dependsOn:['reveal-0','missing-dependency'],ownedFiles:['src/'+ 'long-path/'.repeat(25)+'file.ts'],notes:f.detailNotes}:t)}}));
      return true;
    })()`);
    await layoutFrames();
    const before = await client.evaluate(`({pane:document.querySelector('.ssd-pane').getBoundingClientRect().height,ancestor:document.getElementById('plan-ancestor').scrollTop})`);
    await client.evaluate(`document.querySelector('.sspb-card[title="Reveal task 12"]').focus({preventScroll:true});true`);
    await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await layoutFrames();
    check('Enter on a board card opens a modal full-task detail', await client.evaluate(`!!document.querySelector('dialog.ssg-detail[open]') && document.querySelector('.ssg-detail').matches(':modal')`));
    check('detail retains the complete title, description and multiline acceptance text', await client.evaluate(`(()=>{const d=document.querySelector('.ssg-detail');return d.querySelector('h2').textContent===__fixture.detailTitle&&[...d.querySelectorAll('p')].some(e=>e.textContent===__fixture.detailDescription)&&[...d.querySelectorAll('li')].some(e=>e.textContent===__fixture.detailAcceptance)})()`));
    check('detail shows owner, blocked status, recorded reason and dependencies', await client.evaluate(`(()=>{const s=document.querySelector('.ssg-detail').textContent;return ['Owner','Coordinator','Status','Blocked','Waiting for the recorded dependency decision.','Reveal task 0','missing-dependency'].every(t=>s.includes(t))&&!s.includes('swarm.taskDetail.')})()`));
    check('legacy Serbian preference still renders English detail and Close labels', await client.evaluate(`localStorage.getItem('spale_lang')==='en'&&document.querySelector('.ssg-detail-head').textContent==='Task details'&&document.querySelector('.ssg-detail button').getAttribute('aria-label')==='Close'`));
    check('all notes appear in chronological order with their full text', await client.evaluate(`JSON.stringify([...document.querySelectorAll('.ssg-detail-notes p')].map(e=>e.textContent))===JSON.stringify([...__fixture.detailNotes].sort((a,b)=>a.timestamp-b.timestamp).map(n=>n.text))`));
    const bounds = await client.evaluate(`(()=>{const d=document.querySelector('.ssg-detail'),b=d.querySelector('.ssg-detail-body'),s=getComputedStyle(b),h=d.getBoundingClientRect();return{height:h.height,scrolls:b.scrollHeight>b.clientHeight,pane:document.querySelector('.ssd-pane').getBoundingClientRect().height,ancestor:document.getElementById('plan-ancestor').scrollTop,overflow:s.overflowY,focused:d.contains(document.activeElement),unclipped:[...b.querySelectorAll('h2,p,li')].every(e=>getComputedStyle(e).textOverflow!=='ellipsis'&&getComputedStyle(e).webkitLineClamp==='none')}})()`);
    check('long detail scrolls internally without growing or scrolling the pane', bounds.scrolls && bounds.overflow==='auto' && bounds.height<=728 && bounds.pane===before.pane && bounds.ancestor===before.ancestor && bounds.unclipped && bounds.focused, bounds);
    await screenshot('task-detail-long-top.png');
    await client.evaluate(`document.querySelector('.ssg-detail-body').focus();true`);
    await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    await delay(300);
    check('the last note is reachable by keyboard while Close remains visible', await client.evaluate(`(()=>{const d=document.querySelector('.ssg-detail'),b=d.querySelector('.ssg-detail-body'),last=d.querySelector('.ssg-detail-notes li:last-child p').getBoundingClientRect(),r=b.getBoundingClientRect(),c=d.querySelector('button').getBoundingClientRect();return b.scrollTop>0&&last.bottom<=r.bottom+1&&last.bottom>=r.top&&c.top>=0&&c.bottom<=innerHeight})()`));
    await viewport(320, 640);
    await layoutFrames();
    check('complete long text wraps inside a narrow detail dialog', await client.evaluate(`(()=>{const d=document.querySelector('.ssg-detail'),b=d.querySelector('.ssg-detail-body'),r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&b.scrollWidth<=b.clientWidth+1})()`));
    await client.evaluate(`document.querySelector('.ssg-detail-body').scrollTop=0;true`);
    await screenshot('task-detail-long-320.png');
    await client.evaluate(`document.querySelector('.ssg-detail button').focus();true`);
    await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', modifiers: 8, windowsVirtualKeyCode: 9 });
    await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', modifiers: 8, windowsVirtualKeyCode: 9 });
    check('keyboard focus remains inside the open detail', await client.evaluate(`document.querySelector('.ssg-detail').contains(document.activeElement)`));
    await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await layoutFrames();
    check('Escape dismisses detail and returns focus to its board card', await client.evaluate(`!document.querySelector('.ssg-detail')&&document.activeElement===document.querySelector('.sspb-card[title="Reveal task 12"]')`));
    await viewport(1000,760);
    await client.evaluate(`document.querySelector('.sspb-card[title="Reveal task 0"]').click();true`);
    await layoutFrames();
    check('a task with no notes states that explicitly', await client.evaluate(`document.querySelector('.ssg-detail').textContent.includes('No notes were recorded.')&&!document.querySelector('.ssg-detail-notes')`));
    await client.evaluate(`document.querySelector('.ssg-detail button').click();true`);
    await layoutFrames();
    check('Close returns focus without scrolling the enclosing pane', await client.evaluate(`!document.querySelector('.ssg-detail')&&document.activeElement===document.querySelector('.sspb-card[title="Reveal task 0"]')&&document.getElementById('plan-ancestor').scrollTop===${before.ancestor}`));
    await client.evaluate(`document.querySelector('.sspb-card[title="Reveal task 24"]').click();true`);
    await layoutFrames();
    await client.evaluate(`__fixture.setPlan(s=>({...s,swarm:{...s.swarm,tasks:s.swarm.tasks.filter(t=>t.id!=='reveal-24')}}));true`);
    await layoutFrames();
    check('removing an open task dismisses stale detail and restores focus to the pane', await client.evaluate(`!document.querySelector('.ssg-detail')&&document.activeElement===document.querySelector('.ssd-pane')`));
}

async function planReveal() {
    await viewport(1000, 760);
    await client.evaluate('__fixture.mountPlan();true');
    await until('document.querySelectorAll(".sspb-card").length===3', 'real plan and board cards mounted');
    await layoutFrames();
    await client.evaluate('document.getElementById("plan-ancestor").scrollTop=40;true');
    const click = async id => {
        await client.evaluate(`document.querySelector('.ssg-detail button')?.click();true`);
        await layoutFrames();
        await client.evaluate(`document.querySelector('.sspb-card[title="Reveal task ${id}"]').click();true`);
        await layoutFrames();
    };
    const measured = id => client.evaluate(`__fixture.planMeasure(${id})`);
    const initial = await measured(0);
    await click(0);
    const visible = await measured(0);
    check('clicking a visible board task opens it without scrolling', visible.visible && visible.open && visible.highlight && visible.scroll === initial.scroll && visible.ancestor === initial.ancestor, visible);
    await click(24);
    const lower = await measured(24);
    check('a collapsed offscreen board task is measured after expansion and revealed', lower.open && lower.highlight && lower.visible && lower.scroll > 0, lower);
    check('reveal moves only the plan list, just enough to show the heading', lower.ancestor === 40 && Math.abs(lower.bottom - lower.viewBottom) <= 1, lower);
    await screenshot('plan-reveal-bottom.png');
    await client.evaluate('document.querySelector(".ssg-plan").scrollTop=0;true');
    await click(24);
    const repeated = await measured(24);
    check('a second click on the same highlighted task reveals it again', repeated.visible && repeated.scroll > 0, repeated);
    await client.evaluate(`__fixture.setPlan(s=>({...s,swarm:{...s.swarm,tasks:s.swarm.tasks.map(t=>({...t,updatedAt:Date.now()}))}}));document.querySelector('.ssg-plan').scrollTop=0;true`);
    await layoutFrames();
    check('later plan events do not replay a consumed reveal', (await measured(24)).scroll === 0);
    await click(12);
    const long = await measured(12);
    check('a task taller than the viewport reveals its heading instead of blank detail space', long.visible && long.open && long.ancestor === 40, long);
    await click(0);
    const upper = await measured(0);
    check('an offscreen heading above the viewport moves to the nearest top edge', upper.visible && Math.abs(upper.top - upper.viewTop) <= 1, upper);
    await client.evaluate(`__fixture.setPlan(s=>({...s,focusTask:{id:'missing-task',at:Date.now()+1}}));true`);
    await layoutFrames();
    check('an unresolved task has no fallback scroll target', (await measured(0)).scroll === upper.scroll && (await measured(0)).ancestor === 40);
    await client.evaluate(`__fixture.setPlan(s=>({...s,focusTask:{id:'reveal-24',at:Date.now()+2}}));true`);
    await layoutFrames();
    check('external task links use the same measured reveal', (await measured(24)).visible);
    await client.evaluate(`__fixture.setPlan(s=>({...s,focusTask:undefined}));true`);
    await layoutFrames();
    await client.evaluate(`document.querySelector('.sspb-card[title="Reveal task 24"]').click();document.querySelector('.sspb-card[title="Reveal task 0"]').click();true`);
    await layoutFrames();
    check('rapid card selection reveals only the latest task', (await measured(0)).visible && (await measured(0)).highlight && !(await measured(24)).highlight);
    await client.evaluate(`document.querySelector('.ssg-plan').style.display='none';document.querySelector('.sspb-card[title="Reveal task 24"]').click();true`);
    await layoutFrames();
    check('a zero-sized target cannot scroll an enclosing pane', (await measured(24)).ancestor === 40);
    await client.evaluate(`document.querySelector('.ssg-plan').style.display='';__fixture.setPlan(s=>({...s}));true`);
    await layoutFrames();
    check('pending reveal resumes when the actual visible row registers', (await measured(24)).visible);
    await client.evaluate(`document.querySelector('.ssg-plan').scrollTop=0;document.querySelector('.sspb-card[title="Reveal task 24"]').click();__fixture.root.unmount();true`);
    await layoutFrames();
    check('unmount cancels a pending reveal', await client.evaluate('!document.querySelector(".ssg-plan")'));
}
async function stageBehaviour() {
    const ev = expression => client.evaluate(expression);
    const named = { Escape: [27, 'Escape'], Tab: [9, 'Tab'], ArrowRight: [39, 'ArrowRight'], ArrowLeft: [37, 'ArrowLeft'], ArrowDown: [40, 'ArrowDown'], Home: [36, 'Home'], End: [35, 'End'] };
    const key = async (name, modifiers = 0) => {
        const [vk, code] = named[name] ?? [name.toUpperCase().charCodeAt(0), 'Key' + name.toUpperCase()];
        await client.call('Input.dispatchKeyEvent', { type: named[name] ? 'rawKeyDown' : 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: vk, ...(named[name] ? {} : { text: name }) });
        await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers, windowsVirtualKeyCode: vk });
        await layoutFrames();
    };
    const mouse = (type, x, y, extra = {}) => client.call('Input.dispatchMouseEvent', { type, x, y, ...extra });
    const clickAt = async (x, y) => {
        await mouse('mouseMoved', x, y);
        await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 });
        await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
        await layoutFrames();
    };
    const clickOn = async find => {
        const at = await ev(`(()=>{const e=${find};if(!e)return null;const r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
        assert.ok(at, 'nothing to click: ' + find);
        await clickAt(at.x, at.y);
    };
    await ev(`(()=>{const base=()=>__fixture.mk(1);
      window.__team=(extra=[])=>{const s=base();const c=s.agents[0];const list=[['a0','Coordinator','coordinator'],['a1','Builder 1','builder'],['a2','Scout 1','scout'],['a3','Reviewer 1','reviewer'],['a4','Verifier 1','verifier'],['a5','Docs writer','custom'],...extra];
       const agents=list.map(([id,label,role])=>({...c,id,label,role,currentTaskId:'t-'+id,activityText:'Editing the parser and running its checks',cwd:'C:/fixture/project/src/'+id}));
       return{...s,agents,tasks:agents.map(a=>({...s.tasks[0],id:a.currentTaskId,title:'Task for '+a.label,ownerAgentLabel:a.label}))}};
      window.__builders=n=>{const s=base();const c=s.agents[0];return{...s,agents:[c,...Array.from({length:n},(_,i)=>({...c,id:'b'+(i+1),label:'Builder '+(i+1),role:'builder',currentTaskId:undefined}))]}};
      window.__tile=name=>[...document.querySelectorAll('.ssb-tile[data-graph-node]')].find(e=>e.querySelector('.ssb-tile-name').textContent===name);
      window.__clipped=()=>{const c=document.querySelector('.ssb-canvas').getBoundingClientRect();return[...document.querySelectorAll('.ssb-tile')].filter(e=>{const r=e.getBoundingClientRect();return r.left<c.left-1||r.right>c.right+1||r.top<c.top-1||r.bottom>c.bottom+1}).length};
      return true})()`);
    const open = async (make, w, h) => {
        await viewport(w, h);
        await ev(`__fixture.setSwarm(${make});true`);
        await delay(500);
        await historyClosed();
        await ev("document.querySelector('[aria-label=\"Fit to content\"]').click();true");
        await delay(450);
    };
    const zoom = () => ev("parseInt(document.querySelector('.ssv-readout').textContent,10)");
    const air = () => ev("(()=>{const c=document.querySelector('.ssb-canvas').getBoundingClientRect();const low=Math.max(...[...document.querySelectorAll('.ssb-tile')].map(e=>e.getBoundingClientRect().bottom));const dock=document.querySelector('.ssv-dockbar').getBoundingClientRect().top;return{x:Math.round(c.left+c.width/2),y:Math.round(Math.min(low+14,dock-6))}})()");
    const panes = () => ev("({dock:!!document.querySelector('.ssd'),tab:document.querySelector('.ssd')?.getAttribute('aria-label')??null,stop:!!document.querySelector('[aria-label=\"Stop options\"]'),targets:!!document.querySelector('.ssk-menu'),mission:!!document.querySelector('.ssv-mission-pop')})");
    const blur = () => ev('document.activeElement?.blur?.();true');
    const closeDock = async () => { if (await ev("!!document.querySelector('.ssd')")) { await blur(); await key('Escape'); } };
    const openRoster = async () => { await closeDock(); await blur(); await key('r'); };
    const picked = () => ev("!!document.querySelector('.ssb-tile[data-picked]')");

    const afterPress = async moved => {
        await open('__team()', 1500, 900);
        const at = await air();
        await mouse('mouseMoved', at.x, at.y);
        await mouse('mousePressed', at.x, at.y, { button: 'left', clickCount: 1 });
        if (moved) await mouse('mouseMoved', at.x + moved, at.y, { button: 'left', buttons: 1 });
        await mouse('mouseReleased', at.x + moved, at.y, { button: 'left', clickCount: 1 });
        await delay(120);
        await viewport(800, 500);
        await delay(600);
        return { zoom: await zoom(), clipped: await ev('__clipped()') };
    };
    const still = await afterPress(0);
    const shaken = await afterPress(1);
    check('a click that shook by a pixel leaves the board following the window', shaken.clipped === 0 && shaken.zoom === still.zoom, { still, shaken });

    await open('__team()', 1500, 900);
    await clickOn("document.querySelector('.ssv-mission')");
    const covering = await ev("(()=>{const b=document.querySelector('.ssv-mission-body').getBoundingClientRect();return document.elementFromPoint(b.left+12,b.top+8)?.className})()");
    check('the hint line does not paint over the open mission card', covering === 'ssv-mission-body', covering);
    await clickOn("document.querySelector('.ssv-mission')");

    const audit = async (make, w, h) => {
        await open(make, w, h);
        const tiles = await ev("[...document.querySelectorAll('.ssb-tile[data-graph-node]')].map(c=>{const r=c.getBoundingClientRect();return{name:c.querySelector('.ssb-tile-name').textContent,x:r.left+r.width/2,y:r.top+Math.min(10,r.height/2)}})");
        let opened = 0;
        for (const tile of tiles) {
            await mouse('mouseMoved', tile.x, tile.y);
            await delay(300);
            const pop = await ev("(()=>{const p=document.querySelector('.ssb-pop');if(!p)return null;const b=p.getBoundingClientRect(),top=document.querySelector('.ssv-stagebar').getBoundingClientRect(),foot=document.querySelector('.ssv-dockbar').getBoundingClientRect(),stage=document.querySelector('.ssb-canvas').getBoundingClientRect();return{top:b.top,bottom:b.bottom,left:b.left,right:b.right,roomTop:top.bottom,roomBottom:foot.top,stageLeft:stage.left,stageRight:stage.right,blocked:[...p.querySelectorAll('button')].filter(e=>{const q=e.getBoundingClientRect(),hit=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);return !hit||!e.contains(hit)}).map(e=>e.textContent.trim())}})()");
            if (pop) {
                opened++;
                check(`at ${w}x${h} the pop of ${tile.name} stands clear of the chrome`, pop.top >= pop.roomTop && pop.bottom <= pop.roomBottom && pop.left >= pop.stageLeft && pop.right <= pop.stageRight, pop);
                check(`and its buttons can be pressed`, pop.blocked.length === 0, pop);
            }
            await mouse('mouseMoved', 2, 2);
            await delay(210);
        }
        check(`at ${w}x${h} the pops were really opened`, opened === tiles.length, { opened, tiles: tiles.length });
    };
    await audit('__team()', 1500, 500);
    await audit("__team(Array.from({length:9},(_,i)=>['x'+i,'Builder '+(i+2),'builder']))", 2400, 500);
    await audit('__team()', 480, 900);
    await audit('__team()', 1100, 500);
    await open('__team()', 1500, 500);
    const scout = await ev("(()=>{const r=__tile('Scout 1').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+10}})()");
    await mouse('mouseMoved', scout.x, scout.y);
    await delay(300);
    await screenshot('stage-pop-1500x500.png');
    await mouse('mouseMoved', 2, 2);
    await delay(210);

    await open('__builders(10)', 1100, 700);
    for (let n = 0; n < 12; n++) { await ev("document.querySelector('[aria-label=\"Zoom in\"]').click();true"); await layoutFrames(); }
    await ev("document.querySelector('.ssv-readout').focus();true");
    for (let n = 0; n < 40; n++) {
        await key('Tab');
        if (await ev("document.activeElement===__tile('Builder 10')")) break;
    }
    await delay(150);
    const tabbed = await ev("(()=>{const c=document.querySelector('.ssb-canvas'),b=c.getBoundingClientRect(),r=document.activeElement.getBoundingClientRect(),top=document.querySelector('.ssv-stagebar').getBoundingClientRect().bottom,foot=document.querySelector('.ssv-dockbar').getBoundingClientRect().top;return{focused:document.activeElement===__tile('Builder 10'),scrollTop:c.scrollTop,scrollLeft:c.scrollLeft,top:r.top,bottom:r.bottom,left:r.left,right:r.right,roomTop:top,roomBottom:foot,stage:[b.left,b.right]}})()");
    check('Tab onto a tile off the stage moves the view, not the box the board is clipped by', tabbed.focused && tabbed.scrollTop === 0 && tabbed.scrollLeft === 0 && tabbed.top >= tabbed.roomTop && tabbed.bottom <= tabbed.roomBottom, tabbed);
    await blur();
    await key('f');
    await delay(500);
    const refit = await ev("(()=>{const t=__tile('Coordinator').getBoundingClientRect();return{top:t.top,bar:document.querySelector('.ssv-camera').getBoundingClientRect().bottom,scrollTop:document.querySelector('.ssb-canvas').scrollTop,clipped:__clipped()}})()");
    check('and F then shows the whole board, clear of the view bar', refit.top >= refit.bar && refit.scrollTop === 0 && refit.clipped === 0, refit);

    const stop = "[...document.querySelectorAll('.ssv-acts button')].find(b=>b.textContent.includes('Stop'))";
    await open('__team()', 1500, 900);
    await openRoster();
    await clickOn(stop);
    await key('Escape');
    let state = await panes();
    check('Esc on the Stop menu leaves the pane under it open', !state.stop && state.dock && state.tab === 'Roster', state);
    await closeDock();
    await clickOn("__tile('Builder 1')");
    await blur();
    await key('Escape');
    const heldPick = await picked();
    await clickOn(stop);
    await key('Escape');
    check('and the selection under it', heldPick && await picked());
    await blur();
    await key('Escape');
    await openRoster();
    await clickOn("document.querySelector('.ssk-target')");
    check('the target list opened', (await panes()).targets);
    await key('Escape');
    state = await panes();
    check('Esc closes the target list and not the pane behind it', !state.targets && state.dock, state);
    await clickOn("document.querySelector('.ssv-mission')");
    await ev(`(()=>{const t=document.querySelector('.ssv-rebrief textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'A draft');t.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    await blur();
    await key('Escape');
    state = await panes();
    check('Esc closes the mission card and not the pane behind it', !state.mission && state.dock, state);
    check('and hands the focus back to the mission line', await ev("document.activeElement===document.querySelector('.ssv-mission')"));
    await key('Escape');
    check('the next Esc closes the pane', !(await panes()).dock);
    await clickOn("document.querySelector('.ssv-mission')");
    check('and a draft is still there when the card opens again', (await ev("document.querySelector('.ssv-rebrief textarea').value")) === 'A draft');
    await clickOn("document.querySelector('.ssv-mission')");

    await blur();
    await key('r');
    const edge = "document.querySelector('.ssd-resize')";
    const width = () => ev("document.querySelector('.ssd').offsetWidth");
    check('the dock edge takes the focus', await ev(`${edge}.tabIndex===0&&${edge}.getAttribute('aria-valuenow')==='380'&&${edge}.getAttribute('aria-valuemin')==='352'`));
    await ev(`${edge}.focus();true`);
    await key('ArrowLeft');
    check('the left arrow widens the dock', (await width()) === 396, await width());
    check('and says so', await ev(`${edge}.getAttribute('aria-valuenow')==='396'`));
    await key('ArrowRight');
    await key('ArrowRight');
    check('the right arrow narrows it', (await width()) === 364, await width());
    await key('Home');
    check('Home takes it to its narrowest', (await width()) === 352, await width());
    await key('End');
    check('End takes it to its widest', (await width()) === 520, await width());
    check('the width is kept for next time', (await ev("localStorage.getItem('spale.swarm.dock-width')")) === '520');
    check('and the arrows on the edge picked nobody', !(await picked()));
    await ev("localStorage.removeItem('spale.swarm.dock-width');true");
    await ev("[...document.querySelectorAll('.ssv-view')].find(t=>t.textContent.includes('Roster')).focus();true");
    await key('ArrowRight');
    await layoutFrames();
    state = await ev("({tab:document.querySelector('.ssv-view.is-on').textContent.replace(/\\d+$/,''),focused:document.activeElement.textContent.replace(/\\d+$/,'')})");
    check('an arrow on a view walks the row and picks no agent', state.tab === 'Plan' && state.focused === 'Plan' && !(await picked()), state);
    await blur();
    await key('Escape');

    await clickOn("document.querySelector('.ssk-target')");
    const chroma = rgb => Math.max(...rgb) - Math.min(...rgb);
    for (const theme of ['dark', 'nocturne', 'graphite', 'light', 'chalk', 'void', 'pink', 'neon-rain', 'driftwood', 'kiln', 'glacier', 'acid', 'velvet', 'rosewood']) {
        await ev(`document.documentElement.setAttribute('data-theme',${JSON.stringify(theme)});true`);
        await layoutFrames();
        const read = await ev("(()=>{const canvas=document.createElement('canvas').getContext('2d');canvas.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();const hex=canvas.fillStyle;return{fill:getComputedStyle(document.querySelector('.ssk-row.is-on')).backgroundColor,accent:[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))}})()");
        const fill = read.fill.match(/[\d.]+/g).slice(0, 3).map(Number);
        check(`a selected row carries no accent in ${theme}`, chroma(fill) <= chroma(read.accent) / 2, read);
    }
    await ev("document.documentElement.setAttribute('data-theme','graphite');true");
    await key('Escape');

    for (const w of [1500, 1100, 760]) {
        await ev(`(()=>{const s=__team();s.messages=[{id:'m1',workspaceId:'ws',fromAgentLabel:'Builder 1',toAgentLabel:'Reviewer 1',type:'worker_done',content:'**Parser done** All checks pass.',timestamp:Date.now()-60000,read:true}];__fixture.setSwarm(s);return true})()`);
        await viewport(w, 900);
        await delay(300);
        await closeDock();
        await blur();
        await key('c');
        await delay(250);
        const run = await ev("(()=>{const r=document.querySelector('.ssc-run').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+10}})()");
        await mouse('mouseMoved', run.x, run.y);
        await delay(150);
        const reply = await ev("(()=>{const e=document.querySelector('.ssc-reply'),b=e.getBoundingClientRect(),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2),k=document.querySelector('.ssc-kind'),t=document.querySelector('.ssc-head time');return{shown:getComputedStyle(e).display!=='none'&&getComputedStyle(e).opacity==='1'&&e.contains(hit),kindWhole:k.scrollWidth<=k.clientWidth,timeHidden:getComputedStyle(t).visibility==='hidden'}})()");
        check(`Reply shows on a message at the default dock in a ${w} window`, reply.shown && reply.kindWhole && reply.timeHidden, reply);
        await mouse('mouseMoved', 2, 2);
        await delay(80);
        check('and the time is back when the pointer leaves', await ev("getComputedStyle(document.querySelector('.ssc-head time')).visibility==='visible'"));
        await blur();
        await key('Escape');
    }
    await viewport(1500, 900);
    await delay(200);
    const facts = await ev("[...['Builder 1','Reviewer 1','Scout 1']].map(n=>__tile(n).querySelector('.ssb-tile-facts')?.textContent??'')");
    check('mail between two agents counts on both tiles and on nobody else', facts[0].includes('1 msg') && facts[1].includes('1 msg') && !facts[2].includes('msg'), facts);

    const scale = () => ev("getComputedStyle(document.querySelector('.ssb-world')).transform.match(/matrix\\((.+?),/)[1]").then(Number);
    await open('__team()', 1500, 900);
    const point = await air();
    for (const [target, delta] of [[1, 2], [0.5, 4], [0.3, 8], [0.2, -10]]) {
        await ev("document.querySelector('[aria-label=\"Fit to content\"]').click();true");
        await delay(450);
        for (let n = 0; n < 60 && (await scale()) > target + 0.005; n++) { await ev("document.querySelector('[aria-label=\"Zoom out\"]').click();true"); await layoutFrames(); }
        const from = await scale();
        for (let n = 0; n < 40; n++) await mouse('mouseWheel', point.x, point.y, { deltaX: 0, deltaY: delta });
        await delay(120);
        const to = await scale();
        check(`forty small wheel steps of ${delta} move a zoom of ${from.toFixed(2)}`, Math.abs(to - from) > 0.03 && (delta > 0 ? to < from : to > from), { from, to });
    }
    await ev("document.querySelector('[aria-label=\"Fit to content\"]').click();true");
    await delay(450);

    const sizeOption = word => `[...document.querySelectorAll('[aria-label="Tile size options"] button')].find(b=>b.querySelector('b').textContent===${JSON.stringify(word)})`;
    await clickOn("document.querySelector('[aria-label=\"Tile size\"]')");
    check('the tile size control opens a menu of its three answers', (await ev(`document.querySelectorAll('[aria-label="Tile size options"] button').length`)) === 3);
    await clickOn(sizeOption('Small tiles'));
    await delay(300);
    check('Small tiles draws small tiles', await ev("!!document.querySelector('.ssb-tile[data-small]')"));
    await clickOn("document.querySelector('[aria-label=\"Tile size\"]')");
    await clickOn(sizeOption('Fit the room'));
    await delay(300);
    check('and Fit the room hands it back to the room', await ev("!document.querySelector('.ssb-tile[data-small]')"));
    await open("__team(Array.from({length:60},(_,i)=>['y'+i,'Builder '+(i+2),'builder']))", 900, 500);
    check('a room too small for full tiles gets small ones by itself', await ev("!!document.querySelector('.ssb-tile[data-small]')"));
    await open('__team()', 1500, 900);
    for (let n = 0; n < 16 && (await scale()) >= 0.56; n++) { await ev("document.querySelector('[aria-label=\"Zoom out\"]').click();true"); await layoutFrames(); }
    check('a zoom too small to read shows names alone', await ev("document.querySelector('.ssb-world').dataset.detail==='names'"));
    for (let n = 0; n < 16 && (await scale()) < 0.9; n++) { await ev("document.querySelector('[aria-label=\"Zoom in\"]').click();true"); await layoutFrames(); }
    check('and a readable one shows everything', await ev("document.querySelector('.ssb-world').dataset.detail===undefined"));

    await open('__team()', 1500, 900);
    await blur();
    const SHIFT = 8;
    const sizeNow = async () => { await delay(120); return ev("(()=>{const b=document.querySelector('[aria-label=\"Tile size\"]');return{chosen:b.classList.contains('is-on'),word:b.textContent,small:!!document.querySelector('.ssb-tile[data-small]')}})()"); };
    const press = async (name, modifiers, expected) => {
        await key(name, modifiers);
        const got = await sizeNow();
        check(`${modifiers ? 'Shift+L' : 'L'} gives ${expected.name}`, got.chosen === expected.chosen && got.word === expected.word && got.small === expected.small, got);
    };
    const full = { name: 'Full tiles', chosen: true, word: 'L', small: false };
    const small = { name: 'Small tiles', chosen: true, word: 'S', small: true };
    const room = { name: 'Fit the room', chosen: false, word: 'L', small: false };
    const sameSize = (got, want) => got.chosen === want.chosen && got.word === want.word && got.small === want.small;
    check('the room starts on full tiles here', sameSize(await sizeNow(), room), await sizeNow());
    await press('l', 0, small);
    await press('l', 0, full);
    await press('l', 0, small);
    await press('L', SHIFT, room);
    await press('L', SHIFT, room);
    await key('?');
    check('the list of keys has a row for L and for Shift L', await ev("(()=>{const k=[...document.querySelectorAll('.ssv-keys-row kbd')].map(e=>e.textContent);return k.includes('L')&&k.includes('Shift L')})()"));
    await key('Escape');
    check('and Esc shuts the list', await ev("!document.querySelector('.ssv-keys')"));

    const view = async () => { await delay(450); return ev("({zoom:parseInt(document.querySelector('.ssv-readout').textContent,10),transform:getComputedStyle(document.querySelector('.ssb-world')).transform,size:document.querySelector('[aria-label=\"Tile size\"]').textContent,chosen:document.querySelector('[aria-label=\"Tile size\"]').classList.contains('is-on')})"); };
    const sameView = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const pressAll = async () => { for (const name of ['0', '+', '-', 'l', 'f', '?']) await key(name); };

    await open('__builders(10)', 1100, 700);
    const beforeTerminals = await view();
    await clickOn("document.querySelector('[aria-label=\"Terminals\"]')");
    await blur();
    await pressAll();
    await key('Escape');
    check('Esc from Terminals goes straight back to the board after those keys', await ev("!!document.querySelector('.ssb-canvas')&&!document.querySelector('.ssv-keys')"));
    const afterTerminals = await view();
    check('board keys pressed on Terminals leave the board as it stood', sameView(beforeTerminals, afterTerminals), { beforeTerminals, afterTerminals });
    await viewport(1000, 640);
    await delay(600);
    check('and it still follows the window', (await ev('__clipped()')) === 0, await zoom());

    await open('__builders(10)', 480, 900);
    const beforeSheet = await view();
    await blur();
    await key('r');
    check('at 480 the Roster opens as a sheet over the board', await ev("(()=>{const d=document.querySelector('.ssd').getBoundingClientRect(),c=document.querySelector('.ssb-canvas').getBoundingClientRect();return d.left<=c.left+1&&d.right>=c.right-1})()"));
    await pressAll();
    await key('Escape');
    const afterSheet = await view();
    check('board keys pressed under a sheet leave the board as it stood', sameView(beforeSheet, afterSheet) && !(await ev("!!document.querySelector('.ssv-keys')")), { beforeSheet, afterSheet });
    check('and every tile is still on the stage', (await ev('__clipped()')) === 0);

    await open('__team()', 1500, 900);
    await blur();
    const besideBefore = await zoom();
    await key('r');
    check('at 1500 the Roster stands beside the board', await ev("document.querySelector('.ssd').getBoundingClientRect().left>=document.querySelector('.ssb-canvas').getBoundingClientRect().right-1"));
    await key('+');
    await delay(120);
    check('so the board keys still answer', (await zoom()) > besideBefore, { besideBefore, now: await zoom() });
    await key('0');
    await delay(120);
    check('all of them', (await zoom()) === 100, await zoom());
    await key('Escape');

    const reachable = () => ev(`(()=>{const pressable=e=>{const r=e.getBoundingClientRect();if(r.width<=0||r.height<=0||r.left<-0.5||r.right>innerWidth+0.5||r.top<-0.5||r.bottom>innerHeight+0.5)return false;const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!hit&&(hit===e||e.contains(hit))};const all=[...document.querySelectorAll('.ssv-mission,.ssv-acts button,.ssv-view')];return{count:all.length,lost:all.filter(e=>!pressable(e)).map(e=>e.getAttribute('aria-label')||e.textContent),overflow:document.querySelector('.ssv-bar').scrollWidth-document.querySelector('.ssv-bar').clientWidth,height:Math.round(document.querySelector('.ssv-header').getBoundingClientRect().height)}})()`);
    let controlCount = 0;
    for (const w of [1500, 1200, 1000, 800, 640, 480, 320]) {
        await open('__team()', w, 900);
        const read = await reachable();
        controlCount ||= read.count;
        check(`at ${w} every control of the frame is on screen and can be pressed`, read.count === controlCount && read.lost.length === 0 && read.overflow <= 1, read);
        await screenshot(`frame-${w}.png`);
    }
    await open('__team()', 1500, 900);
    await clickOn("document.querySelector('.ssv-mission')");
    await viewport(320, 700);
    await layoutFrames();
    const card = await ev("(()=>{const r=document.querySelector('.ssv-mission-pop').getBoundingClientRect();return{left:r.left,right:r.right,bottom:r.bottom}})()");
    check('the mission card fits a narrow pane', card.left >= 0 && card.right <= 320, card);
    await viewport(1500, 900);
    await key('Escape');

    await open('__team()', 1500, 900);
    await blur();
    const viewOn = () => ev("document.querySelector('.ssv-view.is-on')?.textContent??null");
    const views = "document.querySelector('.ssv-views')";
    const viewNamed = word => `[...document.querySelectorAll('.ssv-view')].find(v=>v.textContent.startsWith(${JSON.stringify(word)}))`;
    check('the views stand in the order a person reads them', (await ev(`[...${views}.children].map(v=>v.childNodes[0].textContent).join()`)) === 'Board,Roster,Plan,Chat,Activity,Memory,Git');
    check('and Board is on when nothing else is', (await viewOn()) === 'Board', await viewOn());
    await key('r');
    check('a pane lights its view and the row stays', (await viewOn()) === 'Roster' && (await ev("!!document.querySelector('.ssd')")), await viewOn());
    await screenshot('frame-dock.png');
    check('and the dock does not say the same words again', await ev("document.querySelectorAll('[role=tablist]').length===1&&!document.querySelector('.ssd-bar').textContent.includes('Roster')"));
    await clickOn(viewNamed('Roster'));
    check('a view pressed again closes', !(await ev("!!document.querySelector('.ssd')")) && (await viewOn()) === 'Board');
    await clickOn(viewNamed('Activity'));
    await clickOn(viewNamed('Board'));
    check('Board closes the pane', !(await ev("!!document.querySelector('.ssd')")) && (await viewOn()) === 'Board');
    await clickOn("document.querySelector('[aria-label=\"Terminals\"]')");
    check('with Terminals up no view is lit', (await viewOn()) === null, await viewOn());
    await clickOn(viewNamed('Board'));
    check('and Board comes back from them', (await ev("!!document.querySelector('.ssb-canvas')")) && (await viewOn()) === 'Board');
    await clickOn("__tile('Builder 1')");
    await blur();
    check('picking a tile opens its agent beside the board, with Board still lit', (await ev("document.querySelector('.ssd').getAttribute('aria-label')")) === 'Agent' && (await viewOn()) === 'Board');
    await clickOn(viewNamed('Roster'));
    await clickOn("document.querySelector('.ssd-agent')");
    check('and the dock can always go back to that agent', (await ev("document.querySelector('.ssd').getAttribute('aria-label')")) === 'Agent');
    await clickOn("document.querySelector('.ssd-close')");
    await blur();
    await key('Escape');

    await open('__team()', 1500, 900);
    await openRoster();
    const lead = await ev("(()=>{const r=__tile('Scout 1').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+10}})()");
    await mouse('mouseMoved', lead.x, lead.y);
    await mouse('mousePressed', lead.x, lead.y, { button: 'right', buttons: 2, clickCount: 1 });
    await mouse('mouseReleased', lead.x, lead.y, { button: 'right', clickCount: 1 });
    await layoutFrames();
    check('a right click opens the pop at once', await ev("!!document.querySelector('.ssb-pop')"));
    await key('Escape');
    state = await panes();
    check('Esc closes a pop opened by right click and not the pane behind it', !(await ev("!!document.querySelector('.ssb-pop')")) && state.dock, state);
    await mouse('mouseMoved', 2, 2);
    await delay(210);
    await blur();
    await key('Escape');

    await open('__team()', 1500, 900);
    await blur();
    await key('?');
    check('the list of keys opens on the board', await ev("!!document.querySelector('.ssv-keys')"));
    await clickOn("document.querySelector('[aria-label=\"Terminals\"]')");
    await blur();
    await key('?');
    await key('Escape');
    check('Esc on Terminals goes back to the board at once, whatever ? did', await ev("!!document.querySelector('.ssb-canvas')&&!document.querySelector('.ssv-keys')"));

    await open('__team()', 1500, 900);
    await blur();
    await key('?');
    const sheet = await ev("(()=>{const s=document.querySelector('.ssv-keys-sheet');return{doing:[...s.querySelectorAll('.ssv-keys-doing')].map(e=>e.textContent),rows:[...s.querySelectorAll('.ssv-keys-group')].map(g=>g.querySelectorAll('.ssv-keys-row').length),keys:[...s.querySelectorAll('kbd')].map(e=>e.textContent)}})()");
    check('the keys are grouped by what the person is doing', sheet.doing.length >= 4 && sheet.rows.every(n => n > 0), sheet);
    await screenshot('keys-list.png');
    check('and every key the board answers to is listed', ['← →', 'C', 'P', 'A', 'R', 'F', 'L', 'Shift L', 'Scroll', '+ −', '0', 'Esc', '?'].every(k => sheet.keys.includes(k)), sheet);
    await viewport(1500, 340);
    await delay(250);
    const shortList = await ev("(()=>{const s=document.querySelector('.ssv-keys-sheet'),b=s.getBoundingClientRect(),stage=document.querySelector('.ssv-keys').getBoundingClientRect();s.scrollTop=s.scrollHeight;const last=[...s.querySelectorAll('.ssv-keys-row')].pop().getBoundingClientRect();return{top:b.top,bottom:b.bottom,stageTop:stage.top,stageBottom:stage.bottom,scrolls:s.scrollHeight>s.clientHeight&&s.scrollTop>0,lastBottom:last.bottom}})()");
    check('in a short window the list scrolls inside the stage down to its last row', shortList.scrolls && shortList.top >= shortList.stageTop && shortList.bottom <= shortList.stageBottom && shortList.lastBottom <= shortList.bottom + 1, shortList);
    await viewport(1500, 900);
    await key('Escape');

    await open('__team()', 1500, 900);
    const enter = async () => {
        await client.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
        await client.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await layoutFrames();
    };
    for (const [label, word, end] of [['Zoom in', 'in', 200], ['Zoom out', 'out', 15]]) {
        await ev(`document.querySelector('[aria-label="${label}"]').focus();true`);
        const atEnd = () => ev(`document.querySelector('[aria-label="${label}"]').getAttribute('aria-disabled')==='true'`);
        for (let n = 0; n < 40 && !(await atEnd()); n++) await enter();
        const limit = await ev(`(()=>{const b=document.querySelector('[aria-label="${label}"]');return{focused:document.activeElement===b,marked:b.getAttribute('aria-disabled'),disabled:b.disabled}})()`);
        check(`pressing Zoom ${word} to its limit keeps the focus on it`, (await zoom()) === end && limit.focused && limit.marked === 'true' && limit.disabled === false, { limit, zoom: await zoom() });
        await enter();
        check('and one press more moves nothing', (await zoom()) === end, await zoom());
    }
    await blur();

    await open('__builders(10)', 1100, 700);
    for (let n = 0; n < 12; n++) { await ev("document.querySelector('[aria-label=\"Zoom in\"]').click();true"); await layoutFrames(); }
    await blur();
    const seenPick = () => ev("(()=>{const t=document.querySelector('.ssb-tile[data-picked]').getBoundingClientRect(),c=document.querySelector('.ssb-canvas').getBoundingClientRect(),top=document.querySelector('.ssv-stagebar').getBoundingClientRect().bottom,foot=document.querySelector('.ssv-dockbar').getBoundingClientRect().top;return{name:document.querySelector('.ssb-tile[data-picked] .ssb-tile-name').textContent,left:t.left,right:t.right,top:t.top,bottom:t.bottom,roomLeft:c.left,roomRight:c.right,roomTop:top,roomBottom:foot}})()");
    let reached = 0;
    for (let step = 0; step < 11; step++) {
        await key('ArrowRight');
        await delay(700);
        const at = await seenPick();
        const across = at.left >= at.roomLeft - 1 && (at.right <= at.roomRight + 1 || at.right - at.left > at.roomRight - at.roomLeft);
        if (across && at.top >= at.roomTop - 1 && at.bottom <= at.roomBottom + 1) reached++;
        else check(`the arrows bring ${at.name} into view`, false, at);
    }
    check('the arrows brought every tile they reached into view', reached === 11, reached);
    await closeDock();

    await open('__team([["x1","Builder 2","builder"]])', 1500, 900);
    await ev("document.querySelector('[aria-label=\"Tile size\"]').focus();true");
    const walked = [];
    for (let n = 0; n < 7; n++) { await key('Tab'); walked.push(await ev("document.activeElement.querySelector?.('.ssb-tile-name')?.textContent??document.activeElement.textContent")); }
    check('Tab goes from the view controls to the top strip, then down each lane from the left', walked.join() === 'Coordinator,Builder 1,Builder 2,Scout 1,Reviewer 1,Verifier 1,Docs writer', walked);
    await blur();

    await open('__team()', 1000, 800);
    await blur();
    await key('r');
    const grab = await ev("(()=>{const r=document.querySelector('.ssd-resize').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await mouse('mouseMoved', grab.x, grab.y);
    await mouse('mousePressed', grab.x, grab.y, { button: 'left', buttons: 1, clickCount: 1 });
    await mouse('mouseMoved', grab.x - 500, grab.y, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', grab.x - 500, grab.y, { button: 'left', clickCount: 1 });
    await layoutFrames();
    const dragged = await ev("({now:document.querySelector('.ssd').offsetWidth,view:document.querySelector('.ssv-body').clientWidth,said:Number(document.querySelector('.ssd-resize').getAttribute('aria-valuenow')),kept:Number(localStorage.getItem('spale.swarm.dock-width'))})");
    check('dragging the dock edge stops at 45% of the view, and that is the width kept', dragged.now === Math.floor(dragged.view * 0.45) && dragged.said === dragged.now && dragged.kept === dragged.now, dragged);
    const edgeSays = () => ev("(()=>{const e=document.querySelector('.ssd-resize');return{now:Number(e.getAttribute('aria-valuenow')),least:Number(e.getAttribute('aria-valuemin')),most:Number(e.getAttribute('aria-valuemax')),shown:document.querySelector('.ssd').offsetWidth,view:document.querySelector('.ssv-body').clientWidth}})()");
    await viewport(1000, 800);
    await layoutFrames();
    let said = await edgeSays();
    check('the edge reports the 45% cap as its real limit', said.most === Math.floor(said.view * 0.45) && said.now === said.shown && said.now <= said.most, said);
    await viewport(800, 800);
    await layoutFrames();
    said = await edgeSays();
    check('a narrower window moves the limit and the width with nothing pressed', said.most === Math.floor(said.view * 0.45) && said.now === said.shown && said.now === said.most && said.least <= said.most, said);
    await ev(`${edge}.focus();true`);
    await key('ArrowRight');
    check('an arrow steps from the width on screen', (await edgeSays()).shown === said.shown - 16 || (await edgeSays()).shown === said.least, await edgeSays());
    await viewport(1500, 800);
    await layoutFrames();
    said = await edgeSays();
    check('a wider window moves the limit to the ceiling', said.most === 520 && said.now === said.shown, said);
    await ev("localStorage.removeItem('spale.swarm.dock-width');true");
    await blur();
    await key('Escape');

    await open('__team()', 1500, 900);
    await blur();
    await key('r');
    const quick = await ev(`(()=>{const e=${edge},r=e.getBoundingClientRect(),from=document.querySelector('.ssd').offsetWidth;e.setPointerCapture=()=>{};const fire=(type,x)=>e.dispatchEvent(new PointerEvent(type,{pointerId:7,clientX:x,clientY:r.top+20,bubbles:true}));fire('pointerdown',r.left);fire('pointermove',r.left-30);fire('pointermove',r.left-64);fire('pointerup',r.left-64);return{from,kept:Number(localStorage.getItem('spale.swarm.dock-width'))}})()`);
    check('a drag released before the next render stores the width of its last move', quick.kept === quick.from + 64, quick);
    await layoutFrames();
    check('and that is the width on screen', (await width()) === quick.kept, { shown: await width(), quick });
    await ev("localStorage.removeItem('spale.swarm.dock-width');true");
    await blur();
    await key('Escape');

    await open('__team()', 1500, 900);
    await ev("document.querySelector('[aria-label=\"Fit to content\"]').focus();true");
    await key('?');
    check('the list of keys takes the focus when it opens', await ev("document.activeElement===document.querySelector('.ssv-keys-sheet')"));
    const behindList = async () => ev("({dock:!!document.querySelector('.ssd'),picked:!!document.querySelector('.ssb-tile[data-picked]'),zoom:document.querySelector('.ssv-readout').textContent,size:document.querySelector('[aria-label=\"Tile size\"]').textContent,transform:getComputedStyle(document.querySelector('.ssb-world')).transform,focus:document.activeElement===document.querySelector('.ssv-keys-sheet'),list:!!document.querySelector('.ssv-keys')})");
    const listBefore = await behindList();
    for (const name of ['c', 'p', 'a', 'r', 'f', '0', '+', '-', 'l', '/', 'ArrowRight', 'ArrowLeft', 'Tab']) await key(name);
    await key('k', 2);
    await delay(300);
    const listAfter = await behindList();
    check('nothing behind the list hears a key while it is open', JSON.stringify(listBefore) === JSON.stringify(listAfter), { listBefore, listAfter });
    await key('?');
    check('? closes the list', await ev("!document.querySelector('.ssv-keys')"));
    check('and the focus goes back to where it came from', await ev("document.activeElement===document.querySelector('[aria-label=\"Fit to content\"]')"));
    await blur();
    await key('?');
    await key('Escape');
    check('with nothing focused before it, the list hands the focus to the board', await ev("document.activeElement.matches('.ssb-tile')"));
    await blur();
    await viewport(1500, 340);
    await layoutFrames();
    await key('?');
    await key('ArrowDown');
    await delay(250);
    check('in a short window an arrow scrolls the list', await ev("document.querySelector('.ssv-keys-sheet').scrollTop>0"));
    await key('Escape');
    await viewport(1500, 900);
    await blur();

    await open('__team()', 1500, 900);
    await clickOn("document.querySelector('.ssv-mission')");
    await clickOn("document.querySelector('.ssv-mission-pop [aria-label=\"Close\"]')");
    check('the mission card close button hands the focus back to the mission line', await ev("!document.querySelector('.ssv-mission-pop')&&document.activeElement===document.querySelector('.ssv-mission')"));
    await clickOn("document.querySelector('.ssv-mission')");
    await ev(`(()=>{const t=document.querySelector('.ssv-rebrief textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'A new mission');t.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    await layoutFrames();
    await clickOn("document.querySelector('.ssv-rebrief .ssv-press')");
    check('and so does sending a new mission', await ev("!document.querySelector('.ssv-mission-pop')&&document.activeElement===document.querySelector('.ssv-mission')"));
    check('and the mission went out once', (await ev("__fixture.controller.filter(k=>k==='rebrief').length")) === 1);
    await ev("__fixture.controller.splice(__fixture.controller.indexOf('rebrief'),1);true");
    await clickOn("document.querySelector('.ssk-target')");
    await ev("document.querySelector('.ssk-row').focus();true");
    await key('Escape');
    check('Esc from a row of the target list hands the focus to its button', await ev("!document.querySelector('.ssk-menu')&&document.activeElement===document.querySelector('.ssk-target')"));
    await ev("document.querySelector('.ssk-input-wrap textarea').focus();true");
    await key('Escape');
    check('Esc from the composer leaves the focus on the board', await ev("document.activeElement.matches('.ssb-tile')"), await ev('document.activeElement.outerHTML.slice(0,120)'));
    await key('r');
    await ev("document.querySelector('.ssd-close').focus();true");
    await enter();
    await layoutFrames();
    check('the dock close button leaves the focus on the board', await ev("!document.querySelector('.ssd')&&document.activeElement.matches('.ssb-tile')"), await ev('document.activeElement.outerHTML.slice(0,120)'));
    await key('r');
    await ev("document.querySelector('.ssd select:not(:disabled)').focus();true");
    await key('Escape');
    check('Esc from a field in the dock stays in the dock', await ev("document.activeElement===document.querySelector('.ssd-close')"), await ev('document.activeElement.outerHTML.slice(0,120)'));
    await key('Escape');
    check('and the next Esc shuts it without dropping the focus', await ev("!document.querySelector('.ssd')&&document.activeElement!==document.body"));
    await ev("document.querySelector('[aria-label=\"Hide this tip\"]')?.focus();true");
    if (await ev("!!document.querySelector('[aria-label=\"Hide this tip\"]')")) {
        await enter();
        await layoutFrames();
        check('closing the tip does not drop the focus to the page', await ev("document.activeElement!==document.body"));
    }
    await clickOn("document.querySelector('[aria-label=\"Terminals\"]')");
    await ev("document.querySelector('.ssv-terminals-back').focus();true");
    await enter();
    await layoutFrames();
    check('Back from the terminals does not drop the focus to the page', await ev("!!document.querySelector('.ssb-canvas')&&document.activeElement!==document.body"), await ev('document.activeElement.outerHTML.slice(0,120)'));
    await blur();

    await open('__team([["x1","Builder 2","builder"]])', 1500, 900);
    await blur();
    const stepped = [];
    for (let n = 0; n < 7; n++) { await key('ArrowRight'); stepped.push(await ev("document.querySelector('.ssb-tile[data-picked] .ssb-tile-name').textContent")); }
    check('the right arrow walks the tiles in the order Tab does', stepped.join() === walked.join(), { stepped, walked });
    const back = [];
    for (let n = 0; n < 2; n++) { await key('ArrowLeft'); back.push(await ev("document.querySelector('.ssb-tile[data-picked] .ssb-tile-name').textContent")); }
    check('and the left arrow walks them back', back.join() === 'Verifier 1,Reviewer 1', back);
    await blur();
    await key('Escape');
    await key('Escape');

    await viewport(1500, 900);
    await ev("(()=>{const s=__team();s.createdAt+=1;s.agents[1]={...s.agents[1],sessionId:undefined,status:'done',archiveId:'lost-archive'};__fixture.setSwarm(s);return true})()");
    await until("!!document.querySelector('[data-swarm-history-loading]')", 'the saved history sheet opens');
    await layoutFrames();
    const under = await ev(`(()=>{const hit=e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)};const tile=document.querySelector('.ssb-tile[data-graph-node]');const input=document.querySelector('.ssk-input-wrap textarea');const zoomIn=document.querySelector('[aria-label="Zoom in"]');tile.focus();const tileTook=document.activeElement===tile;input.focus();const inputTook=document.activeElement===input;return{inert:['.ssb-canvas','.ssv-stagebar','.ssv-dockbar'].every(s=>document.querySelector(s).hasAttribute('inert')),tileTook,inputTook,tileHit:hit(tile)?.closest('.ssb-tile')===tile,inputHit:hit(input)===input,zoomHit:hit(zoomIn)?.closest('[aria-label="Zoom in"]')===zoomIn}})()`);
    check('the board behind the sheet is inert', under.inert && !under.tileTook && !under.inputTook, under);
    check('and nothing on it can be pressed', !under.tileHit && !under.inputHit && !under.zoomHit, under);
    await ev("[...document.querySelectorAll('.ssv-view')].pop().focus();true");
    const stops = [];
    for (let n = 0; n < 5; n++) { await key('Tab'); stops.push(await ev("(document.activeElement.closest('.ssb-canvas,.ssv-stagebar,.ssv-dockbar')?'behind:':'')+(document.activeElement.textContent||document.activeElement.tagName).slice(0,24)")); }
    check('Tab goes from the views to the sheet and never behind it', stops.every(s => !s.startsWith('behind:')) && stops.some(s => s.includes('View terminals')), stops);
    await blur();
    await key('ArrowRight');
    check('the arrows pick nobody behind the sheet', !(await picked()) && !(await panes()).dock);
    await clickOn("[...document.querySelectorAll('.ssr-link')].find(b=>b.textContent==='View terminals')");
    await layoutFrames();
    check('and leaving the sheet leaves the focus on a control', await ev("!document.querySelector('[data-swarm-history-loading]')&&document.activeElement!==document.body"), await ev('document.activeElement.outerHTML.slice(0,120)'));
    await blur();
    await key('Escape');

    await open('__team()', 1500, 900);
    await clickOn("document.querySelector('.ssk-target')");
    await clickOn("[...document.querySelectorAll('.ssk-row')].find(r=>r.textContent.includes('Builder 1'))");
    check('the composer can aim at one agent', (await ev("document.querySelector('.ssk-target').textContent")).includes('Builder 1'));
    await ev("(()=>{const s=__team();s.agents=s.agents.filter(a=>a.label!=='Builder 1');__fixture.setSwarm(s);return true})()");
    await layoutFrames();
    check('and goes back to everybody when that agent leaves the roster', (await ev("document.querySelector('.ssk-target').textContent")).includes('@all'));

    check('nothing was launched, sent or stopped on the stage', (await ev('__fixture.controller.filter(k=>k!=="setViewActive").length')) === 0);
}
async function shortView() {
    const ev = expression => client.evaluate(expression);
    const rows = async (width, height) => {
        await viewport(width, height);
        await layoutFrames();
        return ev(`(()=>{const q=s=>document.querySelector(s),b=e=>e&&e.getBoundingClientRect(),shell=b(q('.ssv-shell')),grid=b(q('.ssv-terminals-grid')),head=b(q('.ssv-header')),nav=b(q('.ssv-tile-jumps')),views=b(q('.ssv-views')),bar=q('.ssv-bar'),row=q('.ssv-views-row');
          const inside=e=>{const r=b(e);return r.left>=-0.5&&r.right<=innerWidth+0.5&&r.bottom<=head.bottom+0.5};
          return{short:q('.ssv-shell').hasAttribute('data-short'),above:Math.round(grid.top-shell.top),grid:Math.round(grid.height),narrow:shell.width<=640,banner:!!q('.ssv-terminals-banner'),names:document.querySelectorAll('.ssv-header .ssv-tile-jump').length,
            mission:Math.round(b(q('.ssv-mission-text')).height),missionFont:getComputedStyle(q('.ssv-mission-text')).fontSize,nameFont:getComputedStyle(q('.ssv-tile-jump')).fontSize,
            overflow:Math.max(bar.scrollWidth-bar.clientWidth,row.scrollWidth-row.clientWidth),overlap:nav.left<views.right-0.5&&nav.top<views.bottom-0.5&&nav.bottom>views.top+0.5,controls:[...document.querySelectorAll('.ssv-acts button,.ssv-view,.ssv-run button')].every(inside),
            viewLines:new Set([...document.querySelectorAll('.ssv-view')].map(e=>Math.round(b(e).top))).size,namesCut:[...document.querySelectorAll('.ssv-tile-jump')].filter(e=>b(e).left<nav.left-0.5||b(e).right>nav.right+0.5).map(e=>e.title)}})()`);
    };
    await ev(`(()=>{const s=__fixture.mk(5);s.agents=s.agents.map((a,i)=>({...a,status:'running',sessionId:'s'+i}));s.name='coral';s.goals=s.goals.map(g=>({...g,title:'Work in the project folder. '+'The mission of a real swarm runs to several lines of text. '.repeat(8)}));
      s.tasks=s.tasks.map((t,i)=>i<2?{...t,status:'blocked',blockedReason:'Waiting'}:t);__fixture.store.setState({sessions:s.agents.map(a=>({id:a.sessionId,isActive:true,pid:1}))});__fixture.setSwarm(s);return true})()`);
    await viewport(1036, 761);
    await layoutFrames();
    await ev("document.querySelector('[aria-label=\"Terminals\"]').click();true");
    await layoutFrames();
    const tall = await rows(1036, 761);
    check('a view with height to spare keeps its row over the terminals', !tall.short && tall.banner && tall.names === 0, tall);
    await screenshot('short-1036x761-tall.png');
    // 1036x591 is the swarm of a 1920x1080 screen at 150%, beside the sidebar.
    for (const [w, h] of [[1036, 760], [1036, 591], [1126, 653], [1290, 741], [800, 600], [640, 600], [480, 600]]) {
        const m = await rows(w, h);
        results.measurements.push({ tag: `short ${w}x${h}`, ...m });
        await screenshot(`short-${w}x${h}.png`);
        check(`short ${w}x${h}: the agents' names stand ${m.narrow ? 'in their own row' : 'in the header'} (${m.above}px above the terminals)`, m.short && m.banner === m.narrow && m.names === (m.narrow ? 0 : 5), m);
        check(`short ${w}x${h}: the mission is one line and no text shrinks`, m.mission <= 18 && m.missionFont === tall.missionFont && m.nameFont === tall.nameFont, { tall, m });
        check(`short ${w}x${h}: nothing overflows, overlaps or is cut off`, m.overflow <= 1 && !m.overlap && m.controls && m.viewLines === 1 && m.namesCut.length === 0, m);
        if (w === 1036) check(`short ${w}x${h}: the terminals get at least 60px more (${tall.above} -> ${m.above})`, tall.above - m.above >= 60, { tall, m });
    }
    await rows(1036, 591);
    const onPage = () => ev("[...document.querySelectorAll('.ssv-tile-jump[aria-current]')].map(e=>e.title).join()");
    const first = await onPage();
    await ev("[...document.querySelectorAll('.ssv-tile-jump')].at(-1).click();true");
    await delay(SETTLE_MS);
    const last = await onPage();
    check('short: a name in the header still brings its terminal', last !== first && await ev("(()=>{const t=document.querySelector('.ssv-tile.is-selected').getBoundingClientRect(),g=document.querySelector('.ssv-terminals-grid').getBoundingClientRect();return t.top>=g.top-1&&t.bottom<=g.bottom+1})()"), { first, last });
    await ev("document.querySelector('.ssv-mission').click();true");
    await layoutFrames();
    const card = await ev("(()=>{const r=document.querySelector('.ssv-mission-pop').getBoundingClientRect();return{left:r.left,right:r.right,text:document.querySelector('.ssv-mission-body').textContent.length}})()");
    check('short: the whole mission is one press away', card.left >= 0 && card.right <= 1036 && card.text > 400, card);
    await ev("document.querySelector('.ssv-mission').click();true");
    for (const [w, h] of [[1036, 591], [1290, 741], [800, 600], [480, 600]]) {
        const shown = await rows(w, h);
        await ev("document.querySelector('[data-view=board]').click();true");
        await layoutFrames();
        const parked = await ev("Math.round(document.querySelector('.ssv-terminals-grid').getBoundingClientRect().height)");
        check(`short ${w}x${h}: going to the Board resizes no terminal`, parked === shown.grid, { shown: shown.grid, parked });
        await ev("document.querySelector('[aria-label=\"Terminals\"]').click();true");
        await layoutFrames();
    }
    const before = await rows(1036, 591);
    await ev("document.getElementById('root').style.display='none';true");
    await layoutFrames();
    check('short: a hidden view keeps its layout', await ev("document.querySelector('.ssv-shell').hasAttribute('data-short')"));
    await ev("document.getElementById('root').style.display='';true");
    const after = await rows(1036, 591);
    check('short: and comes back at the same size', after.grid === before.grid, { before, after });
    await ev("document.querySelector('[data-view=board]').click();true");
    await layoutFrames();
    check('short: Board is the way back, and the names leave with the terminals', await ev("!!document.querySelector('.ssb-canvas')&&!document.querySelector('.ssv-header .ssv-tile-jump')"));
    await screenshot('short-1036x591-board.png');
    await ev("__fixture.store.setState({sessions:[]});__fixture.setSwarm(__fixture.mk(5,{handoff:true}));true");
    await viewport(1600, 900);
    await layoutFrames();
}
const SETTLE_MS = 950;
const FIT_CEILING = 1;
async function main() {
    const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
    server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'lucide-react', 'zustand'] }, plugins: [{ name: 'swarm-board-fixture', enforce: 'pre', load(id) {
      const clean=id.split('?')[0].replaceAll('\\','/');
      if(clean.endsWith('/stores/cli-accounts-store.ts'))return{code:"export const useCliAccountsStore=()=>({loaded:true,accounts:[],active:{},scopes:{},load:async()=>{}});export const chosenAccount=()=>'own';",map:null};
      if(clean.includes('/src/renderer/stores/')&&clean.endsWith('.ts')&&!clean.endsWith('/subagent-store.ts'))return{code:storeStubFor(clean),map:null};
      if(clean.endsWith('/lib/swarm/controller.ts'))return{code:"export const swarmController=new Proxy({},{get:(_,k)=>k==='then'?undefined:k==='hasWatchers'?()=>false:k==='resumableCount'?()=>0:(...a)=>{window.__fixture.controller.push(String(k));return Promise.resolve();}});",map:null};
      if(clean.endsWith('/lib/notify/index.ts'))return{code:'export const isAway=()=>false;export const isWatching=()=>true;export const markReadOn=()=>{};export const onWindowStateChange=()=>()=>{};export const unreadFromAgents=()=>[];export const chatGlows=()=>false;export const noteBoardUserAction=()=>{};export const noteUserAction=()=>{};export const raise=()=>{};export const goToTarget=()=>{};export const startNotifications=()=>()=>{};export const playChime=()=>{};export const watchBoardProject=()=>()=>{};',map:null};
      if(clean.endsWith('/terminal/TerminalPanel.tsx'))return{code:'export const TerminalPanel=()=>null;',map:null};
      if(!stageOnly&&clean.endsWith('/swarm/SwarmDock.tsx'))return{code:'export const SwarmDock=()=>null;export const AgentDetailPane=()=>null,PlanPane=()=>null,ChatPane=()=>null,ActivityPane=()=>null,RosterPane=()=>null,MemoryPane=()=>null,GitPane=()=>null,MessageModal=()=>null;export const useSwarmMemoryUnread=()=>0;',map:null};
      if(clean.endsWith('/swarm/PlanChangeCard.tsx'))return{code:'export const SwarmPlanChanges=()=>null;',map:null};
      if(clean.endsWith('/chat/AccountChip.tsx'))return{code:'export const AccountChip=()=>null;',map:null};
      if(clean.endsWith('/chat/UsageLimits.tsx'))return{code:'export const UsageLimitsChip=()=>null,AccountLimits=()=>null;',map:null};
    },configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(req.url?.split('?')[0]!=='/__board.html')return next();try{res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,fixtureHtml));}catch(error){next(error)}})}}]});
    await server.listen();
    const profile = path.join(artifact, 'chrome-profile-' + Date.now());
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=2560,1440', 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    browser.once('exit', () => browserExited = true);
    browser.stderr.on('data', data => fs.appendFileSync(path.join(artifact, 'chrome.log'), data));
    results.browser = { pid: browser.pid, profile };
    let target;
    for (let n = 0; n < 80; n++) {
        try {
            cdpPort = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
            target = (await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json()).find(t => t.type === 'page');
            if (target)
                break;
        }
        catch { }
        await delay(100);
    }
    assert.ok(target);
    client = await connect(target);
    await client.call('Runtime.enable');
    await client.call('Page.enable');
    await viewport(1600, 900);
    await client.call('Page.addScriptToEvaluateOnNewDocument',{source:"try{localStorage.setItem('spale_lang','sr')}catch{}"});
    await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__board.html' });
    await until('!!window.__fixture?.ready && document.querySelectorAll(".ssb-tile").length===5', 'the board is on screen');
    await historyClosed();
    results.checks.push({ name: 'the board opens with nothing over it once history reports ready', pass: true });
    if (process.argv.includes('--tally-only')) {
        await resourceTally();
        await statusTicker();
        await providerTally();
        check('isolated status checks never launch, send or stop agents', (await client.evaluate('__fixture.controller.filter(k=>k!=="setViewActive").length'))===0);
        assert.deepEqual(results.errors, []);
        results.pass = true;
        return;
    }
    if (process.argv.includes('--short-only')) {
        await shortView();
        assert.deepEqual(results.errors, []);
        results.pass = true;
        return;
    }
    if (stageOnly) {
        await stageBehaviour();
        assert.deepEqual(results.errors, []);
        results.pass = true;
        return;
    }
    if (process.argv.includes('--plan-only')) {
        await taskDetail();
        await planReveal();
        assert.deepEqual(results.errors, []);
        results.pass = true;
        return;
    }
    await delay(SETTLE_MS);
    await client.evaluate(`(()=>{const s=__fixture.mk(2,{pair:true});const agents=s.agents.map(a=>a.role==='builder'?{...a,currentTaskId:undefined,activityText:'Working · Working · Working...'}:a);__fixture.setSwarm({...s,agents,tasks:s.tasks.filter(t=>t.ownerAgentLabel!=='Builder 1')});return true})()`);
    await until(`[...document.querySelectorAll('.ssb-tile')].some(c=>c.querySelector('.ssb-tile-name')?.textContent==='Builder 1'&&c.querySelector('[data-idle]')?.textContent==='Waiting for the first activity…')`, 'spinner-only work has a useful card caption');
    check('a running card without a task or readable output is not an empty icon-only body', true);
    await resizeCycles();

    const rosters = [
        { n: 3, label: 'three' },
        { n: 5, handoff: true, label: 'five, with a queued worker and a handoff note' },
        { n: 9, label: 'nine' },
        { n: 14, label: 'fourteen' },
        { n: 2, pair: true, label: 'a pair' },
    ];
    const viewports = [[1000, 640], [1200, 700], [1600, 900], [2560, 1400]];
    for (const [w, h] of viewports) {
        await viewport(w, h);
        for (const r of rosters) {
            await client.evaluate(`__fixture.setSwarm(__fixture.mk(${r.n}, ${JSON.stringify({ handoff: !!r.handoff, pair: !!r.pair })}));true`);
            await until(`document.querySelectorAll(".ssb-tile").length===${r.n}`, `${r.n} cards`);
            await delay(SETTLE_MS);
            const m = await measure();
            const tag = `${r.label} at ${w}x${h}`;
            results.measurements.push({ tag, ...m });
            check(`${tag}: every card is on the stage, clear of the command column and the zoom bar`, m.tiles === r.n && m.inside && m.clear, m);
            check(`${tag}: no card is drawn over another`, m.overlaps === 0, m);
            if (r.n >= 5 && w <= 1600) check(`${tag}: the lanes use the width of the stage (${Math.round(m.fillW * 100)}%)`, m.fillW >= 0.9, m);
            check(`${tag}: the composition fills the room or stands at its ceiling (${Math.round(Math.max(m.fillW, m.fillH) * 100)}% at ${m.zoom})`, m.zoom >= FIT_CEILING - 0.011 || Math.max(m.fillW, m.fillH) >= 0.8, m);
            check(`${tag}: the name's column keeps its width, the mission its two lines, the header its height`, m.header.identity >= 240 && m.header.mission > 0 && m.header.mission <= 40 && m.header.name <= 40 && m.header.row <= 96 && m.header.overflow <= 0, m.header);
            if (r.handoff) check(`${tag}: the handoff note is there and is what gives way`, m.header.note && (w >= 1600 || m.header.tallyClipped || m.header.identity >= 260), m.header);
            if (w !== 1600) await screenshot(`board-${r.pair ? 'pair' : r.n}-${w}x${h}.png`);
        }
    }

    await viewport(1200, 700);
    await client.evaluate('__fixture.setSwarm(__fixture.mk(5, {handoff:true}));true');
    await until('document.querySelectorAll(".ssb-tile").length===5', 'five cards again');
    await delay(SETTLE_MS);
    const before = await measure();
    const quietHeight = await client.evaluate('__fixture.tileHeight("Builder 4")');
    await client.evaluate(`(()=>{const s=__fixture.swarm;const agents=s.agents.map(a=>a.label==='Builder 4'?{...a,status:'error',sessionId:undefined,activityText:'Could not finish the fit so the bottom row of cards is never under the command bar, because every check it ran came back with a different size for the stage, and the terminal closed before it could report which of them was right and which of them to trust'}:a);const tasks=[...s.tasks,{id:'t4',workspaceId:'ws',goalId:'g1',title:'Task for Builder 4: the fit, then the checks',status:'building',ownerAgentLabel:'Builder 4',ownedFiles:[],acceptanceCriteria:[],dependsOn:[],notes:[],createdAt:Date.now(),updatedAt:Date.now()}];__fixture.setSwarm({...s,agents,tasks});return true})()`);
    await delay(SETTLE_MS);
    const grownHeight = await client.evaluate('__fixture.tileHeight("Builder 4")');
    const grown = await measure();
    results.measurements.push({ tag: 'growth', quietHeight, grownHeight, before, after: grown });
    check(`a card with a long error grows (${Math.round(quietHeight)} → ${Math.round(grownHeight)}px) and the board is still in the room`, grownHeight > quietHeight + 8 && grown.inside && grown.clear, { quietHeight, grownHeight, grown });

    await client.evaluate('document.querySelector(".ssv-camera button[aria-label=\'Zoom in\']").click();true');
    await delay(60);
    await client.evaluate('document.querySelector(".ssv-camera button[aria-label=\'Zoom in\']").click();true');
    await delay(200);
    const zoomed = await measure();
    check(`the zoom buttons zoom (${grown.zoom} → ${zoomed.zoom})`, zoomed.zoom >= grown.zoom * 1.2, { grown: grown.zoom, zoomed: zoomed.zoom });
    await client.evaluate(`(()=>{const s=__fixture.swarm;const agents=s.agents.map(a=>a.label==='Scout 3'?{...a,status:'error',sessionId:undefined,activityText:'A much longer line of activity that makes this card taller than it was a moment ago, wrapping onto a second line and then a third, because an error is the one sentence a tile does not cut to a line, whatever the width it was given on this stage and however little of it there is to spare'}:a);__fixture.setSwarm({...s,agents});return true})()`);
    await delay(SETTLE_MS);
    const still = await measure();
    check('a card changing under a zoom made by hand does not refit the board', still.zoom === zoomed.zoom, { zoomed: zoomed.zoom, still: still.zoom });
    await client.evaluate('document.querySelector(".ssv-camera button[aria-label=\'Fit to content\']").click();true');
    await delay(SETTLE_MS);
    const refit = await measure();
    check('Fit puts every card back on the stage, clear of the chrome', refit.inside && refit.clear && refit.zoom < zoomed.zoom, refit);
    await screenshot('board-5-1200x700-after-fit.png');

    await historyClosed();
    const tileBox = () => client.evaluate("(()=>{const r=[...document.querySelectorAll('.ssb-tile')].find(c=>c.querySelector('.ssb-tile-name')?.textContent==='Scout 3').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()");
    const atRest = await tileBox();
    const cursor = { x: atRest.x + 40, y: atRest.y + 12 };
    await client.call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...cursor, deltaX: 0, deltaY: -240 });
    await delay(200);
    const wheeled = await tileBox();
    const scale = wheeled.w / atRest.w;
    const held = { x: wheeled.x + 40 * scale, y: wheeled.y + 12 * scale };
    check(`the wheel zooms at the cursor (${scale.toFixed(2)}x, off by ${Math.hypot(held.x - cursor.x, held.y - cursor.y).toFixed(2)}px)`, scale > 1.2 && Math.hypot(held.x - cursor.x, held.y - cursor.y) < 2.5, { atRest, wheeled, held, cursor });
    await client.evaluate('document.querySelector(".ssv-camera button[aria-label=\'Fit to content\']").click();true');
    await delay(SETTLE_MS);
    const free = await client.evaluate("(()=>{const c=document.querySelector('.ssb-canvas').getBoundingClientRect();const low=Math.max(...[...document.querySelectorAll('.ssb-tile')].map(e=>e.getBoundingClientRect().bottom));return{x:c.left+c.width/2,y:low+14}})()");
    const fitted = await tileBox();
    await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...free });
    await client.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...free, button: 'left', clickCount: 1 });
    await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: free.x + 50, y: free.y - 20, button: 'left', buttons: 1 });
    await client.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: free.x + 50, y: free.y - 20, button: 'left', clickCount: 1 });
    await delay(150);
    const dragged = await tileBox();
    check('a drag on the empty field pans the board', Math.abs(dragged.x - fitted.x - 50) < 1 && Math.abs(dragged.y - fitted.y + 20) < 1, { fitted, dragged });
    await client.evaluate('document.querySelector(".ssv-camera button[aria-label=\'Fit to content\']").click();true');
    await delay(SETTLE_MS);

    await client.evaluate(`(()=>{const ta=document.querySelector('.ssk-input-wrap textarea');const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;set.call(ta,'Write the next step\\nsecond line\\nthird line\\nfourth line\\nfifth line');ta.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
    await delay(SETTLE_MS);
    const typed = await measure();
    check(`a composer that grows with its text (${refit.bar} → ${typed.bar}px) takes its room and the board stays clear of it`, typed.bar > refit.bar + 30 && typed.inside && typed.clear && typed.roomH < refit.roomH, { refit: { bar: refit.bar, roomH: refit.roomH, zoom: refit.zoom }, typed: { bar: typed.bar, roomH: typed.roomH, zoom: typed.zoom, inside: typed.inside, clear: typed.clear } });
    await screenshot('board-5-1200x700-composer-grown.png');

    const composer = JSON.parse(await client.evaluate('JSON.stringify(__fixture.composer())'));
    results.measurements.push({ tag: 'composer buttons', ...composer });
    check(`the image button shares the send button's centre line (off by ${composer.centreOffset}px) and its box (${composer.attach.w}x${composer.attach.h} against ${composer.send.w}x${composer.send.h})`, Math.abs(composer.centreOffset) <= 0.5 && composer.attach.h === composer.send.h, composer);
    check(`it stands inside the composer panel with air before the send button (${composer.gap}px)`, composer.insidePanel && composer.gap >= 2 && composer.gap <= 12, composer);

    await client.evaluate('document.querySelector(".ssv-tip button[aria-label=\'Hide this tip\']")?.click();true');
    await delay(SETTLE_MS);
    const noHint = await measure();
    check('closing the hint line leaves the board in its room', !(await client.evaluate('!!document.querySelector(".ssv-tip")')) && noHint.inside && noHint.clear && noHint.roomH === typed.roomH && noHint.zoom === typed.zoom, { typed: { roomH: typed.roomH, zoom: typed.zoom }, noHint: { roomH: noHint.roomH, zoom: noHint.zoom } });

    await handView();
    await tightBoards();
    await menuKeys();
    await shortView();

    await blockedReasons();
    await resourceTally();
    await statusTicker();
    await providerTally();
    check('nothing was launched, sent or stopped while the board was measured', (await client.evaluate('__fixture.controller.filter(k=>k!=="setViewActive").length')) === 0);
    await taskDetail();
    await planReveal();
    assert.deepEqual(results.errors, []);
    results.pass = true;
}
main().catch(error => { results.pass = false; results.failure = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
    if (client) {
        try {
            await client.call('Browser.close');
            results.cleanup.browserCloseRequested = true;
        }
        catch (error) {
            results.cleanup.browserCloseError = String(error);
        }
        client.close();
    }
    if (browser) {
        for (let n = 0; n < 50 && !browserExited; n++)
            await delay(100);
        results.cleanup.browserExited = browserExited;
        if (!browserExited) {
            browser.kill();
            results.cleanup.forcedRootCleanup = true;
        }
    }
    if (server) {
        await server.close();
        results.cleanup.viteClosed = true;
    }
    fs.writeFileSync(path.join(artifact, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ pass: results.pass, checks: results.checks.length, artifact, cleanup: results.cleanup }));
});
