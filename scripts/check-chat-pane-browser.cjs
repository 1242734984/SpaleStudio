const preferencesMode = process.argv.includes('--preferences');
const newHeaderMode = process.argv.includes('--new-header') || preferencesMode;
const independentMode = process.argv.includes('--independent');
const fixtureHtml = String.raw `<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><title>SpaleChat regression</title><style>html,body,#root{height:100%;margin:0}#root{display:flex;height:100%;background:var(--bg-app,#0a0a0a)}#side{width:240px;flex:none;height:100%;display:flex;flex-direction:column}#chats{display:contents}#pane{flex:1;min-width:0;height:100%;padding:12px;box-sizing:border-box}</style></head><body><main id="root"><aside id="side" class="sidebar" aria-label="Workspaces"><nav class="sb-nav"></nav><div class="sb-list" role="list"><div class="sb-row"><span class="sb-row-label">Workspace one</span></div></div><div id="chats"></div></aside><div id="pane"></div></main><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const f=window.__fixture={timeline:[],independent:location.search.includes('independent=1'),newHeader:location.search.includes('new-header=1'),pickerResult:'D:/fixture/other-folder',calls:[],listeners:new Set(),threads:{},items:{},revisions:{},opened:[],confirm:true,confirmCalls:0,seq:100,turns:0,failSend:false};
const effortsAll=[{id:'low',label:'Low'},{id:'medium',label:'Medium'},{id:'high',label:'High',isDefault:true},{id:'xhigh',label:'Extra High'},{id:'max',label:'Max'}];
f.providers=[
 {provider:'claude',label:'Claude',installed:true,modelsSource:'help',models:[{id:'fable',label:'Claude Fable 5.1',detail:'Fast, capable work',isDefault:true,efforts:effortsAll},{id:'opus',label:'Claude Opus 5',detail:'Deepest work',efforts:effortsAll},{id:'haiku',label:'Claude Haiku 4.5',detail:'Fastest replies',efforts:[]}],modes:['ask','acceptEdits','fullAccess','readOnly'],supportsPlan:true,supportsResume:true,checkedAt:1},
 {provider:'codex',label:'Codex',installed:true,modelsSource:'catalogue',models:[{id:'gpt-6-astra',label:'GPT-6-Astra',isDefault:true,efforts:effortsAll}],modes:['ask','acceptEdits','fullAccess','readOnly'],supportsPlan:false,supportsResume:true,checkedAt:1},
 {provider:'kimi',label:'Kimi',installed:true,modelsSource:'catalogue',models:[{id:'kimi-code/k3',label:'K3',isDefault:true,efforts:[]}],modes:['fullAccess'],supportsPlan:false,supportsResume:true,checkedAt:1,reason:'Prompt mode is always fully autonomous'},
 {provider:'gemini',label:'Gemini',installed:false,modelsSource:'none',models:[],modes:[],supportsPlan:false,supportsResume:false,checkedAt:1,reason:'Not installed'},
];
const now=Date.now();
const mk=(id,over)=>({id,provider:'claude',cwd:'D:/fixture/project',model:null,effort:null,mode:'ask',plan:false,title:'Chat '+id,status:'idle',nativeSessionId:null,createdAt:now-7200000,updatedAt:now-7200000,hasContent:true,lastError:null,usage:{inputTokens:0,outputTokens:0,costUsd:null},activeTurnId:null,pendingApprovals:0,...over});
f.threads.saved1=mk('saved1',{title:'Rename the helpers',status:'running',activeTurnId:'turn-s1',updatedAt:now-60000});
f.threads.saved2=mk('saved2',{title:'Add the login page',provider:'codex',status:'waiting',pendingApprovals:1,updatedAt:now-120000});
f.threads.saved3=mk('saved3',{title:'Why does the build fail',status:'error',lastError:'The CLI exited with code 1',updatedAt:now-3*3600000});
f.items.saved1=[{id:'s1u',kind:'user',text:'Rename the helpers',streaming:false,createdAt:now-60000,seq:1,turnId:'turn-s1'}];
f.items.saved2=[{id:'s2u',kind:'user',text:'Add the login page',streaming:false,createdAt:now-120000,seq:1,turnId:'turn-s2'}];
f.items.saved3=[{id:'s3u',kind:'user',text:'Why does the build fail',streaming:false,createdAt:now-3*3600000,seq:1,turnId:'turn-s3'},{id:'s3e',kind:'error',text:'The CLI exited with code 1',streaming:false,createdAt:now-3*3600000,seq:2,turnId:'turn-s3'}];
if(f.newHeader){f.threads={};f.items={};}
for(const id in f.threads)f.revisions[id]=0;
f.emit=e=>{for(const cb of [...f.listeners])cb(e);};
f.summary=id=>({...f.threads[id]});
f.push=(threadId,item)=>{item={streaming:false,createdAt:Date.now(),...item,seq:item.seq??++f.seq};const list=f.items[threadId]||(f.items[threadId]=[]);const i=list.findIndex(x=>x.id===item.id);if(i>=0)list[i]=item;else list.push(item);return item;};
window.spalestudio={
 fsListNames:async()=>['package.json','README.md'],
 chatThreads:async(op,input)=>{f.calls.push({op,input});if(op==='configure')f.timeline.push('configure-request');await delay(10);
  switch(op){
   case 'providers':return {ok:true,providers:structuredClone(f.providers)};
   case 'list':return {ok:true,threads:Object.values(f.threads).sort((a,b)=>b.updatedAt-a.updatedAt),more:false,nextBefore:null};
   case 'get':{const t=f.threads[input.id];if(!t)return {ok:false,error:'Unknown chat'};return {ok:true,thread:{...t,items:(f.items[input.id]||[]).slice(),moreItems:false,draft:f.savedDraft?.[input.id]??'',draftRevision:f.revisions[input.id]??0}};}
   case 'create':{if(f.deferCreate)await new Promise(resolve=>(f.createReleases??=[]).push(resolve));const id='new'+(++f.turns);const t=mk(id,{provider:input.provider,cwd:input.cwd,model:input.model,effort:input.effort,mode:input.mode,plan:input.plan,title:input.title||'New chat',hasContent:false,createdAt:Date.now(),updatedAt:Date.now()});f.threads[id]=t;f.items[id]=[];f.revisions[id]=0;setTimeout(()=>f.emit({type:'thread',thread:f.summary(id)}),0);return {ok:true,thread:{...t,items:[],moreItems:false,draft:'',draftRevision:0}};}
   case 'draft':{if(input.draftRevision!==f.revisions[input.id])return {ok:false,error:'Draft changed in another window. Reload the saved draft to resolve the conflict.'};f.revisions[input.id]++;(f.savedDraft||(f.savedDraft={}))[input.id]=input.draft;return {ok:true,draftRevision:f.revisions[input.id]};}
   case 'send':{const t=f.threads[input.id];if(!t)return {ok:false,error:'Unknown chat'};if(!t.cwd)return {ok:false,error:'No working folder: no provider may start'};if(f.failSend)return {ok:false,error:'Fixture refused the message'};if(t.status==='running'||t.status==='waiting')return {ok:false,error:'A turn is already running'};const turnId='turn-'+(++f.turns);const user=f.push(input.id,{id:turnId+'-user',kind:'user',text:input.text,turnId});Object.assign(t,{status:'running',activeTurnId:turnId,hasContent:true,updatedAt:Date.now(),lastError:null});if(!f.threads[input.id].titled){t.title=input.text.replace(/\s+/g,' ').trim().slice(0,60);t.titled=true;}
    setTimeout(()=>{f.emit({type:'item',threadId:input.id,item:user});f.emit({type:'turn',threadId:input.id,turnId,status:'started'});f.emit({type:'thread',thread:f.summary(input.id)});},0);return {ok:true,turnId};}
   case 'cancel':{const t=f.threads[input.id];const turnId=t.activeTurnId;Object.assign(t,{status:'idle',activeTurnId:null,updatedAt:Date.now()});setTimeout(()=>{f.emit({type:'turn',threadId:input.id,turnId,status:'interrupted'});f.emit({type:'thread',thread:f.summary(input.id)});},0);return {ok:true};}
   case 'approve':{const list=f.items[input.id]||[];const card=list.find(x=>x.approval?.requestId===input.requestId);if(!card)return {ok:false,error:'No such request'};card.approval={...card.approval,decision:input.decision};const t=f.threads[input.id];Object.assign(t,{status:'running',pendingApprovals:0});setTimeout(()=>{f.emit({type:'item',threadId:input.id,item:card});f.emit({type:'thread',thread:f.summary(input.id)});},0);return {ok:true};}
   case 'rename':{const t=f.threads[input.id];t.title=input.title;t.titled=true;t.updatedAt=Date.now();setTimeout(()=>f.emit({type:'thread',thread:f.summary(input.id)}),0);return {ok:true,thread:f.summary(input.id)};}
   case 'configure':{if(f.deferConfigure)await new Promise(resolve=>(f.configureReleases??=[]).push(resolve));if(f.mismatchConfigureAck)return {ok:true,thread:f.summary(input.id)};if(f.failConfigure)return {ok:false,error:'Fixture folder save failed'};if(f.omitConfigureAck)return {ok:true};const t=f.threads[input.id];if(t.status==='running'||t.status==='waiting')return {ok:false,error:'Settings change between turns.'};if('provider' in input&&input.provider!==t.provider)t.nativeSessionId=null;if('cwd' in input&&(t.hasContent||t.nativeSessionId!=null))return {ok:false,error:'Folder is locked after the first message or native binding.'};for(const k of ['provider','model','effort','mode','plan','cwd'])if(k in input)t[k]=input[k];return {ok:true,thread:f.summary(input.id)};}
   case 'delete':{if(f.deferDelete)await new Promise(resolve=>f.releaseDelete=resolve);delete f.threads[input.id];delete f.items[input.id];setTimeout(()=>f.emit({type:'removed',threadId:input.id}),0);return {ok:true};}
   case 'stopIdle':return {ok:true,stopped:0};
   default:return {ok:false,error:'Unknown op '+op};
  }},
 onChatEvent:cb=>{f.listeners.add(cb);return ()=>f.listeners.delete(cb);},
 onResourceUpdate:cb=>{f.resourceUpdates??=new Set();f.resourceUpdates.add(cb);return ()=>f.resourceUpdates.delete(cb);},
 showConfirmDialog:async()=>{f.confirmCalls++;return f.confirm;},
};
f.drafts=await import('/components/terminal/agent-session-gui-drafts.ts');
const store=await import('/stores/chat-store.ts');f.store=store.useChatStore;f.defaultConfig=store.chatDefaultConfig;f.preferences=(await import('/lib/chat-preferences.ts')).useChatPreferencesStore;f.remountPane=()=>{f.paneRoot.render(null);setTimeout(()=>f.renderPane(),20);};const settings=await import('/stores/settings-store.ts');f.settings=settings.useSettingsStore;f.settings.setState(s=>({settings:{...s.settings,chat:{folder:f.newHeader?'':'D:/fixture/project'}}}));
if(f.newHeader){const {openNewSpaleChat}=await import('/lib/open-spale-chat.ts');f.openNew=openNewSpaleChat;const b=document.createElement('button');b.id='new-chat-header';b.textContent='New chat';b.onclick=()=>void openNewSpaleChat();document.querySelector('#side .sb-nav').appendChild(b);}
const {ChatPane}=await import('/components/chat/ChatPane.tsx');
const SpaleChatPanel=f.newHeader?(await import('/components/panels/SpaleChatPanel.tsx')).SpaleChatPanel:null;
const {SidebarChats}=await import('/components/chat/SidebarChats.tsx');
const {ChatDeleteConfirmation}=await import('/components/chat/ChatDeleteConfirmation.tsx');
const Pane=()=>{const id=store.useChatStore(s=>s.selectedId);return SpaleChatPanel?React.createElement(SpaleChatPanel,{restoreThreadId:f.restoreThreadId}):React.createElement(ChatPane,{threadId:id,onCreated:x=>store.useChatStore.getState().select(x)});};
f.paneRoot=createRoot(document.getElementById('pane'));f.sideRoot=createRoot(document.getElementById('chats'));
f.renderPane=()=>f.paneRoot.render(React.createElement(React.StrictMode,null,React.createElement(Pane)));
// App owns this confirmation host alongside its surfaces; mount that real host here too.
f.renderSide=(collapsed=false)=>f.sideRoot.render(React.createElement(React.StrictMode,null,React.createElement(React.Fragment,null,React.createElement(SidebarChats,{collapsed}),React.createElement(ChatDeleteConfirmation))));
if(f.independent){
 const {Layout}=await import('flexlayout-react');await import('flexlayout-react/style/dark.css');
 f.dock=(await import('/stores/dock-store.ts')).useDockStore;f.rows=(await import('/stores/open-workspaces-store.ts')).useOpenWorkspacesStore;f.destination=(await import('/stores/destination-store.ts')).useDestinationStore;f.chat=await import('/lib/open-spale-chat.ts');f.surfaces=await import('/lib/surfaces.ts');
 const {DestinationOverlay}=await import('/components/layout/DestinationOverlay.tsx');
 f.workspace={global:{tabEnableRenderOnDemand:false,tabSetEnableDeleteWhenEmpty:false},layout:{type:'row',children:[{type:'tabset',id:'workspace-set',active:true,selected:0,children:[{type:'tab',id:'workspace-board',component:'fixture-board',name:'Board draft'}]}]}};
 f.dock.getState().fromJson(f.workspace);f.rows.setState({entries:[{key:'space',kind:'terminals',name:'Workspace one',contents:['terminals'],workspaceId:'ws1',renamed:false}],activeKey:'space'});
 const Workspace=()=>{const dock=f.dock();return React.createElement(React.Fragment,null,React.createElement(Layout,{model:dock.model,onModelChange:()=>dock.bump(),factory:()=>React.createElement('div',{'data-workspace-content':'yes'},React.createElement('textarea',{'aria-label':'Workspace draft',defaultValue:'Workspace draft stays'}))}),React.createElement(DestinationOverlay))};
 const host=document.getElementById('pane');host.classList.add('app-main');Object.assign(host.style,{position:'relative',padding:'0'});f.renderPane=()=>f.paneRoot.render(React.createElement(Workspace));
}
f.renderPane();f.renderSide();f.ready=true;
</script></body></html>`;
const openStub = require('./fixture-browser.cjs').openNewChatStub('D:/fixture/project') + "import {useChatStore} from '../stores/chat-store';export const SPALE_CHAT_TAB='dock_spale_chat';export function openSpaleChat(id){window.__fixture.opened.push(id===undefined?null:id);if(id!==undefined)useChatStore.getState().select(id);}export async function closeSpaleChat(){return true;}";
const explorerStub = "const state={rootPath:window.__fixture.newHeader?null:'D:/fixture/project'};const hook=sel=>sel?sel(state):state;hook.getState=()=>state;hook.subscribe=()=>()=>{};export const useFileExplorerStore=hook;";
const pickerStub = "export function pickFolder(){const f=window.__fixture;f.picks=(f.picks||0)+1;if(f.deferPick)return new Promise(r=>f.releasePick=r);return Promise.resolve(f.pickerResult);}";
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const os = require('node:os');
const repo = path.resolve(__dirname, '..');
const artifactArg=process.argv.slice(2).find(arg=>!arg.startsWith('--'));
const artifact = artifactArg ? path.resolve(artifactArg) : fs.mkdtempSync(path.join(os.tmpdir(), 'spalestudio-chat-pane-'));
const port = 5196;
let cdpPort;
const candidates = process.platform === 'win32' ? [path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'), path.join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe')] : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'] : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const chrome = process.env.CHROME_PATH || candidates.find(candidate => fs.existsSync(candidate));
if (!chrome || !fs.existsSync(chrome))
    throw Error('No Chromium browser found. Set CHROME_PATH to its executable; this check never installs a browser.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
fs.mkdirSync(artifact, { recursive: true });
const results = { at: new Date().toISOString(), scope: 'Real ChatPane, ChatTranscript, ChatApprovalCard, SidebarChats, chat-store and Studio CSS in isolated Chromium. chatThreads answers from an in-memory fixture; chat:event is fed by the test. No native application, CLI or model turn runs.', checks: [], errors: [], cleanup: {} };
let server, browser, client;
let browserExited = false;
async function connect(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = e => {
        const packet = JSON.parse(e.data);
        if (packet.id) {
            const waiter = pending.get(packet.id);
            if (waiter) {
                pending.delete(packet.id);
                clearTimeout(waiter.timer);
                packet.error ? waiter.reject(Error(packet.error.message)) : waiter.resolve(packet.result);
            }
        }
        else if (packet.method === 'Runtime.exceptionThrown')
            results.errors.push(packet.params.exceptionDetails);
    };
    const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout ' + method)); }, 15000); pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => {
        const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (response.exceptionDetails)
            throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
        return response.result?.value;
    };
    return { call, evaluate, close: () => ws.close() };
}
async function until(expression, label) {
    for (let n = 0; n < 80; n++) {
        if (await client.evaluate(expression))
            return;
        await delay(100);
    }
    throw Error('Timeout: ' + label);
}
async function check(name, expression) { const value = await client.evaluate(expression); assert.equal(value, true, name + ' [' + JSON.stringify(value) + ']'); results.checks.push({ name, pass: true }); console.log('PASS ' + name); }
async function screenshot(name) { const shot = await client.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(artifact, name), Buffer.from(shot.data, 'base64')); }
const emit = event => client.evaluate('__fixture.emit(' + JSON.stringify(event) + ');true');
const edit = text => client.evaluate('(()=>{const e=document.querySelector("#pane textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,' + JSON.stringify(text) + ');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
const click = selector => client.evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)throw Error("missing "+' + JSON.stringify(selector) + ');e.click();return true})()');
const chip = label => `#pane .asg-chip[aria-label=${JSON.stringify(label)}]`;
const sel = (label, inner = '') => JSON.stringify(chip(label) + inner);
async function main() {
    const { createServer } = await import(pathToFileURL(path.join(repo, 'node_modules/vite/dist/node/index.js')).href);
    server = await createServer({ configFile: path.join(repo, 'vite.renderer.config.ts'), cacheDir: path.join(artifact, 'vite-cache'), server: { host: '127.0.0.1', port, strictPort: true, hmr: false }, logLevel: 'warn', optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'lucide-react', 'zustand', 'marked', 'dompurify'] }, plugins: [{ name: 'chat-fixture', enforce: 'pre', transform(_code, id) {
                    const clean = id.split('?')[0].replaceAll('\\', '/');
                    if (independentMode) {
 const ports={
 '/stores/terminal-store.ts':"import{create}from'zustand';export const pendingScrollback=new Map(),terminalSerializeAddons=new Map();export const useTerminalStore=create(()=>({sessions:[],activeSessionId:null}));",
 '/stores/enhanced-workspace-store.ts':"import{create}from'zustand';export const useEnhancedWorkspaceStore=create(()=>({currentWorkspaceId:'ws1',currentWorkspace:{id:'ws1',name:'Workspace one'},workspaceList:[{id:'ws1'}],workspaceRecovery:{},openWorkspace:async()=>true}));",
 '/stores/project-store.ts':"import{create}from'zustand';export const useProjectStore=create(()=>({currentProject:{metadata:{id:'fixture'}},currentFilePath:null,markDirty:()=>{}}));",
 '/stores/floating-store.ts':"import{create}from'zustand';export const useFloatingStore=create(()=>({floatingPanels:{}}));",
 '/stores/toast-store.ts':"import{create}from'zustand';export const useToastStore=create(()=>({addToast:(...args)=>(window.__fixture.toasts??=[]).push(args)}));",
 '/components/right-panel/right-panel-store.ts':"import{create}from'zustand';export const useRightPanelStore=create(()=>({states:{}}));export const openEmulatorPanel=()=>{};",
 '/components/layout/open-items.ts':"export const toolOfTab=id=>/^dock_spale_(board|memory|swarm|chat)/.exec(id)?.[1]||null,sessionOfTab=id=>id.startsWith('dock_terminal_')?id.slice(14):null;",
 '/lib/explorer-rail.ts':"export const noteManualExplorerToggle=()=>{},getExplorerAnimator=()=>null;",
 '/components/dashboard/DashboardPane.tsx':"import React from'react';export const DashboardPane=()=>React.createElement('p',null,'Fixture Dashboard');",
 '/components/plugins/PluginsPane.tsx':"export const PluginsPane=()=>null;",
 '/components/addons/AddonsPage.tsx':"export default ()=>null;",
 };
 for (const [tail,code] of Object.entries(ports))if(clean.endsWith('/src/renderer'+tail))return {code,map:null};
}
                    if (newHeaderMode) {
                        const ports = {
                            '/stores/dock-store.ts': `import {create} from 'zustand';export const useDockStore=create(()=>({model:{getNodeById:()=>({getId:()=> 'dock_spale_chat',getConfig:()=>({}),getParent:()=>({getId:()=> 'chatset'})}),getMaximizedTabset:()=>null,doAction:()=>{}},bump:()=>{},activateTab:id=>{window.__fixture.front=id;}}));`,
                            '/stores/open-workspaces-store.ts': `export const useOpenWorkspacesStore={getState:()=>({openChatTab:()=>{window.__fixture.chatOpens=(window.__fixture.chatOpens||0)+1;}})};export const closedWhileLoading=()=>false,forgetClosedWhileLoading=()=>{},suspendRowTrackingKeepingRows=async fn=>fn();`,
                            '/stores/destination-store.ts': `import {create} from 'zustand';export const useDestinationStore=create(set=>({open:null,show:open=>set({open}),close:()=>set({open:null})}));`,
                            '/stores/space-stage-store.ts': `export const PARK_SPACE_SETUP_EVENT='park-space';export const useSpaceStageStore={getState:()=>({stage:null})};`,
                            '/components/layout/places.ts': `export function dockFront(){return {front:window.__fixture.front};}`,
                        };
                        for (const [tail, code] of Object.entries(ports)) if(clean.endsWith('/src/renderer'+tail)) return {code,map:null};
                    }
                    if (!newHeaderMode && !independentMode && clean.endsWith('/src/renderer/lib/open-spale-chat.ts'))
                        return { code: openStub, map: null };
                    if (clean.endsWith('/src/renderer/stores/file-explorer-store.ts'))
                        return { code: explorerStub, map: null };
                    if (clean.endsWith('/src/renderer/components/common/FolderPicker.tsx'))
                        return { code: pickerStub, map: null };
                }, configureServer(vite) {
                    vite.middlewares.use(async (req, res, next) => {
                        if (req.url?.split('?')[0] !== '/__chat.html')
                            return next();
                        try {
                            res.setHeader('Content-Type', 'text/html');
                            res.end(await vite.transformIndexHtml(req.url, fixtureHtml));
                        }
                        catch (error) {
                            next(error);
                        }
                    });
                } }] });
    await server.listen();
    const profile = path.join(artifact, 'chrome-profile-' + Date.now());
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--window-size=1200,900', 'about:blank'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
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
    await client.call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
    await client.call('Page.navigate', { url: 'http://127.0.0.1:' + port + '/__chat.html' + (newHeaderMode?'?new-header=1':independentMode?'?independent=1':'') });

    if (preferencesMode) {
      await until('window.__fixture?.ready && __fixture.store.getState().listLoaded && __fixture.store.getState().providers.length===4', 'preferences fixture ready');
      const choose = async (label, title) => {
        await click(chip(label));
        if (label === 'Reasoning effort') {
          await until('!!document.querySelector(".effort-popover .effort-track[role=slider]")', label+' popover');
          await client.evaluate(`(()=>{const b=[...document.querySelectorAll('.effort-popover .effort-scale button')].find(e=>e.textContent===${JSON.stringify(title)});if(!b)throw Error('Missing effort level '+${JSON.stringify(title)});b.click();return true})()`);
          await until('!document.querySelector(".effort-popover")', label+' popover closes after the pick');
          return;
        }
        await until('!!document.querySelector(".asg-menu")', label+' menu');
        await client.evaluate(`(()=>{const row=[...document.querySelectorAll('.asg-menu-row')].find(e=>e.querySelector('.asg-menu-row-title')?.textContent===${JSON.stringify(title)});if(!row||row.disabled)throw Error('Missing available option '+${JSON.stringify(title)});row.click();return true})()`);
        await delay(35);
      };
      const settled = () => until('!Object.values(__fixture.store.getState().busy).includes("configuration")', 'configuration ACK');
      const nextHeader = async () => {
        const count=await client.evaluate('__fixture.calls.filter(c=>c.op==="create").length');
        await click('#new-chat-header');
        await until('__fixture.calls.filter(c=>c.op==="create").length==='+String(count+1)+' && !!__fixture.store.getState().selectedId && __fixture.store.getState().drafts[__fixture.store.getState().selectedId]?.loaded', 'header draft ready');
      };
      await client.evaluate(`__fixture.config=()=>{const s=__fixture.store.getState();return s.selectedId?s.threads[s.selectedId]:__fixture.defaultConfig(s.providers,'',null);};true`);
      await check('Fresh composer starts with supported defaults and does not persist inferred settings','__fixture.config().provider==="claude" && __fixture.config().model===null && __fixture.config().mode==="ask" && Object.keys(__fixture.preferences.getState().preferences.providers).length===0 && __fixture.calls.every(c=>["providers","list"].includes(c.op))');
      await nextHeader();
      await client.evaluate('__fixture.firstId=__fixture.store.getState().selectedId;true');
      await choose('Provider','Codex');await settled();
      await check('Provider choice sends its exact configuration and remembers only after native ACK','(()=>{const c=__fixture.calls.filter(c=>c.op==="configure").at(-1);return c.input.id===__fixture.firstId && c.input.provider==="codex" && c.input.model===null && c.input.effort===null && c.input.mode==="ask" && c.input.plan===false && __fixture.preferences.getState().preferences.provider==="codex"})()');
      await choose('Provider','Claude');await settled();
      await client.evaluate('__fixture.deferConfigure=true;__fixture.beforePreference=JSON.stringify(__fixture.preferences.getState().preferences);true');
      await choose('Model','Claude Opus 5');await until('__fixture.configureReleases?.length===1','held model ACK');
      await check('A pending model change disables controls and does not update remembered choices early','document.querySelector("#pane [aria-label=Model]").disabled && document.querySelector("#pane [aria-label=Provider]").disabled && __fixture.config().model===null && JSON.stringify(__fixture.preferences.getState().preferences)===__fixture.beforePreference');
      await client.evaluate('__fixture.deferConfigure=false;__fixture.configureReleases.shift()();true');await settled();
      await check('Model ACK remembers the exact model and resets the old effort','__fixture.config().model==="opus" && __fixture.preferences.getState().preferences.providers.claude.model==="opus" && __fixture.calls.filter(c=>c.op==="configure").at(-1).input.effort===null');
      await choose('Reasoning effort','Max');await settled();
      await choose('Permissions','Read only');await settled();
      await click('#pane [aria-label="Planning mode"]');await settled();
      await click('#pane [aria-label="Working folder"]');await settled();
      await until('__fixture.config().cwd==="D:/fixture/other-folder"','folder ACK');
      await check('Effort, permissions, planning and folder controls send exact native values and remember acknowledged choices','(()=>{const c=__fixture.config(),p=__fixture.preferences.getState().preferences,calls=__fixture.calls.filter(c=>c.op==="configure");return c.effort==="max"&&c.mode==="readOnly"&&c.plan&&c.cwd==="D:/fixture/other-folder"&&p.folder===c.cwd&&p.providers.claude.effort==="max"&&p.providers.claude.mode==="readOnly"&&p.providers.claude.plan&&calls.some(x=>x.input.effort==="max")&&calls.some(x=>x.input.mode==="readOnly")&&calls.some(x=>x.input.plan===true)&&calls.some(x=>x.input.cwd===c.cwd)})()');
      for (const flag of ['failConfigure','omitConfigureAck','mismatchConfigureAck']) {
        await client.evaluate('__fixture.beforePreference=JSON.stringify(__fixture.preferences.getState().preferences);__fixture.'+flag+'=true;true');
        await choose('Model','Claude Haiku 4.5');await settled();
        await check(flag+' preserves previous thread and remembered settings','__fixture.config().model==="opus" && __fixture.config().effort==="max" && JSON.stringify(__fixture.preferences.getState().preferences)===__fixture.beforePreference && !!__fixture.store.getState().errors[__fixture.firstId]');
        await client.evaluate('__fixture.'+flag+'=false;true');
      }
      await client.evaluate('__fixture.expected={provider:"claude",model:"opus",effort:"max",mode:"readOnly",plan:true,cwd:"D:/fixture/other-folder"};__fixture.matches=c=>Object.entries(__fixture.expected).every(([k,v])=>c[k]===v);true');
      await nextHeader();
      await check('Header New chat inherits all six explicit choices without sending a message','__fixture.matches(__fixture.config()) && __fixture.matches(__fixture.calls.filter(c=>c.op==="create").at(-1).input) && __fixture.store.getState().selectedId!==__fixture.firstId');
      await check('A new persisted draft with an inherited folder still offers the folder picker before its first message','!document.querySelector("#pane [aria-label^=Working]").disabled && document.querySelector("#pane [aria-label^=Working]").title==="D:/fixture/other-folder"');
      await client.evaluate('__fixture.pickerResult="D:/fixture/last-selected";true');
      await click('#pane [aria-label="Working folder"]');await settled();
      await until('__fixture.config().cwd==="D:/fixture/last-selected"','change inherited draft folder ACK');
      await client.evaluate('__fixture.expected.cwd="D:/fixture/last-selected";true');
      await check('Changing the new draft folder saves only that draft and remembers the explicit selection','__fixture.matches(__fixture.config()) && __fixture.threads[__fixture.firstId].cwd==="D:/fixture/other-folder" && __fixture.preferences.getState().preferences.folder==="D:/fixture/last-selected" && __fixture.calls.filter(c=>c.op==="configure").at(-1).input.cwd==="D:/fixture/last-selected"');
      const count=await client.evaluate('__fixture.calls.filter(c=>c.op==="create").length');
      await client.evaluate('__fixture.beforeSidebarId=__fixture.store.getState().selectedId;true');
      await click('#side .sb-head-add');
      await until('__fixture.calls.filter(c=>c.op==="create").length==='+String(count+1)+' && !!__fixture.store.getState().selectedId && __fixture.store.getState().selectedId!==__fixture.beforeSidebarId && __fixture.store.getState().drafts[__fixture.store.getState().selectedId]?.loaded','sidebar creation ACK');
      await check('Sidebar New uses the same remembered choices without reopening the folder picker','__fixture.matches(__fixture.config()) && __fixture.matches(__fixture.calls.filter(c=>c.op==="create").at(-1).input) && __fixture.picks===2');
      await client.evaluate(`__fixture.beforePreference=JSON.stringify(__fixture.preferences.getState().preferences);const old={...__fixture.threads[__fixture.firstId],id:'old-codex',title:'Old Codex conversation',provider:'codex',model:'gpt-6-astra',effort:'low',mode:'fullAccess',plan:false,cwd:'D:/fixture/old',hasContent:true,updatedAt:Date.now()+1000};__fixture.threads[old.id]=old;__fixture.items[old.id]=[];__fixture.revisions[old.id]=0;__fixture.emit({type:'thread',thread:old});__fixture.store.getState().select(old.id);true`);
      await until('document.querySelector("#pane [aria-label=Provider]")?.textContent==="Codex"','old conversation selected');
      await check('Opening an older conversation shows its own settings without rewriting new-chat preferences','__fixture.config().provider==="codex" && __fixture.config().cwd==="D:/fixture/old" && document.querySelector("#pane [aria-label^=Working]").disabled && JSON.stringify(__fixture.preferences.getState().preferences)===__fixture.beforePreference');
      await nextHeader();
      await check('A new header chat after visiting another provider keeps the explicit preferred provider','__fixture.matches(__fixture.config())');
      await client.evaluate('__fixture.store.getState().select(null);__fixture.beforeCalls=__fixture.calls.filter(c=>["create","configure","send"].includes(c.op)).length;true');
      await until('!document.querySelector("#pane [aria-label=Provider]").disabled','fresh composer');
      await choose('Provider','Codex');await choose('Model','GPT-6-Astra');await choose('Reasoning effort','Low');await choose('Permissions','Full access');
      await check('Fresh composer choices are local preferences and do not create or configure a backend thread','__fixture.config().provider==="codex"&&__fixture.config().model==="gpt-6-astra"&&__fixture.config().effort==="low"&&__fixture.config().mode==="fullAccess"&&!document.querySelector("#pane [aria-label^=Planning]")&&__fixture.calls.filter(c=>["create","configure","send"].includes(c.op)).length===__fixture.beforeCalls');
      await choose('Provider','Claude');
      await check('Switching providers restores the previous provider-specific model, effort, permission and planning choices','__fixture.matches(__fixture.config())');
      await client.evaluate('__fixture.remountPane();true');await delay(100);
      await check('Composer remount preserves all preferences and visible controls','__fixture.matches(__fixture.config()) && document.querySelector("#pane [aria-label=Model]").textContent.includes("Opus") && document.querySelector("#pane [aria-label^=Reasoning]").textContent==="Max" && document.querySelector("#pane [aria-label^=Planning]").getAttribute("aria-pressed")==="true"');
      await check('Sidebar trash is a 24px target in the status place on the title line, the provider underneath','(()=>{const row=document.querySelector("#side .sb-chat-entry"),button=row.querySelector(".sb-chat-delete").getBoundingClientRect(),status=row.querySelector(".sb-chat-status").getBoundingClientRect(),title=row.querySelector("strong").getBoundingClientRect(),meta=row.querySelector(".sb-chat-meta").getBoundingClientRect(),icon=row.querySelector(".sb-chat-delete svg").getBoundingClientRect();return button.width===24&&button.height===24&&icon.width===11&&Math.abs(button.top+12-status.top-status.height/2)<8&&Math.abs(title.top+title.height/2-status.top-status.height/2)<6&&meta.top>=title.bottom-1&&!!row.querySelector(".sb-chat-mark svg")})()');
      await screenshot('preferences-dark.png');
      await client.evaluate('document.documentElement.dataset.theme="light";true');await delay(450);await screenshot('preferences-light-with-chats.png');

      await client.evaluate('__fixture.beforeReload=true;true');
      await client.call('Page.reload');
      await until('window.__fixture?.ready && !__fixture.beforeReload && __fixture.store.getState().providers.length===4 && !!document.querySelector("#pane [aria-label=Provider]")','page preferences reload');
      await check('A fresh renderer reload restores the durable choices into the actual composer','document.querySelector("#pane [aria-label=Provider]").textContent==="Claude" && document.querySelector("#pane [aria-label=Model]").textContent.includes("Opus") && document.querySelector("#pane [aria-label^=Reasoning]").textContent==="Max" && document.querySelector("#pane [aria-label=Permissions]").textContent==="Read only" && document.querySelector("#pane [aria-label^=Planning]").getAttribute("aria-pressed")==="true" && document.querySelector("#pane [aria-label^=Working]").title==="D:/fixture/last-selected"');
      await client.evaluate('__fixture.savedA=JSON.stringify(__fixture.preferences.getState().preferences);__fixture.preferences.setState({preferences:{version:1,providers:{}}});true');
      await check('Without remembered choices the composer starts on the defaults','Object.keys(__fixture.preferences.getState().preferences.providers).length===0 && !__fixture.preferences.getState().preferences.folder && document.querySelector("#pane [aria-label=Model]").textContent.includes("Automatic") && document.querySelector("#pane [aria-label^=Working]").textContent==="Folder"');
      await choose('Provider','Kimi');
      await check('Provider capabilities expose only supported controls','document.querySelector("#pane [aria-label=Provider]").textContent==="Kimi"&&!document.querySelector("#pane [aria-label^=Reasoning]")&&!document.querySelector("#pane [aria-label^=Planning]")&&document.querySelector("#pane [aria-label=Permissions]").disabled');
      await nextHeader();
      await check('New chat uses the supported settings and stays folderless until chosen','(()=>{const c=__fixture.calls.filter(c=>c.op==="create").at(-1).input;return c.provider==="kimi"&&c.cwd===""&&c.mode==="fullAccess"&&c.plan===false&&c.effort===null})()');
      await client.evaluate('__fixture.preferences.setState({preferences:JSON.parse(__fixture.savedA)});true');
      await check('Restored choices show in the composer again','JSON.stringify(__fixture.preferences.getState().preferences)===__fixture.savedA && document.querySelector("#pane [aria-label=Model]").textContent.includes("Opus")');
      await client.evaluate('(async()=>{__fixture.providers[0]={...__fixture.providers[0],models:__fixture.providers[0].models.filter(m=>m.id!=="opus"),modes:["ask"],supportsPlan:false};await __fixture.store.getState().loadProviders(true);__fixture.store.getState().select(null);return true})()');
      await until('!document.querySelector("#pane [aria-label^=Planning]")','capability UI refresh');
      await check('Removed capabilities fall back to supported controls without overwriting saved preferences','document.querySelector("#pane [aria-label=Model]").textContent.includes("Automatic") && document.querySelector("#pane [aria-label^=Reasoning]").textContent==="High" && document.querySelector("#pane [aria-label=Permissions]").textContent==="Ask before acting" && !document.querySelector("#pane [aria-label^=Planning]") && JSON.stringify(__fixture.preferences.getState().preferences)===__fixture.savedA');
      await nextHeader();
      await check('New native draft request contains only currently valid model, effort, permission and planning values','(()=>{const c=__fixture.calls.filter(c=>c.op==="create").at(-1).input;return c.provider==="claude"&&c.model===null&&c.effort===null&&c.mode==="ask"&&c.plan===false&&c.cwd==="D:/fixture/last-selected"})()');
      await client.evaluate('const id=__fixture.store.getState().selectedId;__fixture.threads[id].nativeSessionId="fixture-existing-native-session";__fixture.emit({type:"thread",thread:__fixture.summary(id)});true');
      await check('An existing native conversation keeps its folder bound even when its transcript has no messages','document.querySelector("#pane [aria-label^=Working]").disabled');
      await check('Preference flows never send, approve, cancel or delete provider conversations','!__fixture.calls.some(c=>["send","approve","cancel","delete","stopIdle"].includes(c.op)) && __fixture.confirmCalls===0');
      await client.evaluate('document.documentElement.dataset.theme="light";true');await delay(450);await screenshot('preferences-light.png');
      await client.evaluate('__fixture.paneRoot.unmount();__fixture.sideRoot.unmount();true');await delay(50);
      assert.deepEqual(results.errors,[]);results.pass=true;return;
    }

    if(independentMode){
 await until('window.__fixture?.ready && __fixture.store.getState().listLoaded','independent fixture');
 await client.evaluate('__fixture.beforeLayout=JSON.stringify(__fixture.dock.getState().toJson());__fixture.beforeRows=JSON.stringify(__fixture.rows.getState().entries);__fixture.chat.openSpaleChat("saved3");true');
 await until('!!document.querySelector("[data-destination=chat] .chat-surface") && !!document.querySelector("#pane textarea")','independent chat');
 await check('Chat mounts once in the app destination and leaves workspace ownership/layout unchanged','document.querySelectorAll(".chat-surface").length===1 && document.querySelector(".dest-overlay").parentElement.classList.contains("app-main") && !__fixture.dock.getState().model.getNodeById("dock_spale_chat") && JSON.stringify(__fixture.dock.getState().toJson())===__fixture.beforeLayout && JSON.stringify(__fixture.rows.getState().entries)===__fixture.beforeRows && __fixture.rows.getState().activeKey==="space" && __fixture.surfaces.activeSurface()==="chat"');
 await until('__fixture.store.getState().drafts.saved3?.loaded','saved Chat draft');
 await client.evaluate('(()=>{const e=document.querySelector(".chat-surface textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,"Independent draft remains");e.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await client.evaluate('__fixture.rows.getState().activate("space");true');await until('!document.querySelector(".chat-surface")','return workspace');
 await check('returning to workspace hides only Chat presentation, preserving its draft and process state','document.querySelector("[data-workspace-content] textarea").value==="Workspace draft stays" && __fixture.store.getState().drafts.saved3.value==="Independent draft remains" && __fixture.store.getState().threads.saved1.status==="running" && !__fixture.calls.some(c=>["send","cancel","stopIdle","delete"].includes(c.op))');
 await client.evaluate('__fixture.chat.openSpaleChat("saved3");true');await until('document.querySelector(".chat-surface textarea")?.value==="Independent draft remains"','return Chat');
 await check('Chat sidebar return restores the exact draft without creating a dock tab','document.querySelectorAll(".chat-surface").length===1&&!__fixture.dock.getState().model.getNodeById("dock_spale_chat")');
 await screenshot('independent-chat-dark.png');
 await client.evaluate('document.documentElement.dataset.theme="light";true');await screenshot('independent-chat-light.png');
 await client.evaluate('document.documentElement.dataset.theme="graphite";__fixture.dock.getState().addDockTab("dock_spale_chat","Chat","spale-chat",{chatThreadId:"saved1"});true');
 await check('legacy add-tab route opens the app Chat without adopting a workspace thread','!__fixture.dock.getState().model.getNodeById("dock_spale_chat")&&__fixture.store.getState().selectedId==="saved3"&&__fixture.destination.getState().open==="chat"');
 await client.evaluate('const legacy=structuredClone(__fixture.workspace);legacy.layout.children[0].children.unshift({type:"tab",id:"dock_spale_chat",component:"spale-chat",config:{chatThreadId:"saved1"}});legacy.layout.children[0].selected=1;__fixture.legacy=legacy;__fixture.dock.getState().fromJson(legacy);true');
 await check('workspace restore strips legacy Chat and keeps the selected unrelated window without changing conversation','!__fixture.dock.getState().model.getNodeById("dock_spale_chat") && __fixture.dock.getState().model.getActiveTabset().getSelectedNode().getId()==="workspace-board" && !JSON.stringify(__fixture.dock.getState().toJson()).includes("chatThreadId") && __fixture.legacy.layout.children[0].children[0].config.chatThreadId==="saved1" && __fixture.store.getState().selectedId==="saved3"');
 await client.evaluate('__fixture.rows.getState().close("space");true');await delay(160);
 await check('closing all workspace rows keeps independent Chat and its conversations/process state','__fixture.rows.getState().entries.length===0 && __fixture.destination.getState().open==="chat" && document.querySelectorAll(".chat-surface").length===1 && __fixture.store.getState().threads.saved1.status==="running" && __fixture.store.getState().drafts.saved3.value==="Independent draft remains" && !__fixture.calls.some(c=>["send","cancel","stopIdle","delete"].includes(c.op))');
 await client.evaluate('__fixture.deferCreate=true;void __fixture.chat.openNewSpaleChat();true');await until('__fixture.createReleases?.length===1','pending create');
 await check('independent new Chat clears old conversation immediately while native draft creation is pending','__fixture.store.getState().selectedId===null && !!document.querySelector(".chat-surface--loading") && !document.querySelector(".chat-thread-layout") && !__fixture.dock.getState().model.getNodeById("dock_spale_chat")');
 await client.evaluate('void __fixture.chat.openNewSpaleChat();__fixture.createReleases.shift()();true');await until('__fixture.createReleases?.length===1','second pending');
 await check('older queued draft acknowledgement cannot replace the latest independent Chat intent','__fixture.store.getState().selectedId===null && !!document.querySelector(".chat-surface--loading")');
 await client.evaluate('__fixture.deferCreate=false;__fixture.createReleases.shift()();true');await until('__fixture.store.getState().selectedId!==null && __fixture.store.getState().pendingCreation===null','new chat selected');
 await check('repeated Chat presses persist distinct drafts in Chats only','Object.keys(__fixture.threads).filter(id=>id.startsWith("new")).length===2 && __fixture.rows.getState().entries.length===0 && !JSON.stringify(__fixture.dock.getState().toJson()).includes("spale-chat") && !!document.querySelector(".chat-draft-hero") && document.querySelector(".chat-surface textarea").value===""');
 await client.evaluate('__fixture.paneRoot.unmount();__fixture.sideRoot.unmount();true');await delay(50);assert.deepEqual(results.errors,[]);results.pass=true;return;
    }
    if (newHeaderMode) {
        await until('window.__fixture?.ready && __fixture.store.getState().providers.length===4 && !!document.querySelector("#pane textarea")','new-header fixture ready');
        await click('#new-chat-header');
        await until('__fixture.store.getState().selectedId==="new1" && __fixture.store.getState().drafts.new1?.loaded','first header draft');
        await edit('Keep the earlier draft');
        await click('#new-chat-header');
        await until('__fixture.store.getState().selectedId==="new2" && __fixture.store.getState().drafts.new2?.loaded','second header draft');
        await check('each header press creates its own Chats entry, with no workspace or folder prompt', 'document.querySelectorAll("#side .sb-chat-row").length===2 && document.querySelectorAll("#side .sb-list > .sb-row").length===1 && Object.values(__fixture.threads).every(t=>t.cwd===""&&!t.hasContent) && !__fixture.picks && !__fixture.calls.some(c=>["send","configure","approve"].includes(c.op))');
        await check('opening another new chat preserves the earlier unsent draft', '__fixture.store.getState().drafts.new1.value==="Keep the earlier draft"');
        await check('a persisted empty draft has an enabled working-folder control', '!document.querySelector('+JSON.stringify(chip('Working folder'))+').disabled');
        await edit('Keep this until a folder is ready');
        await client.evaluate('__fixture.pickerResult=null;true');
        await click('#pane .asg-send');
        await until('__fixture.picks===1 && !document.querySelector("#pane .asg-send").disabled','folder choice cancelled');
        await check('Cancel keeps the same draft and never submits or binds a folder', '__fixture.store.getState().selectedId==="new2" && document.querySelector("#pane textarea").value==="Keep this until a folder is ready" && __fixture.threads.new2.cwd==="" && !__fixture.calls.some(c=>["send","configure"].includes(c.op))');
        await client.evaluate('__fixture.pickerResult="D:/fixture/chosen";__fixture.failConfigure=true;true');
        await click('#pane .asg-send');
        await until('document.querySelector("#pane .chat-inline-error")?.textContent.includes("Fixture folder save failed")','failed folder save');
        await check('a rejected folder save retains text and prevents provider submission', '__fixture.threads.new2.cwd==="" && document.querySelector("#pane textarea").value==="Keep this until a folder is ready" && !__fixture.calls.some(c=>c.op==="send")');
        await client.evaluate('__fixture.failConfigure=false;__fixture.omitConfigureAck=true;true');
        await click('#pane .asg-send');
        await until('document.querySelector("#pane .chat-inline-error")?.textContent.includes("could not be saved")','older native missing cwd acknowledgement');
        await check('an older bridge success without saved folder acknowledgement cannot send', '__fixture.threads.new2.cwd==="" && document.querySelector("#pane textarea").value==="Keep this until a folder is ready" && !__fixture.calls.some(c=>c.op==="send")');
        await client.evaluate('__fixture.omitConfigureAck=false;true');
        await click('#pane .asg-send');
        await until('!!document.querySelector("#pane .asg-stop")','send after saved folder');
        await check('first explicit send binds the chosen folder then sends the same conversation once', '(()=>{const calls=__fixture.calls.filter(c=>["configure","send"].includes(c.op));return calls.at(-2).op==="configure" && calls.at(-2).input.id==="new2" && calls.at(-2).input.cwd==="D:/fixture/chosen" && calls.at(-1).op==="send" && calls.at(-1).input.id==="new2" && calls.at(-1).input.text==="Keep this until a folder is ready" && __fixture.threads.new2.cwd==="D:/fixture/chosen" && calls.filter(c=>c.op==="send").length===1})()');
        await check('a bound folder remains fixed on an active conversation', 'document.querySelector('+JSON.stringify(chip('Working folder'))+').disabled');
        await client.evaluate('__fixture.settings.setState(s=>({settings:{...s.settings,chat:{folder:""}}}));__fixture.store.getState().select("new1");__fixture.deferPick=true;true');
        await until('document.querySelector("#pane textarea").value==="Keep the earlier draft" && !document.querySelector("#pane .asg-send").disabled','earlier draft restored');
        await click('#pane .asg-send');
        await until('typeof __fixture.releasePick==="function"','delayed picker');
        await client.evaluate('__fixture.store.getState().select("new2");true');
        await delay(20);
        await client.evaluate('__fixture.releasePick("D:/fixture/late");true');
        await delay(80);
        await check('late folder result cannot configure or send an old draft after navigation', '__fixture.store.getState().selectedId==="new2" && __fixture.threads.new1.cwd==="" && __fixture.store.getState().drafts.new1.value==="Keep the earlier draft" && !__fixture.calls.some(c=>["configure","send"].includes(c.op)&&c.input.id==="new1")');

        await client.evaluate('__fixture.deferCreate=true;__fixture.selectionTrace=[];__fixture.unsubscribeTrace=__fixture.store.subscribe(s=>__fixture.selectionTrace.push(s.selectedId));true');
        await click('#new-chat-header');
        await until('__fixture.createReleases?.length===1','delayed new chat');
        await check('new header intent immediately clears old sidebar selection and old transcript', '__fixture.store.getState().selectedId===null && __fixture.store.getState().pendingCreation!==null && !document.querySelector("#side .sb-chat-row.is-selected") && !!document.querySelector("#pane .chat-surface--loading[aria-busy=true]") && !document.querySelector("#pane .chat-thread-layout") && !document.querySelector("#pane textarea")');
        await client.evaluate('__fixture.restoreThreadId="new2";__fixture.paneRoot.render(null);true');await delay(30);
        await client.evaluate('__fixture.renderPane();true');await delay(30);
        await check('saved dock thread config cannot restore an old chat over a pending header intent', '__fixture.store.getState().selectedId===null && !!document.querySelector("#pane .chat-surface--loading") && __fixture.selectionTrace.every(id=>id===null)');
        await click('#new-chat-header');
        await client.evaluate('__fixture.createReleases.shift()();true');
        await until('__fixture.createReleases?.length===1','second serialized creation');
        await check('first delayed acknowledgement never selects or displays an intermediate chat', '__fixture.store.getState().selectedId===null && __fixture.selectionTrace.every(id=>id===null) && !document.querySelector("#side .sb-chat-row.is-selected") && !!document.querySelector("#pane .chat-surface--loading")');
        await client.evaluate('__fixture.deferCreate=false;__fixture.createReleases.shift()();true');
        await until('__fixture.store.getState().selectedId!==null && __fixture.store.getState().pendingCreation===null','latest creation selected');
        await check('only latest acknowledged new chat appears while both distinct draft records persist', '__fixture.selectionTrace.filter(Boolean).every(id=>id===__fixture.store.getState().selectedId) && document.querySelectorAll("#side .sb-chat-row").length===4 && !!document.querySelector("#pane .chat-draft-hero") && document.querySelector("#pane textarea").value==="" && __fixture.store.getState().drafts.new1.value==="Keep the earlier draft"');
        await client.evaluate('__fixture.unsubscribeTrace();true');
        await screenshot('new-header-chat.png');
        await client.evaluate('__fixture.paneRoot.unmount();__fixture.sideRoot.unmount();true');
        await delay(50); assert.deepEqual(results.errors, []); results.pass=true; return;
    }
    await until('!!document.querySelector("#pane .chat-draft-hero") && document.querySelectorAll("#side .sb-chat-row").length===3 && !!document.querySelector(' + JSON.stringify(chip('Reasoning effort')) + ')', 'draft hero, sidebar rows and provider-fed chips');
    await check('draft state shows the hero and a live composer with every chip', '(()=>{const r=[document.querySelector("#pane .chat-draft-hero h1").textContent==="What\u2019s on your mind?",document.querySelector("#pane .chat-draft-hero p").textContent==="Pick an agent. Then ask.",!!document.querySelector("#pane textarea"),["Provider","Model","Reasoning effort","Permissions","Working folder"].every(l=>!!document.querySelector(`#pane .asg-chip[aria-label="${l}"]`)),!!document.querySelector("#pane .asg-chip-toggle"),document.querySelector("#pane .asg-send").disabled,!document.querySelector("#pane .asg-stop")];return r.every(Boolean)||r})()');
    await check('a fresh chat displays zero without inheriting another chat total', 'document.querySelector("#pane .chat-usage-trigger").textContent==="0 total tokens"');
    await check('provider chip is live on a fresh thread and names the provider used last', '!document.querySelector(' + JSON.stringify(chip('Provider')) + ').disabled&&document.querySelector(' + sel('Provider', ' .asg-chip-label') + ').textContent==="Claude"');
    await click(chip('Provider'));
    await delay(60);
    await check('provider rows come from the shell; one that is not installed offers to install it', '(()=>{const rows=[...document.querySelectorAll(".asg-menu-row")];const titles=rows.map(r=>r.querySelector(".asg-menu-row-title").textContent);const gemini=rows.find(r=>r.querySelector(".asg-menu-row-title").textContent==="Gemini");return JSON.stringify(titles)===JSON.stringify(["Claude","Codex","Kimi","Gemini"])&&!gemini.disabled&&gemini.querySelector(".asg-menu-row-detail").textContent==="Not installed"&&gemini.querySelector(".asg-menu-row-action").textContent==="Install"&&!rows[2].disabled})()');
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Codex").click();true');
    await delay(60);
    await check('picking Codex resets model and hides the Plan toggle', 'document.querySelector(' + sel('Provider', ' .asg-chip-label') + ').textContent==="Codex"&&!document.querySelector("#pane .asg-chip-toggle")&&document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent==="Automatic \u00b7 GPT-6-Astra"');
    // With nothing chosen the chips name what the CLI itself has saved, read through the bridge: for a model its list
    // does not hold, and for OpenCode as for the others.
    await client.evaluate('(()=>{__fixture.savedAsked=[];__fixture.saved={codex:{model:"gpt-7-nova",effort:"low",efforts:{}},opencode:{model:"kimi/k3",picked:"openai/gpt-6.2",effort:null,efforts:{"kimi/k3":"max"}}};window.spalestudio.cliDefaults=async(cli,cwd,scope)=>{__fixture.savedAsked.push([cli,scope??""]);return{cli,cwd,model:null,effort:null,efforts:{},...(__fixture.saved[cli]||{})};};window.dispatchEvent(new Event("focus"));return true})()');
    await until('document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent==="Automatic · GPT-7 Nova"', 'the saved Codex model shows');
    await check('a saved model the list does not hold is named as it is, never replaced by the default of the list', 'document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent==="Automatic · GPT-7 Nova"&&__fixture.savedAsked.some(a=>a[0]==="codex"&&a[1]==="")');
    await client.evaluate('(async()=>{__fixture.thirdProvider=__fixture.providers[2];__fixture.providers[2]={provider:"opencode",label:"OpenCode",installed:true,modelsSource:"catalogue",models:[{id:"openai/gpt-6.2",label:"GPT-6.2",isDefault:true,efforts:[]},{id:"kimi/k3",label:"Kimi K3",efforts:[{id:"low",label:"Low"},{id:"high",label:"High",isDefault:true},{id:"max",label:"Max"}]}],modes:["ask","fullAccess"],supportsPlan:true,supportsResume:true,checkedAt:1};await __fixture.store.getState().loadProviders(true);return true})()');
    await click(chip('Provider'));
    await delay(60);
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="OpenCode").click();true');
    await until('document.querySelector(' + sel('Provider', ' .asg-chip-label') + ').textContent==="OpenCode"&&document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent!=="Automatic · GPT-6.2"', 'OpenCode is picked and its saved model read');
    await check('OpenCode in SpaleChat names the model a new conversation of it starts on, with the variant saved for that model', 'document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent==="Automatic · Kimi K3"&&document.querySelector(' + sel('Reasoning effort', ' .asg-chip-label') + ').textContent==="Max"&&__fixture.savedAsked.some(a=>a[0]==="opencode")');
    await click(chip('Provider'));
    await delay(60);
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Codex").click();true');
    await delay(60);
    // The fixture goes back to what the steps after this one were written for: nothing saved, and the third provider as it was.
    await client.evaluate('(async()=>{__fixture.saved={};__fixture.providers[2]=__fixture.thirdProvider;await __fixture.store.getState().loadProviders(true);return true})()');
    await delay(4200);
    await client.evaluate('window.dispatchEvent(new Event("focus"));true');
    await until('document.querySelector(' + sel('Provider', ' .asg-chip-label') + ').textContent==="Codex"&&document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent==="Automatic · GPT-6-Astra"', 'the fixture is back on Codex with nothing saved');
    await click(chip('Provider'));
    await delay(60);
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Kimi").click();true');
    await delay(60);
    await check('a one-mode provider fixes the permission chip to that mode', 'document.querySelector(' + JSON.stringify(chip('Permissions')) + ').disabled&&document.querySelector(' + sel('Permissions', ' .asg-chip-label') + ').textContent==="Full access"&&!document.querySelector(' + JSON.stringify(chip('Reasoning effort')) + ')');
    await click(chip('Provider'));
    await delay(60);
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Claude").click();true');
    await delay(60);
    await click(chip('Model'));
    await delay(60);
    await check('model rows: Automatic first, then the catalogue with the default badged', '(()=>{const rows=[...document.querySelectorAll(".asg-menu-row")];return rows.length===4&&rows[0].querySelector(".asg-menu-row-title").textContent==="Automatic"&&rows[0].getAttribute("aria-selected")==="true"&&rows[1].querySelector(".asg-menu-row-badge")?.textContent==="Default"&&!!document.querySelector(".asg-menu-rule")})()');
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Claude Haiku 4.5").click();true');
    await delay(60);
    await check('a model without efforts hides the effort chip', 'document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent==="Claude Haiku 4.5"&&!document.querySelector(' + JSON.stringify(chip('Reasoning effort')) + ')');
    await click(chip('Model'));
    await delay(60);
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Claude Opus 5").click();true');
    await delay(60);
    await click(chip('Reasoning effort'));
    await delay(60);
    await check('effort levels carry the shared labels and start on the model default', '(()=>{const levels=[...document.querySelectorAll(".effort-popover .effort-scale button")].map(b=>b.textContent);const slider=document.querySelector(".effort-popover .effort-track[role=slider]");return JSON.stringify(levels)===JSON.stringify(["Low","Medium","High","Extra High","Max"])&&slider.getAttribute("aria-valuenow")==="2"&&slider.getAttribute("aria-valuetext")==="High"&&document.querySelector(' + sel('Reasoning effort', ' .asg-chip-label') + ').textContent==="High"})()');
    await client.evaluate('[...document.querySelectorAll(".effort-popover .effort-scale button")].find(b=>b.textContent==="Max").click();true');
    await delay(60);
    await check('picking a level on the effort scale shows it on the chip', 'document.querySelector(' + sel('Reasoning effort', ' .asg-chip-label') + ').textContent==="Max"');
    await click('#pane .asg-chip-toggle');
    await delay(30);
    await click(chip('Working folder'));
    await delay(60);
    await check('Plan toggle and folder chip change the fresh thread', 'document.querySelector("#pane .asg-chip-toggle").textContent==="Plan"&&document.querySelector("#pane .asg-chip-toggle").getAttribute("aria-pressed")==="true"&&__fixture.picks===1&&document.querySelector(' + sel('Working folder', ' .asg-chip-label') + ').textContent==="other-folder"');
    await click(chip('Permissions'));
    await delay(60);
    await check('permission rows are the adapter modes with the shared titles', '(()=>{const rows=[...document.querySelectorAll(".asg-menu-row .asg-menu-row-title")].map(e=>e.textContent);return JSON.stringify(rows)===JSON.stringify(["Ask before acting","Auto-accept edits","Full access","Read only"])})()');
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Auto-accept edits").click();true');
    await delay(60);
    await edit('Reply with the single word OK');
    await delay(50);
    await check('typing enables Send', '!document.querySelector("#pane .asg-send").disabled');
    await screenshot('draft.png');

    await client.evaluate("(async()=>{const m=await import('/stores/destination-store.ts');m.useDestinationStore.getState().show('chat');return true})()");
    await click('#pane .asg-send');
    await until('__fixture.calls.some(c=>c.op==="send")', 'send after create');
    await until('document.querySelectorAll("#pane .chat-user-row").length===1', 'user row after send');
    await check('first send creates the thread with the chosen config, then sends to it', '(()=>{const ops=__fixture.calls.map(c=>c.op);const create=__fixture.calls.find(c=>c.op==="create");const send=__fixture.calls.find(c=>c.op==="send");const r=[ops.indexOf("create")<ops.indexOf("send"),create.input.provider==="claude",create.input.model==="opus",create.input.effort==="max",create.input.mode==="acceptEdits",create.input.plan===true,create.input.cwd==="D:/fixture/other-folder",send.input.id.startsWith("new"),send.input.text==="Reply with the single word OK",/^[0-9a-f-]{36}$/.test(send.input.requestId)];return r.every(Boolean)||r})()');
    await check('the thread shows the message, the working row, Stop in place of Send and the working placeholder', '(()=>{const r=[document.querySelector("#pane .chat-user-row p").textContent==="Reply with the single word OK",!!document.querySelector("#pane .chat-working-row"),!!document.querySelector("#pane .asg-stop"),getComputedStyle(document.querySelector("#pane .asg-send")).display==="none",document.querySelector("#pane textarea").placeholder==="Working. A message now waits for its turn.",document.querySelector("#pane textarea").value===""];return r.every(Boolean)||r})()');
    await check('provider and model wait for the running turn without permanently locking the provider', 'document.querySelector(' + JSON.stringify(chip('Provider')) + ').disabled&&!document.querySelector(' + sel('Provider', ' .asg-chip-lock') + ')&&document.querySelector(' + JSON.stringify(chip('Model')) + ').disabled');
    await check('the sidebar shows four rows after the send', 'document.querySelectorAll("#side .sb-chat-row").length===4');
    await check('the first sidebar row is titled from the message', 'document.querySelector("#side .sb-chat-row strong").textContent==="Reply with the single word OK"');
    await check('the first sidebar row reads Working with its activity mark', '(()=>{const row=document.querySelector("#side .sb-chat-row");return row.querySelector(".sb-chat-status").textContent==="Working"&&!!row.querySelector(".sb-chat-status i")})()');
    await check('the first sidebar row is the selected one', 'document.querySelector("#side .sb-chat-row").classList.contains("is-selected")');
    await check('the first sidebar row names its provider', 'document.querySelector("#side .sb-chat-row .sb-chat-meta").textContent==="Claude"');
    const tid = await client.evaluate('__fixture.calls.find(c=>c.op==="send").input.id');
    const turn = await client.evaluate('__fixture.threads[' + JSON.stringify(tid) + '].activeTurnId');

    await emit({ type: 'item', threadId: tid, item: { id: 'a1', kind: 'assistant', text: '', streaming: true, createdAt: Date.now(), seq: 201, turnId: turn } });
    await emit({ type: 'delta', threadId: tid, itemId: 'a1', text: 'Hello **world**' });
    await emit({ type: 'delta', threadId: tid, itemId: 'a1', text: ', from `SpaleChat`.\n\n- one\n- two' });
    await delay(60);
    await check('deltas append and render as sanitised Markdown', '(()=>{const md=document.querySelector("#pane .chat-markdown");return !!md&&md.querySelector("p").textContent==="Hello world, from SpaleChat."&&!!md.querySelector("strong")&&!!md.querySelector("code")&&md.querySelectorAll("li").length===2})()');
    await emit({ type: 'item', threadId: tid, item: { id: 'a2', kind: 'assistant', text: '<img src=x onerror="window.injected=true"> <a href="javascript:alert(1)">x</a>', streaming: false, createdAt: Date.now(), seq: 202, turnId: turn } });
    await delay(60);
    await check('assistant HTML is inert: no handlers, no javascript: links', '!window.injected&&!document.querySelector("#pane .chat-markdown img[onerror]")&&![...document.querySelectorAll("#pane .chat-markdown a")].some(a=>a.getAttribute("href")?.startsWith("javascript"))');
    await emit({ type: 'item', threadId: tid, item: { id: 'r1', kind: 'reasoning', text: '', streaming: true, createdAt: Date.now(), seq: 203, turnId: turn } });
    await emit({ type: 'delta', threadId: tid, itemId: 'r1', text: 'Weighing the options.' });
    await delay(60);
    await check('a streaming reasoning item says Thinking and stays folded', 'document.querySelector("#pane .chat-reasoning-row > button").textContent==="Thinking\u2026"&&!document.querySelector("#pane .chat-reasoning-row p")');
    await emit({ type: 'item', threadId: tid, item: { id: 'r1', kind: 'reasoning', text: 'Weighing the options.', streaming: false, createdAt: Date.now(), seq: 203, turnId: turn } });
    await delay(30);
    await click('#pane .chat-reasoning-row > button');
    await delay(30);
    await check('a finished reasoning item says Thought and unfolds on click', 'document.querySelector("#pane .chat-reasoning-row > button").textContent==="Thought"&&document.querySelector("#pane .chat-reasoning-row p").textContent==="Weighing the options."&&document.querySelector("#pane .chat-reasoning-row > button").getAttribute("aria-expanded")==="true"');
    await emit({ type: 'item', threadId: tid, item: { id: 'w1', kind: 'command', title: 'npm test', text: 'ok 12 tests', status: 'completed', exitCode: 0, streaming: false, createdAt: Date.now(), seq: 204, turnId: turn } });
    await emit({ type: 'item', threadId: tid, item: { id: 'w2', kind: 'tool', title: 'Read', detail: 'src/app.ts', text: '', status: 'completed', streaming: false, createdAt: Date.now(), seq: 205, turnId: turn } });
    await emit({ type: 'item', threadId: tid, item: { id: 'w3', kind: 'tool', title: 'Edit', detail: 'src/app.ts', text: 'applied 2 hunks', status: 'inProgress', streaming: true, createdAt: Date.now(), seq: 206, turnId: turn } });
    await delay(60);
    await check('consecutive tool calls are one line that says what they are, and that one still runs', '(()=>{const g=document.querySelector("#pane .chat-work-group");return (!!g&&!g.querySelector(".chat-work-entry")&&g.querySelector(".chat-work-group__toggle strong").textContent==="Running 1 command, reading 1 file, editing 1 file"&&!!g.querySelector(".chat-work-entry__running")&&document.querySelector("#pane .chat-working-row b").textContent==="Edit src/app.ts")||g?.textContent})()');
    await click('#pane .chat-work-group__toggle');
    await delay(30);
    await check('the group opens to every entry with their status marks; an entry without output has no fold', '(()=>{const g=document.querySelector("#pane .chat-work-group");const e=[...g.querySelectorAll(".chat-work-entry")];return e.length===3&&e[0].querySelector("strong").textContent==="npm test"&&e[1].querySelector("strong").textContent==="Read"&&e[1].querySelector("strong+span").textContent==="src/app.ts"&&!!e[0].querySelector(".chat-work-entry__status--completed")&&e[1].querySelector("button").disabled&&!e[0].querySelector("button").disabled})()');
    await click('#pane .chat-work-entry > button');
    await delay(30);
    await check('an entry opens to its output', 'document.querySelector("#pane .chat-work-entry pre").textContent==="ok 12 tests"');
    await screenshot('thread.png');

    await emit({ type: 'approval', threadId: tid, item: { id: 'ap1', kind: 'approval', text: '', streaming: false, createdAt: Date.now(), seq: 207, turnId: turn, approval: { requestId: 'req-1', kind: 'command', summary: 'Run `rm -rf dist`', detail: 'rm -rf dist', options: [{ id: 'allow', label: 'Allow once' }, { id: 'deny', label: 'Deny', destructive: true }] } } });
    await client.evaluate('__fixture.threads[' + JSON.stringify(tid) + '].status="waiting";__fixture.threads[' + JSON.stringify(tid) + '].pendingApprovals=1;__fixture.emit({type:"thread",thread:__fixture.summary(' + JSON.stringify(tid) + ')});__fixture.items[' + JSON.stringify(tid) + '].push({id:"ap1",kind:"approval",text:"",streaming:false,createdAt:Date.now(),seq:207,approval:{requestId:"req-1",kind:"command",summary:"Run `rm -rf dist`",detail:"rm -rf dist",options:[{id:"allow",label:"Allow once"},{id:"deny",label:"Deny",destructive:true}]}});true');
    await delay(60);
    await check('an approval card waits with its options and the sidebar says Approval', '(()=>{const c=document.querySelector("#pane .chat-approval-card");const b=[...c.querySelectorAll(".chat-approval-card__actions button")];return c.querySelector("strong").textContent==="Run `rm -rf dist`"&&c.querySelector(".chat-approval-card__detail").textContent==="rm -rf dist"&&b.map(x=>x.textContent).join("|")==="Allow once|Deny"&&b[1].classList.contains("chat-approval-card__destructive")&&document.querySelector("#side .sb-chat-row .sb-chat-status").textContent==="Approval"&&!!document.querySelector("#pane .chat-working-row")})()');
    await screenshot('approval.png');
    await click('#pane .chat-approval-card__actions button');
    await until('__fixture.calls.some(c=>c.op==="approve")', 'approve call');
    await delay(60);
    await check('choosing an option answers under the request id and the card shows the outcome', '(()=>{const a=__fixture.calls.find(c=>c.op==="approve");const c=document.querySelector("#pane .chat-approval-card");return a.input.requestId==="req-1"&&a.input.decision==="allow"&&a.input.id===' + JSON.stringify(tid) + '&&c.classList.contains("chat-approval-card--decided")&&c.querySelector(".chat-approval-card__outcome").textContent==="Allow once"&&!c.querySelector("button")&&document.querySelector("#side .sb-chat-row .sb-chat-status").textContent==="Working"})()');
    await emit({ type: 'item', threadId: tid, item: { id: 'e1', kind: 'error', text: 'Rate limited; retrying', streaming: false, createdAt: Date.now(), seq: 208, turnId: turn } });
    await emit({ type: 'item', threadId: tid, item: { id: 'n1', kind: 'note', text: 'Model fell back to Sonnet', streaming: false, createdAt: Date.now(), seq: 209, turnId: turn } });
    await emit({ type: 'item', threadId: tid, item: { id: 'a3', kind: 'assistant', text: '', streaming: false, createdAt: Date.now(), seq: 210, turnId: turn } });
    await delay(60);
    await check('error and note rows render; an empty assistant item renders nothing', 'document.querySelector("#pane .chat-error-row").getAttribute("role")==="alert"&&document.querySelector("#pane .chat-error-row span").textContent==="Rate limited; retrying"&&document.querySelector("#pane .chat-note-row").textContent==="Model fell back to Sonnet"&&document.querySelectorAll("#pane .chat-assistant-row").length===2');
    await click('#pane .asg-stop');
    await until('__fixture.calls.some(c=>c.op==="cancel")', 'cancel call');
    await until('!document.querySelector("#pane .chat-working-row")', 'working row gone after interrupt');
    await check('Stop cancels the turn; Send returns, streaming items settle, the sidebar shows the age', '(()=>{const r=[__fixture.calls.find(c=>c.op==="cancel").input.id===' + JSON.stringify(tid) + ',!document.querySelector("#pane .asg-stop"),getComputedStyle(document.querySelector("#pane .asg-send")).display!=="none",document.querySelector("#pane textarea").placeholder==="Ask anything\u2026",!document.querySelector("#pane .chat-work-entry__running"),document.querySelector("#side .sb-chat-row.is-selected .sb-chat-status").textContent==="now",!document.querySelector("#side .sb-chat-row.is-selected .sb-chat-status i")];return r.every(Boolean)||r})()');
    await emit({ type: 'item', threadId: tid, item: { id: 'src0', kind: 'assistant', text: 'No links in this one.', streaming: false, createdAt: Date.now(), seq: 230, turnId: turn } });
    await emit({ type: 'item', threadId: tid, item: { id: 'src1', kind: 'assistant', text: 'See [History of TJU](https://www.tju.edu.cn/history) and [the PKU page](https://pku.edu.cn/about "About PKU"); https://www.tju.edu.cn/history is the same link again.', streaming: false, createdAt: Date.now(), seq: 231, turnId: turn } });
    await delay(80);
    await check('an answer with links shows each site once as a chip plus View sources; an answer without links shows none', '(()=>{const rows=[...document.querySelectorAll("#pane .chat-assistant-row")];const last=rows[rows.length-1],prev=rows[rows.length-2];const chips=[...last.querySelectorAll(".chat-source-chip")];const view=[...last.querySelectorAll(".chat-row-action")].find(b=>b.textContent.includes("View sources"));const r=[chips.length===2,chips[0].querySelector("span:last-child").textContent==="History of TJU",chips[1].querySelector("span:last-child").textContent==="About PKU",chips[0].title.includes("https://www.tju.edu.cn/history"),!!view&&view.textContent==="View sources · 2",getComputedStyle(last.querySelector(".chat-row-actions")).opacity==="1",!prev.querySelector(".chat-source-chip"),!prev.querySelector(".chat-sources-panel")];return r.every(Boolean)||r})()');
    await client.evaluate('[...document.querySelectorAll("#pane .chat-assistant-row")].pop().querySelector(".chat-row-action[aria-label^=\\"View sources\\"]").click();true');
    await delay(80);
    await check('View sources opens a panel listing every link as a pressable row: site above title, address on hover', '(()=>{const p=document.querySelector("#pane .chat-sources-panel");if(!p)return "no panel";const rows=[...p.querySelectorAll(".chat-sources-panel__list > button")];const r=[p.querySelector(".chat-sources-panel__title").textContent==="Sources · 2",rows.length===2,rows[0].querySelector(".chat-source-site").textContent.endsWith("tju.edu.cn"),rows[0].querySelector(".chat-source-title").textContent==="History of TJU",rows[0].title==="https://www.tju.edu.cn/history",rows[1].querySelector(".chat-source-site").textContent.endsWith("pku.edu.cn"),rows[1].querySelector(".chat-source-title").textContent==="About PKU",getComputedStyle(p).position==="absolute"];return r.every(Boolean)||r})()');
    await screenshot('sources.png');
    await click('#pane .chat-sources-panel > header > button');
    await delay(60);
    await check('closing the panel removes it', '!document.querySelector("#pane .chat-sources-panel")');
    await check('the last answer offers Try again naming the model used; earlier answers do not', '(()=>{const rows=[...document.querySelectorAll("#pane .chat-assistant-row")];const last=rows[rows.length-1],prev=rows[rows.length-2];const b=last.querySelector(".chat-row-action[aria-label^=\\"Try again\\"]");return !!b&&!b.disabled&&/used Claude Opus 5$/.test(b.getAttribute("aria-label"))&&!prev.querySelector(".chat-row-action[aria-label^=\\"Try again\\"]")})()');
    const sendsBefore = await client.evaluate('__fixture.calls.filter(c=>c.op==="send").length');
    await client.evaluate('[...document.querySelectorAll("#pane .chat-assistant-row")].pop().querySelector(".chat-row-action[aria-label^=\\"Try again\\"]").click();true');
    await until('__fixture.calls.filter(c=>c.op==="send").length>' + sendsBefore, 'retry send');
    await check('Try again sends the person\'s last message to this thread again', '(()=>{const s=__fixture.calls.filter(c=>c.op==="send").pop();return s.input.id===' + JSON.stringify(tid) + '&&s.input.text==="Reply with the single word OK"})()');
    await until('!!document.querySelector("#pane .asg-stop")', 'the retry turn runs');
    await check('while the retry runs there is no Try again to press twice', '!document.querySelector("#pane .chat-row-action[aria-label^=\\"Try again\\"]")');
    await click('#pane .asg-stop');
    await until('!document.querySelector("#pane .chat-working-row")', 'working row gone after the retry was stopped');
    await check('configuration is live again between turns and goes through configure', '(()=>{return !document.querySelector(' + JSON.stringify(chip('Model')) + ').disabled&&document.querySelector(' + JSON.stringify(chip('Provider')) + ').disabled===false})()');
    await click(chip('Permissions'));
    await delay(60);
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Read only").click();true');
    await until('__fixture.calls.some(c=>c.op==="configure")', 'configure call');
    await delay(60);
    await check('a chip change on a saved thread is a configure op and the chip follows the answer', '__fixture.calls.find(c=>c.op==="configure").input.mode==="readOnly"&&document.querySelector(' + sel('Permissions', ' .asg-chip-label') + ').textContent==="Read only"');
    await emit({ type: 'turn', threadId: tid, turnId: turn, status: 'completed', usage: { inputTokens: 900, outputTokens: 350, costUsd: 0.01 } });
    await delay(60);
    await check('usage text appears in the composer footer', 'document.querySelector("#pane .chat-usage-trigger").textContent==="1.3k total tokens"');
    await click('#pane .chat-usage-trigger');
    await until('!!document.querySelector(".chat-usage-popover")','exact token breakdown');
    await check('the token breakdown identifies this chat and shows exact input, output and total', '(()=>{const p=document.querySelector(".chat-usage-popover");return p.textContent.includes("This chat")&&[...p.querySelectorAll("dd")].map(e=>e.textContent).join("|")==="900|350|1,250"&&p.textContent.includes("Repeated and cached input")})()');
    await client.evaluate('__fixture.store.getState().select("saved3");true');
    await until('document.querySelector("#pane .chat-usage-trigger")?.textContent==="Tokens unavailable"','unknown usage stays distinct from zero');
    await check('switching to another chat closes the old breakdown and does not invent zero usage', '!document.querySelector(".chat-usage-popover")&&document.querySelector("#pane .chat-usage-trigger").title.includes("has not reported")');
    await client.evaluate(`(()=>{const f=__fixture;f.threads.saved3.cwd=f.threads[${JSON.stringify(tid)}].cwd;f.threads.saved3.usage={inputTokens:11125,outputTokens:375,costUsd:null};f.emit({type:'thread',thread:f.summary('saved3')});return true;})()`);
    await until('document.querySelector("#pane .chat-usage-trigger")?.textContent==="11.5k total tokens"','second chat has its own total');
    await emit({type:'turn',threadId:tid,turnId:turn,status:'completed',usage:{inputTokens:141969,outputTokens:1483,costUsd:0.5034095}});
    await delay(50);
    await check('usage arriving for another chat in the same folder cannot change the selected counter', 'document.querySelector("#pane .chat-usage-trigger").textContent==="11.5k total tokens"');
    await emit({type:'turn',threadId:tid,turnId:turn,status:'completed',usage:{inputTokens:141969,outputTokens:1483,costUsd:0.5034095}});
    await client.evaluate(`__fixture.store.getState().select(${JSON.stringify(tid)});true`);
    await until('document.querySelector("#pane .chat-usage-trigger")?.textContent==="143.5k total tokens"','original chat restores its own total');
    await check('switching back restores the original total and repeated usage events do not add it twice', 'document.querySelector("#pane .chat-usage-trigger").title.includes("143,452")&&document.querySelector("#pane .chat-usage-trigger").title.includes("141,969")');
    await click('#pane .chat-usage-trigger');
    await until('!!document.querySelector(".chat-usage-popover")','verified screenshot usage detail');
    await screenshot('tokens-this-chat.png');
    await click('#pane .chat-usage-trigger');

    await emit({ type: 'turn', threadId: tid, turnId: 'turn-x', status: 'failed', error: 'The CLI exited with code 1' });
    await delay(60);
    await check('a failed turn shows an inline error with dismiss and the sidebar says Failed in the danger colour', '(()=>{const e=document.querySelector("#pane .chat-inline-error");const s=document.querySelector("#side .sb-chat-row .sb-chat-status");const probe=document.createElement("span");probe.style.color="var(--danger)";document.body.appendChild(probe);const danger=getComputedStyle(probe).color;probe.remove();const r=[e.querySelector("span").textContent==="The CLI exited with code 1",!!e.querySelector("button[aria-label=\\"Dismiss chat error\\"]"),s.textContent==="Failed",s.classList.contains("is-failed"),getComputedStyle(s).color===danger];return r.every(Boolean)||r})()');
    await click('#pane .chat-inline-error button');
    await delay(30);
    await check('dismiss hides the inline error', '!document.querySelector("#pane .chat-inline-error")');
    await client.evaluate('__fixture.beforeDraft=__fixture.calls.filter(c=>c.op==="draft").length;true');
    await edit('Half a thought');
    await delay(800);
    await check('a paused edit saves the draft with the saved revision, and the ACK advances it', '(()=>{const d=__fixture.calls.filter(c=>c.op==="draft");const last=d[d.length-1];return d.length>__fixture.beforeDraft&&last.input.id===' + JSON.stringify(tid) + '&&last.input.draft==="Half a thought"&&__fixture.savedDraft[' + JSON.stringify(tid) + ']==="Half a thought"&&document.querySelector("#pane textarea").value==="Half a thought"})()');
    await client.evaluate('__fixture.revisions[' + JSON.stringify(tid) + ']++;true');
    await edit('Half a thought, revised');
    await delay(800);
    await check('a draft changed elsewhere is refused and the person is told, keeping their text', 'document.body.innerText.includes("Draft changed in another window")&&document.querySelector("#pane textarea").value==="Half a thought, revised"&&__fixture.savedDraft[' + JSON.stringify(tid) + ']==="Half a thought"&&__fixture.drafts.hasUnsavedAgentDrafts()');
    await check('a conflicting draft cannot be sent', '(()=>{const before=__fixture.calls.filter(c=>c.op==="send").length;const send=document.querySelector("#pane .asg-send");send.click();return send.disabled&&__fixture.calls.filter(c=>c.op==="send").length===before})()');
    await client.evaluate('[...document.querySelectorAll("#pane .chat-composer-note button")].find(b=>b.textContent==="Reload saved draft").click();true');
    await until('document.querySelector("#pane textarea")?.value==="Half a thought"', 'reload adopts the saved draft');
    await check('confirmed reload adopts the saved text and clears the conflict', '__fixture.confirmCalls===1&&!__fixture.drafts.hasUnsavedAgentDrafts()&&!document.body.innerText.includes("Draft changed in another window")');
    await client.evaluate('__fixture.failSend=true;true');
    await edit('Keep me');
    await delay(700);
    await click('#pane .asg-send');
    await until('!!document.querySelector("#pane .chat-inline-error")', 'send failure shown');
    await check('a refused send keeps the draft and says why', 'document.querySelector("#pane textarea").value==="Keep me"&&document.querySelector("#pane .chat-inline-error span").textContent==="Fixture refused the message"');
    await client.evaluate('__fixture.failSend=false;true');
    await click('#pane .chat-inline-error button');

    await check('saved threads carry provider label and status words', '(()=>{const rows=[...document.querySelectorAll("#side .sb-chat-row")];const by=t=>rows.find(r=>r.querySelector("strong").textContent===t);return by("Rename the helpers").querySelector(".sb-chat-status").textContent==="Working"&&by("Add the login page").querySelector(".sb-chat-meta").textContent==="Codex"&&by("Add the login page").querySelector(".sb-chat-status").textContent==="Approval"&&by("Why does the build fail").querySelector(".sb-chat-status").textContent==="Failed"&&document.querySelector("#side .sb-head-count").textContent==="4"})()');
    await client.evaluate('(()=>{const row=[...document.querySelectorAll("#side .sb-chat-row")].find(r=>r.querySelector("strong").textContent==="Rename the helpers");row.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:120,clientY:300}));return true})()');
    await until('!!document.querySelector(".zenith-ctx-menu")', 'context menu');
    await check('right-click offers Rename… and Delete', 'JSON.stringify([...document.querySelectorAll(".zenith-ctx-item-label")].map(e=>e.textContent))===JSON.stringify(["Rename\u2026","Delete"])');
    await client.evaluate('[...document.querySelectorAll(".zenith-ctx-item")].find(e=>e.textContent.includes("Rename")).click();true');
    await until('!!document.querySelector("#side .sb-chat-rename input")', 'rename form');
    await client.evaluate('(()=>{const e=document.querySelector("#side .sb-chat-rename input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"Helpers, renamed");e.dispatchEvent(new Event("input",{bubbles:true}));e.form.requestSubmit();return true})()');
    await until('__fixture.calls.some(c=>c.op==="rename")', 'rename call');
    await delay(60);
    await check('the inline form renames through the shell and the row follows', '__fixture.calls.find(c=>c.op==="rename").input.title==="Helpers, renamed"&&[...document.querySelectorAll("#side .sb-chat-row strong")].some(e=>e.textContent==="Helpers, renamed")&&!document.querySelector("#side .sb-chat-rename")');
    await client.evaluate('(()=>{const row=[...document.querySelectorAll("#side .sb-chat-row")].find(r=>r.querySelector("strong").textContent==="Helpers, renamed");row.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:120,clientY:300}));return true})()');
    await until('!!document.querySelector(".zenith-ctx-menu")', 'context menu again');
    await client.evaluate('[...document.querySelectorAll(".zenith-ctx-item")].find(e=>e.textContent.includes("Delete")).click();true');
    await until('!!document.querySelector(".chat-delete-confirmation:modal")', 'in-app delete confirmation');
    await check('Delete asks first in the app and identifies the exact conversation', '(()=>{const dialog=document.querySelector(".chat-delete-confirmation:modal");return dialog.querySelector("h2").textContent==="Delete chat"&&dialog.querySelector(".cdc-message").textContent.includes("Helpers, renamed")&&dialog.querySelector(".cdc-message").textContent.includes("permanently deleted")&&!__fixture.calls.some(c=>c.op==="delete")})()');
    await click('.chat-delete-confirmation .cdc-cancel');
    await until('!document.querySelector(".chat-delete-confirmation")&&!document.querySelector("#side .sb-chat-delete").disabled', 'cancelled deletion');
    await check('Cancel keeps the thread without opening a shell confirmation', '__fixture.confirmCalls===1&&!__fixture.calls.some(c=>c.op==="delete")&&document.querySelectorAll("#side .sb-chat-row").length===4');
    await client.evaluate('(()=>{const row=[...document.querySelectorAll("#side .sb-chat-row")].find(r=>r.querySelector("strong").textContent==="Helpers, renamed");row.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:120,clientY:300}));return true})()');
    await until('!!document.querySelector(".zenith-ctx-menu")', 'context menu for delete');
    await client.evaluate('[...document.querySelectorAll(".zenith-ctx-item")].find(e=>e.textContent.includes("Delete")).click();true');
    await until('!!document.querySelector(".chat-delete-confirmation:modal")', 'confirmed deletion');
    await client.evaluate('__fixture.deferDelete=true;true');
    await click('.chat-delete-confirmation .cdc-delete');
    await until('typeof __fixture.releaseDelete==="function"', 'native delete awaiting acknowledgement');
    await check('the running thread stays visible until its exact native delete acknowledges', '(()=>{const deletes=__fixture.calls.filter(c=>c.op==="delete");return deletes.length===1&&deletes[0].input.id==="saved1"&&!__fixture.calls.some(c=>c.op==="cancel"&&c.input.id==="saved1")&&!!__fixture.store.getState().threads.saved1&&document.querySelectorAll("#side .sb-chat-row").length===4})()');
    await client.evaluate('__fixture.deferDelete=false;__fixture.releaseDelete();true');
    await until('document.querySelectorAll("#side .sb-chat-row").length===3', 'acknowledged deletion removes row');
    await check('acknowledged native deletion removes only the requested thread', '!__fixture.store.getState().threads.saved1&&!!__fixture.store.getState().threads.saved2&&!!__fixture.store.getState().threads.saved3');
    await client.evaluate('[...document.querySelectorAll("#side .sb-chat-row")].find(r=>r.querySelector("strong").textContent==="Add the login page").click();true');
    await until('document.querySelector("#pane .chat-user-row p")?.textContent==="Add the login page"', 'clicking a row opens it in the pane');
    await check('clicking a row opens SpaleChat on that thread and marks it selected', '__fixture.opened.includes("saved2")&&document.querySelector("#side .sb-chat-row.is-selected strong").textContent==="Add the login page"&&document.querySelector(' + sel('Provider', ' .asg-chip-label') + ').textContent==="Codex"');
    await click('#side .sb-head-add');
    await until('__fixture.opened.filter(x=>x&&x.startsWith("new")).length===1', 'new chat opened');
    await until('!!document.querySelector("#pane .chat-draft-hero")', 'draft state of the new thread');
    await check('+ creates a draft thread with the remembered provider and folder and live chips', '(()=>{const creates=__fixture.calls.filter(c=>c.op==="create");const last=creates[creates.length-1];return creates.length===2&&last.input.provider==="claude"&&last.input.cwd==="D:/fixture/other-folder"&&!!document.querySelector("#pane .chat-draft-hero")&&!document.querySelector(' + JSON.stringify(chip('Model')) + ').disabled&&document.querySelector("#side .sb-chat-row.is-selected .sb-chat-status").textContent==="Draft"&&document.querySelector("#side .sb-chat-row.is-selected strong").textContent==="New chat"})()');
    await check('a draft thread’s provider is open between turns', '!document.querySelector(' + JSON.stringify(chip('Provider')) + ').disabled&&!document.querySelector(' + sel('Provider', ' .asg-chip-lock') + ')');
    await click(chip('Provider'));
    await delay(60);
    await client.evaluate('[...document.querySelectorAll(".asg-menu-row")].find(r=>r.querySelector(".asg-menu-row-title").textContent==="Codex").click();true');
    await until('__fixture.calls.some(c=>c.op==="configure"&&c.input.provider==="codex")', 'configure carries the new provider');
    await until('document.querySelector(' + sel('Provider', ' .asg-chip-label') + ').textContent==="Codex"', 'provider chip follows the shell');
    await check('picking another agent on a draft thread goes through configure with model, effort and plan reset', '(()=>{const c=[...__fixture.calls].reverse().find(c=>c.op==="configure"&&c.input.provider==="codex");return c.input.model===null&&c.input.effort===null&&c.input.mode==="ask"&&c.input.plan===false&&!document.querySelector("#pane .asg-chip-toggle")&&document.querySelector(' + sel('Model', ' .asg-chip-label') + ').textContent==="Automatic · GPT-6-Astra"})()');
    await screenshot('sidebar.png');
    await client.evaluate('__fixture.renderSide(true);true');
    await until('!!document.querySelector("#side .sb-chats-rail-btn")', 'collapsed rail');
    await check('the collapsed rail is one chat mark that opens SpaleChat', '(()=>{const before=__fixture.opened.length;document.querySelector("#side .sb-chats-rail-btn").click();return document.querySelectorAll("#side .sb-chat-row").length===0&&!!document.querySelector("#side .sb-chats-rail-btn svg")&&__fixture.opened.length===before+1&&__fixture.opened[__fixture.opened.length-1]===null})()');
    await client.evaluate('__fixture.renderSide(false);true');
    await client.evaluate(`(()=>{
      const f=__fixture;f.store.getState().select(null);
      const base=window.spalestudio.chatThreads;f.files={};f.pending={};f.savedFiles=[];
      f.png=${JSON.stringify(process.env.SPALE_CHAT_IMAGE_FIXTURE ? fs.readFileSync(process.env.SPALE_CHAT_IMAGE_FIXTURE).toString('base64') : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')};
      window.spalestudio.systemSaveFile=async opts=>{f.savedFiles.push(opts.defaultName);return 'D:/exports/'+opts.defaultName;};
      window.spalestudio.fsWriteFile=async(path,text)=>{f.savedFiles.push({path,text});return {success:true};};
      window.spalestudio.chatThreads=async(op,input)=>{
        if(op==='attach'){
          f.calls.push({op,input});await new Promise(r=>setTimeout(r,30));
          if(f.blockUploads)await new Promise(r=>{f.releaseUpload=r;});
          if(f.failUpload)return {ok:false,error:'Fixture upload failed'};
          const id='file-'+Object.keys(f.files).length;const a={id,name:input.name||'tree.txt',path:'D:/stored/'+id,mimeType:input.name?.endsWith('.png')?'image/png':'text/plain',size:input.data?atob(input.data).length:12};
          f.files[id]=a;(f.pending[input.id]??=[]).push(a);return {ok:true,attachment:a};
        }
        if(op==='detach'){f.calls.push({op,input});f.pending[input.id]=f.pending[input.id].filter(a=>a.id!==input.attachmentId);return {ok:true};}
        if(op==='attachment'){f.calls.push({op,input});return {ok:true,dataUrl:f.files[input.attachmentId]?.mimeType==='image/png'?'data:image/png;base64,'+f.png:null,text:'fixture file'};}
        if(op==='artifact'){f.calls.push({op,input});const a={id:'output-'+input.path,name:input.path,path:'D:/stored/'+input.path,mimeType:input.path.endsWith('.png')?'image/png':'text/plain',size:120,sourcePath:input.path};f.files[a.id]=a;return {ok:true,attachment:a};}
        if(op==='saveAttachment'){f.calls.push({op,input});return {ok:true};}
        const result=await base(op,input);
        if(op==='get'&&result.thread)result.thread.draftAttachments=f.pending[input.id]||[];
        if(op==='send'&&result.ok){const u=f.items[input.id].at(-1);u.attachments=(input.attachments||[]).map(id=>f.files[id]);f.pending[input.id]=[];if(f.emitBeforeAck){f.emit({type:'item',threadId:input.id,item:u});f.emit({type:'turn',threadId:input.id,turnId:result.turnId,status:'started'});await new Promise(r=>setTimeout(r,50));}}
        return result;
      };return true;
    })()`);
    await until('!!document.querySelector("#pane .chat-draft-hero")', 'fresh attachment composer');
    await check('the attachment affordance uses the existing chip styling', 'document.querySelector("#pane .chat-attach-button").classList.contains("asg-chip")');
    await client.evaluate(`(()=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob(__fixture.png),x=>x.charCodeAt(0))],'reference.png',{type:'image/png'}));d.items.add(new File(['hello'],'notes.txt',{type:'text/plain'}));document.querySelector('#pane .chat-surface').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));return true;})()`);
    await until('document.querySelectorAll("#pane .chat-attachment-strip .chat-file").length===2&&!document.querySelector("#pane .chat-file-upload")','dropped image and file saved');
    await check('real drop uploads bytes and enables attachment-only send', '__fixture.calls.filter(c=>c.op==="attach").length===2&&__fixture.calls.find(c=>c.op==="attach").input.data===__fixture.png&&!document.querySelector("#pane .asg-send").disabled');
    await until('document.querySelector("#pane .chat-file-name img")?.naturalWidth>0','image thumbnail');
    await screenshot('attachments-draft.png');
    await click('#pane button[aria-label="Remove notes.txt"]');
    await until('document.querySelectorAll("#pane .chat-attachment-strip .chat-file").length===1','remove attachment');
    await client.evaluate(`(()=>{const d=new DataTransfer();d.items.add(new File(['pasted'],'clipboard.txt',{type:'text/plain'}));document.querySelector('#pane textarea').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}));return true;})()`);
    await until('document.querySelectorAll("#pane .chat-attachment-strip .chat-file").length===2&&!document.querySelector("#pane .chat-file-upload")','clipboard attachment');
    await client.evaluate('__fixture.attachTid=__fixture.store.getState().selectedId;__fixture.failSend=true;true');
    await click('#pane .asg-send');
    await until('document.querySelector("#pane .chat-inline-error")?.textContent.includes("Fixture refused")','attachment send failure');
    await check('failed send preserves both attachments', '__fixture.store.getState().attachments[__fixture.attachTid].length===2');
    await client.evaluate('__fixture.failSend=false;true');
    await click('#pane .asg-send');
    await until('!!document.querySelector("#pane .asg-stop")','attachment-only send running');
    await check('sent image and file render in the user message, clearing only sent attachments', 'document.querySelectorAll("#pane .chat-user-row .chat-file").length===2&&__fixture.store.getState().attachments[__fixture.attachTid].length===0&&__fixture.calls.filter(c=>c.op==="send").at(-1).input.attachments.length===2');
    await click('#pane .asg-stop');
    await until('!document.querySelector("#pane .asg-stop")','finish attachment turn');
    await client.evaluate(String.raw`(()=>{const f=__fixture;const id=f.attachTid;const item=f.push(id,{id:'rich-output',kind:'assistant',text:'Created the files.\n\n![Result](result.png)\n\n[Notes](report.txt)\n\n'+String.fromCharCode(96).repeat(3)+'svg\n<svg xmlns="http://www.w3.org/2000/svg" width="420" height="180" viewBox="0 0 420 180"><rect width="420" height="180" rx="12" fill="#191919"/><rect x="30" y="55" width="130" height="70" rx="12" fill="#262d40" stroke="#5c8fff"/><path d="M165 90H250" stroke="#5c8fff" stroke-width="2"/><rect x="260" y="55" width="130" height="70" rx="12" fill="#262d40" stroke="#5c8fff"/><text x="95" y="96" fill="white" font-family="sans-serif" font-size="16" text-anchor="middle">Input</text><text x="325" y="96" fill="white" font-family="sans-serif" font-size="16" text-anchor="middle">Output</text><script>window.__sketchXss=true</script></svg>\n'+String.fromCharCode(96).repeat(3)});f.emit({type:'item',threadId:id,item});return true;})()`);
    await until('document.querySelectorAll("#pane .chat-artifacts .chat-file").length===3','image, downloadable file and SVG sketch');
    await check('SVG sketch is an image; its script cannot run in the app', '!!document.querySelector("#pane .chat-sketch img")&&!window.__sketchXss&&document.querySelector("#pane .chat-sketch img").src.startsWith("blob:")');
    await click('#pane button[aria-label="Save report.txt"]');
    await until('__fixture.calls.some(c=>c.op==="saveAttachment")','native Save As operation');
    await check('saving output uses native dialog and thread-scoped attachment id', '__fixture.savedFiles.includes("report.txt")&&__fixture.calls.find(c=>c.op==="saveAttachment").input.id===__fixture.attachTid');
    await click('#pane button[aria-label="Preview sketch-1.svg"]');
    await until('!!document.querySelector("#pane dialog[open]")','sketch preview dialog');
    await check('sketch preview opens without replacing the transcript', '!!document.querySelector("#pane .chat-transcript")&&document.querySelector("#pane dialog img").src.startsWith("blob:")');
    await click('#pane button[aria-label="Close preview"]');
    await screenshot('attachments-output.png');
    await client.call('Emulation.setDeviceMetricsOverride',{width:760,height:900,deviceScaleFactor:1,mobile:false});
    await delay(80);
    await check('attachment cards fit a narrow chat pane', '(()=>{const p=document.querySelector("#pane").getBoundingClientRect();return [...document.querySelectorAll("#pane .chat-file")].every(e=>e.getBoundingClientRect().right<=p.right)})()');
    await screenshot('attachments-narrow.png');


    await client.call('Emulation.setDeviceMetricsOverride',{width:1200,height:900,deviceScaleFactor:1,mobile:false});
    await client.evaluate('__fixture.store.getState().select(null);__fixture.blockUploads=true;__fixture.sendCount=__fixture.calls.filter(c=>c.op==="send").length;true');
    await until('!!document.querySelector("#pane .chat-draft-hero")','fresh slow-upload composer');
    await client.evaluate(`(()=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob(__fixture.png),x=>x.charCodeAt(0))],'screenshot.png',{type:'image/png'}));document.querySelector('#pane .chat-surface').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));return true;})()`);
    await until('!!__fixture.releaseUpload&&!!document.querySelector("#pane .chat-file-upload")','pending upload staged');
    await client.evaluate(`(()=>{const t=document.querySelector('#pane textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Take a look at this screenshot.');t.dispatchEvent(new Event('input',{bubbles:true}));__fixture.slowTid=__fixture.store.getState().selectedId;return true;})()`);
    await until('!document.querySelector("#pane .asg-send").disabled','send available during upload');
    await click('#pane .asg-send');
    await until('document.querySelector("#pane .chat-user-images img")?.naturalWidth>0&&document.querySelector("#pane .chat-upload-status")?.textContent.includes("Uploading")','immediate outgoing image');
    await check('send immediately shows the image and text while upload is blocked', 'document.querySelector("#pane .chat-user-row").textContent.includes("Take a look at this screenshot.")&&document.querySelector("#pane textarea").value===""&&__fixture.calls.filter(c=>c.op==="send").length===__fixture.sendCount&&!document.querySelector("#pane .chat-working-row")');
    await check('the upload status sits below the image aligned to the same right edge', '(()=>{const i=document.querySelector("#pane .chat-file--message").getBoundingClientRect(),s=document.querySelector("#pane .chat-upload-status").getBoundingClientRect();return s.top>=i.bottom-1&&Math.abs(s.right-i.right)<2})()');
    await screenshot('images-uploading.png');
    await client.evaluate('__fixture.store.getState().select("saved3");true');
    await delay(30);
    await client.evaluate('__fixture.store.getState().select(__fixture.slowTid);true');
    await until('document.querySelector("#pane .chat-upload-status")?.textContent.includes("Uploading")','outgoing message survives switching chats');
    await client.evaluate('__fixture.blockUploads=false;__fixture.emitBeforeAck=true;__fixture.releaseUpload();true');
    await until('!!document.querySelector("#pane .asg-stop")&&!document.querySelector("#pane .chat-upload-status")','upload finishes before the model starts');
    await check('native acknowledgement replaces the pending row without a duplicate', 'document.querySelectorAll("#pane .chat-user-row").length===1&&!!document.querySelector("#pane .chat-file--message img")&&__fixture.calls.filter(c=>c.op==="send").length===__fixture.sendCount+1&&__fixture.calls.filter(c=>c.op==="send").at(-1).input.attachments.length===1');
    await until('document.querySelector("#pane .chat-file--message img")?.naturalWidth>0','sent image preview');
    await screenshot('images-sent.png');
    await click('#pane .asg-stop');
    await until('!document.querySelector("#pane .asg-stop")','finish slow-upload turn');
    await client.evaluate('__fixture.blockUploads=true;__fixture.failUpload=true;__fixture.releaseUpload=null;__fixture.sendCount=__fixture.calls.filter(c=>c.op==="send").length;true');
    await client.evaluate(`(()=>{const d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob(__fixture.png),x=>x.charCodeAt(0))],'retry.png',{type:'image/png'}));document.querySelector('#pane .chat-surface').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));return true;})()`);
    await until('!!__fixture.releaseUpload','failing upload staged');
    await client.evaluate(`(()=>{const t=document.querySelector('#pane textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Keep this draft if upload fails.');t.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
    await click('#pane .asg-send');
    await until('document.querySelector("#pane .chat-upload-status")?.textContent.includes("Uploading")','failing upload shown');
    await client.evaluate('__fixture.blockUploads=false;__fixture.releaseUpload();true');
    await until('document.querySelector("#pane .chat-inline-error")?.textContent.includes("Fixture upload failed")','upload failure reported');
    await check('failed upload restores text and image without calling the model', 'document.querySelector("#pane textarea").value==="Keep this draft if upload fails."&&__fixture.store.getState().attachments[__fixture.slowTid].length===1&&__fixture.calls.filter(c=>c.op==="send").length===__fixture.sendCount&&!__fixture.store.getState().outgoing[__fixture.slowTid]');
    await click('#pane button[aria-label="Remove retry.png"]');
    await client.evaluate('__fixture.failUpload=false;true');

    await client.evaluate('__fixture.preferences.setState(s=>({preferences:{...s.preferences,folder:undefined}}));__fixture.settings.setState(s=>({settings:{...s.settings,chat:{folder:""}}}));__fixture.picksBefore=__fixture.picks||0;__fixture.createsBefore=__fixture.calls.filter(c=>c.op==="create").length;true');
    await click('#side .sb-head-add');
    await until('__fixture.calls.filter(c=>c.op==="create").length>__fixture.createsBefore', 'a chat after the folder question');
    await check('with no chats folder saved, + asks once and the new chat starts in the chosen folder', '(()=>{const c=__fixture.calls.filter(c=>c.op==="create").pop();return (__fixture.picks||0)===__fixture.picksBefore+1&&c.input.cwd==="D:/fixture/other-folder"})()');
    await until('!!document.querySelector("#pane .chat-draft-hero")', 'the new chat is on screen');
    await delay(300);
    await client.evaluate('__fixture.preferences.setState(s=>({preferences:{...s.preferences,folder:"D:/fixture/project"}}));__fixture.settings.setState(s=>({settings:{...s.settings,chat:{folder:"D:/fixture/project"}}}));__fixture.picksBefore=__fixture.picks||0;__fixture.createsBefore=__fixture.calls.filter(c=>c.op==="create").length;true');
    await click('#side .sb-head-add');
    await delay(700);
    await check('with a chats folder saved, + does not ask and starts there', '(()=>{const c=__fixture.calls.filter(c=>c.op==="create").pop();return __fixture.calls.filter(c=>c.op==="create").length===__fixture.createsBefore+1&&(__fixture.picks||0)===__fixture.picksBefore&&c.input.cwd==="D:/fixture/project"})()');

    await client.evaluate('__fixture.paneRoot.unmount();__fixture.sideRoot.unmount();true');
    await delay(50);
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
