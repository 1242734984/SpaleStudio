const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const { createInterface } = require('node:readline');
const repo = path.resolve(__dirname, '..');
const artifact = fs.mkdtempSync(path.join(os.tmpdir(), 'spale-terminal-'));
const baseline = process.argv.includes('--baseline');
const swarmHistoryEdges = process.argv.includes('--swarm-history-edges');
const swarmAutoload = process.argv.includes('--swarm-autoload');
const swarmHistory = process.argv.includes('--swarm-history') || swarmHistoryEdges || swarmAutoload;
const chatSummary = process.argv.includes('--chat-summary');
const nativeFileDrop = process.argv.includes('--native-file-drop');
const terminalWheel = process.argv.includes('--terminal-wheel');
const codexEnter = process.argv.includes('--codex-enter');
const claudeLight = process.argv.includes('--claude-light');
const terminalChrome = process.argv.includes('--terminal-chrome') || claudeLight;
const terminalLoading = process.argv.includes('--terminal-loading');
const coldStartGeometry = process.argv.includes('--cold-start-geometry');
const pendingStartGeometry = process.argv.includes('--pending-start-geometry');
const resizeBand = process.argv.includes('--resize-band');
const tileFollow = process.argv.includes('--tile-follow');
const tileMode = process.argv.includes('--tile-mode');
const staleRetryBaseline = pendingStartGeometry && process.argv.includes('--baseline-retry');
const originalResourceCommand = staleRetryBaseline ? execFileSync('git',['show','HEAD:src/renderer/lib/resource-command.ts'],{cwd:repo,encoding:'utf8'}) : null;
const terminalRuntime = process.argv.includes('--terminal-runtime');
const operatorClipboard = process.argv.includes('--operator-clipboard');
const swarmOperator = process.argv.includes('--swarm-operator') || operatorClipboard;
const swarmReconnect = process.argv.includes('--swarm-reconnect');
const unsafeTerminalDisposal = terminalRuntime && process.argv.includes('--unsafe-terminal-disposal');
const spaceLoading = process.argv.includes('--space-loading');
const terminalSearch = process.argv.includes('--terminal-search');
const archivedScroll = process.argv.includes('--archived-scroll');
const archivedAlignment = process.argv.includes('--archived-alignment');
const alignmentBaseline = archivedAlignment && process.argv.includes('--baseline-history');
const originalHistory = alignmentBaseline ? execFileSync('git',['show','638939a:src/renderer/lib/terminal-history.ts'],{cwd:repo,encoding:'utf8'}) : null;
const originalPanel = baseline ? execFileSync('git', ['show', 'HEAD:src/renderer/components/terminal/TerminalPanel.tsx'], { cwd: repo, encoding: 'utf8' }) : null;
const chrome = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(fs.existsSync);
if (!chrome) throw Error('Chromium not installed; set CHROME_PATH');
const results = { checks: [], failures: [], errors: [], injectedErrors: [], artifact, baseline, codexEnter, terminalLoading, terminalRuntime, coldStartGeometry, pendingStartGeometry, resizeBand, tileFollow, claudeLight, archivedScroll, archivedAlignment, alignmentBaseline };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser, client;
let nativeProcess, nativeExecutable, nativeSequence=0;
const nativePending=new Map();
async function buildNativeHistory() {
  const root=path.join(artifact,'native-history');fs.mkdirSync(path.join(root,'src'),{recursive:true});
  const source=fs.readFileSync(path.join(repo,'src-tauri/src/session_history.rs'),'utf8');
  const end=source.indexOf('fn update_at(');assert(end>0,'production catalogue source boundary');
  fs.writeFileSync(path.join(root,'Cargo.toml'),'[package]\nname="spale-terminal-history-check"\nversion="0.0.0"\nedition="2021"\n[dependencies]\nrusqlite={version="=0.40.2",features=["bundled"]}\nserde_json="1"\n');
  fs.writeFileSync(path.join(root,'src/main.rs'),`#![allow(dead_code)]
mod core { pub fn user_data_path()->std::path::PathBuf { std::env::var_os("SPALE_HISTORY_FIXTURE").unwrap().into() } pub fn now_ms()->i64 { 100 } }
mod history {
${source.slice(0,end)}
pub fn fixture(input:&serde_json::Value)->serde_json::Value {
 if input["op"]=="seed" { return match register_at(&path(),input["id"].as_str().unwrap(),input["sessionId"].as_str().unwrap(),input["provider"].as_str().unwrap(),"Saved fixture",input["cwd"].as_str().unwrap(),input["createdAt"].as_i64().unwrap()) { Ok(())=>serde_json::json!({"ok":true}),Err(error)=>serde_json::json!({"ok":false,"error":error}) }; }
 // The by-name read, as production's "get" does it: the same id() guard and
 // the same lookup, without the draft columns this fixture does not compile.
 if input["op"]=="get" {
  let archive=match id(input) { Ok(value)=>value,Err(error)=>return serde_json::json!({"ok":false,"error":error}) };
  let conn=match open(&path()) { Ok(value)=>value,Err(error)=>return serde_json::json!({"ok":false,"error":error}) };
  return match lookup(&conn,archive) { Ok(entry)=>serde_json::json!({"ok":true,"entry":entry}),Err(error)=>serde_json::json!({"ok":false,"error":error}) };
 }
 match for_session_at(&path(),input) { Ok(value)=>value,Err(error)=>serde_json::json!({"ok":false,"error":error}) }
}
}
fn main() { use std::io::{BufRead,Write};let input=std::io::stdin();for line in input.lock().lines(){let line=line.unwrap();let request:serde_json::Value=serde_json::from_str(&line).unwrap();println!("{}",serde_json::json!({"id":request["requestId"],"result":history::fixture(&request)}));std::io::stdout().flush().unwrap();} }
`);
  const target=path.join(repo,'src-tauri/target');
  const built=await promisify(execFile)('cargo',['build','--offline','--manifest-path',path.join(root,'Cargo.toml'),'--target-dir',target,'-j','1'],{windowsHide:true,timeout:180000,maxBuffer:4*1024*1024});
  fs.writeFileSync(path.join(artifact,'native-build.log'),built.stdout+built.stderr);
  nativeExecutable=path.join(target,'debug','spale-terminal-history-check.exe');startNativeHistory();
}
function startNativeHistory(){
  nativeProcess=spawn(nativeExecutable,[],{windowsHide:true,env:{...process.env,SPALE_HISTORY_FIXTURE:path.join(artifact,'catalogue')},stdio:['pipe','pipe','pipe']});
  createInterface({input:nativeProcess.stdout}).on('line',line=>{const reply=JSON.parse(line),pending=nativePending.get(reply.id);if(pending){clearTimeout(pending.timer);nativePending.delete(reply.id);pending.resolve(reply.result);}});
  const fail=error=>{for(const p of nativePending.values()){clearTimeout(p.timer);p.reject(error);}nativePending.clear();};
  nativeProcess.on('error',fail);nativeProcess.on('exit',()=>fail(Error('Native history fixture exited')));
  nativeProcess.stderr.on('data',data=>fs.appendFileSync(path.join(artifact,'native-runtime.log'),data));
}
function nativeHistory(input){return new Promise((resolve,reject)=>{const requestId=++nativeSequence;const timer=setTimeout(()=>{nativePending.delete(requestId);reject(Error('Native history timeout'));},10000);nativePending.set(requestId,{resolve,reject,timer});nativeProcess.stdin.write(JSON.stringify({...input,requestId})+'\n');});}
async function stopNativeHistory(){if(!nativeProcess||nativeProcess.exitCode!==null)return;const ended=new Promise(resolve=>nativeProcess.once('exit',resolve));nativeProcess.stdin.end();await Promise.race([ended,delay(3000)]);if(nativeProcess.exitCode===null){nativeProcess.kill();await ended;}}

const html = String.raw`<!doctype html><html data-theme="graphite"><head><meta charset="utf-8">
<style>html,body,#root{height:100%;margin:0;background:#111}#root{display:flex;padding:24px;box-sizing:border-box}.fixture-pane{width:800px;height:560px;display:flex;position:relative}.fixture-pane>.ssv-shell{width:100%}</style>
</head><body><div id="root"></div><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import '@xterm/xterm/css/xterm.css';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/terminal.css';
const f = window.__fixture = { data:new Set(), exits:new Set(), writes:[], resizes:[], starts:[], diagnostics:[], diagnosticReports:[], notifications:[], debugCalls:[], toasts:[], summaryCalls:[], summaryResolvers:[], mountKey:0, visible:true, mounted:true, archives:new Map(), spawned:new Set(), archiveReads:0, archiveRestores:[], replies:[], waitingForCPR:new Set(), flushCounts:new Map() };
f.React=React;f.flushSync=flushSync;f.createRoot=createRoot;
const nativeNow=performance.now.bind(performance);f.clockAdvance=0;Object.defineProperty(performance,'now',{value:()=>nativeNow()+f.clockAdvance,configurable:true});
const nativeDateNow=Date.now;f.wallAdvance=0;Date.now=()=>nativeDateNow()+f.wallAdvance;
window.spalestudio = {
 saveSettings: async value => value,
 summarizeTerminalContext: input => {f.summaryCalls.push(input);return new Promise(resolve=>f.summaryResolvers.push(resolve));},
 onTerminalData: cb => { f.data.add(cb);return () => f.data.delete(cb); },
 onTerminalExit: cb => { f.exits.add(cb);return () => f.exits.delete(cb); },
 onResourceUpdate: cb => {f.resourceUpdates??=new Set();f.resourceUpdates.add(cb);return()=>f.resourceUpdates.delete(cb);},
 terminalWrite: (id,data) => {const parts=data.slice(2,-1).split(';');if(data.charCodeAt(0)===27&&data[1]==='['&&data.endsWith('R')&&parts.length===2&&parts.every(p=>/^[0-9]+$/.test(p))){f.replies.push({id,data});f.waitingForCPR.delete(id);}else f.writes.push({id,data}); },
 terminalResize: (id,cols,rows) => { f.resizes.push({id,cols,rows}); },
 terminalStart: async (id,cols,rows) => {const fresh=!f.spawned.has(id);f.starts.push({id,cols,rows});if(f.failStartOnce===id){f.failStartOnce=null;throw Error('fixture process could not start');}f.spawned.add(id);if(!f.archives.has(id+'-archive'))f.archives.set(id+'-archive',{id,cols,rows,records:[{kind:'start',seq:1,endCursor:1,cols,rows}]});if(fresh&&(id==='terminal-fixture'||f.startQueryIds?.has(id))){f.waitingForCPR.add(id);f.outputFor(id,String.fromCharCode(27)+'[6n');} },
 terminalList: async () => {f.listLookups=(f.listLookups||0)+1;if(f.listGate)await f.listGate;return [...f.archives].map(([archiveId,a])=>({...f.store?.getState().sessions.find(s=>s.id===a.id),id:a.id,archiveId,isActive:true}));},
 terminalExecutionRequest:async()=>({ok:true,lease:"fixture-lease"}),terminalExecutionCancel:async()=>({ok:true}),
 terminalExecutionGui: async (id,lease,...rest) => {const args=[id,...rest];if(lease!=="fixture-lease")throw Error("Unexpected execution lease");f.guiWrites??=[];f.guiAccepted??=new Set();f.guiDeliveries??=[];f.guiWrites.push(args);if(!f.guiAccepted.has(args[3])){f.guiAccepted.add(args[3]);f.guiDeliveries.push(args);}if(f.guiAckGate)await f.guiAckGate;if(f.loseGuiAck){f.loseGuiAck=false;throw Error('fixture acknowledgement lost');}return {ok:true};},
 terminalArchiveRestore: async archiveId => {f.archiveRestores.push(archiveId);if(f.failArchiveOnce===archiveId){f.failArchiveOnce=null;throw Error('fixture archive read unavailable C:/fixture-private-path SECRET_FIXTURE_HISTORY');}if(f.archiveGate&&(!f.archiveGateFor||f.archiveGateFor===archiveId))await f.archiveGate;f.flushCounts.set(archiveId,0);const a=f.archives.get(archiveId);return a.checkpoint||{cols:a.cols,rows:a.rows,data:'',seq:0,cursor:0};},
 terminalArchiveCheckpoint: async checkpoint => {f.archiveCheckpoints??=[];f.archiveCheckpoints.push(checkpoint);return {ok:true};},
 terminalArchiveStatus: async () => ({error:null}),
 terminalArchiveFlush: async archiveId => {const a=f.archives.get(archiveId);const n=(f.flushCounts.get(archiveId)||0)+1;f.flushCounts.set(archiveId,n);if(f.injectFreezeQuery===archiveId&&n===2){f.injectFreezeQuery=null;f.outputFor(a.id,String.fromCharCode(27)+'[6n');}return{writtenBytes:a.records.length,durableSeq:a.records.length,error:null};},
 terminalArchiveRead: async (archiveId,cursor) => {f.archiveReads++;if(f.searchReadGate)await f.searchReadGate;const a=f.archives.get(archiveId);const records=a.records.filter(r=>r.endCursor>cursor).slice(0,f.searchPageSize||Infinity);return{records,nextCursor:records.at(-1)?.endCursor??cursor,eof:records.at(-1)?.endCursor===a.records.length};},
 terminalContinuation: async (historyKey,archiveId) => {f.continuationRequests??=[];f.continuationRequests.push({historyKey,archiveId});return f.continuations?.[historyKey] || {historyKey,latestArchiveId:archiveId||null,archiveIds:archiveId?[archiveId]:[]};},
 agentSessionHistory: async (op,input) => {f.lookupRequests??=[];f.lookupRequests.push({op,...input});const response=await fetch('/__history',{method:'POST',body:JSON.stringify({op,...input})});const result=await response.json();f.lookupResults??=[];f.lookupResults.push(result);if(f.omitLaunchMatch)delete result.matchKind;if(f.conflictingLaunchNative&&result.matchKind==='launch-metadata')result.entry.nativeSessionId='another-conversation';if(f.lookupGate){const gate=f.lookupGate;f.lookupGate=null;f.lookupWaiting=true;await gate;f.lookupWaiting=false;}return result;},
 agentBusList: async () => [],
 terminalDiagnostics: async (op,payload) => { f.diagnostics.push({op,payload});return {success:true}; },
 terminalDebug: async options => {f.debugCalls.push(options);return{enabled:options.enabled??false,events:[]};},
 clipboardWriteText: () => {},clipboardReadText: () => f.clipboard||'',clipboardReadImage: () => f.clipboardImage||null,clipboardReadFiles: () => f.clipboardFiles||[],
};
const {Terminal}=await import('@xterm/xterm');f.XTerm=Terminal;const {SerializeAddon}=await import('@xterm/addon-serialize');f.SerializeAddon=SerializeAddon;const open=Terminal.prototype.open;
Terminal.prototype.open=function(...args){if(f.failOpenOnce){f.failOpenOnce=false;open.apply(this,args);throw Error('FIXTURE_TERMINAL_OPEN_FAILURE fixture-private-path');}return open.apply(this,args);};
const parserWrite=Terminal.prototype.write;Terminal.prototype.write=function(data,callback){if(f.parserGateText&&data===f.parserGateText&&callback){return parserWrite.call(this,data,()=>{f.parserAckWaiting=true;f.releaseParser=()=>{f.parserAckWaiting=false;callback();};});}if(f.holdFinalEmptyOnce&&data===''&&callback){f.holdFinalEmptyOnce=false;return parserWrite.call(this,data,()=>{f.finalParserWaiting=true;f.releaseFinalParser=()=>{f.finalParserWaiting=false;callback();};});}return parserWrite.call(this,data,callback);};
const {TerminalPanel} = await import('/components/terminal/TerminalPanel.tsx');f.TerminalPanel=TerminalPanel;
const terminalStore = await import('/stores/terminal-store.ts');
f.store = terminalStore.useTerminalStore;f.instances = terminalStore.terminalInstances;
f.settings=(await import('/stores/settings-store.ts')).useSettingsStore;
(await import('/stores/diagnostic-report-store.ts')).useDiagnosticReportStore.subscribe(state=>{f.diagnosticReports=Object.values(state.reports)});
f.theme=(await import('/stores/theme-store.ts')).useThemeStore;
f.resources=(await import('/stores/resource-store.ts')).useResourceStore;
f.tickResources=()=>f.resources.setState({snapshot:{settings:{releaseInactive:false,backgroundScrollback:256},budgets:{}}});
f.pending = terminalStore.pendingScrollback;f.serializers = terminalStore.terminalSerializeAddons;
f.session = {id:'terminal-fixture',name:'Fixture terminal',cwd:'C:/fixture',type:'shell',isActive:true,autoAccept:false};
f.store.setState({sessions:[f.session],activeId:f.session.id});
f.root = createRoot(document.getElementById('root'));
f.render = () => {const panel=React.createElement('div',{className:'fixture-pane',style:{display:f.visible?'flex':'none',width:f.mode==='summary'?600:undefined}},f.mounted ? f.mode==='swarm' ? React.createElement(f.SwarmView,{key:f.mountKey,swarm:f.swarm,isActive:true}) : React.createElement(f.RuntimePanel||TerminalPanel,{key:f.mountKey,session:f.session,swarmOperator:f.swarmOperator,onRequestNewTerminal:()=>{},embedded:!f.chrome,isFloating:!!f.chrome,alwaysOnTop:!!f.pinned,onTogglePin:()=>{f.pinned=!f.pinned;f.render();},visible:f.visible,followOutputOnShow:f.followOnShow,onHistoryState:(key=>state=>(f.historyStates??=[]).push([key,state]))(f.mountKey)}) : null);f.root.render(f.mode==='summary'?React.createElement(React.Fragment,null,React.createElement('aside',{className:'fixture-chat',style:{width:310,height:560,overflow:'auto',flexShrink:0,marginRight:12}},React.createElement(f.SummaryChat)),panel):panel);};
f.term = () => f.instances.get(f.session.id);
f.outputFor = (id,text) => {f.spawned.add(id);const archiveId=f.outputArchives?.get(id)||id+'-archive';let a=f.archives.get(archiveId);if(!a){a={id,cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24}]};f.archives.set(archiveId,a);}const seq=a.records.length+1;a.records.push({kind:'output',seq,endCursor:seq,data:text});for(const cb of f.data)cb(id,text,{archiveId,seq,cursor:seq});};
f.output = text => f.outputFor(f.session.id,text);
f.buffer = () => {const b=f.term()?.buffer.active;if(!b)return '';return Array.from({length:b.length},(_,i)=>b.getLine(i)?.translateToString(true)||'').join('\n');};
f.position = () => f.term()?.getSelectionPosition();
f.search = () => document.querySelector('.terminal-search input');
f.frames = () => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
// The panel's own onHistoryState: 'ready' only after its final parser barrier restored the
// reading position and made input ready. Since 07f789f a remount (an already-attached
// session) restores without .terminal-history-bar, so that bar's absence proves nothing.
f.historyReady = () => (f.historyStates||[]).filter(([key])=>key===f.mountKey).at(-1)?.[1]==='ready';
f.render();
</script></body></html>`;

const store = (name, state) => `import {create} from 'zustand';export const ${name}=create((set,get)=>(${state}));`;
const stubs = {
  '/stores/project-store.ts': store('useProjectStore', `{currentProject:{metadata:{id:'project-fixture'}}}`),
  '/stores/terminal-store.ts': store('useTerminalStore', `{sessions:[],activeId:null,fullscreenId:null,draggingId:null,setActive:id=>set({activeId:id}),setDraggingId:id=>set({draggingId:id}),removeSession:()=>{},splitPanel:()=>{},toggleFullscreen:()=>{},minimizeSession:()=>{},toggleAutoAccept:()=>{}}`) + '\nexport const terminalInstances=new Map(),terminalSerializeAddons=new Map(),pendingScrollback=new Map(),pendingAdoptionRepaint=new Set();',
  '/stores/settings-store.ts': store('useSettingsStore', `{settings:{terminal:{fontFamily:'monospace',fontSize:14,lineHeight:1.2,cursorStyle:'block',cursorBlink:false,scrollback:1000,terminalTheme:'spale-dark'},performance:{lowCpu:true}}}`),
  '/stores/floating-store.ts': store('useFloatingStore', `{floatingPanels:{}}`) + '\nexport const dockProjectFloatingPanels=()=>{};',
  '/stores/theme-store.ts': store('useThemeStore', `{resolved:'graphite'}`),
  '/stores/resource-store.ts': store('useResourceStore', `{snapshot:null}`) + '\nexport const reportResources=()=>{};',
  '/stores/history-store.ts': store('useHistoryStore', `{addEntry:()=>{}}`),
  '/stores/toast-store.ts': store('useToastStore', `{addToast:(...args)=>window.__fixture.toasts.push(args)}`),
  '/stores/notification-store.ts': store('useNotificationStore', `{notifications:[],history:[],notify:notice=>{window.__fixture.notifications.push(notice);return 'fixture-notification';},dismiss:()=>{},markRead:()=>{}}`),
  '/stores/swarm-store.ts': store('useSwarmStore', `{swarms:{}}`)+'\nexport const assignCurrentTasks=(agents)=>agents; export const SWARM_SELECT_AGENT_EVENT="spalestudio:swarm-select-agent";',
  '/lib/swarm/controller.ts': 'export const swarmController=new Proxy({},{get:(_,key)=>key==="then"?undefined:key==="hasWatchers"?()=>false:key==="resumableCount"?()=>0:key==="resumeTerminalForOperator"?(...args)=>window.__fixture.resumeForOperator(...args):key==="sendOperatorMessage"?async(...args)=>{window.__fixture.operatorMails??=[];window.__fixture.operatorMails.push(args);return [{label:args[1],state:"inbox"}];}:key==="reconnectTerminalHistory"?(...args)=>window.__fixture.reconnectForOperator(...args):(...args)=>{window.__fixture.controllerCalls??=[];window.__fixture.controllerCalls.push(String(key));}});',
  '/lib/notify/index.ts': 'export const isAway=()=>false,isWatching=()=>true,markReadOn=()=>{},onWindowStateChange=()=>()=>{},unreadFromAgents=()=>[];',
  '/components/swarm/SwarmHeader.tsx': 'import React from "react";export const SwarmHeader=p=><div style={{position:"relative",zIndex:100,flex:"0 0 32px"}}><button id="fixture-open-terminals" style={{height:32}} onClick={p.onViewTerminals}>Terminals</button></div>;',
  '/components/swarm/SwarmBoard.tsx': 'export const SwarmBoard=()=>null,BOARD_SIZE=2000,ZOOM_MAX=2,ZOOM_MIN=.1,ZOOM_STEP=.1,chipHalf=()=>({hw:100,hh:50}),clampZoom=n=>n,layoutAgents=()=>new Map();',
  '/components/swarm/SwarmDock.tsx': 'export const SwarmDock=()=>null,AgentDetailPane=()=>null,PlanPane=()=>null,ChatPane=()=>null,ActivityPane=()=>null,RosterPane=()=>null,MemoryPane=()=>null,GitPane=()=>null,MessageModal=()=>null,useSwarmMemoryUnread=()=>0;',
  '/components/swarm/SwarmCommandBar.tsx': 'export const SwarmCommandBar=()=>null;',
  '/components/swarm/PlanChangeCard.tsx': 'export const SwarmPlanChanges=()=>null;',
  '/stores/dock-store.ts': store('useDockStore', `{dropTerminal:()=>{},updateTabName:(id,name)=>{window.__fixture.tabNames??=[];window.__fixture.tabNames.push({id,name});}}`) + '\nexport const terminalMaximized=()=>false,toggleTerminalFullscreen=()=>{};',
  '/lib/resource-command.ts': 'export const startTerminalWithAdmission=(...args)=>window.spalestudio.terminalStart(...args);',
  '/lib/create-terminal-session.ts': 'export const createSplitSession=async()=>null;',
  '/lib/swarm/agent-focus.ts': 'export const acquireTerminalScreen=()=>()=>{};export const recordTerminalScreen=()=>{};',
  '/lib/agent-gate.ts': 'export const awaitingPermissionMenu=()=>!!window.__fixture.permission;',
  '/lib/permission-context.ts': 'export const permissionScreen=()=>window.__fixture.operatorAgent?"Agent input ready":null,providerForSession=()=>window.__fixture.operatorAgent?.agentType,swarmAgentForSession=id=>window.__fixture.operatorAgent&&id===window.__fixture.session.id?{agent:window.__fixture.operatorAgent}:undefined;',
  '/lib/terminal-context-transfer.ts': 'export const transferContext=()=>{},transferSummary=()=>{},pasteIntoTarget=()=>{};',
  '/lib/dropped-paths.ts': 'export const dragHasPaths=()=>false,countDraggedFiles=()=>0,readDroppedPaths=()=>[],readDroppedPathsAsync=async()=>[],formatPathsForTerminal=(paths)=>paths.map(p=>/[\\s&()\\[\\]{}^=;!+,`~]/.test(p)?String.fromCharCode(34)+p+String.fromCharCode(34):p).join(" ");',
  '/lib/session-actions.ts': 'export const renameSession=()=>{},cdSession=()=>{},restartSessionIn=()=>{},switchSessionCli=()=>{};',
  '/lib/agent-mode.ts': 'export const setAgentMode=()=>{},supportsAgentMode=()=>false,tileAutoOn=s=>!!s.autoAccept;',
  '/lib/agent-mention.ts': 'export const resolveMentionLine=()=>null,eraseKeys=()=>"";',
  '/components/terminal/TerminalHeader.tsx': 'export const TerminalHeader=()=>null;',
  '/components/common/FolderPicker.tsx': 'export const pickFolder=async()=>null;',
  '/components/swarm/MemoryNoteCard.tsx': 'export const TileMemoryNote=()=>null;',
  '/components/browser/browser-store.ts': 'export const useSuppressNativeOverlay=()=>{};export const useBrowserStore=Object.assign(()=>({panels:{}}),{getState:()=>({panels:{}}),subscribe:()=>()=>{}});',
};

if(chatSummary || nativeFileDrop) delete stubs['/lib/terminal-context-transfer.ts'];
if(nativeFileDrop) delete stubs['/lib/dropped-paths.ts'];
if(chatSummary) stubs['/lib/browser/open-url.ts']='export const openUrl=()=>{};';
if(codexEnter || swarmOperator) {
  delete stubs['/lib/agent-gate.ts'];
  delete stubs['/lib/permission-context.ts'];
  stubs['/stores/notification-store.ts'] = store('useNotificationStore', `{notifications:[],history:[],notify:notice=>{window.__fixture.notifications.push(notice);return 'fixture-notification';},dismiss:()=>{},markRead:()=>{}}`);
}

if(pendingStartGeometry) delete stubs['/lib/resource-command.ts'];
if(process.argv.includes('--panel-terminal')){
  stubs['/stores/terminal-store.ts']=stubs['/stores/terminal-store.ts'].replace('removeSession:()=>{}','removeSession:id=>{(window.__fixture.removed??=[]).push(id);set(s=>({sessions:s.sessions.filter(x=>x.id!==id)}));}');
  stubs['/lib/create-terminal-session.ts']=`export const createSplitSession=async()=>null;export const createTerminalSession=async(options,background)=>{const f=window.__fixture;(f.created??=[]).push({options,background});if(f.refuseFolder)throw new Error("Nothing runs in SpaleStudio's own data folder.");const {useTerminalStore}=await import('/stores/terminal-store.ts');const id='panel-term-'+f.created.length;const session={id,name:options.name,cwd:options.cwd,type:'terminal',isActive:true,background:true,createdAt:Date.now()};useTerminalStore.setState(s=>({sessions:[...s.sessions,session]}));return session;};`;
}
if(spaceLoading){
  stubs['/lib/resource-command.ts']=`export const startTerminalWithAdmission=(id,cols,rows,options={})=>{const f=window.__fixture;if(f.queueStart===id){options.onQueued?.('Queued to preserve memory');return new Promise((resolve,reject)=>{const abort=()=>reject(new DOMException('View closed','AbortError'));options.signal?.addEventListener('abort',abort,{once:true});f.releaseQueuedStart=()=>{options.signal?.removeEventListener('abort',abort);f.queueStart=null;window.spalestudio.terminalStart(id,cols,rows).then(resolve,reject);};});}return window.spalestudio.terminalStart(id,cols,rows);};`;
  stubs['/stores/open-workspaces-store.ts']=store('useOpenWorkspacesStore',`{entries:[],activeKey:null}`);
  stubs['/stores/destination-store.ts']=store('useDestinationStore',`{open:null}`);
  stubs['/stores/enhanced-workspace-store.ts']=store('useEnhancedWorkspaceStore',`{currentWorkspaceId:'space-fixture'}`);
  stubs['/stores/project-store.ts']=store('useProjectStore',`{currentProject:{metadata:{id:'project-fixture'}}}`);
}
if(tileMode) delete stubs['/lib/agent-mode.ts'];
if(terminalChrome||terminalLoading||spaceLoading||terminalSearch||terminalRuntime||archivedScroll||tileMode){
  delete stubs['/components/terminal/TerminalHeader.tsx'];
  delete stubs['/stores/theme-store.ts'];
  stubs['/stores/presence-store.ts']=store('usePresenceStore','{following:null,byAgent:{}}')+'\nexport const watchAgent=()=>{};';
  stubs['/stores/pair-store.ts']=store('usePairStore','{pairs:{}}');
  stubs['/components/terminal/menu/TerminalActions.tsx']='export const TerminalActions=()=>null;';
  stubs['/components/agents/AgentAvatar.tsx']='export const AgentMark=()=>null;';
}

if(terminalRuntime){
  delete stubs['/stores/terminal-store.ts'];
  delete stubs['/components/agents/AgentAvatar.tsx'];
  if(unsafeTerminalDisposal) stubs['/lib/terminal-dispose.ts']='export const prepareTerminalDisposal=()=>{};';
  stubs['/lib/memory/capture.ts']='export const captureMemory=()=>{};';
  stubs['/lib/swarm/agent-focus.ts']='export const acquireTerminalScreen=()=>()=>{},recordTerminalScreen=()=>{},forgetTerminalLines=()=>{};';
}

