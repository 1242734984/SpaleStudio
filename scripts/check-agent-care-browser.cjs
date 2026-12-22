const { inBrowser } = require('./fixture-browser.cjs');

const page = String.raw`
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/settings.css';
const f=window.__fixture={calls:[],asked:0,written:[],listeners:new Set()};
const model=(id,label)=>({id,label,isDefault:true,efforts:[]});
const on=(provider,label,models)=>({provider,label,installed:true,modelsSource:'catalogue',models,modes:['ask','fullAccess'],supportsPlan:false,supportsResume:true,checkedAt:1});
const off=(provider,label,reason)=>({provider,label,installed:false,modelsSource:'none',models:[],modes:[],supportsPlan:false,supportsResume:false,checkedAt:1,reason});
f.providers=[on('claude','Claude Code',[model('opus','Opus')]),on('codex','Codex',[model('gpt-6','GPT-6')]),off('kimi','Kimi','Not installed'),off('cline','Cline','Not installed'),off('custom','Custom API','Not set up')];
f.found={claude:{file:'C:/fixture/claude.exe',resolvedFrom:'C:/Users/fixture/.local/bin/claude.exe'},codex:{file:'C:/fixture/codex.exe',resolvedFrom:'C:/fixture/codex.exe'}};
window.spalestudio=new Proxy({
 chatThreads:async(op,input)=>{f.calls.push({op,input});
  if(op==='providers'){f.asked++;return{ok:true,providers:structuredClone(f.providers)};}
  if(op==='list')return{ok:true,threads:[],more:false,nextBefore:null};
  if(op==='models')return{ok:true,...(f.providers.find(p=>p.provider===input.provider)||{})};
  return{ok:false,error:'Unknown op '+op};},
 onChatEvent:cb=>{f.listeners.add(cb);return()=>f.listeners.delete(cb);},
 cliResolve:async bin=>f.found[bin]??{error:'not found'},
 cliUpdateNow:async bin=>{f.calls.push({op:'updateNow',input:bin});await new Promise(r=>f.releaseUpdate=r);return{file:'C:/fixture/codex.exe',resolvedFrom:'C:/fixture/codex.exe',version:'0.180.0',updated:true};},
 terminalCreate:async input=>({id:'t'+(f.made=(f.made||0)+1),type:'terminal',name:input?.name??'Shell',cwd:'D:/fixture',shell:'powershell.exe',createdAt:Date.now(),isActive:true}),
 terminalStart:async id=>{f.calls.push({op:'start',input:id});return{ok:true};},
 terminalWrite:async(id,data)=>{f.written.push({id,data});return true;},
 fsListNames:async()=>[],showConfirmDialog:async()=>true,
 secretsList:async()=>[],
},{get(target,key){if(key in target)return target[key];if(typeof key!=='string'||key==='then'||key==='toJSON')return undefined;return(...args)=>{f.calls.push({op:key,input:args[0]});return key.startsWith('on')?()=>{}:Promise.resolve(null);};}});
f.installs=(await import('/stores/cli-install-store.ts')).useCliInstallStore;
f.toasts=(await import('/stores/toast-store.ts')).useToastStore;
const {ChatPane}=await import('/components/chat/ChatPane.tsx');
const root=document.getElementById('root');root.style.cssText='display:flex;height:100vh';
createRoot(root).render(React.createElement(ChatPane,{threadId:null,onCreated:()=>{}}));
f.chip=()=>document.querySelector('.asg-chip[aria-label="Provider"]');
f.rows=()=>[...document.querySelectorAll('.asg-menu-item')];
f.row=title=>f.rows().find(r=>r.querySelector('.asg-menu-row-title').textContent===title);
f.word=title=>{const r=f.row(title);return r?[r.querySelector('.asg-menu-row-detail')?.textContent??'',r.querySelector('.asg-menu-row-action')?.textContent??'',r.querySelector('.agent-cli-update')?.getAttribute('aria-label')??''].join('|'):'missing';};
f.command=()=>{const code=atob(/-EncodedCommand (\S+)/.exec(f.written[0].data)[1]);return code.replace(/\0/g,'');};
f.open=()=>{if(!f.rows().length)f.chip().click();return true;};
f.ready=true;
`;

void inBrowser({
  name: 'agent-care', port: 5237, module: page, viewport: [1180, 860], packages: ['lucide-react', 'zustand', '@xterm/xterm', '@xterm/addon-serialize'],
  run: async ({ evaluate, settle, check, shot, press }) => {
    await settle('__fixture.chip()&&!__fixture.chip().disabled');
    await evaluate('__fixture.open()');
    await settle('__fixture.rows().length>=5');
    await check('Each agent says what can be done with it: update an installed one, install a missing one, add an API',
      `(()=>{const w=['Claude Code','Codex','Kimi','Cline','Custom API'].map(t=>__fixture.word(t));return (/\\|\\|Update Claude/.test(w[0])&&/\\|\\|Update Codex/.test(w[1])&&w[2]==='Not installed|Install|'&&w[3]==='Not installed|Install|'&&w[4]==='Your own model API|Add|')||JSON.stringify(w)})()`);
    await check('None of them is greyed out, and the menu ends with "Add a model API"',
      '(__fixture.rows().every(r=>!r.querySelector(".asg-menu-row").disabled)&&document.querySelector(".asg-menu-foot")?.textContent==="Add a model API")||document.querySelector(".asg-menu-foot")?.textContent||"no foot"');
    await shot('agent-menu', 'body');

    await evaluate('__fixture.row("Kimi").querySelector(".asg-menu-row").click();true');
    await settle('__fixture.written.length===1');
    await check('Install starts the installer in a terminal of its own and the menu stays open with its progress',
      '(()=>{const s=__fixture.installs.getState().installs.kimi;return (!!s&&!s.update&&__fixture.written[0].data.length>10&&!!document.querySelector(".agent-cli-progress .cli-install")&&__fixture.word("Kimi")==="Not installed|Installing…|"&&__fixture.row("Kimi").querySelector(".asg-menu-row").disabled)||JSON.stringify([s,__fixture.written,__fixture.toasts.getState().toasts])})()');
    await check('...and the agent in use has not changed', '/^Claude/.test(__fixture.chip().querySelector(".asg-chip-label").textContent)||__fixture.chip().textContent');
    await shot('installing', 'body');
    await evaluate('__fixture.providersBefore=__fixture.asked;__fixture.providers[2]={...__fixture.providers[0],provider:"kimi",label:"Kimi"};__fixture.installs.setState(s=>({installs:{...s.installs,kimi:{...s.installs.kimi,phase:"done"}}}));true');
    await settle('__fixture.asked>__fixture.providersBefore&&/Update Kimi/.test(__fixture.word("Kimi"))');
    await check('Once it is installed the list is read again and the agent can be chosen', '/\\|\\|Update Kimi/.test(__fixture.word("Kimi"))||__fixture.word("Kimi")');

    await evaluate('__fixture.row("Codex").querySelector(".agent-cli-update").click();true');
    await settle('!!__fixture.releaseUpdate');
    await check('Update says it is at work and cannot be pressed twice', '(()=>{const b=__fixture.row("Codex").querySelector(".agent-cli-update");return (b.disabled&&/^Updating Codex/.test(b.getAttribute("aria-label")))||b.outerHTML})()');
    await evaluate('__fixture.releaseUpdate();true');
    await settle('__fixture.toasts.getState().toasts.some(t=>/updated to 0\\.180\\.0/.test(t.message))');
    await check('...then says which version it is now, and reads its models again',
      '(__fixture.toasts.getState().toasts.some(t=>/Codex.* is updated to 0\\.180\\.0/.test(t.message))&&__fixture.calls.some(c=>c.op==="models"&&c.input.provider==="codex"&&c.input.force===true))||JSON.stringify(__fixture.toasts.getState().toasts)');

    await evaluate('__fixture.written.length=0;__fixture.row("Claude Code").querySelector(".agent-cli-update").click();true');
    await settle('__fixture.written.length===1');
    await check('Claude Code updates itself with its own command, in the copy that is used',
      '(/\\.local[\\\\/]bin[\\\\/]claude\\.exe\'? update/.test(__fixture.command())&&__fixture.installs.getState().installs.claude.update===true)||__fixture.command()');

    await evaluate('__fixture.open();true');
    await settle('__fixture.rows().length>=5');
    await evaluate('__fixture.row("Custom API").querySelector(".asg-menu-row").click();true');
    await settle('!!document.querySelector(".custom-api-dialog")');
    await check('Add opens the Custom APIs editor of Settings over the chat, with a new one started',
      '(__fixture.rows().length===0&&!!document.querySelector(".custom-api-dialog .custom-api-editor input"))||document.querySelector(".custom-api-dialog").innerHTML.slice(0,300)');
    await shot('custom-api', 'body');
    await press('Escape');
    await settle('!document.querySelector(".custom-api-dialog")');
    await check('Escape closes it', '!document.querySelector(".custom-api-dialog")');
  },
});