async function connect(target,localOrigin) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject) => { ws.onopen=resolve;ws.onerror=reject; });
  let seq=0;const pending=new Map();let interceptedDrag=null;
  ws.onmessage = event => {
    const msg=JSON.parse(event.data);
    if(msg.id){const p=pending.get(msg.id);pending.delete(msg.id);if(p){clearTimeout(p.timeout);msg.error?p.reject(Error(JSON.stringify(msg.error))):p.resolve(msg.result);}}
    else if(msg.method==='Fetch.requestPaused'){const url=new URL(msg.params.request.url),allowed=url.origin===localOrigin||['data:','blob:'].includes(url.protocol);if(!allowed){results.blockedNetwork??=[];results.blockedNetwork.push(url.origin);}void call(allowed?'Fetch.continueRequest':'Fetch.failRequest',{requestId:msg.params.requestId,...(allowed?{}:{errorReason:'BlockedByClient'})}).catch(error=>results.errors.push(String(error)));}
    else if(msg.method==='Input.dragIntercepted')interceptedDrag=msg.params.data;
    else if(msg.method==='Runtime.exceptionThrown'){const error=msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text;if(results.injectingOpenFailure&&error.includes('FIXTURE_TERMINAL_OPEN_FAILURE'))results.injectedErrors.push(error);else results.errors.push(error);}
  };
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},20000);
    pending.set(id,{resolve,reject,timeout});ws.send(JSON.stringify({id,method,params}));
  });
  return {call,close:()=>ws.close(),takeDrag:()=>{const data=interceptedDrag;interceptedDrag=null;return data;},evaluate:async expression=>{
    const response=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(response.exceptionDetails)throw Error(response.exceptionDetails.exception?.description||response.exceptionDetails.text);
    return response.result?.value;
  }};
}
async function until(expression,label) {
  for(let n=0;n<120;n++){if(await client.evaluate(expression))return;await delay(80);}
  throw Error('Timeout '+label+'; browser errors: '+results.errors.join('\n'));
}
async function check(name,expression) {
  if(await client.evaluate(expression)===true){results.checks.push(name);console.log('PASS '+name);return true;}
  results.failureDetails??={};results.failureDetails[name]=await client.evaluate('(()=>{const t=__fixture.term?.(),b=t?.buffer.active;return {top:__fixture.top?.(),anchor:__fixture.anchor,base:b?.baseY,viewport:b?.viewportY,rows:t?.rows,cols:t?.cols,scrollTop:t?.element?.querySelector(".xterm-viewport")?.scrollTop,history:document.querySelector(".terminal-history-bar")?.textContent,restores:__fixture.archiveRestores,starts:__fixture.starts.length,before:__fixture.startsBeforeArchive};})()');
  results.failures.push(name);console.error('FAIL '+name);return false;
}
async function click(expression,button='left') {
  const p=await client.evaluate(`(()=>{const e=${expression};if(!e)throw Error('Missing click target');const r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await client.call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button,clickCount:1});
  await client.call('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button,clickCount:1});
}
async function key(key,code=key,modifiers=0) {
  const vk={ArrowUp:38,ArrowDown:40,Enter:13,Escape:27,KeyF:70,KeyA:65,KeyC:67,KeyV:86,KeyU:85,Backspace:8}[code];
  await client.call('Input.dispatchKeyEvent',{type:'keyDown',key,code,modifiers,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
  await client.call('Input.dispatchKeyEvent',{type:'keyUp',key,code,modifiers,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
}
async function type(text) { await client.call('Input.insertText',{text});await client.evaluate('__fixture.frames()'); }
async function openSearch() {
  await click('document.querySelector(".terminal-xterm-host")','right');
  await until('!!document.querySelector(".zenith-ctx-menu.visible")','visible context menu');
  await click('[...document.querySelectorAll(".zenith-ctx-item")].find(e=>e.querySelector(".zenith-ctx-item-label")?.textContent==="Search")');
  await client.evaluate('__fixture.frames()');
}
async function screenshot(name) {
  const shot=await client.call('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(artifact,name+'.png'),Buffer.from(shot.data,'base64'));return shot.data;
}
async function assertPainted(name) {
  const bounds=await client.evaluate('(()=>{const r=document.querySelector(".terminal-xterm-host").getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:Math.min(r.height,80)}})()');
  const shot=await client.call('Page.captureScreenshot',{format:'png',clip:{...bounds,scale:1}});
  fs.writeFileSync(path.join(artifact,name+'.png'),Buffer.from(shot.data,'base64'));
  const bright=await client.evaluate(`(async()=>{const b=await createImageBitmap(await(await fetch('data:image/png;base64,${shot.data}')).blob());const c=document.createElement('canvas');c.width=b.width;c.height=b.height;const ctx=c.getContext('2d');ctx.drawImage(b,0,0);b.close();const d=ctx.getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]>130&&d[i+1]>130&&d[i+2]>130)n++;return n;})()`);
  assert(bright>100,`${name}: screenshot must contain painted terminal glyphs (${bright} bright pixels)`);
  results.checks.push(name);console.log('PASS '+name);
}


async function beginSummaryDrag() {
  client.takeDrag();
  await client.call('Input.setInterceptDrags',{enabled:true});
  const p=await client.evaluate('(()=>{const e=document.querySelector(".ssc-summary-drag");if(!e)throw Error("Missing production chat drag handle");const r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()');
  await client.call('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
  await client.call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',buttons:1,clickCount:1});
  await client.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+15,y:p.y+12,button:'left',buttons:1});
  let data;
  for(let n=0;n<40&&!data;n++){data=client.takeDrag();if(!data)await delay(50);}
  assert(data,'Production chat handle must start a native browser drag');
  return data;
}
async function summaryDragTarget(data,finish=true) {
  const p=await client.evaluate('(()=>{const r=document.querySelector(".terminal-panel").getBoundingClientRect();return{x:r.left+r.width*.5,y:r.top+r.height*.5};})()');
  await client.call('Input.dispatchDragEvent',{type:'dragEnter',...p,data});
  for(let n=0;n<4;n++)await client.call('Input.dispatchDragEvent',{type:'dragOver',...p,data});
  if(finish){
    await client.call('Input.dispatchDragEvent',{type:'drop',...p,data});
    await client.call('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',buttons:0,clickCount:1});
    await client.evaluate('__fixture.frames()');
  }
  return p;
}
async function summaryDrop(){const data=await beginSummaryDrag();await summaryDragTarget(data);return data;}
async function summaryReply(text,index) {
  await client.evaluate('__fixture.summaryResolvers['+(index??'__fixture.summaryResolvers.length-1')+']('+JSON.stringify(typeof text==='string'?{ok:true,text}:text)+');__fixture.frames()');
}
async function summaryFreshSession(overrides={}) {
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('(()=>{const f=__fixture;f.session={id:"summary-target-"+(f.mountKey+1),name:"Builder 5",type:"agent",pid:42,cliId:"codex",cwd:"C:/summary",createdAt:1000,isActive:true,...'+JSON.stringify(overrides)+'};if(f.session.type==="shell")delete f.session.cliId;f.operatorAgent=f.session.type==="agent"?{label:"Builder 5",status:"idle",agentType:"codex"}:undefined;f.store.setState({sessions:[f.session],activeId:f.session.id});f.visible=true;f.mountKey++;f.mounted=true;f.render();})()');
  await until('!!__fixture.term()&&__fixture.starts.some(s=>s.id===__fixture.session.id)&&!document.querySelector(".terminal-history-bar")','fresh summary terminal');
  await client.evaluate('__fixture.output("Agent input ready\\r\\n");__fixture.frames()');
  await delay(80);
}
async function runChatSummary() {
  await client.evaluate('(async()=>{const f=__fixture;const {SwarmChatPane}=await import("/components/swarm/SwarmChatPane.tsx");(await import("/components/swarm/swarm-styles.ts")).ensureSwarmStyles();f.chat={projectId:"fixture-project",workspaceId:"fixture-swarm",rootPath:"C:/summary",name:"Summary fixture",status:"idle",createdAt:1000,goal:"",goals:[],tasks:[],supportingKnowledge:[],selectedSkills:[],agents:[{id:"scout",workspaceId:"fixture-swarm",label:"Scout 1",role:"scout",agentType:"codex",status:"idle",createdAt:1000,lastActivityAt:1000}],messages:[{id:"source-1",fromAgentLabel:"Scout 1",toAgentLabel:"@all",type:"message",timestamp:1100,content:"Summary source first: image rendering fixed."},{id:"source-2",fromAgentLabel:"Scout 1",toAgentLabel:"@all",type:"message",timestamp:1200,content:"Summary source second: touch still needs review."},{id:"unrelated",fromAgentLabel:"Builder 9",toAgentLabel:"@all",type:"message",timestamp:1300,content:"Other run private: unrelated project notes."}]};f.SummaryChat=()=>f.React.createElement(SwarmChatPane,{swarm:f.chat,onReplyTo:()=>{},onOpen:()=>{}});f.mode="summary";f.mounted=false;f.render();await f.frames();})()');
  await summaryFreshSession();
  await until('document.querySelectorAll(".ssc-summary-drag").length===2','actual chat run sources');
  await check('chat exposes a narrow draggable handle on each conversation run','document.querySelectorAll(".ssc-summary-drag[draggable=true]").length===2&&![...document.querySelectorAll(".ssc-run")].some(e=>e.draggable)');
  await client.evaluate('__fixture.term().focus();__fixture.writes=[];__fixture.guiWrites=[];__fixture.guiDeliveries=[]');await type('draft before');
  const data=await beginSummaryDrag();
  const custom=data.items.find(i=>i.mimeType==='application/x-spalestudio-conversation-summary');
  assert(custom&&custom.data&&!JSON.stringify(data).includes('Summary source'),'Native drag carries an opaque token, never the conversation text');
  results.checks.push('trusted production drag carries only an opaque conversation token');
  await client.evaluate('(()=>{const dt=new DataTransfer();for(const item of '+JSON.stringify(data.items)+')dt.setData(item.mimeType,item.data);document.querySelector(".terminal-panel").dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));})()');
  await check('synthetic drop cannot request a model or gain Operator input','__fixture.summaryCalls.length===0&&__fixture.writes.length===0&&__fixture.guiWrites.length===0');
  await summaryDragTarget(data,false);
  await check('repeated dragover makes no model request and retains the typed draft','__fixture.summaryCalls.length===0&&document.querySelector(".terminal-operator-draft")?.textContent.includes("draft before")&&__fixture.writes.length===0&&__fixture.guiWrites.length===0');
  await summaryDragTarget(data);
  await until('__fixture.summaryCalls.length===1','one explicit drop requests a summary');
  await check('one explicit drop summarizes only the selected production conversation run','__fixture.summaryCalls.length===1&&__fixture.summaryCalls[0].text.includes("Summary source first")&&__fixture.summaryCalls[0].text.includes("Summary source second")&&!__fixture.summaryCalls[0].text.includes("Other run private")&&__fixture.writes.length===0&&__fixture.guiWrites.length===0');
  await check('waiting for a summary keeps the draft and exposes cancellation','document.querySelector(".terminal-operator-draft")?.textContent.includes("draft before")&&!!document.querySelector("[aria-label=\\"Cancel conversation summary\\"]")');
  await client.evaluate('__fixture.term().focus()');await type(' and during');
  await summaryDrop();
  await check('a second explicit drop cannot start a parallel summary request','__fixture.summaryCalls.length===1');
  await summaryReply('Rendered images are fixed. Review touch input.');
  await until('document.querySelector(".terminal-operator-draft")?.textContent.includes("Rendered images are fixed")','real native ok text result inserted');
  await check('native ok text summary joins the latest typed draft without any send','document.querySelector(".terminal-operator-draft")?.textContent.includes("draft before and during")&&__fixture.writes.length===0&&__fixture.guiWrites.length===0');
  await summaryDragTarget(data);
  await check('replaying a consumed drag token never requests another summary','__fixture.summaryCalls.length===1');
  await screenshot('chat-summary-agent-draft');
  await client.evaluate('__fixture.term().focus()');await key('Enter');
  await until('__fixture.guiDeliveries.length===1','summary explicit Operator submission');
  await check('only explicit Enter sends the reviewed summary once as Operator','__fixture.guiDeliveries[0][2].includes("draft before and during")&&__fixture.guiDeliveries[0][2].includes("Rendered images are fixed")&&__fixture.guiDeliveries[0][2].startsWith("[Operator -> Builder 5]:")&&__fixture.writes.length===0');

  await summaryFreshSession();await client.evaluate('__fixture.term().focus()');await type('keep cancelled draft');
  await summaryDrop();await until('__fixture.summaryCalls.length===2','cancel fixture request');
  await click('document.querySelector("[aria-label=\\"Cancel conversation summary\\"]")');
  await summaryDrop();
  await check('cancelled in-flight model work cannot be multiplied by dropping again','__fixture.summaryCalls.length===2');
  await summaryReply('CANCELLED RESULT MUST NOT APPEAR');
  await check('cancel retains the existing draft and discards a late model result','document.querySelector(".terminal-operator-draft")?.textContent.includes("keep cancelled draft")&&!document.body.innerText.includes("CANCELLED RESULT MUST NOT APPEAR")&&__fixture.guiDeliveries.length===1&&__fixture.writes.length===0');
  await summaryDrop();await until('__fixture.summaryCalls.length===3','handoff fixture request');
  await summaryReply({kind:'handoff',prompt:'HANDOFF PROMPT MUST NOT APPEAR'});
  await check('handoff fallback never enters or sends the user draft','document.querySelector(".terminal-operator-draft")?.textContent.includes("keep cancelled draft")&&!document.body.innerText.includes("HANDOFF PROMPT MUST NOT APPEAR")&&__fixture.guiDeliveries.length===1&&__fixture.writes.length===0');

  for(const [name,mutation]of [
    ['hidden panel','f.visible=false;f.render();await f.frames();f.visible=true;f.render();'],
    ['closed session','f.session={...f.session,isActive:false};f.store.setState({sessions:[f.session]});f.render();'],
    ['removed session','f.store.setState({sessions:[]});f.render();'],
    ['changed PID','f.session={...f.session,pid:f.session.pid+1};f.store.setState({sessions:[f.session]});f.render();'],
    ['changed archive','f.session={...f.session,archiveId:"changed-summary-archive"};f.store.setState({sessions:[f.session]});f.render();'],
    ['unmount and remount','f.mounted=false;f.render();await f.frames();f.mountKey++;f.mounted=true;f.render();'],
  ]){
    await summaryFreshSession();await client.evaluate('__fixture.term().focus()');await type('retain '+name);
    const before=await client.evaluate('__fixture.summaryCalls.length');await summaryDrop();await until('__fixture.summaryCalls.length==='+String(before+1),name+' summary request');
    await client.evaluate('(async()=>{const f=__fixture;'+mutation+'await f.frames();})()');
    await summaryReply('STALE RESULT '+name);
    await check(name+' invalidates pending results without submitting anything','!document.body.innerText.includes('+JSON.stringify('STALE RESULT '+name)+')&&__fixture.guiDeliveries.length===1&&__fixture.writes.length===0');
  }
  await summaryFreshSession();
  await client.evaluate('__fixture.session={...__fixture.session,isActive:false};__fixture.store.setState({sessions:[__fixture.session]});__fixture.render();__fixture.frames()');
  const closedCalls=await client.evaluate('__fixture.summaryCalls.length');await summaryDrop();
  await check('closed archive panels refuse model requests','__fixture.summaryCalls.length==='+closedCalls+'&&__fixture.guiDeliveries.length===1&&__fixture.writes.length===0');

  await summaryFreshSession({type:'shell',cliId:undefined});
  const shellCalls=await client.evaluate('__fixture.summaryCalls.length');await summaryDrop();await until('__fixture.summaryCalls.length==='+String(shellCalls+1),'shell summary request');
  await summaryReply('Review shell summary\nDo not execute automatically.');
  await until('!!document.querySelector("textarea[aria-label=\\"Conversation summary draft\\"]")','shell editable summary');
  await check('shell summary is an editable draft with no PTY write','document.querySelector(".terminal-summary-draft textarea")?.value.includes("Review shell summary")&&__fixture.writes.length===0&&__fixture.guiDeliveries.length===1');
  await click('document.querySelector(".terminal-summary-draft textarea")');await key('a','KeyA',2);await type('User edited summary');
  await summaryDrop();await until('__fixture.summaryCalls.length==='+String(shellCalls+2),'second shell summary request');
  await click('document.querySelector(".terminal-summary-draft textarea")');await type(' while pending');
  await summaryReply('Second summary.');
  await check('shell summary preserves edits made while its next result is pending','document.querySelector(".terminal-summary-draft textarea")?.value.includes("User edited summary while pending")&&document.querySelector(".terminal-summary-draft textarea")?.value.includes("Second summary.")&&__fixture.writes.length===0');
  await client.evaluate('__fixture.visible=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.visible=true;__fixture.render();__fixture.frames()');
  await check('completed shell draft survives hide and show before explicit paste','document.querySelector(".terminal-summary-draft textarea")?.value.includes("User edited summary while pending")&&document.querySelector(".terminal-summary-draft textarea")?.value.includes("Second summary.")&&__fixture.writes.length===0');
  await screenshot('chat-summary-shell-draft');
  await click('[...document.querySelectorAll(".terminal-summary-draft button")].find(e=>e.textContent==="Paste into terminal")');
  await until('__fixture.writes.length===1','explicit shell paste');
  await check('explicit shell paste is one bracketed paste without submitting Enter','__fixture.writes.length===1&&__fixture.writes[0].data.startsWith(String.fromCharCode(27)+"[200~")&&__fixture.writes[0].data.endsWith(String.fromCharCode(27)+"[201~")&&!__fixture.writes[0].data.includes(String.fromCharCode(13))&&!__fixture.writes[0].data.includes(String.fromCharCode(10))&&__fixture.guiDeliveries.length===1&&!document.querySelector(".terminal-summary-draft")');

  await summaryFreshSession({type:'agent',cliId:'codex',workspaceId:'saved-space'});
  await client.evaluate('__fixture.operatorAgent=undefined;__fixture.writes=[];__fixture.guiWrites=[];__fixture.guiDeliveries=[];__fixture.render();__fixture.frames()');
  const spaceCalls=await client.evaluate('__fixture.summaryCalls.length');
  await summaryDrop();await until('__fixture.summaryCalls.length==='+String(spaceCalls+1),'Space agent summary request');
  await summaryReply('Review the Space agent summary before pasting.');
  await until('document.querySelector(".terminal-summary-draft textarea")?.value.includes("Space agent summary")','Space agent editable summary preview');
  await check('Space agent summary drop opens editable preview without Operator or automatic PTY writes','!document.querySelector(".terminal-operator-draft")&&__fixture.writes.length===0&&__fixture.guiWrites.length===0&&__fixture.guiDeliveries.length===0');
  await click('document.querySelector(".terminal-summary-draft textarea")');await key('a','KeyA',2);await type('User reviewed Space summary');
  await check('Space summary editing stays local until explicit paste','document.querySelector(".terminal-summary-draft textarea")?.value==="User reviewed Space summary"&&__fixture.writes.length===0&&__fixture.guiWrites.length===0');
  await click('[...document.querySelectorAll(".terminal-summary-draft button")].find(e=>e.textContent==="Paste into terminal")');
  await until('__fixture.writes.length===1','explicit Space agent summary paste');
  await check('Space agent summary uses one explicit paste without Operator attribution or Enter','__fixture.writes[0].data.includes("User reviewed Space summary")&&!__fixture.writes[0].data.includes("[Operator")&&!__fixture.writes[0].data.includes(String.fromCharCode(13))&&!__fixture.writes[0].data.includes(String.fromCharCode(10))&&__fixture.guiWrites.length===0&&!document.querySelector(".terminal-summary-draft")');
  await screenshot('chat-summary-space-agent-draft');

  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('summary fixture unmount releases terminal parser and listeners','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[],'No browser runtime exceptions');
  assert.deepEqual(await client.evaluate('__fixture.toasts'),[],'No suppressed lifecycle errors');
  assert.deepEqual(results.failures,[],'All summary browser assertions passed');results.pass=true;
}

async function runCodexEnter() {
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.session={id:"codex-enter",name:"Codex",type:"agent",pid:42,cliId:"codex",cwd:"C:/fixture",createdAt:1000,isActive:true};__fixture.store.setState({sessions:[__fixture.session],activeId:__fixture.session.id});__fixture.mountKey++;__fixture.mounted=true;__fixture.guiWrites=[];__fixture.guiDeliveries=[];__fixture.writes=[];__fixture.render();__fixture.frames()');
  await until('!!__fixture.term()&&__fixture.starts.some(s=>s.id==="codex-enter")','Codex fixture terminal ready');
  await client.evaluate('__fixture.output("\\x1b[2J\\x1b[H\\u203a Ask Codex to do anything");__fixture.frames()');
  await until('__fixture.buffer().includes("Ask Codex to do anything")','screenshot Codex prompt');
  await check('Space Codex uses the real viewport and has no Swarm role','(async()=>{const p=await import("/lib/permission-context.ts");return p.providerForSession(__fixture.session.id)==="codex"&&p.permissionScreen(__fixture.session.id).includes("Ask Codex to do anything")&&!p.swarmAgentForSession(__fixture.session.id);})()');
  await client.evaluate('(async()=>{const s=await import("/stores/swarm-store.ts");s.useSwarmStore.setState({swarms:{"old-saved-swarm":{workspaceId:"old-saved-swarm",agents:[{id:"old-agent",sessionId:__fixture.session.id,agentType:"codex",historyKey:"old-key"}]}}});__fixture.session={...__fixture.session,workspaceId:"new-space",historyKey:"new-key"};__fixture.store.setState({sessions:[__fixture.session]});__fixture.render();await __fixture.frames();})()');
  await check('a saved Swarm with a reused terminal ID cannot give a new Space an Operator role','(async()=>{const p=await import("/lib/permission-context.ts");return !p.swarmAgentForSession(__fixture.session.id)&&p.providerForSession(__fixture.session.id)==="codex";})()');
  await client.evaluate('(async()=>{const m=await import("/lib/agent-session-input.ts");Object.assign(m.studioTerminalDraft(__fixture.session.id),{text:"obsolete Space draft",cursor:20,status:"Held: Waiting for the agent input prompt. Press Enter to retry this message."});__fixture.render();await __fixture.frames();__fixture.term().focus();})()');
  await type('send this message immediately');await key('Enter');
  await check('Space typing and one Enter at Ask Codex prompt go directly to the PTY without Operator UI','__fixture.writes.map(w=>w.data).join("")==="send this message immediately\\r"&&__fixture.guiWrites.length===0&&!document.querySelector(".terminal-operator-draft")');

  await client.evaluate(String.raw`__fixture.output(Array.from({length:120},(_,n)=>'Native row '+n+'\r\n').join(''));__fixture.frames()`);
  await client.evaluate('__fixture.term().scrollToLine(20);__fixture.frames()');
  await type(' native');
  await check('trusted direct CLI input still brings its native prompt into view','__fixture.term().buffer.active.viewportY===__fixture.term().buffer.active.baseY&&__fixture.writes.at(-1).data===" native"');
  await screenshot('space-codex-direct-input');

  await client.evaluate('__fixture.writes=[];__fixture.output("\\x1b[2J\\x1b[HWorking (3s \\u2022 esc to interrupt)\\r\\nUpdating the requested files...");__fixture.frames()');
  await until('__fixture.buffer().includes("Working (3s")','Codex busy frame without a prompt');
  await client.evaluate('__fixture.term().focus()');await type('continue while working');await key('Enter');
  await check('Space typing while Codex works remains immediate raw input without prompt hold','__fixture.writes.map(w=>w.data).join("")==="continue while working\\r"&&__fixture.guiWrites.length===0&&!document.querySelector(".terminal-operator-draft")');

  await client.evaluate('(async()=>{const m=await import("/lib/agent-session-input.ts");Object.assign(m.studioTerminalDraft(__fixture.session.id),{text:"",cursor:0,status:"",sending:false});const s=await import("/stores/swarm-store.ts");__fixture.session={...__fixture.session,workspaceId:"swarm-fixture",historyKey:"role-key"};__fixture.store.setState({sessions:[__fixture.session]});s.useSwarmStore.setState({swarms:{"swarm-fixture":{workspaceId:"swarm-fixture",agents:[{id:"builder",label:"Builder 5",sessionId:__fixture.session.id,agentType:"codex",historyKey:"role-key",status:"running"}]}}});__fixture.writes=[];__fixture.render();await __fixture.frames();__fixture.term().focus();})()');
  await client.evaluate('__fixture.output("\\x1b[2J\\x1b[H\\u203a existing native draft");__fixture.frames()');

  await client.evaluate('__fixture.followOnShow=true;__fixture.render();__fixture.frames()');
  await client.evaluate(String.raw`__fixture.output(Array.from({length:160},(_,n)=>'Operator reading row '+n+'\r\n').join('')+'\u203a Ask Codex to do anything');__fixture.frames()`);
  const operatorReadPoint=await client.evaluate('(()=>{const r=__fixture.term().element.getBoundingClientRect();return{x:r.left+50,y:r.top+80};})()');
  await client.call('Input.dispatchMouseEvent',{type:'mouseWheel',...operatorReadPoint,deltaX:0,deltaY:-420,modifiers:8});
  await client.evaluate('__fixture.frames()');
  await client.evaluate('__fixture.operatorReadY=__fixture.term().buffer.active.viewportY;__fixture.operatorReadTop=__fixture.term().buffer.active.getLine(__fixture.operatorReadY).translateToString(true)');
  await check('Operator scroll regression begins at an actual manual reading position','__fixture.operatorReadY<__fixture.term().buffer.active.baseY');
  await type('i want you to create');
  await check('typing an Operator draft preserves the reading position instead of snapping to bottom','__fixture.term().buffer.active.viewportY===__fixture.operatorReadY&&document.querySelector(".terminal-operator-line").textContent.includes("i want you to create")');
  await key('ArrowLeft');await key('ArrowRight');await key('Backspace');await type('e a fix');
  await check('cursor movement and continued Operator typing remain local and do not scroll','__fixture.term().buffer.active.viewportY===__fixture.operatorReadY&&document.querySelector(".terminal-operator-line").textContent.includes("i want you to create a fix")&&__fixture.writes.length===0&&__fixture.guiWrites.length===0');
  await client.evaluate(String.raw`__fixture.output('\r\nNew agent output while the Operator drafts\r\n');__fixture.frames()`);
  await check('new agent output respects reading while the Operator is drafting','__fixture.term().buffer.active.getLine(__fixture.term().buffer.active.viewportY).translateToString(true)===__fixture.operatorReadTop&&document.querySelector(".terminal-operator-line").textContent.includes("i want you to create a fix")');
  await screenshot('operator-draft-stable-reading');
  await client.evaluate('(async()=>{const m=await import("/lib/agent-session-input.ts");Object.assign(m.studioTerminalDraft(__fixture.session.id),{text:"",cursor:0,status:"",sending:false});__fixture.followOnShow=false;__fixture.render();await __fixture.frames();__fixture.term().scrollToBottom();__fixture.output("\\x1b[2J\\x1b[H\\u203a existing native draft");await __fixture.frames();})()');
  await type('swarm role instruction');
  await check('the same Codex becomes an Operator draft only when it is an actual Swarm role','document.querySelector(".terminal-operator-draft [aria-label]")?.textContent.includes("swarm role instruction")&&__fixture.writes.length===0&&__fixture.guiWrites.length===0');
  await key('Enter');
  await until('document.querySelector(".terminal-operator-status")?.textContent.includes("already contains a draft")','Codex preserves its existing native composer');
  await check('a Swarm role holds its message over native composer content','__fixture.guiWrites.length===0&&document.querySelector(".terminal-operator-line").textContent.includes("swarm role instruction")&&__fixture.buffer().includes("existing native draft")');
  await client.evaluate('__fixture.output("\\x1b[2J\\x1b[H\\u203a ");__fixture.frames()');
  await key('Enter');await until('__fixture.guiWrites.length===1','empty Codex composer accepts input despite a running status label');
  await until('document.querySelector(".terminal-operator-status")?.textContent==="Delivered to terminal."&&!!document.querySelector(".terminal-operator-placeholder")','Swarm send acknowledged');
  await check('one Swarm Enter at idle sends one identified Operator request','__fixture.guiWrites.length===1&&__fixture.guiDeliveries.length===1&&__fixture.guiWrites[0][0]==="codex-enter"&&__fixture.guiWrites[0][1]==="codex-enter-archive"&&__fixture.guiWrites[0][2]==="[Operator -> Builder 5]: swarm role instruction"&&__fixture.guiWrites[0][3].length===36&&__fixture.guiWrites[0][4]>0&&__fixture.writes.length===0');

  await client.evaluate('__fixture.term().focus()');await type('send after the choice');
  await client.evaluate('__fixture.output("\\x1b[2J\\x1b[HRun this command? [y/N]");__fixture.frames()');
  await until('__fixture.buffer().includes("Run this command?")','actual Codex permission frame');
  await client.evaluate('__fixture.term().focus()');await type('y');await key('Enter');
  await check('Swarm permission answers are raw and preserve the already drafted role message','__fixture.guiWrites.length===1&&__fixture.writes.map(w=>w.data).join("")==="y\\r"&&document.querySelector(".terminal-operator-draft [aria-label]")?.textContent.includes("send after the choice")');
  await client.evaluate('__fixture.output("\\x1b[2J\\x1b[H\\u203a Ask Codex to do anything\\r\\x1b[2C");__fixture.frames()');
  await until('__fixture.buffer().includes("Ask Codex to do anything")','Codex prompt after choice');
  await key('Enter');await until('__fixture.guiWrites.length===2','preserved Swarm message sends once');
  await delay(200);
  await check('one Enter after permission sends the preserved Swarm draft once','__fixture.guiWrites.length===2&&__fixture.guiDeliveries.length===2&&__fixture.guiWrites[1][2]==="[Operator -> Builder 5]: send after the choice"&&__fixture.guiWrites[0][3]!==__fixture.guiWrites[1][3]');
  await screenshot('swarm-codex-operator-input');

  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('Codex fixture unmount releases terminal instance and panel subscriptions','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[],'No browser runtime exceptions');
  assert.deepEqual(await client.evaluate('__fixture.toasts'),[],'No suppressed lifecycle errors');
  assert.deepEqual(results.failures,[],'All Codex Space/Swarm browser assertions passed');
  results.pass=true;
}

async function runTerminalChrome() {
  const cli = claudeLight ? 'claude' : 'codex';
  await client.evaluate('__fixture.chrome=true;__fixture.session={...__fixture.session,type:"agent",cliId:'+JSON.stringify(cli)+',name:'+JSON.stringify(claudeLight ? 'Claude' : 'Codex')+'};__fixture.store.setState({sessions:[__fixture.session]});__fixture.render();__fixture.frames()');
  await until('!!document.querySelector("[aria-label=\\"Pin window\\"]")','floating terminal pin button');
  await client.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:950,y:750});
  await check('floating pin control stays visible without hover or focus','getComputedStyle(document.querySelector(".terminal-header-actions")).opacity==="1"');
  await click('document.querySelector("[aria-label=\\"Pin window\\"]")');
  await until('!!document.querySelector("[aria-label=\\"Unpin window\\"]")','pinned state');
  await click('document.querySelector("[aria-label=\\"Unpin window\\"]")');
  await until('!!document.querySelector("[aria-label=\\"Pin window\\"]")','pin remains after unpin');
  await click('document.querySelector("[aria-label=\\"Pin window\\"]")');
  await check('pin can be enabled again after unpin','document.querySelector("[aria-label=\\"Unpin window\\"]")?.getAttribute("aria-pressed")==="true"');
  await check('removed split actions do not appear in the real header','!document.querySelector("[aria-label=\\"Split right\\"],[aria-label=\\"Split down\\"]")');
  const ansi=claudeLight
    ? '\x1b[2J\x1b[H\x1b[38;2;217;119;87mClaude Code\x1b[0m\r\n\r\nContinue your conversation or choose a command.\r\n\r\n'
      +'\x1b[48;2;41;41;41m\x1b[38;2;230;230;230m'+(' > /model').padEnd(68,' ')+'\x1b[0m\r\n'
      +'\x1b[38;2;190;190;190m Select the model to use for this conversation\x1b[0m\r\n'
      +'\x1b[48;5;236m\x1b[38;5;252m'+(' > /memory').padEnd(68,' ')+'\x1b[0m\r\n\r\n'
      +'\x1b[38;2;217;119;87mReady to work\x1b[0m'
    : '\x1b[2J\x1b[H\x1b[38;2;230;230;230mOpenAI Codex\x1b[0m\r\n\r\n\x1b[48;2;41;41;41m\x1b[38;2;230;230;230m > Ask Codex to do anything                         \x1b[0m\r\n\r\n\x1b[38;2;100;230;140mReady to work\x1b[0m';
  await client.evaluate('__fixture.term().reset();__fixture.output('+JSON.stringify(ansi)+');__fixture.frames()');
  await until('__fixture.buffer().includes('+JSON.stringify(claudeLight ? '/memory' : 'Ask Codex')+')',cli+' truecolour fixture');
  const before=await client.evaluate('__fixture.buffer()');
  const geometryBefore=await client.evaluate('JSON.stringify([__fixture.term().cols,__fixture.term().rows])');
  const cellsBefore=await client.evaluate('(()=>{const t=__fixture.term(),b=t.buffer.active;return JSON.stringify(Array.from({length:9},(_,i)=>Array.from({length:Math.min(68,t.cols)},(_,x)=>{const c=b.getLine(i)?.getCell(x);return c?[c.getChars(),c.getFgColor(),c.getBgColor(),c.isFgRGB(),c.isBgRGB()]:null;})));})()');
  for(const theme of (claudeLight ? ['light','chalk','dark'] : ['light','chalk','dark','graphite','pink'])) {
    await client.evaluate('__fixture.theme.getState().setMode('+JSON.stringify(theme)+');__fixture.frames()');
    await check(theme+' contrast and theme selection','__fixture.term().options.minimumContrastRatio===4.5&&document.documentElement.getAttribute("data-theme")==='+JSON.stringify(theme));
    await check(theme+' display-only light correction','(getComputedStyle(document.querySelector(".terminal-xterm-host")).filter!=="none")==='+String(['light','chalk'].includes(theme)));
    assert.equal(await client.evaluate('__fixture.buffer()'),before,'Theme change never changes stored terminal text');
    assert.equal(await client.evaluate('JSON.stringify([__fixture.term().cols,__fixture.term().rows])'),geometryBefore,'Theme change preserves terminal geometry');
    assert.equal(await client.evaluate('(()=>{const t=__fixture.term(),b=t.buffer.active;return JSON.stringify(Array.from({length:9},(_,i)=>Array.from({length:Math.min(68,t.cols)},(_,x)=>{const c=b.getLine(i)?.getCell(x);return c?[c.getChars(),c.getFgColor(),c.getBgColor(),c.isFgRGB(),c.isBgRGB()]:null;})));})()'),cellsBefore,'Theme change preserves parsed ANSI cells');
    await delay(250);const shot=await screenshot(cli+'-'+theme);
    if(claudeLight){
      const colours=await client.evaluate(`(async()=>{const image=await createImageBitmap(await(await fetch('data:image/png;base64,${shot}')).blob());const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);const t=__fixture.term(),screen=t.element.querySelector('.xterm-screen').getBoundingClientRect();return [4,6].map(row=>{const x=Math.round((screen.left+screen.width*60.5/t.cols)*image.width/innerWidth),y=Math.round((screen.top+screen.height*(row+.5)/t.rows)*image.height/innerHeight);return Array.from(context.getImageData(x,y,1,1).data).slice(0,3);});})()`);
      results.promptBackgrounds??={};results.promptBackgrounds[theme]=colours;
      const passes=colours.every(rgb=>rgb.every(channel=>theme==='dark'?channel<90:channel>180));
      await check(theme+' rendered /model and /memory rows fit the canvas tone',String(passes));
    }
  }
  await client.evaluate('window.dispatchEvent(new StorageEvent("storage",{key:"spale.theme",newValue:"chalk",storageArea:localStorage}));__fixture.frames()');
  await check('other window theme choice updates this terminal','__fixture.theme.getState().resolved==="chalk"&&document.documentElement.getAttribute("data-theme")==="chalk"');
  await client.evaluate('__fixture.theme.getState().hydrate("dark");__fixture.frames()');
  await check('late settings response cannot undo remote theme choice','__fixture.theme.getState().resolved==="chalk"');
  await client.evaluate('(async()=>{const f=__fixture;f.floating=(await import("/stores/floating-store.ts")).useFloatingStore;f.floating.setState({floatingPanels:{rex:{component:"terminal",config:{sessionId:f.session.id}}}});f.chrome=false;f.render();await f.frames();})()');
  await until('__fixture.instances.size===0','main copy removed when terminal is detached');
  await check('detached terminal does not mount a second main-window xterm','!document.querySelector(".terminal-panel")&&__fixture.instances.size===0');
  await client.evaluate('__fixture.chrome=true;__fixture.render();__fixture.frames()');
  await until('__fixture.instances.size===1','only detached view owns the terminal');
  await check('detached owner still renders while main copy is excluded','document.querySelectorAll(".terminal-panel").length===1&&__fixture.instances.size===1');
  await client.evaluate('__fixture.floating.setState({floatingPanels:{}});__fixture.chrome=false;__fixture.render();__fixture.frames()');
  await until('__fixture.instances.size===1','docked view resumes after ownership transfer');
  await check('docking back restores one terminal view','document.querySelectorAll(".terminal-panel").length===1&&__fixture.instances.size===1');
  assert.deepEqual(results.errors,[],'No browser errors');assert.deepEqual(results.failures,[],'All terminal chrome checks passed');results.pass=true;
}


async function mountLoadingSession(id,overrides={},setup='') {
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('(()=>{const f=__fixture;'+setup+';f.session={id:'+JSON.stringify(id)+',name:"Finn",cwd:"C:/fixture",type:"agent",cliId:"codex",isActive:true,autoAccept:false,...'+JSON.stringify(overrides)+'};f.store.setState({sessions:[f.session],activeId:f.session.id});f.visible=true;f.mountKey++;f.mounted=true;f.render();})()');
  await until('!!__fixture.term()','loading fixture terminal '+id);
  await client.evaluate('__fixture.frames()');
}
async function runSwarmReconnect() {
  await client.evaluate(`(async()=>{const f=__fixture;
    f.swarmStore=(await import('/stores/swarm-store.ts')).useSwarmStore;
    f.operatorModule=await import('/lib/swarm/terminal-operator.ts');
    f.ReconnectRequired=(await import('/lib/swarm/session-continuity.ts')).SwarmHistoryReconnectRequired;
    f.listRequests=[];f.readRequests=[];f.reconnectCalls=[];f.resumeCalls=[];f.guiWrites=[];f.guiDeliveries=[];
    f.resumeForOperator=async(context,signal)=>{f.resumeCalls.push(context);if(f.allowRecoveryResume)return f.recoveryResume(context,signal);throw new f.ReconnectRequired(f.session.archiveId,'Choose the saved conversation for this agent.');};
    f.reconnectForOperator=async(context,selection,signal)=>{f.reconnectCalls.push({context,selection,signal});if(f.connectGate)await f.connectGate;if(f.connectFailure)throw Error(f.connectFailure);if(!signal.aborted)f.boundNative=selection.nativeSessionId;};
    window.spalestudio.providerHistoryList=async request=>{f.listRequests.push(request);if(f.listGate)await f.listGate;if(f.listFailure){f.listFailure=false;throw Error('Fixture local history unavailable');}return{entries:(request.offset?[3]:[2,1]).map(n=>({provider:request.provider,id:'saved-'+n,title:'Conversation '+n,cwd:'C:/saved-'+n,createdAt:100,updatedAt:100+n})),more:!request.offset,nextOffset:request.offset?undefined:73};};
    window.spalestudio.providerHistoryRead=async request=>{f.readRequests.push(request);return{messages:[{id:'message',role:'assistant',text:request.cursor?'Preview second page':'Preview first page'}],more:!request.cursor,nextCursor:request.cursor?undefined:'page-two'};};
  })()`);
  const setup = async (provider, suffix) => {
    const context={projectId:'recovery-project',workspaceId:'recovery-'+suffix,swarmCreatedAt:100,agentId:'agent'};
    const archiveId='recovery-archive-'+suffix,id='swarm-archive:'+JSON.stringify([context.workspaceId,100,'agent',archiveId]);
    await mountLoadingSession(id,{isActive:false,archiveId,cliId:provider,type:'agent',workspaceId:context.workspaceId,name:'Saved agent'},`f.allowRecoveryResume=false;f.context=${JSON.stringify(context)};f.swarmOperator=f.context;f.swarm={workspaceId:f.context.workspaceId,projectId:'recovery-project',createdAt:100,rootPath:'C:/fixture',name:'Recovery team',status:'paused',agents:[{id:'agent',workspaceId:f.context.workspaceId,label:'Saved agent',agentType:${JSON.stringify(provider)},nativeSessionId:'saved-1',status:'done',archiveId:${JSON.stringify(archiveId)}}]};f.swarmStore.setState({swarms:{[f.context.workspaceId]:f.swarm},hydratedFor:'recovery-project'});f.archives.set(${JSON.stringify(archiveId)},{id:'old-saved',cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},{kind:'output',seq:2,endCursor:2,data:'SAVED RECOVERY OUTPUT\\r\\n'}]});`);
    await until('__fixture.buffer().includes("SAVED RECOVERY OUTPUT")&&!document.querySelector(".terminal-history-bar")','saved recovery parser');
    await client.evaluate('__fixture.recoveryStarts=__fixture.starts.length;__fixture.recoveryWrites=__fixture.writes.length;__fixture.term().focus()');
    await type('Keep this recovery draft');await key('Enter');
    await until('!!document.querySelector(".swarm-history-reconnect-link")','typed unresolved-history recovery option');
  };
  await setup('codex','codex');
  await check('only a failed explicit saved Swarm continuation exposes the local chooser','__fixture.resumeCalls.length===1&&__fixture.listRequests.length===0&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"&&__fixture.starts.length===__fixture.recoveryStarts&&__fixture.writes.length===__fixture.recoveryWrites');
  const open = async()=>{await click('document.querySelector(".swarm-history-reconnect-link")');await until('!!document.querySelector("dialog[open]")&&!document.querySelector("dialog[open]").textContent.includes("Loading saved conversations")','local provider list');};
  const choose = async n=>{await click('[...document.querySelectorAll(".swarm-history-reconnect-entries>button")].find(b=>b.querySelector("strong")?.textContent==='+JSON.stringify('Conversation '+n)+')');await until('document.querySelector(".swarm-history-reconnect-preview").textContent.includes("Preview first page")','selected read-only preview');};
  const connectButton='[...document.querySelectorAll("dialog footer button")].find(b=>b.textContent==="Connect conversation")';
  await open();
  await check('provider list is bounded, highlights the saved hint without auto-selecting or connecting','__fixture.listRequests.at(-1).provider==="codex"&&__fixture.listRequests.at(-1).cwd==="C:/fixture"&&__fixture.listRequests.at(-1).limit===30&&__fixture.listRequests.at(-1).offset===0&&document.querySelector(".swarm-history-reconnect-entries>button strong").textContent==="Conversation 1"&&!document.querySelector(".swarm-history-reconnect-entries [aria-pressed=true]")&&'+connectButton+'.disabled&&__fixture.reconnectCalls.length===0');
  await choose(1);
  await check('saved conversation dialog is centered in the desktop viewport','(()=>{const r=document.querySelector("dialog").getBoundingClientRect();return Math.abs(r.left+r.width/2-innerWidth/2)<2&&Math.abs(r.top+r.height/2-innerHeight/2)<2;})()');
  await client.call('Emulation.setDeviceMetricsOverride',{width:390,height:740,deviceScaleFactor:1,mobile:false});
  await client.evaluate('__fixture.frames()');
  await check('saved conversation dialog fits a narrow viewport with reachable controls','(()=>{const d=document.querySelector("dialog"),r=d.getBoundingClientRect(),f=d.querySelector("footer").getBoundingClientRect();return Math.abs(r.left+r.width/2-innerWidth/2)<2&&Math.abs(r.top+r.height/2-innerHeight/2)<2&&r.left>=15&&r.right<=innerWidth-15&&r.top>=20&&r.bottom<=innerHeight-20&&d.scrollWidth<=d.clientWidth+1&&f.bottom<=r.bottom;})()');
  await screenshot('saved-conversation-chooser-narrow');
  await client.call('Emulation.clearDeviceMetricsOverride');await client.evaluate('__fixture.frames()');
  for(const theme of ['graphite','light']){await client.evaluate('document.documentElement.dataset.theme='+JSON.stringify(theme)+';__fixture.frames()');await screenshot('saved-conversation-chooser-'+theme);}
  await client.evaluate('document.documentElement.dataset.theme="graphite";__fixture.frames()');
  await check('selecting and previewing a conversation keeps the draft and sends no input','__fixture.readRequests.at(-1).id==="saved-1"&&__fixture.reconnectCalls.length===0&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"&&__fixture.writes.length===__fixture.recoveryWrites');
  await click('[...document.querySelectorAll(".swarm-history-reconnect-preview nav button")].find(b=>b.textContent==="Next page")');
  await until('document.querySelector(".swarm-history-reconnect-preview").textContent.includes("Preview second page")','provider preview page');
  await check('preview paging uses the selected native ID and opaque provider cursor','__fixture.readRequests.at(-1).id==="saved-1"&&__fixture.readRequests.at(-1).cursor==="page-two"&&__fixture.reconnectCalls.length===0');
  await click('[...document.querySelectorAll(".swarm-history-reconnect-list nav button")].find(b=>b.textContent==="Next")');
  await until('document.querySelector(".swarm-history-reconnect-entries").textContent.includes("Conversation 3")','next provider list page');
  results.recoveryPage=await client.evaluate('({request:__fixture.listRequests.at(-1),disabled:'+connectButton+'.disabled,selected:document.querySelector(".swarm-history-reconnect-entries [aria-pressed=true]")?.textContent})');
  await check('changing list pages clears selection and requests only the next bounded page','__fixture.listRequests.at(-1).offset===73&&'+connectButton+'.disabled&&!document.querySelector(".swarm-history-reconnect-entries [aria-pressed=true]")');
  await click('[...document.querySelectorAll(".swarm-history-reconnect-list nav button")].find(b=>b.textContent==="Previous")');
  await until('__fixture.listRequests.at(-1).offset===0&&!!document.querySelector(".swarm-history-reconnect-entries>button")','actual previous provider offset');
  await check('previous list page restores the exact prior offset after a filtered native scan','__fixture.listRequests.at(-1).offset===0&&'+connectButton+'.disabled');
  await click('[...document.querySelectorAll("dialog footer button")].find(b=>b.textContent==="Cancel")');
  await check('Cancel discards selection without binding or changing the Operator draft','!document.querySelector("dialog")&&__fixture.reconnectCalls.length===0&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"');
  await client.evaluate('__fixture.listFailure=true');await open();
  await check('local history read failure exposes a retry without changing the draft','document.querySelector("dialog [role=alert]").textContent.includes("Fixture local history unavailable")&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"');
  await click('[...document.querySelectorAll("dialog button")].find(b=>b.textContent==="Retry list")');
  await until('!!document.querySelector(".swarm-history-reconnect-entries>button")','retry provider list');await choose(1);
  await client.evaluate('__fixture.connectFailure="Saved history changed. Choose again."');await click(connectButton);
  await until('document.querySelector("dialog footer [role=alert]")?.textContent.includes("Saved history changed")','binding conflict visible');
  await check('a rejected binding keeps the exact chosen conversation and Operator draft','__fixture.reconnectCalls.length===1&&__fixture.reconnectCalls[0].selection.nativeSessionId==="saved-1"&&__fixture.reconnectCalls[0].selection.expectedArchiveId===__fixture.session.archiveId&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"');
  await client.evaluate('__fixture.connectFailure=null');await click(connectButton);
  await until('!!document.querySelector(".swarm-history-reconnect-success")','explicit local binding complete');
  await check('successful connect does not launch, submit, or clear the message','__fixture.reconnectCalls.length===2&&__fixture.resumeCalls.length===1&&__fixture.starts.length===__fixture.recoveryStarts&&__fixture.writes.length===__fixture.recoveryWrites&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"&&document.querySelector(".swarm-history-reconnect-success").textContent.includes("Press Enter")');
  await screenshot('saved-conversation-connected');
  await click('[...document.querySelectorAll("dialog button")].find(b=>b.textContent==="Back to terminal")');
  await check('returning to the terminal clears only recovery status and keeps the unsent draft','!document.querySelector("dialog")&&!document.querySelector(".swarm-history-reconnect-link")&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"&&document.querySelector(".terminal-operator-status").textContent==="Conversation connected. Press Enter to send your message."');
  await client.evaluate(`(()=>{const f=__fixture;f.allowRecoveryResume=true;f.recoveryResume=async(context,signal)=>{
    signal.throwIfAborted();f.resumedNative=f.boundNative;
    const oldArchive=f.session.archiveId,live={id:'reconnected-live',name:'Saved agent',workspaceId:context.workspaceId,type:'agent',cliId:'codex',isActive:true,pid:777,cwd:'C:/fixture',createdAt:600,archiveId:'reconnected-live-archive',historyKey:'reconnected-history',historyArchiveIds:[oldArchive]};
    f.archives.set(live.archiveId,{id:live.id,cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},{kind:'output',seq:2,endCursor:2,data:'RESUMED INPUT READY\\r\\n'}]});
    f.continuations={'reconnected-history':{historyKey:live.historyKey,latestArchiveId:live.archiveId,archiveIds:[oldArchive,live.archiveId],provider:'codex',historyBindingValid:true}};
    f.swarm={...f.swarm,agents:f.swarm.agents.map(a=>({...a,sessionId:live.id,archiveId:live.archiveId,historyKey:live.historyKey,status:'idle'}))};
    f.operatorAgent=f.swarm.agents[0];f.swarmStore.setState({swarms:{[context.workspaceId]:f.swarm}});f.session=live;f.store.setState({sessions:[live],activeId:live.id});f.render();return live;
  };f.term().focus();})()`);
  await key('Enter');await until('__fixture.guiDeliveries.length===1','explicit Enter after selected conversation binding');
  await check('only a later explicit Enter resumes the selected conversation and sends the preserved draft once','__fixture.resumedNative==="saved-1"&&__fixture.resumeCalls.length===2&&__fixture.guiDeliveries.length===1&&__fixture.guiDeliveries[0][0]==="reconnected-live"&&__fixture.guiDeliveries[0][1]==="reconnected-live-archive"&&__fixture.guiDeliveries[0][2]==="[Operator -> Saved agent]: Keep this recovery draft"&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text===""');
  await setup('codex','cancel');
  await open();await choose(1);
  await client.evaluate('__fixture.connectGate=new Promise(resolve=>__fixture.releaseConnect=resolve);true');await click(connectButton);
  await until('__fixture.reconnectCalls.length===3','pending scoped binding');
  await client.evaluate('__fixture.swarmStore.setState({hydratedFor:"another-project"});__fixture.frames()');
  await check('owner/project change closes the chooser and aborts the pending scoped binding','!document.querySelector("dialog")&&__fixture.reconnectCalls.at(-1).signal.aborted');
  await client.evaluate('__fixture.releaseConnect();__fixture.connectGate=null;__fixture.swarmStore.setState({hydratedFor:"recovery-project"});__fixture.frames()');
  await check('late completion cannot reopen the chooser or consume its old draft','!document.querySelector("dialog")&&!document.querySelector(".swarm-history-reconnect-success")&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep this recovery draft"');
  for(const provider of ['claude','opencode']){await setup(provider,provider);await open();await check(provider+' uses its own provider history with no automatic choice','__fixture.listRequests.at(-1).provider==='+JSON.stringify(provider)+'&&!document.querySelector(".swarm-history-reconnect-entries [aria-pressed=true]")');await click('[...document.querySelectorAll("dialog footer button")].find(b=>b.textContent==="Cancel")');}
  await client.evaluate('__fixture.swarmOperator=undefined;__fixture.operatorAgent=undefined;__fixture.render();__fixture.frames()');
  await check('ordinary Space or other terminal panels never gain the Swarm recovery action','!document.querySelector(".terminal-operator-draft")&&!document.querySelector(".swarm-history-reconnect-link")&&!document.querySelector("dialog")');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  assert.deepEqual(results.errors,[]);assert.deepEqual(results.failures,[]);results.pass=true;
}

async function runOperatorClipboard() {
  await client.evaluate('(async()=>{const f=__fixture;f.clipboardReads=0;for(const name of ["clipboardReadFiles","clipboardReadImage","clipboardReadText"]){const read=window.spalestudio[name];window.spalestudio[name]=(...args)=>{f.clipboardReads++;return read(...args);};}})()');
  for(const provider of ['codex','claude']){
    await client.evaluate('(()=>{const f=__fixture;f.swarm.agents[0].agentType='+JSON.stringify(provider)+';f.session={...f.session,cliId:'+JSON.stringify(provider)+'};f.store.setState({sessions:[f.session]});f.swarmStore.setState({swarms:{[f.swarm.workspaceId]:f.swarm}});f.mountKey++;f.render();})()');
    await until('!!__fixture.term()&&!!document.querySelector(".terminal-operator-draft")','clipboard Operator mount '+provider);
    await until('(async()=>{const io=await import("/lib/terminal-io.ts");return io.terminalIOResources().some(row=>row.id===__fixture.session.id&&row.mounted);})()','clipboard parser mounted '+provider);
    await client.evaluate('__fixture.output(String.fromCharCode(27)+"[2J"+String.fromCharCode(27)+"[H"+'+JSON.stringify(provider==='claude'?'\u276f ':'\u203a Ask Codex to do anything')+');__fixture.frames()');
    await client.evaluate('__fixture.clipboardWritesBefore=__fixture.writes.length;__fixture.clipboardGuiBefore=__fixture.guiWrites.length;__fixture.clipboardStartsBefore=__fixture.starts.length;__fixture.clipboardDeliveriesBefore=__fixture.guiDeliveries.length;__fixture.clipboardFiles=[];__fixture.clipboard="";__fixture.clipboardImage="C:/shots/control-empty.png";__fixture.term().focus()');
    await key('v','KeyV',2);
    await until('document.querySelector(".terminal-operator-line")?.textContent.includes("[Image #1]")','Ctrl+V empty image '+provider);
    await check(provider+' Ctrl+V image enters the empty bottom Operator draft without CLI input',
      '__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="C:/shots/control-empty.png"&&!document.querySelector(".terminal-operator-line").textContent.includes("control-empty.png")&&__fixture.writes.length===__fixture.clipboardWritesBefore&&__fixture.guiWrites.length===__fixture.clipboardGuiBefore');
    await click('document.querySelector(".terminal-operator-line")');await key('u','KeyU',2);
    await until('!!document.querySelector(".terminal-operator-placeholder")','clear clipboard draft '+provider);
    await client.evaluate('__fixture.clipboardImage="C:/shots/alt-empty.png";__fixture.term().focus()');
    await key('v','KeyV',1);
    await until('document.querySelector(".terminal-operator-line")?.textContent.includes("[Image #1]")','Alt+V empty image '+provider);
    await check(provider+' Alt+V image enters the empty bottom Operator draft without CLI input',
      '__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="C:/shots/alt-empty.png"&&!document.querySelector(".terminal-operator-line").textContent.includes("alt-empty.png")&&__fixture.writes.length===__fixture.clipboardWritesBefore&&__fixture.guiWrites.length===__fixture.clipboardGuiBefore');
    await click('document.querySelector(".terminal-operator-line")');await key('u','KeyU',2);await type('Keep this explanation ');
    await client.evaluate('__fixture.clipboardImage="C:/shots/control-existing.png";__fixture.term().focus()');await key('v','KeyV',2);
    await until('__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text.includes("control-existing.png")','Ctrl+V existing draft '+provider);
    await client.evaluate('__fixture.clipboardImage="C:/shots/alt-existing.png";__fixture.term().focus()');await key('v','KeyV',1);
    await until('document.querySelector(".terminal-operator-line")?.textContent.includes("[Image #2]")','Alt+V existing draft '+provider);
    await check(provider+' Ctrl+V then Alt+V preserve existing text and keep both image labels local',
      '(()=>{const text=__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text;return text.startsWith("Keep this explanation ")&&text.includes("control-existing.png")&&text.includes("alt-existing.png")&&text.indexOf("control-existing.png")<text.indexOf("alt-existing.png")&&document.querySelector(".terminal-operator-line").textContent.includes("[Image #1]")&&__fixture.writes.length===__fixture.clipboardWritesBefore&&__fixture.guiWrites.length===__fixture.clipboardGuiBefore;})()');
    await client.evaluate('__fixture.clipboardFiles=["C:/shots/multi-one.png","C:/my shots/multi two.jpg"];__fixture.clipboardImage="C:/shots/ignored-bitmap.png";__fixture.term().focus()');await key('v','KeyV',1);
    await until('document.querySelector(".terminal-operator-line")?.textContent.includes("[Image #4]")','Alt+V multiple files '+provider);
    await check(provider+' Alt+V preserves every clipboard image file and prefers them to the bitmap',
      '(()=>{const text=__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text;return text.includes("multi-one.png")&&text.includes(String.fromCharCode(34)+"C:/my shots/multi two.jpg"+String.fromCharCode(34))&&!text.includes("ignored-bitmap.png")&&text.startsWith("Keep this explanation ");})()');
    await client.evaluate('__fixture.clipboardFiles=[];__fixture.clipboardImage=null;__fixture.clipboard="\\nClipboard line one\\nClipboard line two";__fixture.term().focus()');await key('v','KeyV',1);
    await until('document.querySelector(".terminal-operator-line")?.textContent.includes("Clipboard line two")','Alt+V text '+provider);
    await check(provider+' Alt+V multiline text appends to the draft without starting or sending',
      '__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text.endsWith("\\nClipboard line one\\nClipboard line two")&&__fixture.writes.length===__fixture.clipboardWritesBefore&&__fixture.guiWrites.length===__fixture.clipboardGuiBefore&&__fixture.guiDeliveries.length===__fixture.clipboardDeliveriesBefore&&__fixture.starts.length===__fixture.clipboardStartsBefore');
    await client.evaluate('__fixture.clipboard=" Shift control paste";__fixture.term().focus()');await key('V','KeyV',10);
    await until('document.querySelector(".terminal-operator-line")?.textContent.includes("Shift control paste")','Ctrl+Shift+V remains draft '+provider);
    await check(provider+' existing Ctrl+Shift+V continues to edit only the Operator draft',
      '__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text.endsWith(" Shift control paste")&&__fixture.writes.length===__fixture.clipboardWritesBefore&&__fixture.guiWrites.length===__fixture.clipboardGuiBefore');
    await client.evaluate('__fixture.clipboardReadsBefore=__fixture.clipboardReads;__fixture.clipboard="WRONG MODIFIER PASTE";__fixture.term().focus()');await key('V','KeyV',9);
    await check(provider+' Alt+Shift+V is not mistaken for plain Alt+V paste',
      '__fixture.clipboardReads===__fixture.clipboardReadsBefore&&!__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text.includes("WRONG MODIFIER PASTE")');
    await screenshot('operator-clipboard-'+provider);
    await click('document.querySelector(".terminal-operator-line")');await key('u','KeyU',2);
    await until('!!document.querySelector(".terminal-operator-placeholder")','clipboard test cleanup '+provider);
  }
  await client.evaluate('__fixture.mode="terminal";__fixture.swarmOperator=undefined;__fixture.operatorAgent=undefined;__fixture.swarmStore.setState({swarms:{}})');
  await mountLoadingSession('space-clipboard',{cliId:'claude',name:'Space Claude'});
  await until('!!__fixture.term()&&!document.querySelector(".terminal-operator-draft")','Space clipboard control');
  await until('(async()=>{const io=await import("/lib/terminal-io.ts");return io.terminalIOResources().some(row=>row.id===__fixture.session.id&&row.mounted);})()','Space clipboard parser ready');
  await client.evaluate('__fixture.output(String.fromCharCode(27)+"[2J"+String.fromCharCode(27)+"[H"+String.fromCharCode(0x276f)+" ");__fixture.frames()');
  await client.evaluate('__fixture.spaceWritesBefore=__fixture.writes.length;__fixture.spaceGuiBefore=__fixture.guiWrites.length;__fixture.clipboardReadsBefore=__fixture.clipboardReads;__fixture.clipboardImage="C:/shots/space-native.png";__fixture.term().focus()');await key('v','KeyV',1);
  await check('Space Alt+V remains the raw CLI shortcut and never reads clipboard into an Operator draft',
    '__fixture.writes.slice(__fixture.spaceWritesBefore).map(w=>w.data).join("")===String.fromCharCode(27)+"v"&&__fixture.clipboardReads===__fixture.clipboardReadsBefore&&!document.querySelector(".terminal-operator-draft")&&__fixture.guiWrites.length===__fixture.spaceGuiBefore');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('clipboard fixture releases terminal instances','__fixture.instances.size===0');
  assert.deepEqual(results.errors,[],'No clipboard browser exceptions');
  assert.deepEqual(results.failures,[],'All Operator clipboard checks passed');results.pass=true;
}

async function runSwarmOperator() {
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate(`(async()=>{const f=__fixture;
    f.SwarmView=(await import('/components/swarm/SwarmView.tsx')).SwarmView;
    f.swarmStore=(await import('/stores/swarm-store.ts')).useSwarmStore;
    f.operatorModule=await import('/lib/swarm/terminal-operator.ts');
    f.swarm={workspaceId:'operator-swarm',projectId:'operator-project',name:'Saved team',rootPath:'C:/fixture',status:'completed',createdAt:100,completedAt:500,goal:'Saved work',goals:[],tasks:[],messages:[],supportingKnowledge:[],selectedSkills:[],agents:[{id:'operator-agent',workspaceId:'operator-swarm',label:'Coordinator 1',role:'coordinator',agentType:'claude',status:'done',lastSessionId:'old-t1',archiveId:'operator-saved-archive',nativeSessionId:'provider-conversation',cwd:'C:/fixture',startedAt:100,createdAt:100,lastActivityAt:300,finishedAt:500}]};
    f.context={workspaceId:'operator-swarm',swarmCreatedAt:100,agentId:'operator-agent',projectId:'operator-project'};
    f.swarmStore.setState({swarms:{'operator-swarm':f.swarm},openedWorkspaceId:'operator-swarm',hydratedFor:'operator-project',view:'swarm'});
    f.archives.set('operator-saved-archive',{id:'old-t1',cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},{kind:'output',seq:2,endCursor:2,data:'SAVED OPERATOR HISTORY\\r\\n'}]});
    window.spalestudio.agentSessionHistory=async(op,input)=>({ok:true,entry:{id:'operator-saved-archive',sessionId:'old-t1',provider:'claude',title:'Coordinator 1',cwd:'C:/fixture',createdAt:100,updatedAt:500,mode:'terminal',nativeSessionId:'provider-conversation'}});
    f.session={id:'swarm-archive:'+JSON.stringify(['operator-swarm',100,'operator-agent','operator-saved-archive'])};
    f.store.setState({sessions:[],activeId:null});f.operatorAgent=undefined;f.startsBeforeOperator=f.starts.length;f.writesBeforeOperator=f.writes.length;f.guiDeliveries??=[];f.deliveriesBeforeOperator=f.guiDeliveries.length;
    f.mode='swarm';f.mountKey++;f.mounted=true;f.visible=true;f.render();await f.frames();})()`);
  await until('__fixture.buffer().includes("SAVED OPERATOR HISTORY")&&!document.querySelector("[data-swarm-history-loading]")','saved Swarm operator view');
  await click('document.getElementById("fixture-open-terminals")');
  await check('saved Swarm explicitly labels its frozen transcript and always shows an empty Operator prompt','document.querySelector(".ssv-tile-saved")?.textContent==="Saved history"&&document.querySelector(".terminal-operator-line")?.textContent.includes("Operator")&&document.querySelector(".terminal-operator-placeholder")?.textContent==="Type a message..."');
  await check('Swarm Operator strip reserves space below the last terminal row','(()=>{const t=document.querySelector(".terminal-xterm-host").getBoundingClientRect(),o=document.querySelector(".terminal-operator-draft").getBoundingClientRect(),b=document.querySelector(".terminal-body").getBoundingClientRect();return t.height>100&&t.bottom<=o.top+1&&o.bottom<=b.bottom+1&&o.height>=20;})()');
  await client.evaluate('(()=>{const f=__fixture,d=f.operatorModule.swarmTerminalDraft(f.context);d.text=Array.from({length:60},(_,i)=>"Long draft line "+i).join("\\n");d.cursor=d.text.length;f.render();})()');
  await client.evaluate('__fixture.frames()');
  await check('long Operator drafts stay bounded and leave the transcript unobscured','(()=>{const t=document.querySelector(".terminal-xterm-host").getBoundingClientRect(),o=document.querySelector(".terminal-operator-draft").getBoundingClientRect(),l=document.querySelector(".terminal-operator-line");return o.height<=113&&t.height>100&&t.bottom<=o.top+1&&l.scrollHeight>l.clientHeight&&__fixture.writes.length===__fixture.writesBeforeOperator;})()');
  await client.evaluate('(()=>{const d=__fixture.operatorModule.swarmTerminalDraft(__fixture.context);d.text="";d.cursor=0;__fixture.render();})()');
  await click('document.querySelector(".terminal-operator-line")');
  await type('Keep my saved draft');
  await check('typing into a saved Swarm edits only the local Operator draft','document.querySelector(".terminal-operator-line").textContent.includes("Keep my saved draft")&&__fixture.starts.length===__fixture.startsBeforeOperator&&__fixture.writes.length===__fixture.writesBeforeOperator&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('!!document.querySelector(".terminal-operator-line")&&!document.querySelector("[data-swarm-history-loading]")','logical owner draft remount');
  await click('document.getElementById("fixture-open-terminals")');
  await check('saved Swarm draft survives terminal view remount without submission','document.querySelector(".terminal-operator-line").textContent.includes("Keep my saved draft")&&__fixture.writes.length===__fixture.writesBeforeOperator&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator');
  await screenshot('saved-swarm-operator');
  await client.evaluate(`(()=>{const f=__fixture;f.resumeCalls=[];f.resumeGate=new Promise(resolve=>f.releaseResume=resolve);
    f.resumeForOperator=async(context,signal)=>{f.resumeCalls.push(context);await f.resumeGate;if(signal.aborted)throw signal.reason;
      const live={id:'resumed-operator',name:'Coordinator 1',workspaceId:'operator-swarm',type:'agent',cliId:'claude',isActive:true,pid:777,cwd:'C:/fixture',createdAt:600,archiveId:'resumed-operator-archive',historyKey:'operator-history',historyArchiveIds:['operator-saved-archive']};
      f.archives.set(live.archiveId,{id:live.id,cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},{kind:'output',seq:2,endCursor:2,data:'RESUMED INPUT READY\\r\\n'}]});
      f.continuations={'operator-history':{historyKey:'operator-history',latestArchiveId:live.archiveId,archiveIds:['operator-saved-archive',live.archiveId],provider:'claude',historyBindingValid:true}};
      f.swarm={...f.swarm,agents:f.swarm.agents.map(a=>({...a,sessionId:live.id,archiveId:live.archiveId,historyKey:live.historyKey,status:'idle'}))};
      f.operatorAgent=f.swarm.agents[0];f.swarmStore.setState({swarms:{'operator-swarm':f.swarm}});f.session=live;f.store.setState({sessions:[live],activeId:live.id});f.render();return live;};})()`);
  await click('document.querySelector(".terminal-operator-line")');await key('Enter');await key('Enter');
  await until('__fixture.resumeCalls.length===1&&document.querySelector(".terminal-operator-status")?.textContent.includes("Resuming")','explicit saved message waits for one continuation');
  await check('Enter resumes only this saved agent once and holds its exact draft until ready','__fixture.resumeCalls.length===1&&__fixture.resumeCalls[0].agentId==="operator-agent"&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator&&document.querySelector(".terminal-operator-line").textContent.includes("Keep my saved draft")');
  await client.evaluate('__fixture.releaseResume()');
  await until('__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+1&&!!document.querySelector(".terminal-operator-placeholder")','resumed Panel sends one acknowledged terminal message');
  await check('validated Claude continuation sends directly to its terminal and creates no Swarm mail','(__fixture.operatorMails?.length??0)===0&&__fixture.guiDeliveries.at(-1)[2]==="[Operator -> Coordinator 1]: Keep my saved draft"&&document.querySelector(".terminal-operator-status").textContent==="Delivered to terminal."&&__fixture.writes.length===__fixture.writesBeforeOperator');
  await client.evaluate('__fixture.deliveriesBeforeOperator=__fixture.guiDeliveries.length');
  await check('the same Swarm tile keeps saved history after explicit continuation','document.querySelectorAll(".ssv-tile").length===1&&!document.querySelector(".ssv-tile-saved")&&__fixture.buffer().includes("SAVED OPERATOR HISTORY")&&__fixture.buffer().includes("RESUMED INPUT READY")');
  await screenshot('resumed-swarm-operator');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('!!document.querySelector(".terminal-operator-placeholder")','sent draft stays empty after remount');
  await click('document.getElementById("fixture-open-terminals")');
  await check('returning to a resumed Swarm terminal never restores its sent message','__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text===""&&!!document.querySelector(".terminal-operator-placeholder")&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator&&(__fixture.operatorMails?.length??0)===0');
  await client.evaluate('(()=>{const f=__fixture;f.swarm.agents[0].status="running";f.swarmStore.setState({swarms:{"operator-swarm":f.swarm}});f.output(String.fromCharCode(27)+"[2J"+String.fromCharCode(27)+"[H❯ existing [Image #1]");})()');
  await until('__fixture.buffer().includes("existing [Image #1]")','busy Claude has its own composer draft');
  await click('document.querySelector(".terminal-operator-line")');await type('Direct Claude message');await key('Enter');
  await until('document.querySelector(".terminal-operator-status")?.textContent.includes("already contains a draft")','existing Claude draft keeps the direct message local');
  await check('Claude native text and image are never merged with a box message or sent as mail','(__fixture.operatorMails?.length??0)===0&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator&&__fixture.buffer().includes("existing [Image #1]")');
  await client.evaluate('__fixture.output(String.fromCharCode(27)+"[2J"+String.fromCharCode(27)+"[H\u276f ");__fixture.frames()');
  await check('resolved native draft clears stale Held without submitting the preserved Operator message','!document.querySelector(".terminal-operator-status")?.textContent.includes("Held:")&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Direct Claude message"&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator');
  await client.evaluate('void (__fixture.guiAckGate=new Promise(resolve=>{__fixture.releaseGuiAck=resolve}))');
  await key('Enter');await until('__fixture.guiWrites.length>0&&document.querySelector(".terminal-operator-status")?.dataset.deliveryState==="sending"','direct send visibly waits for native acknowledgement');
  await check('unconfirmed delivery keeps its draft and shows Sending without a success check','document.querySelector(".terminal-operator-line").textContent.includes("Direct Claude message")&&document.querySelector(".terminal-operator-status").textContent==="Sending..."&&!document.querySelector(".terminal-operator-status svg")');
  await screenshot('operator-delivery-pending');
  await client.evaluate('__fixture.releaseGuiAck();__fixture.guiAckGate=null');
  await until('__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+1&&!!document.querySelector(".terminal-operator-placeholder")','running Claude accepts direct input once its composer is clear');
  await check('native acknowledgement clears the draft and shows a delivery check','document.querySelector(".terminal-operator-status")?.dataset.deliveryState==="delivered"&&document.querySelector(".terminal-operator-status").textContent==="Delivered to terminal."&&!!document.querySelector(".terminal-operator-status svg[aria-hidden=true]")');
  await screenshot('operator-delivery-confirmed');
  await check('running Claude receives the Operator box text directly without inbox delivery','__fixture.guiDeliveries.at(-1)[2]==="[Operator -> Coordinator 1]: Direct Claude message"&&(__fixture.operatorMails?.length??0)===0');
  await client.evaluate('__fixture.deliveriesBeforeOperator=__fixture.guiDeliveries.length');
  await client.evaluate('__fixture.output(String.fromCharCode(27)+"[2J"+String.fromCharCode(27)+"[H\u276f You have new swarm messages.");__fixture.frames()');
  await until('__fixture.buffer().includes("You have new swarm messages.")','native instruction is pending');
  await client.evaluate('__fixture.rawBefore=__fixture.writes.length;__fixture.term().focus()');await key('Enter');
  await check('empty Operator box lets explicit Enter submit an existing native instruction','__fixture.writes.length===__fixture.rawBefore+1&&__fixture.writes.at(-1).data===String.fromCharCode(13)&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text===""&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator');
  await client.evaluate('(()=>{const f=__fixture;f.mode="terminal";f.swarmOperator=f.context;f.swarm.agents[0].agentType="codex";f.session={...f.session,cliId:"codex"};f.store.setState({sessions:[f.session]});f.mountKey++;f.render();})()');
  await until('!!__fixture.term()&&!document.querySelector("[data-swarm-history-loading]")','hookless terminal remount');
  await until('(async()=>{const io=await import("/lib/terminal-io.ts");return io.terminalIOResources().some(row=>row.id===__fixture.session.id&&row.mounted);})()','hookless remount parser ready');
  await client.evaluate('__fixture.output('+JSON.stringify('\x1b[2J\x1b[H\u203a\u2801\x1b[2mAsk Codex to do anything\x1b[22m\u2880   \u2808  \u2801\r\x1b[2C')+');__fixture.frames()');
  await click('document.querySelector(".terminal-operator-line")');await type('Wait until idle');await key('Enter');
  await until('__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+1&&!!document.querySelector(".terminal-operator-placeholder")','running Codex accepts direct input');
  await check('Recorded Codex leading shimmer receives one Operator message without a false Held state','__fixture.guiDeliveries.at(-1)[2]==="[Operator -> Coordinator 1]: Wait until idle"&&(__fixture.operatorMails?.length??0)===0');
  if(operatorClipboard){await runOperatorClipboard();return;}
  await client.evaluate('__fixture.imageWritesBefore=__fixture.writes.length;__fixture.imagesBefore=__fixture.guiDeliveries.length;__fixture.clipboardFiles=["C:/shots/one.png","C:/my shots/two three.jpg"];__fixture.term().focus()');
  await key('v','KeyV',2);
  await until('document.querySelector(".terminal-operator-line")?.textContent.includes("[Image #2]")','two clipboard images are drafted');
  await check('Ctrl+V keeps both images as Operator labels without writing anything into the CLI','document.querySelector(".terminal-operator-line").textContent.includes("[Image #1]")&&!document.querySelector(".terminal-operator-line").textContent.includes("one.png")&&__fixture.writes.length===__fixture.imageWritesBefore&&__fixture.guiDeliveries.length===__fixture.imagesBefore');
  await key('Enter');await until('__fixture.guiDeliveries.length===__fixture.imagesBefore+1&&!!document.querySelector(".terminal-operator-placeholder")','Enter submits both images once');
  await check('Enter sends both drafted images directly as one Operator message and creates no Swarm Chat mail','__fixture.guiDeliveries.at(-1)[2].includes("C:/shots/one.png")&&__fixture.guiDeliveries.at(-1)[2].includes("C:/my shots/two three.jpg")&&(__fixture.operatorMails?.length??0)===0');
  await client.evaluate('__fixture.clipboardFiles=[]');

  await client.evaluate('__fixture.deliveriesBeforeOperator=__fixture.guiDeliveries.length');
  await client.evaluate('__fixture.swarm.agents[0].status="idle";__fixture.output(String.fromCharCode(27)+"[2K\\r› my CLI draft [Image #1]");__fixture.frames()');
  await type('Wait until idle');await key('Enter');await until('document.querySelector(".terminal-operator-status")?.textContent.includes("already contains a draft")','existing CLI draft blocks typed delivery');
  await check('idle hookless composer text and image are never merged with an Operator send','__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator&&__fixture.buffer().includes("my CLI draft [Image #1]")');
  await client.evaluate(`(()=>{const f=__fixture;f.output(String.fromCharCode(27)+'[2K\\r› ');f.staleAttempts=[];const write=window.spalestudio.terminalExecutionGui;window.spalestudio.terminalExecutionGui=async(...args)=>{f.staleAttempts.push([args[0],...args.slice(2)]);if(f.staleAttempts.length===1){f.output(String.fromCharCode(27)+'[2K\\r› ');throw Error('The terminal changed before delivery. Review its latest output and retry; your draft was kept.');}return write(...args);};})()`);
  await client.evaluate('__fixture.frames()');await key('Enter');
  await until('__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+1&&!!document.querySelector(".terminal-operator-placeholder")','one Enter reparses an idle repaint and delivers');
  await check('stale idle repaint retries one identified request and clears the sent message','__fixture.staleAttempts.length===2&&__fixture.staleAttempts[0][3]===__fixture.staleAttempts[1][3]&&__fixture.staleAttempts[1][4]>__fixture.staleAttempts[0][4]&&__fixture.guiDeliveries.at(-1)[2]==="[Operator -> Coordinator 1]: Wait until idle"');
  await client.evaluate('__fixture.visible=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.visible=true;__fixture.render();__fixture.frames()');
  await check('tab hide and return leave an acknowledged typed message empty','!!document.querySelector(".terminal-operator-placeholder")&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text===""');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('!!document.querySelector(".terminal-operator-placeholder")&&!document.querySelector("[data-swarm-history-loading]")','typed send survives dropped terminal and restored archive');
  await check('dropping and restoring the terminal buffer never recreates the acknowledged draft','__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text===""&&!!document.querySelector(".terminal-operator-placeholder")&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+1');
  await client.evaluate('__fixture.restoreBeforeDrop=__fixture.archiveRestores.length;__fixture.visible=false;__fixture.render();__fixture.resources.setState({snapshot:{settings:{releaseInactive:true,moveToDisk:true,hiddenTerminalAfterSec:0,backgroundScrollback:30},budgets:{}}});__fixture.frames()');
  await until('__fixture.term().options.scrollback===30','resource retention checkpoints and trims the sent terminal');
  await client.evaluate('__fixture.visible=true;__fixture.render();__fixture.frames()');
  await until('__fixture.archiveRestores.length>__fixture.restoreBeforeDrop&&!document.querySelector("[data-swarm-history-loading]")','resource retention restores the trimmed terminal');
  await check('durable checkpoint trim and archive restore do not resurrect a sent Operator prompt','__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text===""&&!!document.querySelector(".terminal-operator-placeholder")&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+1');
  await client.evaluate('(()=>{const f=__fixture;f.swarm.agents[0].scheduling="parked";f.slotAdmitted=false;window.spalestudio.terminalExecutionRequest=async()=>({ok:f.slotAdmitted,queued:!f.slotAdmitted,lease:"fixture-lease"});window.spalestudio.terminalExecutionCancel=async()=>({ok:true});f.output(String.fromCharCode(27)+"[2J"+String.fromCharCode(27)+"[H› ");})()');
  await client.evaluate('__fixture.frames()');await click('document.querySelector(".terminal-operator-line")');await type('Queue for capacity');await key('Enter');
  await until('document.querySelector(".terminal-operator-status")?.textContent==="Queued until its slot is granted."','parked input waits at native admission');
  await check('parked Operator input queues without the resuming hold or a premature write','document.querySelector(".terminal-operator-line").textContent.includes("Queue for capacity")&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+1');
  await client.evaluate('__fixture.slotAdmitted=true;for(const cb of __fixture.resourceUpdates)cb()');
  await until('__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+2&&!!document.querySelector(".terminal-operator-placeholder")','queued message clears after native admission');
  await check('the admitted parked message is delivered exactly once','__fixture.guiDeliveries.at(-1)[2]==="[Operator -> Coordinator 1]: Queue for capacity"');
  await client.evaluate(String.raw`(()=>{const f=__fixture;f.nativeChoiceWrites=f.writes.length;f.nativeChoiceDeliveries=f.guiDeliveries.length;const d=f.operatorModule.swarmTerminalDraft(f.context);d.text='Preserve this Operator draft';d.cursor=d.text.length;f.output('\x1b[2J\x1b[HSelect model\r\n'+Array.from({length:10},(_,i)=>(i===2?'> ':'  ')+(i+1)+'. Model '+(i+1)).join('\r\n')+'\r\nEnter to set default · s to use for this session only · Esc to\r\ncancel');f.render();})()`);
  await client.evaluate('__fixture.frames()');await click('document.querySelector(".terminal-operator-line")');
  await check('opening the native model selector never submits the preserved Operator draft','__fixture.writes.length===__fixture.nativeChoiceWrites&&__fixture.guiDeliveries.length===__fixture.nativeChoiceDeliveries');
  for(const letter of ' work')await type(letter);
  await check('ordinary typing stays in the Operator draft while the model selector is open','__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Preserve this Operator draft work"&&__fixture.writes.length===__fixture.nativeChoiceWrites&&__fixture.guiDeliveries.length===__fixture.nativeChoiceDeliveries');
  await key('ArrowUp');await key('ArrowDown');
  for(const digit of '12345678910')await type(digit);
  await key('Enter');await key('Escape');
  await check('model selector gets native arrows digits beyond nine Enter and Escape','__fixture.writes.slice(__fixture.nativeChoiceWrites).map(w=>w.data).join("")===String.fromCharCode(27)+"[A"+String.fromCharCode(27)+"[B12345678910"+String.fromCharCode(13,27)');
  await check('model selection keeps the unsent Operator text and makes no message delivery','__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Preserve this Operator draft work"&&__fixture.guiDeliveries.length===__fixture.nativeChoiceDeliveries');
  await client.evaluate(String.raw`(()=>{const f=__fixture;f.noMenuWrites=f.writes.length;f.output('\x1b[2J\x1b[H› ');})()`);await client.evaluate('__fixture.frames()');
  await key('ArrowUp');await key('ArrowDown');
  await check('without a menu draft arrows stay in the Operator box','__fixture.writes.length===__fixture.noMenuWrites&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Preserve this Operator draft work"&&__fixture.guiDeliveries.length===__fixture.nativeChoiceDeliveries');
  await client.evaluate(String.raw`(()=>{const f=__fixture;f.output('\x1b[2J\x1b[H› ');const d=f.operatorModule.swarmTerminalDraft(f.context);d.text='';d.cursor=0;f.render();})()`);await client.evaluate('__fixture.frames()');
  await client.evaluate(`(()=>{const f=__fixture;f.menuAttempts=0;f.output(String.fromCharCode(27)+'[2J'+String.fromCharCode(27)+'[H› ');const write=window.spalestudio.terminalExecutionGui;window.spalestudio.terminalExecutionGui=async(...args)=>{f.menuAttempts++;if(f.menuAttempts===1){f.output(String.fromCharCode(27)+'[2J'+String.fromCharCode(27)+'[HRun this command? [y/N]');throw Error('GUI_WITNESS_STALE: refresh');}return write(...args);};})()`);
  await client.evaluate('__fixture.frames()');await click('document.querySelector(".terminal-operator-line")');await type('Keep at permission');await key('Enter');
  await until('document.querySelector(".terminal-operator-status")?.textContent.includes("choice or permission")','new permission menu stops stale-screen retry');
  await check('a permission appearing during refresh receives no Operator text or Enter','__fixture.menuAttempts===1&&__fixture.guiDeliveries.length===__fixture.deliveriesBeforeOperator+2&&document.querySelector(".terminal-operator-line").textContent.includes("Keep at permission")');
  await client.evaluate('__fixture.permissionWrites=__fixture.writes.length');await type('n');
  await check('an explicit single-letter permission answer still reaches native and preserves the draft','__fixture.writes.slice(__fixture.permissionWrites).map(w=>w.data).join("")==="n"&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Keep at permission"&&__fixture.guiDeliveries.length===__fixture.nativeChoiceDeliveries');
  await client.evaluate(`(()=>{const f=__fixture;f.mode='swarm';f.mountKey++;const d=f.operatorModule.swarmTerminalDraft(f.context);d.text='Saved Operator draft';d.cursor=d.text.length;f.session={...f.session,type:'terminal',cliId:undefined,runtimeState:'shell'};f.store.setState({sessions:[f.session]});f.render();})()`);
  await until('!document.querySelector(".terminal-operator-draft")','shell hides Operator');
  await click('document.getElementById("fixture-open-terminals")');
  await until('!!__fixture.term()&&!document.querySelector("[data-swarm-history-loading]")&&!document.querySelector(".terminal-history-bar")','shell archive parser is ready before keyboard input');
  await client.evaluate('__fixture.output(String.fromCharCode(27)+"[2J"+String.fromCharCode(27)+"[HPS C:> ");__fixture.rawBefore=__fixture.writes.length;__fixture.term().focus();__fixture.frames()');
  await type('echo shell');
  await check('Swarm PowerShell hides the box and routes typing directly to the shell without consuming the saved draft','!document.querySelector(".has-swarm-operator")&&__fixture.writes.slice(__fixture.rawBefore).map(x=>x.data).join("").includes("echo shell")&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Saved Operator draft"');
  await client.evaluate('(()=>{const f=__fixture;f.session={...f.session,type:"agent",cliId:"codex",runtimeState:"agent"};f.store.setState({sessions:[f.session]});f.render();})()');
  await until('!!document.querySelector(".terminal-operator-draft")','CLI restores Operator');
  await check('returning to a CLI restores the same unsent Operator draft','document.querySelector(".terminal-operator-line").textContent.includes("Saved Operator draft")');
  await client.evaluate('(()=>{const f=__fixture;f.session={...f.session,type:"terminal",cliId:undefined,runtimeState:"shell"};f.store.setState({sessions:[f.session]});f.render();})()');
  await until('!document.querySelector(".terminal-operator-draft")','next CLI exit hides Operator again');
  await check('a subsequent CLI exit removes the Operator strip again without clearing its draft','!document.querySelector(".has-swarm-operator")&&__fixture.operatorModule.swarmTerminalDraft(__fixture.context).text==="Saved Operator draft"');
  await client.evaluate('__fixture.mode="terminal";__fixture.swarmOperator=undefined;__fixture.operatorAgent=undefined');
  await mountLoadingSession('space-cli-without-swarm',{cliId:'claude',name:'Space Claude'});
  await check('ordinary Space CLI has no Operator prompt or reserved Swarm input strip','!document.querySelector(".terminal-operator-draft")&&!document.querySelector(".has-swarm-operator")');
  await client.evaluate('__fixture.swarmOperator={...__fixture.context,agentId:"wrong-agent"};__fixture.mountKey++;__fixture.render();__fixture.frames()');
  await check('a forged or stale Swarm owner does not expose Operator input','!document.querySelector(".terminal-operator-draft")');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('Swarm Operator fixture releases real terminal instances','__fixture.instances.size===0');
  assert.deepEqual(results.errors,[],'No browser runtime exceptions');assert.deepEqual(results.failures,[],'All Swarm Operator assertions passed');results.pass=true;
}

async function runArchivedAlignment() {
  const lines=[
    {marker:'ALIGN01',indent:0,text:'ALIGN01 short',color:0xd97757},
    {marker:'ALIGN02',indent:0,text:'ALIGN02 '+'.'.repeat(76),color:0x42b7aa},
    {marker:'ALIGN03',indent:0,text:'ALIGN03 tiny',color:0xb59ce8},
    {marker:'ALIGN04',indent:2,text:'ALIGN04 indented deliberately',color:0xe8c779},
    {marker:'ALIGN05',indent:0,text:'ALIGN05 '+'.'.repeat(62),color:0x7eb8f2},
    {marker:'ALIGN06',indent:7,text:'ALIGN06 deeper indent',color:0xd97757},
    {marker:'ALIGN07',indent:0,text:'ALIGN07 no staircase here',color:0x42b7aa},
    {marker:'ALIGN08',indent:0,text:'ALIGN08 last short row',color:0xb59ce8},
    {marker:'ALIGN09',indent:0,text:'ALIGN09 \u754c\u9762 e\u0301 \u2502 ready',color:0x42b7aa,bg:237,bgMode:'indexed'},
    {marker:'ALIGN10',indent:2,text:'ALIGN10 \u250c\u2500\u2500\u2510 status',color:0xe8c779,bg:0x24384b,bgMode:'rgb'},
  ];
  const normal=Array.from({length:35},(_,i)=>'Normal history '+i+'\r\n').join('')+'Normal cursor stops at column 37.....';
  const screen=lines.map((line,i)=>'\x1b['+(i+1)+';'+(line.indent+1)+'H\x1b[38;2;'+((line.color>>16)&255)+';'+((line.color>>8)&255)+';'+(line.color&255)+'m'+(line.bgMode==='indexed'?'\x1b[48;5;'+line.bg+'m':line.bgMode==='rgb'?'\x1b[48;2;'+((line.bg>>16)&255)+';'+((line.bg>>8)&255)+';'+(line.bg&255)+'m':'')+line.text+'\x1b[0m\x1b[K').join('');
  const raw=normal+'\x1b[?1049h\x1b[H'+'x'.repeat(96*10)+'\x1b[H'+screen+'\x1b[12;23H';
  results.alignmentSource=await client.evaluate(`(async()=>{const Terminal=__fixture.XTerm;const t=new Terminal({cols:96,rows:20,allowProposedApi:true});try{await new Promise(resolve=>t.write(${JSON.stringify(raw)},resolve));return {cols:t.cols,normalCursor:t.buffer.normal.cursorX,alternateCursor:t.buffer.active.cursorX,rows:${JSON.stringify(lines)}.map((expected,index)=>{const line=t.buffer.active.getLine(index),text=line.translateToString(false);let last=0;for(let col=0;col<line.length;col++)if(line.getCell(col).getChars().trim())last=col+1;return {marker:expected.marker,column:text.indexOf(expected.marker),wrapped:line.isWrapped,color:line.getCell(expected.indent).getFgColor(),cells:expected.bgMode?Array.from({length:last},(_,col)=>{const c=line.getCell(col);return {chars:c.getChars(),width:c.getWidth(),fg:c.getFgColor(),bg:c.getBgColor(),fgMode:c.getFgColorMode(),bgMode:c.getBgColorMode()};}):undefined};})};}finally{t.dispose();}})()`);
  const sourceAligned=results.alignmentSource.rows.every((row,i)=>row.column===lines[i].indent&&row.color===lines[i].color);
  assert(sourceAligned,'Original archived screen itself has aligned styled rows');
  assert(results.alignmentSource.rows.some(row=>row.wrapped)&&results.alignmentSource.normalCursor>0&&results.alignmentSource.alternateCursor>0,'Source exercises retained wrap flags and nonzero normal/alternate cursors');
  results.checks.push('original alternate screen has aligned styled rows despite retained wrap metadata');
  console.log('PASS original alternate screen has aligned styled rows despite retained wrap metadata');
  for(const [label,width,exited,late] of [['narrow',420,false,false],['wide',880,false,false],['exited',880,true,false],['late-checkpoint',880,true,true]]) {
    const exit=exited?'\x1b[?1049l\r\nCURRENT NORMAL AFTER CLI EXIT\r\n':'',archivedRaw=raw+exit;
    const archiveRecords=[{kind:'start',seq:1,endCursor:1,cols:96,rows:20},{kind:'output',seq:2,endCursor:2,data:raw},...(exited?[{kind:'output',seq:3,endCursor:3,data:exit}]:[])];
    const checkpoint=late?await client.evaluate(`(async()=>{const f=__fixture,t=new f.XTerm({cols:96,rows:20,scrollback:1000,allowProposedApi:true}),s=new f.SerializeAddon();t.loadAddon(s);try{await new Promise(resolve=>t.write(${JSON.stringify(archivedRaw)},resolve));return {cols:t.cols,rows:t.rows,data:s.serialize(),seq:3,cursor:3};}finally{t.dispose();}})()`):null;
    await mountLoadingSession('swarm-archive:alignment-'+label,{isActive:false,archiveId:'alignment-'+label,cliId:'claude',name:'Saved styled rows'},`f.alignmentLines=${JSON.stringify(lines)};f.archives.set('alignment-${label}',{id:'old-alignment',cols:96,rows:20,records:${JSON.stringify(archiveRecords)},checkpoint:${JSON.stringify(checkpoint)}});f.alignmentStarts=f.starts.length;f.alignmentWrites=f.writes.length;`);
    await client.evaluate('document.querySelector(".fixture-pane").style.width='+JSON.stringify(width+'px')+';__fixture.frames()');
    await until('__fixture.buffer().includes("ALIGN08")&&!document.querySelector(".terminal-history-bar")','aligned archive '+label);
    await client.evaluate('__fixture.frames()');
    const cells=await client.evaluate('(()=>{const t=__fixture.term(),b=t.buffer.active;return __fixture.alignmentLines.map(expected=>{const hits=[];for(let row=0;row<b.length;row++){const line=b.getLine(row),text=line.translateToString(false),column=text.indexOf(expected.marker);if(column>=0)hits.push({row,column,color:line.getCell(column).getFgColor(),wrapped:line.isWrapped});}return {marker:expected.marker,indent:expected.indent,color:expected.color,hits};});})()');
    results.alignment??={};results.alignment[label]=cells;
    const aligned=cells.every(row=>row.hits.length===1&&row.hits[0].column===row.indent);
    results.checks.push('archived '+label+' screen preserves exact columns of all styled long and short rows');
    if(!aligned)results.failures.push(results.checks.at(-1));console.log((aligned?'PASS ':'FAIL ')+results.checks.at(-1));
    const styled=cells.every(row=>row.hits.length===1&&row.hits[0].color===row.color);
    results.checks.push('archived '+label+' screen preserves per-row ANSI foreground colors');
    if(!styled)results.failures.push(results.checks.at(-1));console.log((styled?'PASS ':'FAIL ')+results.checks.at(-1));
    await client.evaluate('__fixture.alignmentSource='+JSON.stringify(results.alignmentSource));
    await check('archived '+label+' OpenCode-style boxes preserve wide/combining cells and indexed/RGB backgrounds','(()=>{const t=__fixture.term(),b=t.buffer.active;return __fixture.alignmentSource.rows.filter(r=>r.cells).every(expected=>{let row;for(let y=0;y<b.length;y++)if(b.getLine(y).translateToString(false).includes(expected.marker)){row=b.getLine(y);break;}return row&&expected.cells.every((want,x)=>{const c=row.getCell(x);return c.getChars()===want.chars&&c.getWidth()===want.width&&c.getFgColor()===want.fg&&c.getBgColor()===want.bg&&c.getFgColorMode()===want.fgMode&&c.getBgColorMode()===want.bgMode;});});})()');
    await check('archived '+label+' alignment changes only the display, with no native writes or launches','__fixture.starts.length===__fixture.alignmentStarts&&__fixture.writes.length===__fixture.alignmentWrites&&__fixture.term().buffer.active.type==="normal"');
    if(exited)await check(label+' TUI keeps both normal history and final styled screen without changing canonical archive','__fixture.buffer().includes("Normal history 0")&&__fixture.buffer().includes("CURRENT NORMAL AFTER CLI EXIT")&&__fixture.archives.get('+JSON.stringify('alignment-'+label)+').records.filter(r=>r.kind==="output").map(r=>r.data).join("")==='+JSON.stringify(archivedRaw)+'&&JSON.stringify(__fixture.archives.get('+JSON.stringify('alignment-'+label)+').checkpoint)==='+JSON.stringify(JSON.stringify(checkpoint)));
    await client.evaluate('__fixture.term().scrollToBottom();__fixture.frames()');await screenshot('archived-alignment-'+label);
  }
  if(process.env.SPALE_ALIGNMENT_SOURCE)await runPrivateArchiveAlignment(process.env.SPALE_ALIGNMENT_SOURCE);
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  assert.deepEqual(results.errors,[],'No browser exceptions');assert.deepEqual(results.failures,[],'Archived row geometry stays aligned');results.pass=true;
}

async function runPrivateArchiveAlignment(sourcePath) {
  const bytes=fs.readFileSync(sourcePath);assert(bytes.length<4*1024*1024,'Captured archive input is bounded');
  const raw=bytes.toString(bytes[0]===255&&bytes[1]===254?'utf16le':'utf8').replace(/^\uFEFF/,'');
  const parsed=JSON.parse(raw),value=parsed.result?.value??parsed,sources=Array.isArray(value)?value:[value];
  assert(Array.isArray(sources)&&sources.length<=4,'Expected bounded captured archive list');
  results.privateAlignment=[];
  for(let index=0;index<sources.length;index++) {
    const source=sources[index],cp=source.checkpoint;
    const records=[{kind:'start',cols:cp.cols,rows:cp.rows},{kind:'output',data:cp.data},...source.records.filter(r=>r.seq>cp.seq)].map((r,i)=>({...r,seq:i+1,endCursor:i+1}));
    await client.evaluate(`(async()=>{
      const Terminal=__fixture.XTerm,t=new Terminal({cols:${cp.cols},rows:${cp.rows},scrollback:1000,allowProposedApi:true});
      const sample=buffer=>{
        const texts=Array.from({length:buffer.length},(_,i)=>buffer.getLine(i).translateToString(true));
        return texts.map((text,row)=>{const trimmed=text.trimStart(),marker=Array.from(trimmed).slice(0,12).join('');
          const column=text.length-trimmed.length,line=buffer.getLine(row);
          return {row,marker,column,section:buffer.type,wrapped:line.isWrapped,cells:Array.from({length:Math.min(16,line.length-column)},(_,x)=>{const c=line.getCell(column+x);return {chars:c.getChars()||' ',width:c.getWidth(),fg:c.getFgColor(),bg:c.getBgColor(),fgMode:c.getFgColorMode(),bgMode:c.getBgColorMode()};})};
        }).filter(r=>(buffer.type==='alternate'||!r.wrapped)&&r.marker.length>=8&&texts.filter(text=>text.includes(r.marker)).length===1);
      };
      let lastAlternate=[];
      const capture=t.parser.registerCsiHandler({prefix:'?',final:'l'},params=>{if(params.some(p=>[47,1047,1049].includes(p))&&t.buffer.active.type==='alternate')lastAlternate=sample(t.buffer.active);return false;});
      try{
        let output='';const flush=async()=>{if(output){const data=output;output='';await new Promise(resolve=>t.write(data,resolve));}};
        for(const r of ${JSON.stringify(records)}){if(r.kind==='output'){output+=r.data||'';if(output.length>=65536)await flush();}else if((r.kind==='start'||r.kind==='resize')&&r.cols&&r.rows){await flush();t.resize(r.cols,r.rows);}}
        await flush();const b=t.buffer.active;
        __fixture.privateReference={alternate:b.type==='alternate',retainedAlternate:b.type==='normal'&&lastAlternate.length>0,cols:t.cols,height:t.rows,rows:[...sample(b),...(b.type==='normal'?lastAlternate:[])]};
      }finally{capture.dispose();t.dispose();}
    })()`);
    for(const [label,width]of[['narrow',420],['wide',1440]]) {
      const id='private-alignment-'+index+'-'+label;
      await mountLoadingSession('swarm-archive:'+id,{isActive:false,archiveId:id,cliId:'claude',name:'Saved archive'},`f.archives.set('${id}',{id:'closed-source',cols:${cp.cols},rows:${cp.rows},records:${JSON.stringify(records)}});f.privateStarts=f.starts.length;f.privateWrites=f.writes.length;f.privateReports=f.diagnosticReports.length;`);
      await client.evaluate('document.querySelector(".fixture-pane").style.width='+JSON.stringify(width+'px')+';__fixture.frames()');
      await until('__fixture.archiveRestores.includes('+JSON.stringify(id)+')&&!document.querySelector(".terminal-history-bar")','captured archive cell comparison');
      const projection=await client.evaluate(`(()=>{
        const t=__fixture.term(),b=t.buffer.active,ref=__fixture.privateReference;
        let divider=-1;for(let y=0;y<b.length;y++)if(b.getLine(y).translateToString(true).includes('--- Last saved screen ---'))divider=y;
        const eligible=ref.rows.filter(r=>r.column+16<t.cols);
        return {bufferType:ref.alternate?'alternate':ref.retainedAlternate?'normal+saved-alternate':'normal',checked:eligible.length,alternateChecked:eligible.filter(r=>r.section==='alternate').length,mismatches:eligible.flatMap(expected=>{
          const first=expected.section==='alternate'?divider+1:0,last=expected.section==='normal'&&divider>=0?divider:b.length;
          const columns=[];let cellsMatch=false;
          for(let y=first;y<last;y++){const line=b.getLine(y),column=line.translateToString(true).indexOf(expected.marker);
            if(column>=0){columns.push(column);if(column===expected.column&&expected.cells.every((want,x)=>{const c=line.getCell(column+x);return (c.getChars()||' ')===want.chars&&c.getWidth()===want.width&&c.getFgColor()===want.fg&&c.getBgColor()===want.bg&&c.getFgColorMode()===want.fgMode&&c.getBgColorMode()===want.bgMode;}))cellsMatch=true;}}
          return cellsMatch?[]:[{row:expected.row,section:expected.section,expected:expected.column,actual:columns,cellMismatch:columns.includes(expected.column)}];
        })};
      })()`);
      results.privateAlignment.push({index,label,...projection});
      const name='captured archive '+index+' '+label+' preserves source screen row columns and sampled cell styling';results.checks.push(name);
      const pass=projection.checked>0&&projection.mismatches.length===0;if(!pass)results.failures.push(name);console.log((pass?'PASS ':'FAIL ')+name);
      await check('captured archive '+index+' '+label+' completes full replay without failure report or process/input activity','__fixture.diagnosticReports.length===__fixture.privateReports&&__fixture.starts.length===__fixture.privateStarts&&__fixture.writes.length===__fixture.privateWrites');
      await client.evaluate('__fixture.term().scrollToBottom();__fixture.frames()');await screenshot('captured-alignment-'+index+'-'+label);
    }
  }
}

async function runArchivedScroll() {
  const normal=Array.from({length:120},(_,i)=>'Saved normal row '+i+'\r\n').join('');
  const screen=Array.from({length:40},(_,i)=>'\x1b['+(i+1)+';1H'+(i===0?'\x1b[38;2;217;119;87mSaved Coordinator\x1b[0m':i===39?'LAST ARCHIVED SCREEN ROW':i===37?'Garnishing... (archived frame)':'Saved screen row '+i)).join('');
  const raw=normal+'\x1b[?1049h\x1b[?1003h\x1b[?1006h\x1b[?1004h\x1b[H'+screen+'\x1b[6n';
  await mountLoadingSession('swarm-archive:scroll-fixture',{isActive:false,archiveId:'closed-scroll-archive',cliId:'claude',name:'Saved Coordinator'},`f.archives.set('closed-scroll-archive',{id:'old-closed-process',cols:100,rows:40,records:[{kind:'start',seq:1,endCursor:1,cols:100,rows:40},{kind:'output',seq:2,endCursor:2,data:${JSON.stringify(raw)}}]});f.readOnlyStarts=f.starts.length;f.readOnlyWrites=f.writes.length;f.readOnlyReplies=f.replies.length;`);
  await until('__fixture.archiveRestores.includes("closed-scroll-archive")&&!document.querySelector(".terminal-startup-status")&&__fixture.buffer().includes("Garnishing")','closed archive replay');
  await client.evaluate('__fixture.frames()');
  await check('saved alternate screen becomes a scrollable normal buffer','__fixture.term().buffer.active.type==="normal"&&__fixture.term().buffer.active.baseY>50');
  await check('saved frame keeps rows beyond the smaller current tile','__fixture.buffer().includes("Saved normal row 0")&&__fixture.buffer().includes("Saved normal row 119")&&__fixture.buffer().includes("Saved screen row 31")&&__fixture.buffer().includes("LAST ARCHIVED SCREEN ROW")');
  await check('closed history discards application mouse and focus modes','__fixture.term().modes.mouseTrackingMode==="none"&&!__fixture.term().modes.sendFocusMode');
  await check('closed history does not start a process or answer historical queries','__fixture.starts.length===__fixture.readOnlyStarts&&__fixture.replies.length===__fixture.readOnlyReplies&&__fixture.writes.length===__fixture.readOnlyWrites');
  await check('closed snapshot remains read only until an explicit resume','__fixture.term().options.disableStdin===true');
  await client.evaluate('__fixture.term().scrollToBottom();__fixture.wheelBottom=__fixture.term().buffer.active.viewportY;__fixture.frames()');
  const point=await client.evaluate('(()=>{const r=document.querySelector(".terminal-xterm-host").getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()');
  await client.call('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  await client.call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:-480,modifiers:0});
  await delay(200);await client.evaluate('__fixture.frames()');
  await check('ordinary wheel scrolls saved history without Shift','__fixture.term().buffer.active.viewportY<__fixture.wheelBottom');
  await screenshot('closed-archive-wheel-scrolled');
  await client.call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:480,modifiers:0});
  await delay(200);await client.evaluate('__fixture.frames()');
  await check('ordinary wheel can return to the final saved frame','__fixture.term().buffer.active.viewportY===__fixture.wheelBottom');
  await check('display normalization leaves the exact raw archive unchanged','__fixture.archives.get("closed-scroll-archive").records[1].data==='+JSON.stringify(raw));
  await screenshot('closed-archive-last-frame');
  await client.evaluate('(async()=>{const f=__fixture,h=await import("/lib/terminal-history.ts");f.checkpointsBefore=f.archiveCheckpoints?.length||0;await h.checkpointTerminal(f.session.id,f.term(),()=>{throw Error("A read-only view must not be serialized into the source archive");});f.term().options.scrollback=10;await h.restoreTerminalHistory(f.session.id,f.term(),1000,()=>{},undefined,false,{readOnly:true});await f.frames();})()');
  await check('cooling saved history never writes its normalized display as a canonical checkpoint','(__fixture.archiveCheckpoints?.length||0)===__fixture.checkpointsBefore');
  await check('rewarming saved history rereads raw screens without loss or duplication','__fixture.term().buffer.active.type==="normal"&&__fixture.buffer().includes("Saved normal row 0")&&__fixture.buffer().includes("Saved screen row 31")&&__fixture.buffer().split("LAST ARCHIVED SCREEN ROW").length===2');
  await mountLoadingSession('live-mouse-owner',{cliId:'claude'},'');
  await until('__fixture.starts.some(s=>s.id==="live-mouse-owner")','live mouse fixture started');
  await client.evaluate('__fixture.output('+JSON.stringify(normal+'\x1b[?1049h\x1b[?1003h\x1b[?1006h\x1b[H'+screen)+');__fixture.frames()');
  await until('__fixture.term().modes.mouseTrackingMode==="any"','live mouse mode');
  await client.evaluate('__fixture.liveMouseWrites=__fixture.writes.length');
  await client.call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:-120,modifiers:0});
  await delay(100);
  await check('live TUI keeps alternate screen and application-owned wheel input','__fixture.term().buffer.active.type==="alternate"&&__fixture.term().modes.mouseTrackingMode==="any"&&__fixture.writes.length>__fixture.liveMouseWrites');
  assert.deepEqual(results.errors,[],'No browser errors');assert.deepEqual(results.failures,[],'All archived scrolling checks passed');results.pass=true;
}

async function runTerminalRuntime() {
  await client.evaluate(`(async()=>{const f=__fixture;
    f.runtime=await import('/lib/terminal-runtime.ts');
    const {useTerminalRuntime}=await import('/hooks/useTerminalRuntime.ts');
    f.phase='main';f.runtimeErrors=[];window.addEventListener('error',event=>f.runtimeErrors.push({phase:f.phase,message:event.message}));f.runtimeSnapshots=[];f.recoveries=[];f.closes=[];f.outputArchives=new Map();f.nativeSessions=new Map();
    window.spalestudio.terminalRuntimeStates=async()=>structuredClone(f.runtimeSnapshots);
    const oldList=window.spalestudio.terminalList;
    window.spalestudio.terminalList=async()=>f.nativeSessions.size?[...f.nativeSessions.values()]:oldList();
    window.spalestudio.terminalClose=async id=>{f.closes.push(id);f.nativeSessions.delete(id)};
    window.spalestudio.terminalRecoverShell=async(id,archiveId,cols,rows)=>{
      f.recoveries.push({id,archiveId,cols,rows});
      if(f.recoverGate)await f.recoverGate;
      const previous=f.store.getState().sessions.find(s=>s.id===id)||f.recoverOriginal;
      const native={...previous,id,type:'terminal',name:'Terminal',cliId:undefined,archiveId:id+'-shell-archive',isActive:true,historyArchiveIds:[archiveId],runtimeState:'shell'};
      f.archives.set(native.archiveId,{id,cols,rows,records:[{kind:'start',seq:1,endCursor:1,cols,rows}]});
      f.nativeSessions.set(id,native);f.outputArchives.set(id,native.archiveId);
      f.runtimeSnapshots=[{id,state:'shell',processId:'shell-'+id,archiveId:native.archiveId}];
      return native;
    };
    function RuntimeWatch(){useTerminalRuntime();return null}
    f.RuntimePanel=props=>{const session=f.store(s=>s.sessions.find(item=>item.id===props.session.id));if(session)f.session=session;return f.React.createElement(f.React.Fragment,null,f.runtimeWatch&&f.React.createElement(RuntimeWatch),session&&f.React.createElement(f.TerminalPanel,{...props,session}));};
    f.chrome=true;f.runtimeWatch=true;
  })()`);
  const setupFor=id=>`f.runtimeSnapshots=[{id:${JSON.stringify(id)},state:'agent',cliId:'codex',processId:'codex-${id}',archiveId:'${id}-archive'}];f.archives.set('${id}-archive',{id:'${id}',cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24}]});`;
  await mountLoadingSession('runtime-main',{archiveId:'runtime-main-archive',historyKey:'history-runtime-main'},setupFor('runtime-main'));
  await until('document.querySelector(".terminal-header-avatar img")?.getAttribute("src").includes("codex")','real Codex header logo');
  await client.evaluate('__fixture.output("SAVED AGENT OUTPUT\\r\\n> Ask Codex to do anything");__fixture.frames()');
  await until('!document.querySelector(".terminal-startup-status")','runtime Codex prompt');
  await client.evaluate('__fixture.originalParser=__fixture.term();__fixture.originalName=__fixture.session.name;__fixture.term().focus()');
  await key('c','KeyC',2);await client.evaluate('__fixture.runtime.applyTerminalRuntimeSnapshots(__fixture.runtimeSnapshots);__fixture.frames()');
  await check('Ctrl+C with the native Codex process still present preserves identity and parser','__fixture.session.type==="agent"&&__fixture.session.cliId==="codex"&&__fixture.session.name===__fixture.originalName&&__fixture.term()===__fixture.originalParser&&__fixture.recoveries.length===0&&__fixture.writes.some(w=>w.data.charCodeAt(0)===3)');
  await client.evaluate('__fixture.store.setState(s=>({sessions:s.sessions.map(t=>({...t,launchState:"failed"}))}));__fixture.runtimeSnapshots=[{id:__fixture.session.id,state:"ended",archiveId:__fixture.session.archiveId}];for(const cb of [...__fixture.exits])cb(__fixture.session.id,0);__fixture.frames()');
  await until('__fixture.session.type==="terminal"&&document.querySelector(".terminal-session-name")?.textContent==="Terminal"','same tile recovers ordinary shell');
  await check('verified exit reuses the same ID and xterm with readable old agent output','__fixture.session.id==="runtime-main"&&__fixture.term()===__fixture.originalParser&&__fixture.buffer().includes("SAVED AGENT OUTPUT")&&document.querySelectorAll(".terminal-panel").length===1');
  await check('recovered shell has Terminal name/icon and no old CLI controls','!!document.querySelector(".terminal-header-avatar svg")&&!document.querySelector(".terminal-header-avatar img")&&!document.querySelector("[aria-label=\\"Toggle auto mode\\"]")&&__fixture.session.cliId===undefined&&__fixture.session.historyArchiveIds.includes("runtime-main-archive")');
  await check('verified active shell recovery clears stale shared failed startup state','__fixture.store.getState().sessions.find(s=>s.id==="runtime-main").launchState===undefined');
  await client.evaluate('__fixture.store.setState(s=>({sessions:s.sessions.map(t=>({...t,isActive:false,launchState:"queued"}))}));__fixture.frames()');
  await check('inactive shell does not clear an unproven queued startup','__fixture.store.getState().sessions.find(s=>s.id==="runtime-main").launchState==="queued"');
  await client.evaluate('__fixture.store.setState(s=>({sessions:s.sessions.map(t=>({...t,isActive:true}))}));__fixture.frames()');
  await check('the same confirmed active shell also clears shared queued state','__fixture.store.getState().sessions.find(s=>s.id==="runtime-main").launchState===undefined&&!document.querySelector(".terminal-loading-status")');
  await check('concurrent exit observers recover once and rename the existing dock tab','__fixture.recoveries.length===1&&__fixture.recoveries[0].archiveId==="runtime-main-archive"&&__fixture.tabNames.some(t=>t.id==="dock_agent_runtime-main"&&t.name==="Terminal")&&__fixture.starts.filter(s=>s.id==="runtime-main").length===1');
  await client.evaluate('__fixture.output("\\r\\nC:\\fixture> ");__fixture.term().focus();__fixture.frames()');
  await type('echo ordinary-shell');await key('Enter');await client.evaluate('__fixture.output("ordinary-shell\\r\\nC:\\fixture> ");__fixture.frames()');
  await check('ordinary shell remains writable and new archive output joins old scrollback','__fixture.writes.map(w=>w.data).join("").includes("echo ordinary-shell")&&__fixture.buffer().includes("ordinary-shell")&&__fixture.buffer().includes("SAVED AGENT OUTPUT")');
  await type('claude');await key('Enter');
  await client.evaluate('__fixture.runtimeSnapshots=[{id:__fixture.session.id,state:"agent",cliId:"claude",processId:"manual-claude-process",archiveId:__fixture.session.archiveId}];__fixture.runtime.applyTerminalRuntimeSnapshots(__fixture.runtimeSnapshots);__fixture.frames()');
  await until('__fixture.session.cliId==="claude"&&document.querySelector(".terminal-header-avatar img")?.getAttribute("src").includes("claude")','manually launched Claude identity');
  await check('manually started different CLI receives its logo and a new stable agent name','__fixture.session.type==="agent"&&__fixture.session.name!=="Terminal"&&__fixture.session.name!==__fixture.originalName&&document.querySelector(".terminal-session-name").textContent===__fixture.session.name&&__fixture.term()===__fixture.originalParser');
  await client.evaluate('__fixture.manualName=__fixture.session.name;__fixture.runtime.applyTerminalRuntimeSnapshots(__fixture.runtimeSnapshots);__fixture.frames()');
  await check('repeated native observation never rerolls the agent name or restarts a model','__fixture.session.name===__fixture.manualName&&__fixture.starts.filter(s=>s.id==="runtime-main").length===1&&__fixture.recoveries.length===1&&!( __fixture.controllerCalls||[]).some(n=>["createSwarm","spawn","restart","restartAgent"].includes(n))');

  await client.evaluate('__fixture.phase="hand-started"');
  await mountLoadingSession('runtime-hand',{type:'terminal',cliId:null,name:'Terminal',archiveId:'runtime-hand-archive'},"f.runtimeWatch=false;f.runtimeSnapshots=[];f.nativeSessions.clear();f.archives.set('runtime-hand-archive',{id:'runtime-hand',cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24}]});");
  await until('__fixture.starts.some(s=>s.id==="runtime-hand")&&!document.querySelector(".terminal-history-bar")','plain shell ready');
  await client.evaluate(String.raw`__fixture.output('C:\\fixture> claude\r\nWORKING ON THE TASK\r\n');__fixture.frames()`);
  await client.evaluate('__fixture.runtime.applyTerminalRuntimeSnapshots([{id:"runtime-hand",state:"agent",cliId:"claude",processId:"hand-claude",archiveId:"runtime-hand-archive"}]).then(()=>__fixture.frames())');
  await until('__fixture.session.type==="agent"&&__fixture.session.cliId==="claude"','hand-started Claude found in the tile');
  await check('finding an agent started by hand raises no startup notice','!document.querySelector(".terminal-startup-status")');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.term()&&!document.querySelector(".terminal-history-bar")','hand-started agent tile mounted again');
  await client.evaluate('__fixture.frames()');await delay(150);await client.evaluate('__fixture.frames()');
  await check('its tile mounted again does not say Starting over an agent that is already running','__fixture.session.type==="agent"&&!document.querySelector(".terminal-startup-status")');
  await check('and does not put the tile back into its starting state for the rest of the app','__fixture.store.getState().sessions.find(s=>s.id==="runtime-hand").launchState!=="starting"');

  await client.evaluate('__fixture.phase="start-race"');
  await mountLoadingSession('runtime-start-race',{archiveId:'runtime-start-race-archive',historyKey:'history-runtime-start-race'},setupFor('runtime-start-race')+'f.runtimeWatch=false;f.runtimeSnapshots[0].state="ended";f.failStartOnce="runtime-start-race";f.diagnosticBefore=f.diagnostics.length;f.toastsBefore=f.toasts.length;');
  await until('__fixture.session.type==="terminal"','native startup-exit race recovered');
  await check('startup exit race settles in shell without a false startup error','!document.querySelector(".terminal-startup-status")&&!__fixture.buffer().includes("fixture process could not start")&&__fixture.toasts.length===__fixture.toastsBefore&&__fixture.diagnostics.length===__fixture.diagnosticBefore&&__fixture.starts.filter(s=>s.id==="runtime-start-race").length===1');

  await client.evaluate('__fixture.phase="closing"');
  await mountLoadingSession('runtime-closing',{archiveId:'runtime-closing-archive',historyKey:'history-runtime-closing'},setupFor('runtime-closing')+'f.runtimeWatch=false;');
  await client.evaluate('(()=>{const f=__fixture;f.recoverOriginal=f.session;f.recoverGate=new Promise(resolve=>f.releaseRecover=resolve);f.runtimeSnapshots=[{id:f.session.id,state:"ended",archiveId:f.session.archiveId}];f.closingRecovery=f.runtime.applyTerminalRuntimeSnapshots(f.runtimeSnapshots);})()');
  await until('__fixture.recoveries.some(r=>r.id==="runtime-closing")','recovery IPC waits before close');
  await client.evaluate('__fixture.store.getState().removeSession("runtime-closing");__fixture.frames()');
  await check('real terminal-store close removes the tile while recovery is pending','!__fixture.store.getState().sessions.some(s=>s.id==="runtime-closing")&&!document.querySelector(".terminal-panel")');
  await client.evaluate('__fixture.releaseRecover();__fixture.recoverGate=null;__fixture.closingRecovery');await delay(1350);
  await check('late recovered shell cannot resurrect a closed tile or parser','!__fixture.store.getState().sessions.some(s=>s.id==="runtime-closing")&&!__fixture.instances.has("runtime-closing")&&!document.querySelector(".terminal-panel")&&__fixture.closes.includes("runtime-closing")');
  await client.evaluate('__fixture.phase="reset-close"');
  for(let cycle=0;cycle<8;cycle++){
    const id='runtime-reset-close-'+cycle;
    await mountLoadingSession(id,{type:'terminal',cliId:undefined,name:'Terminal'},'f.runtimeWatch=false;f.runtimeSnapshots=[];f.nativeSessions.clear();');
    await until('__fixture.starts.some(s=>s.id===__fixture.session.id)&&!document.querySelector(".terminal-history-bar")','reset-close fixture ready');
    await client.evaluate('(()=>{const f=__fixture,id=f.session.id;f.term().reset();f.term().reset();f.flushSync(()=>f.store.getState().removeSession(id));})()');
    await client.evaluate('__fixture.frames()');
  }
  await check('eight reset-then-close cycles retire queued viewport callbacks safely','!__fixture.runtimeErrors.length&&__fixture.instances.size===0&&!document.querySelector(".terminal-panel")');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('runtime hook and terminal exit subscriptions are cleaned up','__fixture.exits.size===0&&__fixture.instances.size===0');
  results.runtimeErrors=await client.evaluate('__fixture.runtimeErrors');
  assert.deepEqual(results.errors,[],'No browser runtime errors');assert.deepEqual(results.failures,[],'All terminal runtime assertions passed');results.pass=true;
}

async function runTileFollow() {
  await client.evaluate('__fixture.followOnShow=true;__fixture.render();__fixture.frames()');
  await client.evaluate(String.raw`__fixture.output(Array.from({length:160},(_,n)=>'Follow row '+n+'\r\n').join(''));__fixture.frames()`);
  await client.evaluate('(()=>{const f=__fixture;f.atBottom=()=>{const b=f.term().buffer.active;return b.viewportY===b.baseY;};f.top=()=>{const b=f.term().buffer.active;return b.getLine(b.viewportY).translateToString(true);};f.otherInput=document.createElement("input");f.otherInput.id="other-tile-input";document.body.append(f.otherInput);f.otherInput.focus();f.term().scrollLines(-4);})()');
  await client.evaluate(String.raw`__fixture.output('BACKGROUND NEW ROW\r\n');__fixture.frames()`);
  await check('background output repairs viewport drift without a manual scroll gesture','__fixture.atBottom()');
  await client.evaluate('window.dispatchEvent(new Event("blur"));__fixture.term().scrollLines(-5)');
  await client.evaluate(String.raw`__fixture.output('WINDOW AWAY ROW\r\n');__fixture.frames()`);
  await check('parsed output follows while the app window is unfocused','__fixture.atBottom()');
  await client.evaluate('window.dispatchEvent(new Event("focus"));__fixture.frames()');
  await check('window focus restoration remains on the latest drawn row','__fixture.atBottom()');
  const wheel=async delta=>{
    const point=await client.evaluate('(()=>{const r=__fixture.term().element.getBoundingClientRect();return{x:r.left+50,y:r.top+80};})()');
    await client.call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:delta,modifiers:8});
    await client.evaluate('__fixture.frames()');
  };
  await client.evaluate('__fixture.term().focus();__fixture.term().scrollToBottom();__fixture.frames()');await wheel(-400);
  await client.evaluate('__fixture.readTop=__fixture.top()');
  await check('trusted Shift-wheel establishes an actual reading position','!__fixture.atBottom()');
  await client.evaluate(String.raw`__fixture.wallAdvance+=20000;__fixture.output('FOCUSED READING ROW\r\n');__fixture.frames()`);
  await check('focused manual reading is preserved beyond the away timeout','__fixture.top()===__fixture.readTop');
  await client.evaluate(String.raw`(()=>{for(let n=0;n<40;n++)__fixture.output('BURST ROW '+n+'\r\n');return __fixture.frames();})()`);
  await check('continuous output never drags a deliberate scroll-up to the bottom','!__fixture.atBottom()&&__fixture.top()===__fixture.readTop');
  await client.evaluate('__fixture.otherInput.focus();__fixture.frames()');
  await client.evaluate(String.raw`__fixture.wallAdvance+=5000;__fixture.output('BRIEF AWAY ROW\r\n');__fixture.frames()`);
  await check('brief focus on another tile preserves the manual reading anchor','__fixture.top()===__fixture.readTop');
  await client.evaluate('__fixture.visible=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.visible=true;__fixture.render();__fixture.frames()');
  await check('a quick tile hide and return does not cancel manual reading','__fixture.top()===__fixture.readTop');
  await client.evaluate('__fixture.otherInput.focus();__fixture.frames()');
  await client.evaluate(String.raw`__fixture.wallAdvance+=16000;__fixture.output('LONG AWAY ROW\r\n');__fixture.frames()`);
  await check('the away timer never drags a deliberate scroll-up down, even unfocused','!__fixture.atBottom()&&__fixture.top()===__fixture.readTop');
  await client.evaluate('__fixture.term().focus();__fixture.frames()');await wheel(-300);
  await client.evaluate('__fixture.readTop=__fixture.top();__fixture.otherInput.focus();__fixture.frames()');
  await client.evaluate('__fixture.wallAdvance+=16000;__fixture.term().focus();__fixture.frames()');
  await check('returning focus after time away keeps the deliberate scroll-up in place','!__fixture.atBottom()&&__fixture.top()===__fixture.readTop');
  await client.evaluate('__fixture.term().focus();__fixture.frames()');await wheel(-300);
  await client.evaluate('__fixture.term().scrollToBottom();__fixture.frames()');
  await client.evaluate(String.raw`__fixture.output('EXPLICIT BOTTOM ROW\r\n');__fixture.frames()`);
  await check('returning to the bottom explicitly resumes following','__fixture.atBottom()');
  await wheel(-300);
  await client.evaluate('__fixture.readTop=__fixture.top();__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.term()&&!document.querySelector(".terminal-history-bar")','follow fixture remount history');await client.evaluate('__fixture.frames()');
  await check('manual reading intent survives a parser remount','__fixture.top()===__fixture.readTop');
  await client.evaluate('__fixture.term().focus();__fixture.term().select(0,__fixture.term().buffer.active.viewportY,8);__fixture.selected=__fixture.term().getSelection();__fixture.readTop=__fixture.top()');
  await client.evaluate(String.raw`__fixture.output('SELECTED READING ROW\r\n');__fixture.frames()`);
  await check('output cannot move a selected reading passage','__fixture.term().getSelection()===__fixture.selected&&__fixture.top()===__fixture.readTop');
  await client.evaluate('__fixture.term().clearSelection();__fixture.term().scrollToBottom();__fixture.frames()');
  await client.evaluate(String.raw`__fixture.output('\x1b[?1049h\x1b[2J\x1b[HFull-screen fixture\x1b['+__fixture.term().rows+';1H> COMPOSER');__fixture.frames()`);
  await check('following a full-screen TUI never adds blank rows below its composer','(()=>{const t=__fixture.term(),b=t.buffer.active;return b.viewportY===b.baseY&&b.cursorY===t.rows-1&&b.getLine(b.baseY+t.rows-1).translateToString(true)==="> COMPOSER"&&b.length===t.rows;})()');
  await screenshot('tile-follow-composer');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('follow listeners release with the parser and never type into the child','__fixture.instances.size===0&&__fixture.writes.length===0');
  assert.deepEqual(results.errors,[]);assert.deepEqual(results.failures,[]);results.pass=true;
}

async function runResizeBand() {
  await delay(180);await client.evaluate('__fixture.frames()');
  await client.evaluate(String.raw`(()=>{const f=__fixture;
    f.resizeSamples=[];f.resizeEvents=[];f.fakeTui=true;
    const resize=window.spalestudio.terminalResize;
    f.drawTui=(cols,rows)=>f.output('\x1b[?1049h\x1b[2J\x1b[HResize fixture '+cols+'x'+rows+'\x1b['+rows+';1H> COMPOSER');
    window.spalestudio.terminalResize=(id,cols,rows)=>{
      resize(id,cols,rows);f.resizeEvents.push({id,cols,rows,time:performance.now()});
      if(id===f.session.id){f.nativeGrid={cols,rows};if(f.fakeTui)f.drawTui(cols,rows);}
    };
    f.probeResize=mutate=>new Promise(resolve=>{
      const host=document.querySelector('.terminal-xterm-host'),old=host.getBoundingClientRect();
      const observer=new ResizeObserver(()=>{
        const rect=host.getBoundingClientRect();
        if(rect.width===old.width&&rect.height===old.height)return;
        observer.disconnect();
        // Production's observer was registered first; its fit must have notified
        // the child by the next animation frame, without a trailing timer.
        requestAnimationFrame(()=>{
          const t=f.term(),sample={grid:{cols:t.cols,rows:t.rows},native:{...f.nativeGrid},width:rect.width,height:rect.height};
          f.resizeSamples.push(sample);resolve(sample);
        });
      });observer.observe(host);mutate();
    });
    f.setSize=(width,height)=>f.probeResize(()=>{const pane=document.querySelector('.fixture-pane');pane.style.width=width+'px';pane.style.height=height+'px';});
    f.gridMatches=()=>{const t=f.term();return t.cols===f.nativeGrid.cols&&t.rows===f.nativeGrid.rows;};
    f.composerAtBottom=()=>{const t=f.term(),b=t.buffer.active;return b.getLine(b.baseY+t.rows-1)?.translateToString(true)==='> COMPOSER'&&b.cursorY===t.rows-1&&b.viewportY===b.baseY;};
    window.spalestudio.terminalResize(f.session.id,f.term().cols,f.term().rows);
  })()`);
  await client.evaluate('__fixture.frames()');
  await check('fake TUI starts at the last row acknowledged by the resize bridge','__fixture.gridMatches()&&__fixture.composerAtBottom()');
  for(const [width,height]of [[800,680],[800,320],[330,440],[800,560]]){
    await client.evaluate(`__fixture.setSize(${width},${height})`);
    await check('tile '+width+'x'+height+' reaches PTY in the first fit frame','__fixture.gridMatches()');
    await client.evaluate('new Promise(r=>__fixture.term().write("",r))');await client.evaluate('__fixture.frames()');
    await check('fake composer anchors to the visible bottom at '+width+'x'+height,'__fixture.composerAtBottom()');
    await delay(120);
  }
  await client.evaluate('(async()=>{const f=__fixture;f.dragEventStart=f.resizeEvents.length;for(const width of [780,740,700,660,620])await f.setSize(width,560);})()');
  await check('continuous splitter movement keeps all five frames in sync','__fixture.resizeSamples.slice(-5).every(s=>s.grid.cols===s.native.cols&&s.grid.rows===s.native.rows)');
  await check('each changed drag frame emits only one resize','__fixture.resizeEvents.length-__fixture.dragEventStart===5');
  await client.evaluate('__fixture.probeResize(()=>{const f=__fixture;f.operatorAgent={label:"Builder 1",status:"idle",agentType:"codex"};f.session={...f.session,type:"agent",cliId:"codex"};f.store.setState({sessions:[f.session]});f.render();})');
  await check('showing the real Operator box resizes the child in the first fit frame','!!document.querySelector(".terminal-operator-draft")&&__fixture.gridMatches()');
  await client.evaluate('__fixture.probeResize(()=>{__fixture.operatorAgent=undefined;__fixture.render();})');
  await check('hiding the Operator box expands the child in the first fit frame','!document.querySelector(".terminal-operator-draft")&&__fixture.gridMatches()');
  await client.evaluate('(()=>{const f=__fixture,old=f.settings.getState().settings;f.settings.setState({settings:{...old,terminal:{...old.terminal,fontSize:18,lineHeight:1.3}}});return f.frames();})()');
  await check('font and line-height zoom synchronizes the real xterm grid and PTY','__fixture.gridMatches()');
  await client.evaluate('document.querySelector(".fixture-pane").style.width="calc(100vw - 48px)";__fixture.frames()');
  await client.evaluate('void(__fixture.windowResize=__fixture.probeResize(()=>{}))');
  await client.call('Emulation.setDeviceMetricsOverride',{width:760,height:800,deviceScaleFactor:1,mobile:false});
  await client.evaluate('__fixture.windowResize');
  await check('window resize reaches the child in the first fit frame','__fixture.gridMatches()');
  await client.evaluate('__fixture.visible=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.hiddenResizes=__fixture.resizeEvents.length;document.querySelector(".fixture-pane").style.height="380px";__fixture.frames()');await delay(130);
  await check('zero-size hidden panes never shrink or resize a live PTY','__fixture.resizeEvents.length===__fixture.hiddenResizes');
  await client.evaluate('__fixture.visible=true;__fixture.render();__fixture.frames()');
  await check('return from a hidden pane restores the visible grid and bottom row','__fixture.gridMatches()&&__fixture.composerAtBottom()');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.term()&&__fixture.gridMatches()&&!document.querySelector(".terminal-history-bar")','remounted parser and current PTY grid');
  await client.evaluate('__fixture.frames()');
  await check('remount keeps one child and one parser at the latest visible grid','__fixture.instances.size===1&&__fixture.spawned.size===1&&__fixture.gridMatches()&&__fixture.composerAtBottom()');
  await screenshot('resize-band-tui');
  await client.evaluate(String.raw`__fixture.fakeTui=false;__fixture.output('\x1b[?1049l\x1b[2J\x1b[H'+Array.from({length:140},(_,n)=>'Read row '+n+' '+'x'.repeat(30)+'\r\n').join(''));__fixture.frames()`);
  await client.evaluate('__fixture.term().scrollToLine(40);__fixture.readAnchor=__fixture.term().buffer.active.getLine(__fixture.term().buffer.active.viewportY).translateToString(true);__fixture.frames()');
  await client.evaluate('__fixture.setSize(520,440)');await client.evaluate('__fixture.frames()');
  await check('fit preserves an existing scrollback reading anchor','__fixture.term().buffer.active.getLine(__fixture.term().buffer.active.viewportY).translateToString(true)===__fixture.readAnchor');
  await client.evaluate('__fixture.resizeBeforeClose=__fixture.resizeEvents.length;document.querySelector(".fixture-pane").style.height="280px";__fixture.root.unmount();__fixture.frames()');await delay(140);
  await check('unmounted observer cannot send a delayed resize or terminal input','__fixture.resizeEvents.length===__fixture.resizeBeforeClose&&__fixture.instances.size===0&&__fixture.writes.length===0');
  results.resizeSamples=await client.evaluate('__fixture.resizeSamples');
  assert.deepEqual(results.errors,[]);assert.deepEqual(results.failures,[]);results.pass=true;
}

async function runPendingStartGeometry() {
  await client.evaluate(`(()=>{const f=__fixture;
    const start=window.spalestudio.terminalStart,resize=window.spalestudio.terminalResize,list=window.spalestudio.terminalList;
    window.spalestudio.terminalList=async()=>{const rows=await list();return [...new Map([...rows,...f.store.getState().sessions.filter(s=>s.id.startsWith('pending-geometry-'))].map(s=>[s.id,s])).values()];};
    f.pendingStarts=new Map();f.nativeGrids=new Map();f.geometryEvents=[];
    f.geometryStyle=document.createElement('style');document.head.append(f.geometryStyle);
    window.spalestudio.terminalStart=async(id,cols,rows)=>{
      if(!id.startsWith('pending-geometry-'))return start(id,cols,rows);
      f.geometryEvents.push({kind:'requested',id,cols,rows});
      if(id==='pending-geometry-retry'){
        f.retryAttempts??=[];f.retryAttempts.push({cols,rows,font:f.term().options.fontSize,currentCols:f.term().cols,currentRows:f.term().rows});
        if(f.retryAttempts.length===1)throw Error('RESOURCE_DEFERRED: Queued to preserve memory');
        f.retryBirth={cols,rows,font:f.term().options.fontSize,currentCols:f.term().cols,currentRows:f.term().rows,alreadyLive:f.nativeGrids.has(id)};
      }
      await new Promise(resolve=>f.pendingStarts.set(id,{cols,rows,release:resolve}));
      await start(id,cols,rows);
      f.nativeGrids.set(id,{cols,rows});f.geometryEvents.push({kind:'live',id,cols,rows});
      if(id==='pending-geometry-resize')f.outputFor(id,'GEOMETRY FIXTURE OUTPUT');
      if(id==='pending-geometry-retry')f.outputFor(id,'RETRY GEOMETRY OUTPUT');
    };
    window.spalestudio.terminalResize=(id,cols,rows)=>{
      resize(id,cols,rows);
      f.geometryEvents.push({kind:f.nativeGrids.has(id)?'applied':'discarded',id,cols,rows});
      if(f.nativeGrids.has(id))f.nativeGrids.set(id,{cols,rows});
    };
  })()`);
  const id='pending-geometry-resize';
  await mountLoadingSession(id,{cliId:'claude',createdAt:101,historyKey:'pending-first'},'f.geometryStyle.textContent=".fixture-pane{width:900px!important;height:560px!important}";');
  await until('__fixture.pendingStarts.has('+JSON.stringify(id)+')','held native start');
  await client.evaluate(`(()=>{const f=__fixture;f.geometryStyle.textContent='.fixture-pane{width:330px!important;height:380px!important}';const old=f.settings.getState().settings;f.settings.setState({settings:{...old,terminal:{...old.terminal,fontSize:16}}});})()`);
  await delay(350);await client.evaluate('__fixture.frames()');
  await check('a pending start retains its original grid while the actual pane changes','(()=>{const f=__fixture,t=f.term(),p=f.pendingStarts.get("pending-geometry-resize");return p.cols!==t.cols&&p.rows!==t.rows&&!f.nativeGrids.has("pending-geometry-resize");})()');
  await check('latest pre-start ResizeObserver notification is discarded by an absent PTY','(()=>{const f=__fixture,t=f.term();return f.geometryEvents.some(e=>e.kind==="discarded"&&e.id==="pending-geometry-resize"&&e.cols===t.cols&&e.rows===t.rows);})()');
  await client.evaluate('__fixture.pendingStarts.get("pending-geometry-resize").release();__fixture.frames()');
  await until('__fixture.nativeGrids.has("pending-geometry-resize")','native start acknowledgement');
  await delay(220);await client.evaluate('__fixture.frames()');
  results.pendingGeometry=await client.evaluate('(()=>{const f=__fixture,t=f.term();return {start:{cols:f.pendingStarts.get("pending-geometry-resize").cols,rows:f.pendingStarts.get("pending-geometry-resize").rows},current:{cols:t.cols,rows:t.rows,font:t.options.fontSize},native:f.nativeGrids.get("pending-geometry-resize"),events:f.geometryEvents.filter(e=>e.id==="pending-geometry-resize")};})()');
  await check('start ACK applies the latest fitted columns and rows to the live PTY','(()=>{const f=__fixture,t=f.term(),n=f.nativeGrids.get("pending-geometry-resize");return n.cols===t.cols&&n.rows===t.rows;})()');
  await client.evaluate('__fixture.frames()');
  await check('geometry reconciliation preserves output without input or a second start','__fixture.buffer().includes("GEOMETRY FIXTURE OUTPUT")&&__fixture.writes.length===0&&__fixture.starts.filter(e=>e.id==="pending-geometry-resize").length===1');
  await screenshot('pending-start-geometry');


  if(pendingStartGeometry){
    await mountLoadingSession('pending-geometry-retry',{cliId:'claude',createdAt:105,historyKey:'queued-current-grid'},'f.geometryStyle.textContent=".fixture-pane{width:900px!important;height:560px!important}";const old=f.settings.getState().settings;f.settings.setState({settings:{...old,terminal:{...old.terminal,fontSize:14}}});');
    await until('__fixture.retryAttempts?.length===1&&__fixture.store.getState().sessions.find(s=>s.id==="pending-geometry-retry")?.launchState==="queued"','actual native resource rejection enters retry queue');
    await check('RESOURCE_DEFERRED queues the original unstarted terminal without a process','!__fixture.spawned.has("pending-geometry-retry")&&!__fixture.nativeGrids.has("pending-geometry-retry")&&__fixture.starts.filter(s=>s.id==="pending-geometry-retry").length===0&&__fixture.writes.length===0');
    await client.evaluate('(()=>{const f=__fixture;f.geometryStyle.textContent=".fixture-pane{width:350px!important;height:380px!important}";const old=f.settings.getState().settings;f.settings.setState({settings:{...old,terminal:{...old.terminal,fontSize:18}}});})()');
    await delay(350);await client.evaluate('__fixture.frames()');
    await check('queued retry observes actual pane and font changes before the next attempt','(()=>{const f=__fixture,t=f.term(),first=f.retryAttempts[0];return t.cols!==first.cols&&t.rows!==first.rows&&t.options.fontSize!==first.font&&!f.nativeGrids.has("pending-geometry-retry");})()');
    await client.evaluate('for(const callback of __fixture.resourceUpdates)callback({});__fixture.frames()');
    await until('__fixture.retryAttempts.length===2&&__fixture.pendingStarts.has("pending-geometry-retry")','resource wake retries existing native terminal');
    results.retryGeometry=await client.evaluate('({first:__fixture.retryAttempts[0],birth:__fixture.retryBirth,attempts:__fixture.retryAttempts.length})');
    await check('successful retry is born at the current xterm grid before any post-ACK resize','(()=>{const f=__fixture,t=f.term(),born=f.retryBirth;return born.cols===t.cols&&born.rows===t.rows&&born.currentCols===t.cols&&born.currentRows===t.rows&&born.alreadyLive===false&&!f.nativeGrids.has("pending-geometry-retry");})()');
    await client.evaluate('__fixture.pendingStarts.get("pending-geometry-retry").release();__fixture.frames()');
    await until('__fixture.nativeGrids.has("pending-geometry-retry")&&__fixture.buffer().includes("RETRY GEOMETRY OUTPUT")','single retry process acknowledged');
    await check('resource retry produces one process and preserves output without typing','__fixture.retryAttempts.length===2&&__fixture.starts.filter(s=>s.id==="pending-geometry-retry").length===1&&__fixture.writes.length===0&&__fixture.nativeGrids.get("pending-geometry-retry").cols===__fixture.retryBirth.cols&&__fixture.nativeGrids.get("pending-geometry-retry").rows===__fixture.retryBirth.rows');
    await screenshot('queued-retry-current-grid');
  }

  await mountLoadingSession('pending-geometry-unmounted',{cliId:'claude',createdAt:102});
  await until('__fixture.pendingStarts.has("pending-geometry-unmounted")','held start before unmount');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.unmountedResizes=__fixture.resizes.filter(e=>e.id==="pending-geometry-unmounted").length;__fixture.pendingStarts.get("pending-geometry-unmounted").release();__fixture.frames()');
  await delay(220);
  await check('a cancelled view never resizes from its late start ACK','__fixture.resizes.filter(e=>e.id==="pending-geometry-unmounted").length===__fixture.unmountedResizes&&!__fixture.instances.has("pending-geometry-unmounted")');

  await mountLoadingSession('pending-geometry-replaced',{cliId:'claude',createdAt:103,historyKey:'old-generation'});
  await until('__fixture.pendingStarts.has("pending-geometry-replaced")','held start before replacement');
  await client.evaluate('(()=>{const f=__fixture;f.session={...f.session,createdAt:104,historyKey:"new-generation",launchState:"queued"};f.store.setState({sessions:[f.session]});f.render();})()');
  await client.evaluate('__fixture.frames()');await delay(180);
  await client.evaluate('__fixture.replacedResizes=__fixture.resizes.filter(e=>e.id==="pending-geometry-replaced").length;__fixture.pendingStarts.get("pending-geometry-replaced").release();__fixture.frames()');
  await delay(220);
  await check('an old start ACK cannot resize a replacement with the same terminal ID','__fixture.resizes.filter(e=>e.id==="pending-geometry-replaced").length===__fixture.replacedResizes');
  await check('an old start ACK cannot clear the replacement queued state','__fixture.store.getState().sessions[0].launchState==="queued"');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('pending geometry fixture releases every view and never writes keys','__fixture.instances.size===0&&__fixture.exits.size===0&&__fixture.writes.length===0');
  assert.deepEqual(results.errors,[]);assert.deepEqual(results.failures,[]);results.pass=true;
}

async function runColdStartGeometry() {
  results.geometry=[];
  await client.evaluate(`(()=>{const f=__fixture;f.baseStart=window.spalestudio.terminalStart;
    window.spalestudio.terminalStart=async(id,cols,rows)=>{
      await f.baseStart(id,cols,rows);
      if(id.startsWith('cold-geometry-')){
        f.firstPaint??={};f.firstPaint[id]={cols,rows,font:f.term().options.fontSize};
        f.outputFor(id,'\\x1b[2J\\x1b[HInitializing fixture CLI...');
      }
    };
    f.geometryStyle=document.createElement('style');document.head.append(f.geometryStyle);
  })()`);
  for(const width of [900,400,300]) {
    const id='cold-geometry-'+width;
    await mountLoadingSession(id,{cliId:'claude'},'f.geometryStyle.textContent=".fixture-pane{width:'+width+'px!important}";');
    await until('__fixture.firstPaint?.['+JSON.stringify(id)+']','first fake CLI frame');
    await delay(350);await client.evaluate('__fixture.frames()');
    const geometry=await client.evaluate(`(()=>{const f=__fixture,t=f.term(),r=t.element.getBoundingClientRect();return {width:${width},first:f.firstPaint[${JSON.stringify(id)}],settled:{cols:t.cols,rows:t.rows,font:t.options.fontSize},resizes:f.resizes.filter(r=>r.id===${JSON.stringify(id)}),loader:!!document.querySelector('.terminal-startup-status'),imeActive:!!document.querySelector('.composition-view.active'),rect:{width:r.width,height:r.height}};})()`);
    results.geometry.push(geometry);
    await check(width+'px cold start uses the settled font and grid','(()=>{const f=__fixture,t=f.term(),first=f.firstPaint['+JSON.stringify(id)+'];return first.cols===t.cols&&first.rows===t.rows&&first.font===t.options.fontSize;})()');
    await check(width+'px startup never activates composition or writes input','!document.querySelector(".composition-view.active")&&__fixture.writes.length===0');
    await client.evaluate(`(()=>{const f=__fixture,t=f.term();f.readyGeometry={cols:t.cols,rows:t.rows};f.readyFrame='\\x1b[2J\\x1b[HClaude Code\\r\\n> Try "fixture task"\\r\\n? for shortcuts - auto mode on';f.output(f.readyFrame);})()`);
    await until('!document.querySelector(".terminal-startup-status")','fake Claude ready '+width);
    await client.evaluate('__fixture.frames()');
    await check(width+'px loader removal preserves the terminal grid','__fixture.term().cols===__fixture.readyGeometry.cols&&__fixture.term().rows===__fixture.readyGeometry.rows');
    await check(width+'px first ready frame clears prior output and keeps empty input','__fixture.buffer().includes("fixture task")&&!__fixture.buffer().includes("Initializing fixture")&&__fixture.writes.length===0');
    await client.evaluate('__fixture.beforeRestart=__fixture.buffer();__fixture.output(__fixture.readyFrame);__fixture.frames()');
    await check(width+'px in-place CLI repaint has identical buffer','__fixture.buffer()===__fixture.beforeRestart');
    await screenshot('cold-start-'+width);
  }
  await client.evaluate(`(()=>{const f=__fixture,t=f.term();f.settingsGeometry={cols:t.cols,rows:t.rows,font:t.options.fontSize};f.settingsStarts=f.starts.length;const old=f.settings.getState().settings;f.settings.setState({settings:{...old,terminal:{...old.terminal,scrollback:1500}}});})()`);
  await client.evaluate('__fixture.frames()');await delay(180);
  await check('non-font settings preserve the current responsive grid','(()=>{const f=__fixture,t=f.term();return t.cols===f.settingsGeometry.cols&&t.rows===f.settingsGeometry.rows&&t.options.fontSize===f.settingsGeometry.font&&f.starts.length===f.settingsStarts;})()');
  await client.evaluate(`(()=>{const f=__fixture,old=f.settings.getState().settings;f.settings.setState({settings:{...old,terminal:{...old.terminal,fontSize:16}}});})()`);
  await client.evaluate('__fixture.frames()');await delay(180);
  await check('explicit font changes retain the same narrow-pane policy','__fixture.term().options.fontSize===14&&__fixture.starts.length===__fixture.settingsStarts');
  await client.evaluate('__fixture.geometryStyle.textContent=".fixture-pane{width:900px!important}";__fixture.frames()');await delay(220);
  await check('widening restores the configured font without a new CLI launch','__fixture.term().options.fontSize===16&&__fixture.starts.length===__fixture.settingsStarts&&__fixture.writes.length===0');
  await mountLoadingSession('cold-geometry-hidden',{cliId:'claude'},'f.geometryStyle.textContent=".fixture-pane{width:300px!important;display:none!important}";f.hiddenStarts=f.starts.length;f.hiddenDiagnostics=f.diagnostics.length;f.hiddenReports=f.diagnosticReports.length;f.hiddenToasts=f.toasts.length;');
  await delay(3000);
  await check('a CSS-hidden pane stays mounted with visible=true beyond the initial fit retry budget','__fixture.visible===true&&!!__fixture.term()&&document.querySelector(".fixture-pane").getBoundingClientRect().width===0');
  await check('initially hidden panes wait for a measurable native-start grid','__fixture.starts.length===__fixture.hiddenStarts&&!__fixture.firstPaint["cold-geometry-hidden"]');
  results.hiddenGeometry=await client.evaluate('({diagnostics:__fixture.diagnostics.slice(__fixture.hiddenDiagnostics),reports:__fixture.diagnosticReports.length-__fixture.hiddenReports,starts:__fixture.starts.length-__fixture.hiddenStarts})');
  await check('CSS-hidden terminal emits no zero-size fault, diagnostic report or error UI','!__fixture.diagnostics.slice(__fixture.hiddenDiagnostics).some(d=>d.op==="fault")&&__fixture.diagnosticReports.length===__fixture.hiddenReports&&__fixture.toasts.length===__fixture.hiddenToasts&&!document.querySelector(".terminal-view-failure")');
  await client.evaluate('__fixture.geometryStyle.textContent=".fixture-pane{width:300px!important}";__fixture.frames()');
  await until('!!__fixture.firstPaint["cold-geometry-hidden"]','first measured hidden mount start');await delay(350);
  await check('hidden first reveal uses the final responsive font before starting','(()=>{const f=__fixture,t=f.term(),first=f.firstPaint["cold-geometry-hidden"];return first.cols===t.cols&&first.rows===t.rows&&first.font===14&&t.options.fontSize===14&&f.writes.length===0;})()');
  await client.evaluate('__fixture.geometryStyle.textContent=".fixture-pane{width:300px!important;display:none!important}";__fixture.frames()');
  await client.evaluate('__fixture.geometryStyle.textContent=".fixture-pane{width:300px!important}";__fixture.frames()');await delay(180);
  await check('repeated hide and reveal start the formerly hidden terminal exactly once','__fixture.starts.filter(s=>s.id==="cold-geometry-hidden").length===1&&__fixture.diagnostics.length===__fixture.hiddenDiagnostics&&__fixture.diagnosticReports.length===__fixture.hiddenReports&&__fixture.writes.length===0');
  for (const stale of ['ended','replaced']) {
    const id='cold-geometry-hidden-'+stale;
    await mountLoadingSession(id,{cliId:'claude',createdAt:101},'f.geometryStyle.textContent=".fixture-pane{width:300px!important;display:none!important}";f.staleHiddenStarts=f.starts.length;');
    await delay(3000);
    await client.evaluate('__fixture.staleHiddenTerm=__fixture.term();__fixture.store.setState({sessions:[{...__fixture.session,'+(stale==='ended'?'isActive:false':'createdAt:202')+'}]});__fixture.frames()');
    await client.evaluate('__fixture.geometryStyle.textContent=".fixture-pane{width:300px!important}";__fixture.frames()');await delay(350);
    results.staleHiddenGeometry??={};
    results.staleHiddenGeometry[stale]=await client.evaluate('({sameParser:__fixture.term()===__fixture.staleHiddenTerm,starts:__fixture.starts.length-__fixture.staleHiddenStarts,firstPaint:!!__fixture.firstPaint['+JSON.stringify(id)+']})');
    await check(stale==='ended'?'a session that ended while CSS-hidden is not restarted on reveal':'a reused session id cannot be started by its older hidden mount',
      (stale==='replaced'?'__fixture.term()===__fixture.staleHiddenTerm&&':'')+'__fixture.starts.length===__fixture.staleHiddenStarts&&!__fixture.firstPaint['+JSON.stringify(id)+']&&__fixture.writes.length===0');
  }
  await mountLoadingSession('cold-geometry-hidden-closed',{cliId:'claude'},'f.geometryStyle.textContent=".fixture-pane{width:300px!important;display:none!important}";f.closedHiddenStarts=f.starts.length;');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.geometryStyle.textContent=".fixture-pane{width:300px!important}";__fixture.frames()');await delay(300);
  await check('unmounting a never-measured terminal cancels late native startup after reveal','!__fixture.instances.has("cold-geometry-hidden-closed")&&__fixture.starts.length===__fixture.closedHiddenStarts&&!__fixture.firstPaint["cold-geometry-hidden-closed"]');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('cold mount fixture releases its views','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[]);assert.deepEqual(results.failures,[]);results.pass=true;
}

async function runTerminalLoading() {
  await check('ordinary shell has no agent startup indicator','!document.querySelector(".terminal-startup-status")');
  await mountLoadingSession('loading-codex',{},'f.startQueryIds=new Set(["loading-codex"])');
  await until('!!document.querySelector(".terminal-startup-status")','Codex startup indicator');
  await until('__fixture.replies.some(r=>r.id==="loading-codex")','Codex startup cursor query');
  await check('starting Codex has an accessible nonblocking progress indicator','document.querySelector(".terminal-startup-status")?.textContent.includes("Starting Codex")&&document.querySelector(".terminal-startup-status")?.getAttribute("role")==="status"&&getComputedStyle(document.querySelector(".terminal-startup-status")).pointerEvents==="none"');
  await check('startup progress preserves the native cursor-query handshake','__fixture.replies.filter(r=>r.id==="loading-codex").length===1&&!__fixture.waitingForCPR.has("loading-codex")');
  await client.evaluate('__fixture.output('+JSON.stringify('Microsoft Windows [Version 10.0.26200]\r\nC:\\fixture>codex resume fixture-session\r\nStarting MCP servers (1/4)\r\n')+');__fixture.frames()');
  await delay(200);
  await check('shell banner command echo and MCP startup do not claim readiness','document.querySelector(".terminal-startup-status")?.textContent.includes("Starting Codex")');
  await screenshot('codex-starting');
  await client.evaluate('__fixture.chrome=true;__fixture.render();__fixture.frames()');
  await until('!!document.querySelector(".terminal-header")','floating terminal header');
  await check('floating startup chip sits below the real header controls','document.querySelector(".terminal-startup-status").getBoundingClientRect().top>=document.querySelector(".terminal-header").getBoundingClientRect().bottom');
  await screenshot('floating-codex-starting-dark');
  await client.evaluate('__fixture.geometryBefore={cols:__fixture.term().cols,rows:__fixture.term().rows};__fixture.theme.getState().setMode("light");__fixture.frames()');
  await delay(120);await screenshot('floating-codex-starting-light');
  await check('light-theme startup indicator stays visible without changing terminal geometry','document.documentElement.getAttribute("data-theme")==="light"&&!!document.querySelector(".terminal-startup-status")&&__fixture.term().cols===__fixture.geometryBefore.cols&&__fixture.term().rows===__fixture.geometryBefore.rows');
  await client.evaluate('__fixture.theme.getState().setMode("graphite");__fixture.chrome=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.output('+JSON.stringify('\x1b[2J\x1b[H> Ask Codex to do ')+');__fixture.frames()');
  await check('a partial prompt keeps the startup state','!!document.querySelector(".terminal-startup-status")');
  await client.evaluate('__fixture.output("anything");__fixture.frames()');
  await until('!document.querySelector(".terminal-startup-status")','actual live Codex input prompt');
  await check('live prompt clears startup without an error notification','__fixture.buffer().includes("Ask Codex to do anything")&&__fixture.toasts.length===0');

  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.remountReadCount=__fixture.archiveRestores.length;__fixture.archiveGate=new Promise(resolve=>__fixture.releaseArchive=resolve);__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.archiveRestores.length>__fixture.remountReadCount','ready session history replay on remount');
  await check('workspace remount replays history silently without a repeated loading or startup notice','!document.querySelector(".terminal-startup-status")&&!document.querySelector(".terminal-history-bar")');
  await client.evaluate('__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.frames()');
  await until('!document.querySelector(".terminal-history-bar")','ready session remount completion');
  await check('history completion preserves the already ready state','!document.querySelector(".terminal-startup-status")&&__fixture.buffer().includes("Ask Codex to do anything")');

  await mountLoadingSession('loading-with-history',{historyArchiveIds:['loading-old-archive']},'f.archives.set("loading-old-archive",'+JSON.stringify({id:'loading-old',cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},{kind:'output',seq:2,endCursor:2,data:'OLD SAVED CONVERSATION\r\n> Ask Codex to do anything'}]})+');f.archiveGate=new Promise(resolve=>f.releaseArchive=resolve)');
  await until('!!document.querySelector(".terminal-history-bar")&&__fixture.archiveRestores.includes("loading-old-archive")','old conversation replay gate');
  await check('history loader stays visible while native archive reads are pending','document.querySelector(".terminal-history-bar")?.textContent.includes("Restoring terminal history")');
  await client.evaluate('__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.frames()');
  await until('__fixture.buffer().includes("OLD SAVED CONVERSATION")&&!document.querySelector(".terminal-history-bar")','old archive replay complete');
  await check('an archived Codex prompt does not mark the newly starting CLI as ready','__fixture.buffer().includes("Ask Codex to do anything")&&!!document.querySelector(".terminal-startup-status")');
  await client.evaluate('__fixture.output('+JSON.stringify('\r\n> Ask Codex to do anything')+');__fixture.frames()');
  await until('!document.querySelector(".terminal-startup-status")','new live prompt after replay');
  await check('new live prompt settles startup after old history is restored','!document.querySelector(".terminal-startup-status")&&!document.querySelector(".terminal-history-bar")');

  await mountLoadingSession('loading-discovery',{type:'shell',cliId:undefined,isActive:false},'f.archives.set("loading-discovery-archive",{id:"loading-discovery",cols:80,rows:24,records:[{kind:"start",seq:1,endCursor:1,cols:80,rows:24},{kind:"output",seq:2,endCursor:2,data:"DISCOVERED HISTORY"}]});f.listBefore=f.listLookups||0;f.listGate=new Promise(resolve=>f.releaseList=resolve);f.archiveGate=new Promise(resolve=>f.releaseArchive=resolve)');
  await until('__fixture.listLookups>__fixture.listBefore','archive identity discovery gate');
  await check('history progress begins during discovery before an archive ID is known','document.querySelector(".terminal-history-bar")?.textContent.includes("Restoring terminal history")&&!document.querySelector(".terminal-startup-status")');
  await client.evaluate('__fixture.releaseList();__fixture.listGate=null;__fixture.frames()');
  await until('__fixture.archiveRestores.includes("loading-discovery-archive")','discovered archive read gate');
  await check('history progress remains visible from discovery into replay','!!document.querySelector(".terminal-history-bar")');
  await client.evaluate('__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.frames()');
  await until('__fixture.buffer().includes("DISCOVERED HISTORY")&&!document.querySelector(".terminal-history-bar")','discovered history completed');
  await check('finished history replay clears its progress indicator','!document.querySelector(".terminal-history-bar")');

  await mountLoadingSession('loading-legacy',{},'f.parserGateText="LEGACY HISTORY > Ask Codex to do anything";f.pending.set("loading-legacy",f.parserGateText)');
  await until('__fixture.parserAckWaiting','legacy parser callback gate');
  await check('legacy history remains loading until xterm acknowledges its replay','__fixture.buffer().includes("LEGACY HISTORY")&&!!document.querySelector(".terminal-history-bar")');
  await screenshot('legacy-history-loading');
  await client.evaluate('__fixture.parserGateText=null;__fixture.holdFinalEmptyOnce=true;__fixture.releaseParser();__fixture.frames()');
  await until('__fixture.finalParserWaiting','final displayed parser barrier');
  await check('history remains loading until the final live-parser acknowledgement','!!document.querySelector(".terminal-history-bar")');
  await client.evaluate('__fixture.releaseFinalParser();__fixture.frames()');
  await until('!document.querySelector(".terminal-history-bar")','legacy parser completion');
  await check('legacy saved prompt cannot settle a new agent startup','!!document.querySelector(".terminal-startup-status")');
  await client.evaluate('__fixture.output('+JSON.stringify('Sign in with ChatGPT\r\n')+');__fixture.frames()');
  await until('!document.querySelector(".terminal-startup-status")','interactive authentication prompt');
  await check('interactive login UI clears startup so the user can act','__fixture.buffer().includes("Sign in with ChatGPT")&&!document.querySelector(".terminal-startup-status")');

  await mountLoadingSession('loading-cancelled',{type:'shell',isActive:false},'f.listBefore=f.listLookups||0;f.listGate=new Promise(resolve=>f.releaseOldList=resolve)');
  await until('__fixture.listLookups>__fixture.listBefore','stale history lookup gate');
  await mountLoadingSession('loading-after-cancel',{},'f.listGate=null');
  await until('!!document.querySelector(".terminal-startup-status")','replacement session startup');
  await client.evaluate('__fixture.releaseOldList();__fixture.frames()');await delay(120);
  await check('late cancelled history lookup cannot clear or contaminate a replacement terminal','__fixture.session.id==="loading-after-cancel"&&!!document.querySelector(".terminal-startup-status")&&!document.querySelector(".terminal-history-bar")&&!__fixture.buffer().includes("DISCOVERED HISTORY")');
  await client.evaluate('for(const cb of __fixture.exits)cb(__fixture.session.id,1);__fixture.frames()');
  await until('!document.querySelector(".terminal-startup-status")','exit clears pending startup');
  await check('terminal exit cannot leave an endless startup indicator','!document.querySelector(".terminal-startup-status")');

  await mountLoadingSession('loading-start-failure',{},'f.failStartOnce="loading-start-failure"');
  await until('__fixture.buffer().includes("fixture process could not start")','native startup rejection');
  await check('native start failure displays the error and clears startup','!document.querySelector(".terminal-startup-status")&&__fixture.buffer().includes("fixture process could not start")');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('loading lifecycle cleanup releases terminal and exit listener','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[],'No browser runtime errors');assert.deepEqual(results.failures,[],'All startup and history progress assertions passed');results.pass=true;
}

async function runSpaceLoading(){
  await client.evaluate(`(async()=>{
    const f=__fixture;f.space=await import('/stores/space-launch-store.ts');
    f.SpaceScreen=(await import('/components/workspace/SpaceLaunchScreen.tsx')).SpaceLaunchScreen;
    f.spaceWs=(await import('/stores/enhanced-workspace-store.ts')).useEnhancedWorkspaceStore;
    f.spaceOwners=(await import('/stores/open-workspaces-store.ts')).useOpenWorkspacesStore;
    f.spaceProject=(await import('/stores/project-store.ts')).useProjectStore;
    f.spaceFloating=(await import('/stores/floating-store.ts')).useFloatingStore;
    f.openSpace=(sessions,workspaceId='space-fixture')=>{
      f.spaceWs.setState({currentWorkspaceId:workspaceId});f.spaceOwners.setState({entries:[{key:workspaceId,kind:'terminals',contents:['terminals'],workspaceId}],activeKey:workspaceId});f.session=sessions[0];f.spaceSessions=sessions;
      f.store.setState({sessions,activeId:sessions[0]?.id});
      f.startQueryIds=new Set(sessions.map(s=>s.id));
      f.spaceToken=f.space.beginSpaceLaunch({workspaceId,projectId:'project-fixture',name:'Fixture Space',rows:sessions.map((s,i)=>({key:String(i),name:s.name,cliId:s.cliId}))});
      for(let i=0;i<sessions.length;i++)f.space.bindSpaceTerminal(f.spaceToken,String(i),sessions[i]);
      f.root.render(f.React.createElement('div',{className:'fixture-pane',style:{width:900,height:620}},
        ...sessions.map(session=>f.React.createElement('div',{key:session.id,style:{display:'flex',width:900/sessions.length,minWidth:0,height:'100%'}},f.React.createElement(f.TerminalPanel,{session,visible:true,embedded:true,onRequestNewTerminal:()=>{}}))),f.React.createElement(f.SpaceScreen)));
      f.space.finishSpaceLaunch(f.spaceToken);
    };
    f.fixtureSession=(id,patch={})=>({id,name:id,cwd:'C:/fixture',type:'agent',cliId:'codex',isActive:true,autoAccept:false,...patch});
    f.openSpace([f.fixtureSession('space-rex',{name:'Rex',cliId:'claude',restoringConversation:true}),f.fixtureSession('space-finn',{name:'Finn'})]);
    await f.frames();
  })()`);
  await until('__fixture.replies.some(r=>r.id==="space-rex")&&__fixture.replies.some(r=>r.id==="space-finn")','both Space terminals answer native cursor queries under overlay');
  await until('document.querySelector("[data-space-terminal=space-rex] .ssl-cap")?.textContent.includes("Restoring conversation")','real restoring status');
  await check('Space uses the actual Swarm loading row and progress styles','!!document.querySelector(".space-launch-overlay .ssl-list .ssl-row")&&getComputedStyle(document.querySelector(".space-launch-overlay .ssl-track")).height==="2px"');
  await check('Space names each terminal and distinguishes resume from fresh startup','document.querySelector("[data-space-terminal=space-rex]").textContent.includes("Rex")&&document.querySelector("[data-space-terminal=space-rex]").textContent.includes("Restoring conversation")&&document.querySelector("[data-space-terminal=space-finn]").textContent.includes("Starting terminal")');
  await check('overlay leaves both actual terminal parsers mounted and measured','__fixture.instances.get("space-rex").cols>20&&__fixture.instances.get("space-finn").cols>20&&__fixture.instances.get("space-rex").rows>10&&document.querySelectorAll(".xterm").length===2');
  await check('each hidden-behind-overlay terminal answers CPR exactly once','["space-rex","space-finn"].every(id=>__fixture.replies.filter(r=>r.id===id).length===1)');
  await screenshot('space-loading-dark');
  await client.evaluate('__fixture.outputFor("space-finn","Starting MCP servers...\\r\\n");__fixture.frames()');
  await check('startup output alone does not finish the opening','!!document.querySelector(".space-launch-overlay")&&document.querySelector("[data-space-terminal=space-finn] .ssl-cap").textContent!=="Ready"');
  await client.evaluate('__fixture.outputFor("space-finn",'+JSON.stringify('\r\n> Ask Codex to do anything')+');__fixture.frames()');
  await until('document.querySelector("[data-space-terminal=space-finn] .ssl-cap")?.textContent==="Ready"','Finn actual prompt');
  await check('one ready terminal cannot dismiss another restoring terminal','!!document.querySelector(".space-launch-overlay")&&document.querySelector(".ssl-track").getAttribute("aria-valuenow")==="1"');
  await client.evaluate('__fixture.outputFor("unrelated-space-terminal",'+JSON.stringify('\r\n> Ask Codex to do anything')+');__fixture.frames()');
  await check('unrelated native session output cannot complete this Space','!!document.querySelector(".space-launch-overlay")&&document.querySelector("[data-space-terminal=space-rex] .ssl-cap").textContent.includes("Restoring")');
  await client.evaluate('__fixture.theme.getState().setMode("light");__fixture.frames()');await delay(100);await screenshot('space-loading-light');
  await check('Space loading follows the active light theme','document.documentElement.dataset.theme==="light"&&getComputedStyle(document.querySelector(".space-launch-overlay")).backgroundColor!=="rgb(10, 10, 10)"');
  await client.evaluate('__fixture.outputFor("space-rex",'+JSON.stringify('\r\n\u276f ')+');__fixture.frames()');
  await until('!document.querySelector(".space-launch-overlay")','all live prompts release Space overlay');
  await check('all ready terminals automatically reveal the existing dock','__fixture.space.useSpaceLaunchStore.getState().launch===null&&__fixture.instances.has("space-rex")&&__fixture.instances.has("space-finn")');

  await client.evaluate('(()=>{const f=__fixture;f.theme.getState().setMode("graphite");f.parserGateText="SAVED HISTORY ONLY";f.pending.set("space-history",f.parserGateText);f.openSpace([f.fixtureSession("space-history")]);})()');
  await until('__fixture.parserAckWaiting','Space saved-history parser gate');
  await until('document.querySelector("[data-space-terminal=space-history] .ssl-cap")?.textContent.includes("Restoring terminal history")','Space row follows actual history barrier');
  await check('Space history phase waits for actual xterm replay acknowledgement','!!document.querySelector(".space-launch-overlay")&&__fixture.parserAckWaiting');
  await client.evaluate('__fixture.parserGateText=null;__fixture.releaseParser();__fixture.frames()');
  await until('document.querySelector("[data-space-terminal=space-history] .ssl-cap")?.textContent==="Starting terminal..."','history finished but agent still starting');
  await client.evaluate('__fixture.outputFor("space-history",'+JSON.stringify('\r\n> Ask Codex to do anything')+');__fixture.frames()');
  await until('!document.querySelector(".space-launch-overlay")','history then live agent completes');

  await client.evaluate('__fixture.openSpace([__fixture.fixtureSession("space-unknown",{cliId:"fixture-unknown"})]);__fixture.frames()');
  await until('!!document.querySelector(".space-launch-overlay")','unknown provider startup');
  await client.evaluate('__fixture.wallAdvance+=120000;__fixture.frames()');await delay(1050);
  await check('long startup is never converted into fake success or failure','!!document.querySelector(".space-launch-overlay")&&!document.querySelector(".ssl-alert")&&document.querySelector(".ssl-track").getAttribute("aria-valuenow")==="0"');
  await click('document.querySelector(".space-launch-overlay .ssl-link")');
  await until('!document.querySelector(".space-launch-overlay")','View terminals');
  await check('View terminals only dismisses presentation and leaves live parser running','__fixture.instances.has("space-unknown")&&__fixture.space.useSpaceLaunchStore.getState().launch===null');

  await client.evaluate('(()=>{const f=__fixture;f.queueStart="space-queued";f.queuedReports=f.diagnosticReports.length;f.openSpace([f.fixtureSession("space-queued")]);})()');
  await until('document.querySelector("[data-space-terminal=space-queued] .ssl-cap")?.textContent==="Queued"','real TerminalPanel publishes queued');
  await check('deferred native start is neutral in both the Space row and terminal chip','!document.querySelector(".space-launch-overlay .ssl-alert")&&document.querySelector(".terminal-loading-status")?.textContent.includes("Queued")&&__fixture.store.getState().sessions.find(s=>s.id==="space-queued").launchState==="queued"&&__fixture.diagnosticReports.length===__fixture.queuedReports');
  await client.evaluate('__fixture.releaseQueuedStart();__fixture.frames()');
  await until('__fixture.store.getState().sessions.find(s=>s.id==="space-queued").launchState===undefined','native ACK clears queue');
  await client.evaluate('__fixture.outputFor("space-queued","> Ask Codex to do anything");__fixture.frames()');
  await until('!document.querySelector(".space-launch-overlay")','same queued terminal reaches prompt');
  await check('admission resumes the same terminal without a false crash report','__fixture.instances.has("space-queued")&&__fixture.starts.filter(s=>s.id==="space-queued").length===1&&__fixture.diagnosticReports.length===__fixture.queuedReports');

  await client.evaluate('(()=>{const f=__fixture;f.failStartOnce="space-failed";f.openSpace([f.fixtureSession("space-failed")]);})()');
  await until('!!document.querySelector(".space-launch-overlay .ssl-alert")','native failure is shown honestly');
  await check('start failure exposes an actionable row without claiming saved history exists','document.querySelector("[data-space-terminal=space-failed]").classList.contains("is-failed")&&!document.querySelector(".ssl-alert").textContent.includes("saved history")');
  await click('document.querySelector(".space-launch-overlay .ssl-link")');

  await client.evaluate('(()=>{const f=__fixture;f.openSpace([f.fixtureSession("space-old")]);f.staleSpaceToken=f.spaceToken;})()');
  await until('__fixture.instances.has("space-old")','older opening parser');
  await client.evaluate('(()=>{const f=__fixture;f.openSpace([f.fixtureSession("space-new")],"space-other");f.space.updateSpaceLaunchRow(f.staleSpaceToken,"0",{phase:"failed"});f.outputFor("space-old","> Ask Codex to do anything");})()');
  await until('!!document.querySelector("[data-space-terminal=space-new]")','new workspace scope');
  await check('a newer Space rejects stale opening callbacks and old terminal completion','document.querySelectorAll(".space-launch-overlay .ssl-row").length===1&&!document.querySelector(".ssl-alert")&&document.querySelector("[data-space-terminal=space-new] .ssl-cap").textContent!=="Ready"');
  await client.evaluate('__fixture.spaceOwners.setState({entries:[{key:"other-swarm",kind:"swarm",contents:["swarm"]}],activeKey:"other-swarm"});__fixture.frames()');
  await until('!document.querySelector(".space-launch-overlay")','workspace navigation dismisses scoped overlay');
  await check('navigation hides another Space loading screen without deleting its progress','!!__fixture.space.useSpaceLaunchStore.getState().launch&&!document.querySelector(".space-launch-overlay")');

  await client.evaluate('__fixture.openSpace([__fixture.fixtureSession("space-float")]);__fixture.frames()');
  await until('__fixture.instances.has("space-float")','detached ownership fixture');
  await client.evaluate('__fixture.spaceFloating.setState({floatingPanels:{floating:{panelId:"floating",component:"terminal",config:{sessionId:"space-float"},alwaysOnTop:false}}});__fixture.frames()');
  await until('!document.querySelector(".space-launch-overlay")','detached terminal belongs to its own window');
  await check('a detached terminal does not trap the main Space loading overlay','__fixture.store.getState().sessions.some(s=>s.id==="space-float")&&__fixture.space.useSpaceLaunchStore.getState().launch===null');
  await client.evaluate('__fixture.spaceFloating.setState({floatingPanels:{}});__fixture.openSpace([__fixture.fixtureSession("space-shell",{type:"shell",cliId:undefined})]);__fixture.frames()');
  await until('__fixture.instances.has("space-shell")&&!document.querySelector(".space-launch-overlay")','fresh plain shell measured and started');
  await check('fresh plain shells complete after native start and the parser barrier','__fixture.starts.some(start=>start.id==="space-shell")&&__fixture.instances.get("space-shell").cols>20');
  await client.evaluate('(()=>{const f=__fixture;document.querySelector(".fixture-pane").style.height="260px";f.spaceToken=f.space.beginSpaceLaunch({workspaceId:"space-fixture",projectId:"project-fixture",name:"Large Space",rows:Array.from({length:24},(_,i)=>({key:String(i),name:"Terminal "+(i+1)}))});})()');
  await until('document.querySelectorAll(".space-launch-overlay .ssl-row").length===24','24-row short-viewport launch');
  await check('a 24-terminal loading list keeps its heading inside the scrollable viewport','(()=>{const root=document.querySelector(".space-launch-overlay"),heading=root.querySelector(".ssl-title");return root.scrollHeight>root.clientHeight&&heading.getBoundingClientRect().top>=root.getBoundingClientRect().top;})()');
  await client.evaluate('(()=>{const root=document.querySelector(".space-launch-overlay");root.scrollTop=root.scrollHeight;})()');
  await check('the last terminal and View terminals action remain reachable in a short viewport','(()=>{const root=document.querySelector(".space-launch-overlay"),last=root.querySelector(".ssl-row:last-child"),button=root.querySelector(".ssl-link"),bounds=root.getBoundingClientRect();return last.getBoundingClientRect().top>=bounds.top&&button.getBoundingClientRect().bottom<=bounds.bottom;})()');
  await screenshot('space-loading-tall');
  await click('document.querySelector(".space-launch-overlay .ssl-link")');
  await until('!document.querySelector(".space-launch-overlay")','large launch can be dismissed');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('Space overlay cleanup releases both real terminal and native exit listeners','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[],'No browser runtime errors');assert.deepEqual(results.failures,[],'All Space opening checks passed');results.pass=true;
}


async function runTerminalSearch() {
  await client.evaluate('__fixture.output(Array.from({length:400},(_,i)=>"Output row "+i+([80,260].includes(i)?" needle":"")+"\\r\\n").join(""));__fixture.frames()');
  await until('__fixture.buffer().includes("Output row 399")','long retained terminal output');
  await openSearch(); await type('needle');
  await until('document.querySelector(".terminal-search [role=status]")?.textContent.includes("1 / 2")','search count');
  await check('search scrolls to and highlights the exact offscreen match','__fixture.position().start.y===80&&__fixture.term().buffer.active.viewportY<=80&&__fixture.term().buffer.active.viewportY+__fixture.term().rows>80&&document.querySelector(".xterm-find-active-result-decoration")!==null');
  await key('Enter');
  await check('next search result updates both exact location and current/total count','__fixture.position().start.y===260&&document.querySelector(".terminal-search [role=status]").textContent.includes("2 / 2")');
  await key('Enter','Enter',8);
  await check('previous search result returns to the first occurrence','__fixture.position().start.y===80');
  await key('a','KeyA',2);await type('arrives later');
  await until('document.querySelector(".terminal-search [role=status]")?.textContent==="No matches in loaded output"','scoped no-match status');
  await client.evaluate('__fixture.term().scrollToTop();__fixture.searchViewport=__fixture.term().buffer.active.viewportY;__fixture.output("arrives later\\r\\n");__fixture.frames()');
  await until('document.querySelector(".terminal-search [role=status]")?.textContent.includes("1 / 1")','late parsed output refresh');
  await check('the first late match scrolls into view while the query still owns focus','__fixture.term().buffer.active.viewportY>__fixture.searchViewport&&__fixture.term().getSelection()==="arrives later"');
  await client.evaluate('__fixture.term().scrollToTop();__fixture.searchViewport=__fixture.term().buffer.active.viewportY;__fixture.output("another arrives later\\r\\n");__fixture.frames()');
  await until('document.querySelector(".terminal-search [role=status]")?.textContent.includes("/ 2")','passive second match');
  await check('later matches refresh without pulling an ongoing reading viewport','__fixture.term().buffer.active.viewportY===__fixture.searchViewport');
  await key('Enter');
  await check('explicit navigation reveals the newly parsed match','__fixture.term().buffer.active.viewportY>0&&__fixture.term().getSelection()==="arrives later"');
  await client.evaluate('document.querySelector(".fixture-pane").style.width="400px";__fixture.theme.getState().setMode("light");__fixture.frames()');
  await key('a','KeyA',2);await type('archived phrase');await delay(700);
  await check('search controls fit a narrow light-theme panel','(()=>{const p=document.querySelector(".terminal-panel").getBoundingClientRect();return [...document.querySelectorAll(".terminal-search input,.terminal-search button,.terminal-search [role=status]")].every(e=>{const r=e.getBoundingClientRect();return r.left>=p.left&&r.right<=p.right;});})()');
  await key('Escape');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('search cleanup releases the live view','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[],'No browser runtime errors');assert.deepEqual(results.failures,[],'All terminal search checks passed');results.pass=true;
}

async function runSwarmAutoload() {
  for(const letter of ['a','b'])assert.equal((await nativeHistory({op:'seed',id:'auto-'+letter,sessionId:'old-'+letter,provider:'codex',cwd:'C:/auto',createdAt:100})).ok,true);
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate(`(async()=>{const f=__fixture;f.SwarmView=(await import('/components/swarm/SwarmView.tsx')).SwarmView;
    f.archiveGateFor='auto-b';f.archiveGate=new Promise(resolve=>f.releaseArchive=resolve);f.searchPageSize=1;
    f.autoStarts=f.starts.length;f.autoWrites=f.writes.length;f.autoReports=f.diagnosticReports.length;f.store.setState({sessions:[],activeId:null});
    f.swarm={workspaceId:'auto-swarm',name:'Saved team',rootPath:'C:/auto',status:'paused',createdAt:80,goal:'Saved mission',goals:[],tasks:[],messages:[],supportingKnowledge:[],selectedSkills:[],agents:['a','b'].map(letter=>{
      const records=[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},...Array.from({length:40},(_,i)=>({kind:'output',seq:i+2,endCursor:i+2,data:'AUTO '+letter+' ROW '+i+'\\r\\n'}))];
      f.archives.set('auto-'+letter,{id:'old-'+letter,cols:80,rows:24,records});
      return {id:letter,workspaceId:'auto-swarm',label:'Saved '+letter,role:letter==='a'?'coordinator':'builder',agentType:'codex',status:'done',archiveId:'auto-'+letter,cwd:'C:/auto',createdAt:90,startedAt:90,lastActivityAt:150,finishedAt:200};
    })};
    f.session={id:'swarm-archive:'+JSON.stringify(['auto-swarm',80,'a','auto-a'])};f.mode='swarm';f.mountKey++;f.mounted=true;f.render();await f.frames();
  })()`);
  await until('document.querySelector("[data-swarm-history-agent=a]")?.classList.contains("is-done")&&document.querySelector("[data-swarm-history-agent=b]")?.classList.contains("is-running")','all-agent independent history loading on Board');
  await check('saved selection immediately starts every archived parser while Board stays selected','document.querySelectorAll(".terminal-panel").length===2&&!!document.querySelector(".ssv-terminals.is-parked")&&["auto-a","auto-b"].every(id=>__fixture.archiveRestores.includes(id))');
  await check('a slower agent keeps the loading view until its own history parser finishes','document.querySelector("[data-swarm-history-loading]")?.textContent.includes("1 of 2 local histories ready")&&[...document.querySelectorAll(".terminal-panel")].every(p=>p.getBoundingClientRect().width>100&&p.closest("[inert]"))');
  await client.evaluate('__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.archiveGateFor=null;__fixture.frames()');
  await until('!document.querySelector("[data-swarm-history-loading]")','both archived agents automatically ready');
  await check('all agent histories are fully parsed before any terminal is opened or focused',`(()=>{const f=__fixture,parked=document.querySelector('.ssv-terminals.is-parked');return !!parked&&!parked.contains(document.activeElement)&&['a','b'].every(letter=>{const t=f.instances.get('swarm-archive:'+JSON.stringify(['auto-swarm',80,letter,'auto-'+letter]));if(!t||!t.options.disableStdin)return false;const b=t.buffer.active,text=Array.from({length:b.length},(_,i)=>b.getLine(i).translateToString(true)).join('\\n');return text.includes('AUTO '+letter+' ROW 0')&&text.includes('AUTO '+letter+' ROW 39')&&!text.includes('AUTO '+(letter==='a'?'b':'a')+' ROW');});})()`);
  await check('automatic all-agent restoration never launches a CLI, sends input, or reports failure','__fixture.starts.length===__fixture.autoStarts&&__fixture.writes.length===__fixture.autoWrites&&__fixture.diagnosticReports.length===__fixture.autoReports');
  await screenshot('all-saved-histories-ready-on-board');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate(`(()=>{const f=__fixture;f.loadingReappeared=false;f.observer=new MutationObserver(()=>{if(document.querySelector('[data-swarm-history-loading]'))f.loadingReappeared=true;});f.observer.observe(document.getElementById('root'),{subtree:true,childList:true});f.archiveGateFor='auto-b';f.archiveGate=new Promise(resolve=>f.releaseArchive=resolve);f.mountKey++;f.mounted=true;f.render();})()`);
  await until('document.querySelectorAll(".terminal-panel").length===2','saved workspace remount');
  await client.evaluate('__fixture.frames()');
  await check('returning from another workspace never reopens the initial full-screen history loader','!__fixture.loadingReappeared&&!document.querySelector("[data-swarm-history-loading]")');
  await client.evaluate('__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.archiveGateFor=null;__fixture.observer.disconnect();__fixture.frames()');

  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('all saved parsers are released after the view closes','__fixture.instances.size===0');
  assert.deepEqual(results.errors,[]);assert.deepEqual(results.failures,[]);results.pass=true;
}

async function runSwarmHistoryEdges() {
  await nativeHistory({op:'seed',id:'edge-archive',sessionId:'old-edge',provider:'codex',cwd:'C:/edge',createdAt:100});
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  results.injectingOpenFailure=true;
  await client.evaluate(`(async()=>{const f=__fixture;f.SwarmView=(await import('/components/swarm/SwarmView.tsx')).SwarmView;f.floating=(await import('/stores/floating-store.ts')).useFloatingStore;f.archives.set('edge-archive',{id:'old-edge',cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},{kind:'output',seq:2,endCursor:2,data:'SAVED EDGE HISTORY\\r\\n'}]});f.continuations={'edge-key':{historyKey:'edge-key',latestArchiveId:'edge-archive',archiveIds:['edge-archive']}};f.swarm={workspaceId:'edges',name:'Saved swarm',rootPath:'C:/edge',status:'idle',createdAt:80,goal:'Read saved output',goals:[],tasks:[],messages:[],supportingKnowledge:[],selectedSkills:[],agents:[{id:'agent',workspaceId:'edges',label:'Saved agent',role:'scout',agentType:'codex',status:'done',archiveId:'edge-archive',historyKey:'edge-key',cwd:'C:/edge',createdAt:90,lastActivityAt:150}]};f.session={id:'swarm-archive:'+JSON.stringify(['edges',80,'agent','edge-archive'])};f.mode='swarm';f.startsBeforeEdges=f.starts.length;f.failOpenOnce=true;f.mountKey++;f.mounted=true;f.render();await f.frames();})()`);
  await until('document.querySelector("[data-swarm-history-agent]")?.classList.contains("is-failed")','initialization failure forwards failed history state');
  results.injectingOpenFailure=false;
  await check('initialization failure is failed rather than endlessly loading or ready','!!document.querySelector(".terminal-view-failure")&&document.querySelector("[data-swarm-history-agent]").textContent.includes("could not open")&&__fixture.starts.length===__fixture.startsBeforeEdges');
  await click('[...document.querySelectorAll("[data-swarm-history-loading] button")].find(b=>b.textContent==="Retry saved history")');
  await until('__fixture.buffer().includes("SAVED EDGE HISTORY")&&!document.querySelector("[data-swarm-history-loading]")','initialization retry uses archived parser');
  await check('initialization retry reopens only the saved view','__fixture.starts.length===__fixture.startsBeforeEdges&&__fixture.term().options.disableStdin===true');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate(`(()=>{const f=__fixture;const live={id:'edge-live',name:'Live agent',workspaceId:'edges',historyKey:'edge-key',historyArchiveIds:['edge-archive'],archiveId:'edge-live-archive',type:'agent',cliId:'codex',isActive:true,cwd:'C:/edge'};f.outputFor(live.id,'Ask Codex to do anything\\r\\n');f.store.setState({sessions:[live],activeId:null});f.session=live;f.swarm={...f.swarm,agents:[{...f.swarm.agents[0],sessionId:live.id,status:'working'}]};f.failArchiveOnce='edge-archive';f.mountKey++;f.mounted=true;f.render();})()`);
  await until('document.querySelector("[data-swarm-history-agent]")?.classList.contains("is-failed")','live replay failure');
  await check('live replay failure offers its existing terminal instead of a no-op archive retry','![...document.querySelectorAll("[data-swarm-history-loading] button")].some(b=>b.textContent==="Retry saved history")&&[...document.querySelectorAll("[data-swarm-history-loading] button")].some(b=>b.textContent==="View terminals")');
  await client.evaluate('__fixture.startsBeforeReveal=__fixture.starts.length;__fixture.writesBeforeReveal=__fixture.writes.length');
  await click('[...document.querySelectorAll("[data-swarm-history-loading] button")].find(b=>b.textContent==="View terminals")');
  await check('viewing a live failure keeps the existing parser and process','document.querySelector(".terminal-panel").dataset.sessionId==="edge-live"&&__fixture.starts.length===__fixture.startsBeforeReveal&&__fixture.writes.length===__fixture.writesBeforeReveal');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate(`(()=>{const f=__fixture;f.floating.setState({floatingPanels:{detached:{component:'agent',config:{sessionId:'edge-live'}}}});f.mountKey++;f.mounted=true;f.render();})()`);
  await until('!document.querySelector("[data-swarm-history-loading]")&&!!document.querySelector(".ssv-tile-standby")','detached terminal is exempt from local history wait');
  await click('document.getElementById("fixture-open-terminals")');
  await check('detached terminal is labelled separately without claiming history ready or mounting another parser','document.querySelector(".ssv-tile-standby").textContent.includes("In a separate window")&&!document.querySelector(".terminal-panel")&&__fixture.starts.length===__fixture.startsBeforeReveal');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate(`(()=>{const f=__fixture;f.archiveGate=new Promise(resolve=>f.releaseArchive=resolve);f.swarm={...f.swarm,agents:[f.swarm.agents[0],{...f.swarm.agents[0],id:'archive-agent',sessionId:undefined,label:'Archived agent',status:'done'}]};f.session={id:'swarm-archive:'+JSON.stringify(['edges',80,'archive-agent','edge-archive'])};f.mountKey++;f.mounted=true;f.render();})()`);
  await until('document.querySelector("[data-swarm-history-agent=archive-agent]")?.classList.contains("is-running")&&!!document.querySelector(".terminal-panel")','mixed detached and archived histories');
  await check('mixed progress distinguishes separate ownership from a ready local history','document.querySelector("[data-swarm-history-agent=agent]").textContent.includes("In a separate window")&&!document.querySelector("[data-swarm-history-agent=agent]").textContent.includes("History ready")&&document.querySelectorAll(".terminal-panel").length===1&&document.querySelector(".ssl-progress-row").textContent==="0 of 1 local histories ready"');
  await screenshot('saved-swarm-history-loading');
  await client.evaluate('__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.frames()');
  await until('!document.querySelector("[data-swarm-history-loading]")&&__fixture.buffer().includes("SAVED EDGE HISTORY")','remaining local archive completes');
  await check('detached owner never blocks remaining saved histories or starts duplicate processes','__fixture.starts.length===__fixture.startsBeforeReveal&&__fixture.term().options.disableStdin===true');
  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  await check('history edge fixtures release all local parser resources','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[],'No unexpected browser errors');assert.deepEqual(results.failures,[],'All history edges pass');results.pass=true;
}

async function main() {
  if(swarmHistory)await buildNativeHistory();
  const {createServer}=await import('vite');
  server=await createServer({configFile:path.join(repo,'vite.renderer.config.ts'),cacheDir:path.join(artifact,'vite-cache'),server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'warn',optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','zustand','lucide-react','@xterm/xterm','@xterm/addon-fit','@xterm/addon-search','@xterm/addon-web-links','@xterm/addon-serialize','@xterm/addon-webgl']},plugins:[{
    name:'terminal-fixture',enforce:'pre',
    transform(code,id){const p=id.split('?')[0].replaceAll('\\','/');if(originalPanel&&p.endsWith('/components/terminal/TerminalPanel.tsx'))return originalPanel;if(originalResourceCommand&&p.endsWith('/lib/resource-command.ts'))return originalResourceCommand;if(originalHistory&&p.endsWith('/lib/terminal-history.ts'))return originalHistory;for(const [suffix,stub]of Object.entries(stubs))if(p.endsWith(suffix))return stub;},
    configureServer(s){s.middlewares.use(async(req,res,next)=>{if(req.url==='/__history'&&req.method==='POST'&&swarmHistory){let body='';for await(const chunk of req)body+=chunk;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await nativeHistory(JSON.parse(body))));return;}if(req.url!='/__terminal.html')return next();res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml(req.url,html));});},
  }]});
  await server.listen();const port=server.httpServer.address().port;
  const profile=path.join(artifact,'profile');
  browser=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--enable-unsafe-swiftshader','--window-size=1000,800','about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
  const portFile=path.join(profile,'DevToolsActivePort');
  let cdp;
  for(let n=0;n<100&&!cdp;n++){try{const value=fs.readFileSync(portFile,'utf8').split('\n')[0];if(/^\d+$/.test(value))cdp=value;}catch{}if(!cdp)await delay(100);}
  if(!cdp)throw Error('Fixture browser did not publish its debug port');
  const targets=await(await fetch('http://127.0.0.1:'+cdp+'/json/list')).json();
  client=await connect(targets.find(t=>t.type==='page'),'http://127.0.0.1:'+port);
  await client.call('Runtime.enable');await client.call('Page.enable');await client.call('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  await client.call('Page.navigate',{url:'http://127.0.0.1:'+port+'/__terminal.html'});
  await until('!!window.__fixture?.term?.()&&__fixture.starts.length>0&&__fixture.replies.filter(r=>r.id==="terminal-fixture").length===1','fresh terminal initial cursor-query handshake');
  if(tileFollow){await runTileFollow();return;}
  if(process.argv.includes('--tile-mode')){await require('./check-tile-mode-browser.cjs')({client,check,until,delay,results});return;}
  if(process.argv.includes('--frozen-view')){await require('./check-frozen-view-browser.cjs')({client,check,until,delay,results,mountLoadingSession,screenshot});return;}
  if(process.argv.includes('--resize-scroll')){await require('./check-resize-scroll-browser.cjs')({client,check,until,delay,results,mountLoadingSession,screenshot});return;}
  if(process.argv.includes('--recall')){await require('./check-terminal-recall-browser.cjs')({client,check,until,delay,results,mountLoadingSession,screenshot});return;}
  if(process.argv.includes('--right-click')){await require('./check-terminal-right-click-browser.cjs')({client,check,until,delay,results,mountLoadingSession,screenshot});return;}
  if(terminalWheel){await require('./check-terminal-wheel-browser.cjs')({client,check,until,delay,results,mountLoadingSession,screenshot});return;}
  if(process.argv.includes('--panel-terminal')){await require('./check-panel-terminal-browser.cjs')({client,check,until,delay,results,mountLoadingSession,screenshot});return;}
  if(process.argv.includes('--terminal-tail')){await require('./check-terminal-tail-browser.cjs')({client,check,until,delay,results,mountLoadingSession,screenshot});return;}
  if(resizeBand){await runResizeBand();return;}
  if(swarmReconnect){await runSwarmReconnect();return;}
  if(swarmOperator){await runSwarmOperator();return;}
  if(archivedAlignment){await runArchivedAlignment();return;}
  if(archivedScroll){await runArchivedScroll();return;}
  if(swarmAutoload){await runSwarmAutoload();return;}
  if(swarmHistoryEdges){await runSwarmHistoryEdges();return;}
  if(terminalSearch){await runTerminalSearch();return;}
  if(spaceLoading){await runSpaceLoading();return;}
  if(terminalRuntime){await runTerminalRuntime();return;}
  if(pendingStartGeometry){await runPendingStartGeometry();return;}
  if(coldStartGeometry){await runColdStartGeometry();return;}
  if(process.argv.includes('--restore-scroll')){await require('./check-restore-scroll-browser.cjs')({client,check,until,delay,results,mountLoadingSession});return;}
  if(terminalLoading){await runTerminalLoading();return;}
  if(terminalChrome){await runTerminalChrome();return;}
  if(nativeFileDrop){await require('./check-native-file-drop-browser.cjs')({client,check,until,delay,results,artifact,summaryFreshSession,summaryDragTarget,screenshot});return;}
  if(chatSummary){await runChatSummary();return;}
  if(codexEnter){await runCodexEnter();return;}
  await check('fresh terminal answers native cursor query exactly once without archive replay','__fixture.replies.length===1&&__fixture.waitingForCPR.size===0&&__fixture.archiveRestores.length===0');
  await client.evaluate('__fixture.output("Fixture alpha first\\r\\nMiddle alpha second\\r\\nLast alpha third\\r\\nReady> ");__fixture.frames()');
  await until('__fixture.buffer().includes("Last alpha third")','fixture PTY output');
  await assertPainted('initial terminal output is painted');
  await openSearch();
  if(baseline){
    const menuStole=await client.evaluate('document.activeElement!==__fixture.search()');
    await click('__fixture.search()');await client.evaluate('__fixture.frames()');
    const bodyStole=await client.evaluate('document.activeElement!==__fixture.search()');
    results.baselineRegression={contextMenuFocusStolen:menuStole,inputClickFocusStolen:bodyStole};
    assert(menuStole&&bodyStole,'Committed source reproduces both focus-stealing paths');
    results.checks.push('committed source reproduces context-menu and search-input focus theft');await screenshot('baseline-focus-regression');
    await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
    await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');await delay(600);
    const blank=await client.evaluate('!__fixture.buffer().includes("Fixture alpha first")');
    results.baselineRegression.quietRemountBlank=blank;
    assert(blank,'Committed source loses existing quiet output on remount');
    results.checks.push('committed source reproduces blank terminal after quiet remount');
    await screenshot('baseline-blank-remount');results.pass=true;return;
  }
  await check('context menu Search owns focus after queued animation frames','document.activeElement===__fixture.search()&&!document.querySelector(".zenith-ctx-menu")');
  await client.evaluate('__fixture.writes=[];true');
  await type('a');
  await check('incremental search selects the first match','__fixture.term().getSelection()==="a"&&__fixture.position().start.y===0');
  await type('lpha');
  await check('typing extends the current match and stays in Search','__fixture.search().value==="alpha"&&document.activeElement===__fixture.search()&&__fixture.term().getSelection()==="alpha"&&__fixture.position().start.y===0');
  await click('__fixture.search()');await type('');
  await check('clicking inside Search does not focus the PTY','document.activeElement===__fixture.search()&&__fixture.writes.length===0');
  await key('Enter');
  await check('Enter finds the next occurrence','__fixture.position().start.y===1&&document.activeElement===__fixture.search()');
  await key('Enter','Enter',8);
  await check('Shift Enter finds the previous occurrence','__fixture.position().start.y===0&&__fixture.writes.length===0');
  await click('document.querySelector("[aria-label=\\"Next match\\"]")');
  await check('next-match button keeps the query focused','__fixture.position().start.y===1&&document.activeElement===__fixture.search()');
  await screenshot('search-selection');
  await key('a','KeyA',2);await type('absent-fixture-query');
  await check('unmatched query exposes a result status','document.querySelector(".terminal-search [role=status]")?.textContent==="No matches in loaded output"&&__fixture.writes.length===0');
  await key('Escape');
  await check('Escape closes Search and refocuses terminal without input leakage','!__fixture.search()&&document.activeElement?.classList.contains("xterm-helper-textarea")&&__fixture.writes.length===0');
  await key('f','KeyF',2);await client.evaluate('__fixture.frames()');
  await check('Ctrl F opens terminal search without sending a control byte','document.activeElement===__fixture.search()&&__fixture.writes.length===0');
  await key('Escape');
  await client.evaluate('__fixture.writes=[];true');
  await click('document.querySelector(".terminal-xterm-host")','right');
  await until('!!document.querySelector(".zenith-ctx-menu.visible")','development context menu');
  await click('[...document.querySelectorAll(".zenith-ctx-item")].find(e=>e.querySelector(".zenith-ctx-item-label")?.textContent==="Terminal diagnostics (dev)")');
  await until('!!document.querySelector("[aria-label=\\"Terminal diagnostics\\"]")','development diagnostics region');
  await check('development-only diagnostics control invokes native debug explicitly','__fixture.debugCalls.at(-1)?.enabled===true');
  await screenshot('development-diagnostics');
  await click('[...document.querySelectorAll(".terminal-debug-panel button")].find(e=>e.textContent==="Close diagnostics")');
  await check('closing development diagnostics disables native event capture','__fixture.debugCalls.at(-1)?.enabled===false');

  await client.evaluate('__fixture.visible=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.output("\\r\\nOutput while parked\\r\\n");__fixture.frames()');
  await client.evaluate('__fixture.visible=true;__fixture.render();__fixture.frames()');await delay(150);
  await check('hidden visible transition preserves the live parser and parked output','__fixture.instances.size===1&&__fixture.buffer().includes("Output while parked")');
  await assertPainted('shown terminal repaints retained output');

  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await check('unmount releases the renderer and exit listener','__fixture.instances.size===0&&__fixture.exits.size===0');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.buffer().includes("Fixture alpha first")','quiet native-archive remount');
  await check('quiet remount restores native archive without new PTY output','__fixture.archiveReads>0&&__fixture.pending.size===0&&__fixture.spawned.size===1&&__fixture.writes.length===0');
  await assertPainted('quiet remount displays the retained screen');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.output("\\r\\nOutput during remount gap\\r\\n");__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.buffer().includes("Output during remount gap")&&__fixture.buffer().includes("Fixture alpha first")&&!document.querySelector(".terminal-history-bar")','settled restored screen and queued output after remount');
  await check('remount discovers durable history without a scrollback snapshot or process restart','__fixture.buffer().includes("Fixture alpha first")&&__fixture.buffer().indexOf("Output while parked")<__fixture.buffer().indexOf("Output during remount gap")&&__fixture.data.size===1&&__fixture.archiveReads>0&&__fixture.spawned.size===1&&__fixture.pending.size===0&&__fixture.buffer().split("Fixture alpha first").length===2&&__fixture.buffer().split("Output during remount gap").length===2');
  await assertPainted('remounted terminal output is visible');
  await check('replaying historical cursor queries never sends duplicate replies','__fixture.replies.length===1');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.repliesBeforeReplay=__fixture.replies.length;__fixture.output(String.fromCharCode(27)+"[6n");__fixture.injectFreezeQuery=__fixture.session.id+"-archive";__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.injectFreezeQuery===null&&__fixture.replies.length>=__fixture.repliesBeforeReplay+2&&!document.querySelector(".terminal-history-bar")','live cursor queries before detached restore and during final freeze');
  await client.evaluate('__fixture.frames()');
  await check('live queries received before restore and during final freeze each reply once','__fixture.replies.length===__fixture.repliesBeforeReplay+2&&__fixture.writes.length===0&&__fixture.spawned.size===1');
  await check('protocol recovery does not duplicate restored output','__fixture.buffer().split("Fixture alpha first").length===2&&__fixture.buffer().split("Output during remount gap").length===2');


  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.session={...__fixture.session,id:"initially-hidden"};__fixture.store.setState({sessions:[__fixture.session],activeId:__fixture.session.id});__fixture.visible=false;__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('!!__fixture.term()','hidden mount parser');
  await client.evaluate('__fixture.output("Initially hidden output\\r\\nSurvived delayed layout\\r\\n");true');
  await delay(2500);
  await client.evaluate('__fixture.visible=true;__fixture.render();__fixture.frames()');
  await until('__fixture.buffer().includes("Survived delayed layout")','hidden initial fit replay');
  await delay(150);await assertPainted('initially hidden terminal paints when shown after fit retries');

  const contextLost=await client.evaluate('(()=>{for(const c of document.querySelectorAll(".xterm-screen canvas")){const gl=c.getContext("webgl2");const loss=gl?.getExtension("WEBGL_lose_context");if(loss){loss.loseContext();return true;}}return false;})()');
  if(contextLost){
    await until('!!document.querySelector(".xterm-rows")','DOM fallback after WebGL context loss');
    await client.evaluate('__fixture.output("DOM fallback output\\r\\n");__fixture.frames()');
    await until('document.querySelector(".xterm-rows")?.textContent.includes("DOM fallback output")','fallback output');
    await assertPainted('WebGL context loss falls back to visible DOM text');
  } else results.webgl='Browser selected DOM renderer initially; fallback injection unavailable';

  await client.evaluate('__fixture.output("Plain paint\\r\\n");__fixture.clockAdvance+=30001;__fixture.tickResources();__fixture.frames()');
  await check('the terminal sends no performance reports','__fixture.diagnostics.every(e=>e.op!=="report")');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  results.injectingOpenFailure=true;
  await client.evaluate('__fixture.diagnostics=[];__fixture.spawnedBeforeFailure=__fixture.spawned.size;__fixture.failOpenOnce=true;__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('!!document.querySelector(".terminal-view-failure[role=alert]")','initialization error boundary');
  results.injectingOpenFailure=false;
  await check('initialization failure releases partial terminal and presents reconnect','__fixture.instances.size===0&&__fixture.exits.size===0&&document.querySelector(".terminal-view-failure")?.textContent.includes("Reconnect terminal view")');
  await check('initialization crash diagnostics contain static categories only','(()=>{const f=__fixture.diagnostics.filter(e=>e.op==="fault");return f.some(e=>e.payload.code==="init-failed")&&f.some(e=>e.payload.code==="renderer-error")&&f.every(e=>Object.keys(e.payload).length===1&&["init-failed","renderer-error"].includes(e.payload.code))&&!JSON.stringify(f).includes("fixture-private-path")})()');
  await screenshot('initialization-error-boundary');
  await click('document.querySelector(".terminal-view-failure button")');
  await until('__fixture.buffer().includes("Survived delayed layout")','reconnected retained output');
  results.reconnectState=await client.evaluate('({spawned:__fixture.spawned.size,before:__fixture.spawnedBeforeFailure,instances:__fixture.instances.size,exits:__fixture.exits.size,writes:__fixture.writes})');
  await check('reconnect restores same native session without duplicate process or input','__fixture.spawned.size===__fixture.spawnedBeforeFailure&&__fixture.instances.size===1&&__fixture.exits.size===1&&__fixture.writes.length===0&&!document.querySelector(".terminal-view-failure")');
  await assertPainted('reconnected terminal paints retained output after initialization failure');



  await client.evaluate('__fixture.output(Array.from({length:140},(_,n)=>"Anchor row "+n+" "+"x".repeat(60)+"\\r\\n").join(""));__fixture.frames()');
  await until('__fixture.buffer().includes("Anchor row 139")','scrollback fixture');
  await client.evaluate('__fixture.term().scrollToBottom();__fixture.frames()');
  await client.evaluate('__fixture.lastRowShown=()=>{const t=__fixture.term(),b=t.buffer.active;let r=t.rows-1;while(r>b.cursorY&&!(b.getLine(b.baseY+r)?.translateToString(true)))r--;return b.viewportY<=b.baseY&&b.baseY+r-b.viewportY<=t.rows-1;}');
  for(const height of [240,480,190,560]){
    await client.evaluate('document.querySelector(".fixture-pane").style.height="'+height+'px";__fixture.frames()');await delay(180);
    await check('bottom follows resize to '+height,'__fixture.lastRowShown()');
  }
  await client.evaluate('__fixture.term().scrollToLine(40);__fixture.frames()');
  await client.evaluate('__fixture.top=()=>{const b=__fixture.term().buffer.active;return b.getLine(b.viewportY).translateToString(true)};__fixture.anchor=__fixture.top()');
  await client.evaluate('__fixture.output("live output during history read\\r\\n");__fixture.frames()');
  await check('live output leaves reading position anchored','__fixture.top()===__fixture.anchor');
  for(const width of [440,800,380,800]){
    await client.evaluate('document.querySelector(".fixture-pane").style.width="'+width+'px";__fixture.frames()');await delay(180);
    await check('reading anchor survives width '+width,'__fixture.top().startsWith(__fixture.anchor.split(" ").slice(0,3).join(" "))');
  }
  await client.evaluate('__fixture.visible=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.output("output while reading view hidden\\r\\n");__fixture.visible=true;__fixture.render();__fixture.frames()');await delay(180);
  await check('reading anchor survives GUI visibility and hidden output','__fixture.top()===__fixture.anchor');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.output("output during reading view remount\\r\\n");__fixture.mounted=true;__fixture.mountKey++;__fixture.render();__fixture.frames()');
  await until('__fixture.buffer().includes("output during reading view remount")&&!document.querySelector(".terminal-history-bar")','reading position remount');await delay(180);
  await check('remount preserves reading anchor through replay and live output','__fixture.top()===__fixture.anchor');
  await client.evaluate('(async()=>{const h=await import("/lib/terminal-history.ts");__fixture.term().options.scrollback=30;__fixture.term().scrollLines(-10);await __fixture.frames();__fixture.anchor=__fixture.top();h.registerTerminalArchive(__fixture.session.id,__fixture.session.id+"-archive");await h.restoreTerminalHistory(__fixture.session.id,__fixture.term(),1000,()=>{});await __fixture.frames();})()');
  await check('loading older archive history preserves reading row','__fixture.top()===__fixture.anchor');
  for(let cycle=0;cycle<3;cycle++){
    await client.evaluate('(async()=>{const h=await import("/lib/terminal-history.ts");__fixture.term().scrollToBottom();h.registerTerminalArchive(__fixture.session.id,__fixture.session.id+"-archive");await h.restoreTerminalHistory(__fixture.session.id,__fixture.term(),1000,()=>{});await __fixture.frames();})()');
    await check('loading archive while following stays at bottom '+cycle,'__fixture.term().buffer.active.viewportY===__fixture.term().buffer.active.baseY');
  }
  await screenshot('viewport-regressions');

  await client.evaluate('__fixture.followOnShow=true;__fixture.render();__fixture.frames()');
  for(let cycle=0;cycle<3;cycle++){
    await client.evaluate('__fixture.term().focus();__fixture.term().scrollToBottom();__fixture.frames()');
    const point=await client.evaluate('(()=>{const r=__fixture.term().element.getBoundingClientRect();return{x:r.left+50,y:r.top+80};})()');
    await client.call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:-400,modifiers:8});
    await client.evaluate('__fixture.frames()');
    await client.evaluate('__fixture.anchor=__fixture.top();__fixture.visible=false;__fixture.render();__fixture.frames()');
    await client.evaluate('__fixture.output("view-entry output\\r\\n");__fixture.visible=true;__fixture.render();__fixture.frames()');
    await check('quick Terminals entry '+cycle+' preserves a manual reading anchor','__fixture.top()===__fixture.anchor');
    await client.evaluate('__fixture.output("new output while deliberately reading\\r\\n");__fixture.frames()');
    await check('reading after explicit entry '+cycle+' remains anchored','__fixture.top()===__fixture.anchor');
    await client.evaluate('__fixture.term().scrollToBottom();__fixture.frames()');
    await check('explicit return to bottom '+cycle+' resumes following','__fixture.term().buffer.active.viewportY===__fixture.term().buffer.active.baseY');
  }
  await screenshot('explicit-terminal-entry');

  await client.evaluate('__fixture.followOnShow=false;__fixture.visible=false;__fixture.render();__fixture.resources.setState({snapshot:{settings:{releaseInactive:true,moveToDisk:true,hiddenTerminalAfterSec:0,backgroundScrollback:30},budgets:{}}});__fixture.frames()');
  await until('__fixture.term().options.scrollback===30','hidden terminal trims only after durable checkpoint');
  await client.evaluate('__fixture.term().scrollLines(-10);__fixture.anchor=__fixture.top();__fixture.archiveGate=new Promise(resolve=>__fixture.releaseArchive=resolve);__fixture.restoresBeforeShow=__fixture.archiveRestores.length;__fixture.visible=true;__fixture.render();__fixture.frames()');
  await until('__fixture.archiveRestores.length>__fixture.restoresBeforeShow','visible warm terminal automatically starts archive hydration');
  await check('automatic history has no manual load link','!document.body.innerText.includes("Load saved history")');
  await client.evaluate('__fixture.repliesBeforeWarm=__fixture.replies.length;__fixture.output(String.fromCharCode(27)+"[6n");__fixture.frames()');
  await check('live parser answers queries while automatic archive loading waits','__fixture.replies.length===__fixture.repliesBeforeWarm+1');
  await client.evaluate('__fixture.term().scrollLines(-2);__fixture.anchor=__fixture.top();__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.frames()');
  await until('!document.querySelector(".terminal-history-bar")&&__fixture.term().options.scrollback===1000','automatic warm history finishes');
  await check('automatic history restores older rows and latest reading intent','__fixture.buffer().includes("Anchor row 0")&&__fixture.top()===__fixture.anchor');
  await check('warm hydration runs once and stays within the scrollback bound','__fixture.archiveRestores.length===__fixture.restoresBeforeShow+1&&__fixture.term().buffer.active.length<=1000+__fixture.term().rows');
  await screenshot('automatic-warm-history');

  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.failArchiveOnce="prior-swarm-archive"');
  await client.evaluate('__fixture.oldSession=__fixture.session;__fixture.session={id:"prior-swarm-terminal",archiveId:"prior-swarm-archive",name:"Earlier swarm",cwd:"C:/earlier-project",type:"shell",isActive:false,autoAccept:false};__fixture.archives.set("prior-swarm-archive",{id:__fixture.session.id,cols:80,rows:24,records:[{kind:"start",seq:1,endCursor:1,cols:80,rows:24},{kind:"output",seq:2,endCursor:2,data:Array.from({length:1200},(_,i)=>"Earlier swarm row "+i+"\\r\\n").join("")}]});__fixture.archives.set("other-project-archive",{id:"unrelated",cols:80,rows:24,records:[{kind:"start",seq:1,endCursor:1,cols:80,rows:24},{kind:"output",seq:2,endCursor:2,data:"WRONG PROJECT HISTORY\\r\\n"}]});__fixture.store.setState({sessions:[__fixture.session],activeId:__fixture.session.id});__fixture.tickResources();__fixture.startsBeforeArchive=__fixture.starts.length;__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('__fixture.notifications.some(n=>n.diagnosticCode==="history-replay-failed")&&!document.querySelector(".terminal-history-bar")','safe archive read failure notification is visible');
  await check('archive failure reports a safe technical category without private exception text','(()=>{const report=__fixture.diagnosticReports.find(r=>r.code==="history-replay-failed"),notice=__fixture.notifications.find(n=>n.diagnosticCode==="history-replay-failed"),serialized=JSON.stringify([__fixture.diagnosticReports,__fixture.notifications]);return !!report&&report.details?.component==="history"&&report.details?.operation==="replay-history"&&notice?.title==="Could not display saved terminal history"&&notice.body.includes("has not been deleted")&&!serialized.includes("fixture archive read unavailable")&&!serialized.includes("fixture-private-path")&&!serialized.includes("SECRET_FIXTURE_HISTORY");})()');
  await client.evaluate('__fixture.tickResources();__fixture.frames()');
  await check('failed automatic history keeps its archive and backs off before retry','__fixture.archiveRestores.filter(id=>id==="prior-swarm-archive").length===1&&__fixture.starts.length===__fixture.startsBeforeArchive');
  await client.evaluate('__fixture.wallAdvance=60001;__fixture.tickResources();__fixture.frames()');
  await until('__fixture.buffer().includes("Earlier swarm row 1199")&&!document.querySelector(".terminal-history-bar")','earlier swarm archive automatically loads from its persisted descriptor');
  await check('automatic history retries on resource cadence after a transient archive failure','__fixture.archiveRestores.filter(id=>id==="prior-swarm-archive").length===2');
  await check('successful archive retry does not generate a success notification or resend its failure','__fixture.notifications.filter(n=>n.diagnosticCode==="history-replay-failed").length===1&&__fixture.diagnosticReports.filter(r=>r.code==="history-replay-failed").length===1');
  await check('earlier swarm history stays isolated and does not restart a closed CLI','__fixture.starts.length===__fixture.startsBeforeArchive&&!__fixture.buffer().includes("WRONG PROJECT HISTORY")');
  await check('older archive obeys configured memory bound and has no duplicates','__fixture.term().buffer.active.length<=1000+__fixture.term().rows&&__fixture.buffer().split("Earlier swarm row 1199").length===2');
  for(let cycle=0;cycle<6;cycle++){
    await client.evaluate('__fixture.term().scrollLines(-15);__fixture.anchor=__fixture.top();__fixture.mounted=false;__fixture.render();__fixture.frames()');
    await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
    await until('__fixture.buffer().includes("Earlier swarm row 1199")&&!document.querySelector(".terminal-history-bar")&&__fixture.historyReady()','earlier archive remount');
    await check('earlier archive remount '+cycle+' preserves reading position without duplicate output','__fixture.top()===__fixture.anchor&&__fixture.buffer().split("Earlier swarm row 1199").length===2&&__fixture.starts.length===__fixture.startsBeforeArchive');
  }
  await screenshot('earlier-swarm-history');


  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.session={id:"operator-typing",name:"Builder 5",type:"agent",pid:42,cliId:"codex",cwd:"C:/operator",createdAt:1000,isActive:true};__fixture.operatorAgent={label:"Builder 5",status:"idle",agentType:"codex"};__fixture.store.setState({sessions:[__fixture.session],activeId:__fixture.session.id});__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('!!__fixture.term()&&__fixture.starts.some(s=>s.id==="operator-typing")','operator terminal ready');
  await client.evaluate('__fixture.output("Agent input ready\\r\\n");__fixture.frames()');
  await client.evaluate('__fixture.term().focus();__fixture.rawBefore=__fixture.writes.length');
  await type('direct hello');
  await check('trusted terminal typing stays local until submission','document.querySelector("[aria-label=\\"Operator message\\"]")?.textContent.includes("direct hello")&&__fixture.writes.length===__fixture.rawBefore');
  await key('Enter');
  await until('__fixture.guiDeliveries?.length===1','identified Operator input');
  await check('Studio terminal sends an attributed identified request exactly once','__fixture.guiDeliveries[0][2]==="[Operator -> Builder 5]: direct hello"&&__fixture.guiDeliveries[0][3].length===36&&__fixture.writes.length===__fixture.rawBefore');
  await client.evaluate('__fixture.operatorAgent.status="running";__fixture.term().focus()');await type('while it works');await key('Enter');
  await until('__fixture.guiDeliveries.length===2','a busy agent still receives the line');
  await check('a working agent is sent the next line instead of being told it is busy','__fixture.guiDeliveries[1][2]==="[Operator -> Builder 5]: while it works"&&!document.querySelector(".terminal-operator-draft")?.textContent.includes("busy")');
  await screenshot('operator-busy-terminal');
  await client.evaluate('__fixture.operatorAgent.scheduling="parked";__fixture.slotAdmitted=false;window.spalestudio.terminalExecutionRequest=async()=>({ok:__fixture.slotAdmitted,queued:!__fixture.slotAdmitted,lease:"fixture-lease"});window.spalestudio.terminalExecutionCancel=async()=>({ok:true});__fixture.term().focus()');await type('wait for the step');await key('Enter');
  await until('document.querySelector(".terminal-operator-status")?.dataset.deliveryState==="queued"','parked input is visibly queued for execution');
  await check('a parked agent keeps the typed line until native execution admission','__fixture.guiDeliveries.length===2&&document.querySelector(".terminal-operator-status")?.textContent==="Queued until its slot is granted."&&document.querySelector(".terminal-operator-line")?.textContent.includes("wait for the step")');
  await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
  await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
  await until('!!__fixture.term()&&!document.querySelector(".terminal-history-bar")','held input remount');
  await client.evaluate('for(const cb of __fixture.resourceUpdates)cb()');
  await until('document.querySelector(".terminal-operator-status")?.dataset.deliveryState==="held"','unmounted admission request is cancelled');
  await check('terminal remount retains held input without sending it','document.querySelector(".terminal-operator-draft")?.textContent.includes("wait for the step")&&__fixture.guiDeliveries.length===2');
  await until('__fixture.historyReady()','held input remount finished restoring');
  await client.evaluate('__fixture.slotAdmitted=true;__fixture.operatorAgent.scheduling=undefined;__fixture.operatorAgent.status="idle";__fixture.term().focus()');await key('Enter');await until('__fixture.guiDeliveries.length===3','held input explicit retry');
  await client.evaluate('__fixture.term().focus();__fixture.loseGuiAck=true');await type('retry one request');await key('Enter');
  await until('document.querySelector(".terminal-operator-draft")?.textContent.includes("acknowledgement lost")','lost acknowledgement visible');
  await key('Enter');await until('document.querySelector(".terminal-operator-status")?.textContent==="Delivered to terminal."&&!!document.querySelector(".terminal-operator-placeholder")','acknowledged retry');
  await check('lost acknowledgement retry reuses identity without double delivery','__fixture.guiDeliveries.length===4&&__fixture.guiWrites[3][3]===__fixture.guiWrites[4][3]');
  await client.evaluate('__fixture.automationBefore=__fixture.writes.length;__fixture.term().paste("script-paste");window.spalestudio.terminalWrite(__fixture.session.id,"automation-input");__fixture.frames()');
  await check('programmatic xterm and native input never gain Operator attribution','__fixture.guiDeliveries.length===4&&__fixture.writes.slice(__fixture.automationBefore).length===2&&__fixture.writes.slice(__fixture.automationBefore).every(w=>!w.data.includes("Operator"))');
  await client.evaluate('__fixture.permission=true;__fixture.term().focus();__fixture.permissionBefore=__fixture.writes.length');await type('y');await key('Enter');
  await check('permission answers remain raw interactive input','__fixture.guiDeliveries.length===4&&__fixture.writes.slice(__fixture.permissionBefore).map(w=>w.data).join("")==="y\\r"');
  await client.evaluate('__fixture.permission=false;__fixture.clipboard="pasted line 1\\nline 2";__fixture.term().focus()');await key('v','KeyV',2);
  await until('document.querySelector(".terminal-operator-draft")?.textContent.includes("pasted line 1")','trusted paste');
  await check('trusted multiline paste is held in the same terminal input','__fixture.guiDeliveries.length===4&&document.querySelector(".terminal-operator-draft")?.textContent.includes("line 2")');
  await key('Enter');await until('__fixture.guiDeliveries.length===5','pasted submission');
  await check('multiline paste uses one attributed request','__fixture.guiDeliveries[4][2]==="[Operator -> Builder 5]: pasted line 1\\nline 2"');
  await client.evaluate('__fixture.clipboard="menu paste"');
  await click('document.querySelector(".terminal-xterm-host")','right');
  await until('!!document.querySelector(".zenith-ctx-menu.visible")','terminal paste menu');
  await click('[...document.querySelectorAll(".zenith-ctx-item")].find(e=>e.querySelector(".zenith-ctx-item-label")?.textContent==="Paste")');
  await until('document.querySelector(".terminal-operator-draft")?.textContent.includes("menu paste")','menu paste enters terminal draft');
  await client.evaluate('__fixture.term().focus()');await key('Enter');await until('__fixture.guiDeliveries.length===6','menu paste submission');
  await check('Studio context menu paste uses the same identified input','__fixture.guiDeliveries[5][2]==="[Operator -> Builder 5]: menu paste"');
  await client.evaluate('__fixture.clipboardImage="C:/Users/alex/AppData/Local/Temp/spalestudio-paste-42.png";__fixture.clipboard="";__fixture.imageWritesBefore=__fixture.writes.length;__fixture.term().focus()');
  await key('v','KeyV',2);
  await until('document.querySelector(".terminal-operator-draft")?.textContent.includes("[Image #1]")','pasted image is drafted');
  await check('a pasted image is held as a label and never typed at the shell','__fixture.guiDeliveries.length===6&&!document.querySelector(".terminal-operator-draft").textContent.includes("spalestudio-paste-42")&&__fixture.writes.length===__fixture.imageWritesBefore');
  await client.evaluate('__fixture.term().focus()');await key('Enter');await until('__fixture.guiDeliveries.length===7','image submission');
  await check('Enter sends the pasted image as one attributed message','__fixture.guiDeliveries[6][2]==="[Operator -> Builder 5]: C:/Users/alex/AppData/Local/Temp/spalestudio-paste-42.png"&&document.querySelector(".terminal-operator-status")?.textContent==="Delivered to terminal."&&!!document.querySelector(".terminal-operator-placeholder")');
  await client.evaluate('__fixture.clipboardImage=null');
  await screenshot('operator-image-paste');
  await client.evaluate('__fixture.clipboardFiles=["C:/shots/one.png","C:/my shots/two three.jpg"];__fixture.imageWritesBefore=__fixture.writes.length;__fixture.term().focus()');
  await key('v','KeyV',2);
  await until('document.querySelector(".terminal-operator-draft")?.textContent.includes("[Image #2]")','both pasted images are drafted');
  await check('every image on the clipboard is pasted, and each reads as its own label','document.querySelector(".terminal-operator-draft")?.textContent.includes("[Image #1]")&&!document.querySelector(".terminal-operator-draft")?.textContent.includes("one.png")&&__fixture.writes.length===__fixture.imageWritesBefore');
  await client.evaluate('__fixture.term().focus()');await key('Enter');await until('__fixture.guiDeliveries.length===8','two-image submission');
  await check('both paths are sent, quoted where the shell needs it','__fixture.guiDeliveries[7][2]===\'[Operator -> Builder 5]: C:/shots/one.png "C:/my shots/two three.jpg"\'');
  await client.evaluate('__fixture.clipboardFiles=[]');
  await client.evaluate('__fixture.operatorAgent=undefined;__fixture.clipboard=""');

  if(swarmHistory){
    assert.equal((await nativeHistory({op:'seed',id:'prior-swarm-archive',sessionId:'t1',provider:'codex',cwd:'C:/earlier-project',createdAt:100})).ok,true);
    assert.equal((await nativeHistory({op:'seed',id:'other-project-archive',sessionId:'t1',provider:'codex',cwd:'C:/other',createdAt:900})).ok,true);
    await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
    await client.evaluate('(async()=>{const f=__fixture;f.SwarmView=(await import("/components/swarm/SwarmView.tsx")).SwarmView;f.lookupRequests=[];f.archiveRestores=[];f.archiveGate=new Promise(resolve=>f.releaseArchive=resolve);f.startsBeforeBridge=f.starts.length;f.session={id:"swarm-archive:"+JSON.stringify(["earlier-swarm",80,"closed-agent","prior-swarm-archive"])};f.store.setState({sessions:[{id:"t1",name:"Unrelated live session",cwd:"C:/other",type:"agent",cliId:"codex",isActive:true,createdAt:900}],activeId:null});f.swarm={workspaceId:"earlier-swarm",name:"Earlier swarm",rootPath:"C:/earlier-project",status:"idle",createdAt:80,goal:"Read earlier output",goals:[],tasks:[],messages:[],supportingKnowledge:[],selectedSkills:[],agents:[{id:"closed-agent",workspaceId:"earlier-swarm",label:"Scout",role:"scout",agentType:"codex",status:"done",lastSessionId:"t1",nativeSessionId:"legacy-provider-conversation",cwd:"C:/earlier-project",startedAt:90,createdAt:90,lastActivityAt:150,finishedAt:200}]};f.mode="swarm";f.mountKey++;f.mounted=true;f.render();await f.frames();})()');
    await until('!!document.getElementById("fixture-open-terminals")','real SwarmView mount');
    await until('__fixture.archiveRestores.includes("prior-swarm-archive")&&!!document.querySelector("[data-swarm-history-loading]")','saved Swarm preloads history before Terminals is selected');
    await check('saved Swarm opens with measured read-only parsers and a real loading state','__fixture.lookupRequests.length===1&&document.querySelector(".ssv-terminals.is-parked")!==null&&document.querySelector(".terminal-panel").getBoundingClientRect().width>100&&__fixture.starts.length===__fixture.startsBeforeBridge');
    await client.evaluate('__fixture.holdFinalEmptyOnce=true;__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.frames()');
    await until('__fixture.finalParserWaiting===true','saved Swarm final parser barrier');
    await check('saved Swarm stays loading while parser completion is held','!!document.querySelector("[data-swarm-history-loading]")&&document.querySelector("[data-swarm-history-agent]").textContent.includes("Restoring terminal history")');
    await client.evaluate('__fixture.releaseFinalParser();__fixture.frames()');
    await until('__fixture.buffer().includes("Earlier swarm row 1199")&&!document.querySelector(".terminal-history-bar")&&!document.querySelector("[data-swarm-history-loading]")','real SwarmView preloads a closed agent through production native SQL');
    await click('document.getElementById("fixture-open-terminals")');
    await check('closed swarm bridge restores the exact archive despite a reused live t1','document.querySelector(".terminal-panel").dataset.sessionId===__fixture.session.id&&__fixture.starts.length===__fixture.startsBeforeBridge&&!__fixture.buffer().includes("WRONG PROJECT HISTORY")');
    await check('swarm terminals have one terminal input and no per-tile composer','!document.querySelector(".ssv-tile-foot")&&document.querySelectorAll("textarea").length===1');
    await check('closed swarm bridge sends a constrained exact-session lookup','__fixture.lookupRequests.length===1&&__fixture.lookupRequests[0].op==="forSession"&&__fixture.lookupRequests[0].sessionId==="t1"&&__fixture.lookupRequests[0].createdAfter===90&&__fixture.lookupRequests[0].createdBefore===200');
    await check('native-certified legacy launch restores an unbound archive without inventing a native ID','__fixture.lookupRequests[0].nativeSessionId==="legacy-provider-conversation"&&__fixture.lookupResults.at(-1).matchKind==="launch-metadata"&&!__fixture.lookupResults.at(-1).entry.nativeSessionId&&__fixture.term().options.disableStdin===true');
    await client.evaluate('__fixture.swarm={...__fixture.swarm,agents:__fixture.swarm.agents.map(a=>({...a,activityText:"Unrelated display update"}))};__fixture.render();__fixture.frames()');
    await check('unrelated swarm rerenders do not rescan archive metadata','__fixture.lookupRequests.length===1');
    await client.evaluate('__fixture.writesBeforeReadOnly=__fixture.writes.length;__fixture.term().paste("must stay read only");__fixture.frames()');
    await check('saved swarm panels cannot send terminal input','__fixture.term().options.disableStdin===true&&__fixture.writes.length===__fixture.writesBeforeReadOnly');
    await screenshot('closed-swarm-native-bridge');
    await click('document.getElementById("fixture-open-terminals")');await client.evaluate('__fixture.frames()');
    await click('document.getElementById("fixture-open-terminals")');
    await until('__fixture.buffer().includes("Earlier swarm row 1199")&&!document.querySelector(".terminal-history-bar")','closed swarm view reentry');
    await check('closed swarm reentry reuses metadata without starting the CLI','__fixture.lookupRequests.length===1&&__fixture.starts.length===__fixture.startsBeforeBridge');
    const oldNativePid=nativeProcess.pid;await stopNativeHistory();startNativeHistory();assert.notEqual(nativeProcess.pid,oldNativePid);
    await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
    await client.evaluate('__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
    await click('document.getElementById("fixture-open-terminals")');
    await until('__fixture.buffer().includes("Earlier swarm row 1199")&&!document.querySelector(".terminal-history-bar")','catalogue restart and SwarmView remount');
    await check('native catalogue restart preserves closed-swarm archive identity','__fixture.lookupRequests.length===2&&__fixture.starts.length===__fixture.startsBeforeBridge');
    await client.evaluate('__fixture.lookupGate=new Promise(resolve=>__fixture.releaseLookup=resolve);__fixture.swarm={...__fixture.swarm,workspaceId:"delayed-old-swarm"};__fixture.render();__fixture.frames()');
    await until('__fixture.lookupWaiting===true','old archive lookup is held');
    await client.evaluate('__fixture.swarm={...__fixture.swarm,workspaceId:"later-swarm",createdAt:800,rootPath:"C:/other",agents:[{...__fixture.swarm.agents[0],id:"later-agent",workspaceId:"later-swarm",cwd:"C:/other",startedAt:850,createdAt:850,lastActivityAt:980,finishedAt:1000}]};__fixture.session={id:"swarm-archive:"+JSON.stringify(["later-swarm",800,"later-agent","other-project-archive"])};__fixture.render();__fixture.frames()');
    await until('__fixture.buffer().includes("WRONG PROJECT HISTORY")&&!document.querySelector(".terminal-history-bar")','later project archive');
    await client.evaluate('__fixture.releaseLookup();__fixture.frames()');
    await check('a late prior-workspace lookup cannot replace the current archive','document.querySelector(".terminal-panel").dataset.sessionId===__fixture.session.id&&!__fixture.buffer().includes("Earlier swarm row")');
    await client.evaluate('__fixture.swarm={...__fixture.swarm,agents:__fixture.swarm.agents.map(a=>({...a,lastSessionId:"t404"}))};__fixture.render();__fixture.frames()');
    await until('document.body.innerText.includes("No saved terminal history is available")','missing saved archive');
    await check('missing archives stay visible without an automatic or standby start','!document.querySelector(".terminal-panel")&&!document.body.innerText.includes("Start now")&&__fixture.starts.length===__fixture.startsBeforeBridge');
    await nativeHistory({op:'seed',id:'ambiguous-archive',sessionId:'t1',provider:'codex',cwd:'C:/other',createdAt:950});
    await client.evaluate('__fixture.swarm={...__fixture.swarm,agents:__fixture.swarm.agents.map(a=>({...a,lastSessionId:"t1"}))};__fixture.render();__fixture.frames()');
    await until('document.body.innerText.includes("matches multiple archives")','ambiguous saved identity');
    await check('ambiguous runtime IDs never silently attach another archive','!document.querySelector(".terminal-panel")&&__fixture.starts.length===__fixture.startsBeforeBridge');
    await client.evaluate('__fixture.omitLaunchMatch=true;__fixture.swarm={...__fixture.swarm,workspaceId:"legacy-certification",createdAt:80,rootPath:"C:/earlier-project",agents:[{id:"legacy-agent",workspaceId:"legacy-certification",label:"Scout",role:"scout",agentType:"codex",status:"done",lastSessionId:"t1",nativeSessionId:"legacy-provider-conversation",cwd:"C:/earlier-project",startedAt:90,createdAt:90,lastActivityAt:150,finishedAt:200}]};__fixture.session={id:"swarm-archive:"+JSON.stringify(["legacy-certification",80,"legacy-agent","prior-swarm-archive"])};__fixture.render();__fixture.frames()');
    await until('document.body.innerText.includes("Saved terminal history did not match this agent")','legacy native mismatch without certification');
    await check('missing native certification is rejected without starting a CLI','!document.querySelector(".terminal-panel")&&__fixture.starts.length===__fixture.startsBeforeBridge');
    await client.evaluate('__fixture.omitLaunchMatch=false;__fixture.conflictingLaunchNative=true');
    await click('[...document.querySelectorAll("[data-swarm-history-loading] button")].find(b=>b.textContent==="Retry saved history")');
    await until('__fixture.lookupResults.at(-1)?.entry?.nativeSessionId==="another-conversation"&&document.body.innerText.includes("Saved terminal history did not match this agent")','conflicting native ID despite certification');
    await check('legacy certification cannot override a conflicting native conversation','!document.querySelector(".terminal-panel")&&__fixture.starts.length===__fixture.startsBeforeBridge');
    await client.evaluate('__fixture.conflictingLaunchNative=false;__fixture.legacyWrites=__fixture.writes.length');
    await click('[...document.querySelectorAll("[data-swarm-history-loading] button")].find(b=>b.textContent==="Retry saved history")');
    await until('__fixture.buffer().includes("Earlier swarm row 1199")&&!document.querySelector("[data-swarm-history-loading]")','certified legacy history retry');
    await check('certified legacy history retry completes read-only without launches or PTY input','__fixture.term().options.disableStdin===true&&__fixture.starts.length===__fixture.startsBeforeBridge&&__fixture.writes.length===__fixture.legacyWrites');
    const unchangedLegacy=await nativeHistory({op:'get',id:'prior-swarm-archive'});
    assert.equal(unchangedLegacy.ok,true);assert.ok(!unchangedLegacy.entry.nativeSessionId,'read-only legacy resolution must leave native ID unbound');
    assert.equal((await nativeHistory({op:'seed',id:'named-archive',sessionId:'t7',provider:'codex',cwd:'C:/earlier-project',createdAt:1200})).ok,true);
    await client.evaluate('__fixture.archives.set("named-archive",{id:"named-terminal",cols:80,rows:24,records:[{kind:"start",seq:1,endCursor:1,cols:80,rows:24},{kind:"output",seq:2,endCursor:2,data:"Recorded archive row 7\\r\\n"}]});__fixture.lookupRequests=[];__fixture.swarm={...__fixture.swarm,workspaceId:"by-name-swarm",createdAt:1100,rootPath:"C:/earlier-project",completedAt:undefined,agents:[{id:"named-agent",workspaceId:"by-name-swarm",label:"Scout",role:"scout",agentType:"codex",status:"done",lastSessionId:"t404",archiveId:"named-archive",cwd:"C:/earlier-project",startedAt:1150,createdAt:1150,lastActivityAt:1150}]};__fixture.session={id:"swarm-archive:"+JSON.stringify(["by-name-swarm",1100,"named-agent","named-archive"])};__fixture.render();__fixture.frames()');
    await until('__fixture.buffer().includes("Recorded archive row 7")&&!document.querySelector(".terminal-history-bar")','recorded archive attaches by name');
    await check('a recorded archive id reopens the transcript a launch-window search would miss','__fixture.lookupRequests.length===1&&__fixture.lookupRequests[0].op==="get"&&__fixture.lookupRequests[0].id==="named-archive"&&__fixture.starts.length===__fixture.startsBeforeBridge');
    await screenshot('recorded-archive-by-name');
    for(const [id,cwd] of [['saved-a-last','C:/saved-a'],['saved-b-last','C:/saved-b']]) assert.equal((await nativeHistory({op:'seed',id,sessionId:'t7',provider:'codex',cwd,createdAt:4000})).ok,true);
    await client.evaluate(`(()=>{const f=__fixture;
      for(const [id,text] of [['saved-a-first','SWARM A ORIGINAL CONTEXT'],['saved-a-last','SWARM A LATEST CONTEXT'],['saved-b-first','SWARM B ORIGINAL CONTEXT'],['saved-b-last','SWARM B LATEST CONTEXT']])f.archives.set(id,{id:'closed-'+id,cols:80,rows:24,records:[{kind:'start',seq:1,endCursor:1,cols:80,rows:24},{kind:'output',seq:2,endCursor:2,data:text+'\\r\\n'}]});
      f.continuations={'saved-a-key':{historyKey:'saved-a-key',latestArchiveId:'saved-a-last',archiveIds:['saved-a-first','saved-a-last']},'saved-b-key':{historyKey:'saved-b-key',latestArchiveId:'saved-b-last',archiveIds:['saved-b-first','saved-b-last']}};
      f.continuationRequests=[];f.lookupRequests=[];f.startsBeforeMulti=f.starts.length;
      f.store.setState({sessions:[{id:'t7',name:'Other live owner',workspaceId:'saved-b',historyKey:'saved-b-key',archiveId:'saved-b-last',cwd:'C:/saved-b',type:'agent',cliId:'codex',isActive:true,createdAt:4000}],activeId:null});
      f.savedA={...f.swarm,workspaceId:'saved-a',createdAt:3000,rootPath:'C:/saved-a',agents:[{id:'same-agent-slot',workspaceId:'saved-a',label:'A agent',role:'scout',agentType:'codex',status:'done',sessionId:'t7',historyKey:'saved-a-key',archiveId:'saved-a-first',cwd:'C:/saved-a',startedAt:3100,createdAt:3100,lastActivityAt:4500}]};
      f.swarm=f.savedA;f.session={id:'swarm-archive:'+JSON.stringify(['saved-a',3000,'same-agent-slot','saved-a-last'])};f.render();})()`);
    await until('__fixture.buffer().includes("SWARM A ORIGINAL CONTEXT")&&__fixture.buffer().includes("SWARM A LATEST CONTEXT")&&!document.querySelector(".terminal-history-bar")','saved swarm replays full native lineage');
    await check('saved swarm renders every generation in order without restarting another owner','__fixture.buffer().indexOf("SWARM A ORIGINAL CONTEXT")<__fixture.buffer().indexOf("SWARM A LATEST CONTEXT")&&!__fixture.buffer().includes("SWARM B")&&__fixture.starts.length===__fixture.startsBeforeMulti&&document.querySelector(".terminal-panel").dataset.sessionId===__fixture.session.id');
    await check('saved swarm uses persistent head instead of stale saved archive','__fixture.lookupRequests.length===1&&__fixture.lookupRequests[0].id==="saved-a-last"&&__fixture.continuationRequests[0].historyKey==="saved-a-key"&&__fixture.continuationRequests[0].archiveId==="saved-a-first"');
    await client.evaluate(`(()=>{const f=__fixture;f.swarm={...f.savedA,workspaceId:'saved-b',rootPath:'C:/saved-b',agents:[{...f.savedA.agents[0],workspaceId:'saved-b',label:'B agent',sessionId:undefined,lastSessionId:undefined,historyKey:'saved-b-key',archiveId:'saved-b-first',cwd:'C:/saved-b'}]};f.session={id:'swarm-archive:'+JSON.stringify(['saved-b',3000,'same-agent-slot','saved-b-last'])};f.render();})()`);
    await until('__fixture.buffer().includes("SWARM B ORIGINAL CONTEXT")&&__fixture.buffer().includes("SWARM B LATEST CONTEXT")&&!document.querySelector(".terminal-history-bar")','second saved swarm without runtime IDs');
    await check('multiple saved swarms isolate same agent slot and render archives with no runtime ID','!__fixture.buffer().includes("SWARM A")&&__fixture.starts.length===__fixture.startsBeforeMulti&&__fixture.term().options.disableStdin===true');
    await client.evaluate(`(()=>{const f=__fixture;f.outputFor('t7','SWARM A LIVE CONTINUATION\\r\\n');const live={id:'t7',name:'A agent',workspaceId:'saved-a',historyKey:'saved-a-key',historyArchiveIds:['saved-a-first','saved-a-last'],archiveId:'t7-archive',cwd:'C:/saved-a',type:'agent',cliId:'codex',isActive:true,createdAt:5000};f.swarm={...f.savedA,agents:[{...f.savedA.agents[0],status:'working'}]};f.session=live;f.store.setState({sessions:[live],activeId:null});f.render();})()`);
    await until('__fixture.buffer().includes("SWARM A LIVE CONTINUATION")&&__fixture.buffer().includes("SWARM A ORIGINAL CONTEXT")&&!document.querySelector(".terminal-history-bar")','exact live swarm owner with ancestors before mount');
    await check('reopened live swarm terminal keeps prior generations before live output','document.querySelector(".terminal-panel").dataset.sessionId==="t7"&&__fixture.term().options.disableStdin===false&&__fixture.buffer().indexOf("SWARM A ORIGINAL CONTEXT")<__fixture.buffer().indexOf("SWARM A LIVE CONTINUATION")&&!__fixture.buffer().includes("SWARM B")');
    await client.evaluate(`(()=>{const f=__fixture;f.swarm=f.savedA;f.session={id:'swarm-archive:'+JSON.stringify(['saved-a',3000,'same-agent-slot','saved-a-last'])};f.store.setState({sessions:[],activeId:null});f.render();})()`);
    await until('__fixture.buffer().includes("SWARM A LATEST CONTEXT")&&!document.querySelector(".terminal-history-bar")','saved descriptor returns after live owner closes');
    await screenshot('saved-swarm-generations');
    await client.evaluate('__fixture.mounted=false;__fixture.render();__fixture.frames()');
    await client.evaluate('__fixture.failArchiveOnce="saved-a-last";__fixture.startsBeforeFailedHistory=__fixture.starts.length;__fixture.mountKey++;__fixture.mounted=true;__fixture.render();__fixture.frames()');
    await until('document.querySelector("[data-swarm-history-agent]")?.classList.contains("is-failed")','corrupt saved history remains a failed row');
    await check('archive replay failure never becomes a ready history after the live parser unblocks','!!document.querySelector("[data-swarm-history-loading]")&&document.querySelector("[data-swarm-history-agent]").textContent.includes("could not open")&&__fixture.starts.length===__fixture.startsBeforeFailedHistory');
    await click('[...document.querySelectorAll("[data-swarm-history-loading] button")].find(b=>b.textContent==="Retry saved history")');
    await until('__fixture.buffer().includes("SWARM A LATEST CONTEXT")&&!document.querySelector("[data-swarm-history-loading]")','saved history retry succeeds through its real parser');
    await check('retrying saved history keeps native processes untouched','__fixture.starts.length===__fixture.startsBeforeFailedHistory&&__fixture.term().options.disableStdin===true');
    await client.evaluate(`(()=>{const f=__fixture;f.archiveGateFor='saved-b-last';f.archiveGate=new Promise(resolve=>f.releaseArchive=resolve);f.searchPageSize=1;f.readsBeforeTwo=f.archiveReads;f.startsBeforeTwo=f.starts.length;f.writesBeforeTwo=f.writes.length;f.swarm={...f.savedA,workspaceId:'two-histories',agents:[{...f.savedA.agents[0],id:'agent-a',workspaceId:'two-histories',label:'Agent A'},{...f.savedA.agents[0],id:'agent-b',workspaceId:'two-histories',label:'Agent B',sessionId:undefined,historyKey:'saved-b-key',archiveId:'saved-b-first'}]};f.session={id:'swarm-archive:'+JSON.stringify(['two-histories',3000,'agent-a','saved-a-last'])};f.mountKey++;f.render();})()`);
    await until('document.querySelector("[data-swarm-history-agent=agent-a]")?.classList.contains("is-done")&&document.querySelector("[data-swarm-history-agent=agent-b]")?.classList.contains("is-running")','each saved agent waits for its own parser');
    await check('two-agent opening shows individual history progress with both parsers measured and inert','document.querySelectorAll(".terminal-panel").length===2&&[...document.querySelectorAll(".terminal-panel")].every(p=>p.getBoundingClientRect().width>100&&p.closest("[inert]"))&&document.querySelector("[data-swarm-history-loading]").textContent.includes("1 of 2 local histories ready")');
    await client.evaluate('__fixture.releaseArchive();__fixture.archiveGate=null;__fixture.archiveGateFor=null;__fixture.frames()');
    await until('!document.querySelector("[data-swarm-history-loading]")','both agent histories are ready');
    await check('paged saved histories complete independently without creating sessions or sending input','__fixture.archiveReads>__fixture.readsBeforeTwo+4&&__fixture.starts.length===__fixture.startsBeforeTwo&&__fixture.writes.length===__fixture.writesBeforeTwo&&__fixture.buffer().includes("SWARM A ORIGINAL CONTEXT")&&!__fixture.buffer().includes("SWARM B ORIGINAL CONTEXT")');
    await check('every archived agent fully restores on Board without opening or focusing any terminal',`(()=>{
      const f=__fixture,parked=document.querySelector('.ssv-terminals.is-parked');
      return !!parked&&!parked.contains(document.activeElement)&&document.querySelectorAll('.terminal-panel').length===2&&['a','b'].every(letter=>{
        const id='swarm-archive:'+JSON.stringify(['two-histories',3000,'agent-'+letter,'saved-'+letter+'-last']),term=f.instances.get(id);
        if(!term||term.options.disableStdin!==true)return false;
        const b=term.buffer.active,text=Array.from({length:b.length},(_,i)=>b.getLine(i).translateToString(true)).join('\\n'),name=letter.toUpperCase();
        return text.includes('SWARM '+name+' ORIGINAL CONTEXT')&&text.includes('SWARM '+name+' LATEST CONTEXT')&&!text.includes('SWARM '+(letter==='a'?'B':'A')+' ORIGINAL CONTEXT');
      })&&f.starts.length===f.startsBeforeTwo&&f.writes.length===f.writesBeforeTwo;
    })()`);
    await screenshot('saved-swarm-history-ready');



  }

  const esbuild=require('esbuild');
  const source=fs.readFileSync(path.join(repo,'src/renderer/components/terminal/TerminalPanel.tsx'),'utf8');
  const production=await esbuild.transform(source,{loader:'tsx',define:{'import.meta.env.DEV':'false'},minify:true,treeShaking:true});
  assert(['terminalDebug','Terminal diagnostics (dev)','Refresh diagnostics','Close diagnostics'].every(text=>!production.code.includes(text)),'Production compilation removes debug command and controls');
  results.checks.push('production compilation removes terminal debug IPC and controls');console.log('PASS production compilation removes terminal debug IPC and controls');

  await client.evaluate('__fixture.root.unmount();__fixture.frames()');
  if(swarmHistory) await check('closed swarm unmount releases ephemeral archive routing and metadata','(async()=>{const io=await import("/lib/terminal-io.ts"),h=await import("/lib/terminal-history.ts");return !io.terminalIOResources().some(s=>s.id.startsWith("swarm-archive:"))&&!h.retainedTerminalArchive(__fixture.session.id);})()');
  await check('final unmount leaves no terminal instance or per-panel exit subscription','__fixture.instances.size===0&&__fixture.exits.size===0');
  assert.deepEqual(results.errors,[],'No browser runtime exceptions');
  assert.deepEqual(await client.evaluate('__fixture.toasts'),[],'No suppressed lifecycle errors');
  assert.deepEqual(results.failures,[],'All independent browser assertions passed');
  results.pass=true;
}
main().catch(async error=>{
  results.pass=false;results.error=error.stack;console.error(error);process.exitCode=1;
  if(client){try{if(!process.env.SPALE_ALIGNMENT_SOURCE) results.failureState=await client.evaluate('({active:document.activeElement?.outerHTML,html:document.body.innerHTML.slice(0,2500),buffer:window.__fixture?.buffer?.(),writes:window.__fixture?.writes,replies:window.__fixture?.replies,repliesBeforeReplay:window.__fixture?.repliesBeforeReplay,freezeQuery:window.__fixture?.injectFreezeQuery,flushCounts:window.__fixture?[...__fixture.flushCounts]:[],toasts:window.__fixture?.toasts})');await screenshot('failure');}catch{}}
}).finally(async()=>{
  if(client){try{await client.call('Browser.close');}catch{}client.close();}
  if(browser)browser.kill();if(server)await server.close();await stopNativeHistory();
  fs.writeFileSync(path.join(artifact,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(results));
});
