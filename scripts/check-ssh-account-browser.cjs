const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),artifact=fs.mkdtempSync(path.join(os.tmpdir(),'spale-ssh-account-'));
const wait=ms=>new Promise(r=>setTimeout(r,ms));let server,browser,ws,seq=0,checks=0;
const pending=new Map(),errors=[];
// Settings > SSH as the app shows it, with SpaleStudio's side played by a fixture that keeps every call it gets.
const html=String.raw`<!doctype html><html data-theme="graphite"><head><meta charset="utf-8"><style>html,body,#root{margin:0}#root{width:760px;padding:16px}</style></head><body><div id="root"></div><script type="module">
import React from'react';import{createRoot}from'react-dom/client';
import'/styles/tokens.css';import'/styles/themes.css';import'/styles/global.css';import'/components/workspace/workspace-stage-styles.css';
const desk={name:'Desk',address:'192.168.50.3',dns:'',os:'windows',source:'starvpn',network:'StarVPN',ssh:true,user:null,studio:null};
const f=window.__fixture={asked:[],found:[desk],desk,tell:null,saved:null};
const base={
 sshDiscover:async()=>({tailscale:{installed:false},starvpn:{installed:true,running:true},networks:[],found:f.found}),
 sshAccount:async(reach)=>{f.asked.push((reach.user?reach.user+'@':'')+reach.host);return f.tell(reach);},
 saveSettings:async(partial)=>{f.saved=partial;},
 sshKeyPassphraseNeeded:async()=>({name:'id_ed25519',protected:false,unlocked:false}),
};
window.spalestudio=new Proxy(base,{get:(t,k)=>k in t?t[k]:typeof k==='string'&&k.startsWith('on')?()=>()=>{}:async()=>null});
const{SshSettingsPage}=await import('/components/workspace/SshSettingsPage.tsx');
const{useSettingsStore}=await import('/stores/settings-store.ts');
f.computers=()=>useSettingsStore.getState().settings.sshComputers??[];
f.save=(list)=>useSettingsStore.setState(s=>({settings:{...s.settings,sshComputers:list}}));
// The door: alex gets in, everybody else is turned away; with no account ssh tries sam, the one here.
f.door=async(reach)=>{const tried=reach.user||'sam';const host=/^desk$/i.test(reach.host)?'192.168.50.3':reach.host;return tried==='alex'?{host,user:'alex',state:'in',tried}:{host,user:reach.user,state:'refused',tried};};
f.tell=f.door;
f.root=createRoot(document.getElementById('root'));f.again=(key)=>f.root.render(React.createElement(SshSettingsPage,{key}));
f.text=()=>document.getElementById('root').textContent;
f.button=(label,within=document)=>[...within.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
f.type=(input,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));};
f.ask=()=>document.querySelector('.ssh-ask');f.form=()=>document.querySelector('.stg-ssh-form');
f.save([{id:'desk',name:'Desk',host:'192.168.50.3',user:''}]);f.again('first');
f.ready=true;
</script></body></html>`;
async function call(method,params={}){const id=++seq;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},15000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value;}
async function frames(){await wait(120);}
async function check(name,expression){assert.equal(await evaluate(expression),true,name+': '+await evaluate('__fixture.text()+" | "+JSON.stringify([__fixture.asked,__fixture.computers()])'));checks++;console.log('PASS '+name);}
async function shot(name){const result=await call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(artifact,name+'.png'),Buffer.from(result.data,'base64'));}
async function main(){
 const{createServer}=await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')).href);
 server=await createServer({configFile:path.join(root,'vite.renderer.config.ts'),cacheDir:path.join(artifact,'vite-cache'),server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error',optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react/jsx-dev-runtime','lucide-react','zustand','@xterm/xterm','@xterm/addon-fit','@xterm/addon-search','@xterm/addon-web-links','@xterm/addon-webgl','flexlayout-react']},plugins:[{name:'ssh-account-page',configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(req.url!=='/__ssh-account.html')return next();try{res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,html));}catch(e){next(e);}});}}]});await server.listen();
 const chrome=process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));assert(chrome,'Existing Chrome/Edge required');
 const profile=path.join(artifact,'profile');browser=spawn(chrome,['--headless=new','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--window-size=900,700','about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});browser.stderr.on('data',data=>fs.appendFileSync(path.join(artifact,'chrome.log'),data));
 let target;for(let i=0;i<80&&!target;i++){try{const port=Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');}catch{}if(!target)await wait(100);}assert(target,'Isolated test browser target');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});ws.onmessage=e=>{const p=JSON.parse(e.data);if(p.id){const a=pending.get(p.id);if(a){pending.delete(p.id);clearTimeout(a.timer);p.error?a.reject(Error(p.error.message)):a.resolve(p.result);}}else if(p.method==='Runtime.exceptionThrown')errors.push(p.params.exceptionDetails.exception?.description||p.params.exceptionDetails.text);};
 await call('Runtime.enable');await call('Page.enable');await call('Page.navigate',{url:server.resolvedUrls.local[0]+'__ssh-account.html'});for(let i=0;i<400;i++){if(errors.length||await evaluate('!!window.__fixture?.ready&&!!document.querySelector(".sss-row")'))break;await wait(80);}
 assert.deepEqual(errors,[]);await wait(300);
 await check('A computer saved without its account asks for it','!!__fixture.ask()&&__fixture.ask().textContent.includes("Your account on Desk")&&__fixture.ask().textContent.includes("your account name on this computer")');
 await check('It was tried once with the account here, and nothing was guessed','JSON.stringify(__fixture.asked)===JSON.stringify(["192.168.50.3"])&&__fixture.computers()[0].user===""');
 await shot('ask');
 await evaluate('__fixture.button("Look again").click()');await wait(300);
 await check('Looking again does not knock on it again','__fixture.asked.length===1');
 await evaluate('__fixture.type(__fixture.ask().querySelector("input"),"nobody")');await frames();await evaluate('__fixture.button("Save",__fixture.ask()).click()');await frames();
 await check('A name that is turned away is said and not kept','__fixture.ask().textContent.includes("Desk did not let nobody in with this computer’s key")&&__fixture.asked.at(-1)==="nobody@192.168.50.3"&&__fixture.computers()[0].user===""&&!!__fixture.button("Save anyway",__fixture.ask())');
 await shot('ask-refused');
 await evaluate('__fixture.type(__fixture.ask().querySelector("input"),"a b")');await frames();await evaluate('__fixture.button("Save",__fixture.ask()).click()');await frames();
 await check('What is no account name is not tried','__fixture.asked.length===2&&__fixture.ask().textContent.includes("Write the account name as you type it")');
 await evaluate('__fixture.type(__fixture.ask().querySelector("input"),"alex")');await frames();await evaluate('__fixture.button("Save",__fixture.ask()).click()');await frames();
 await check('The right one is kept and the question goes','!__fixture.ask()&&__fixture.computers()[0].user==="alex"&&__fixture.text().includes("alex@192.168.50.3")');
 await evaluate('__fixture.save([{id:"desk",name:"Desk",host:"192.168.50.3",user:""}]);__fixture.asked.length=0');await frames();
 await evaluate('__fixture.type(__fixture.ask().querySelector("input"),"kim")');await frames();await evaluate('__fixture.button("Save",__fixture.ask()).click()');await frames();await evaluate('__fixture.button("Save anyway",__fixture.ask()).click()');await frames();
 await check('A refused name sent a second time is kept as it is','__fixture.computers()[0].user==="kim"&&__fixture.asked.length===1');
 await evaluate('__fixture.save([{id:"desk",name:"Desk",host:"192.168.50.3",user:""}]);__fixture.asked.length=0;__fixture.found=[{...__fixture.desk,user:"alex"}];__fixture.button("Look again").click()');await wait(300);
 await check('An account known from before is filled in without knocking','__fixture.computers()[0].user==="alex"&&__fixture.asked.length===0&&!__fixture.ask()');
 await evaluate('__fixture.save([{id:"desk",name:"Desk",host:"192.168.50.3",user:"other"}])');await frames();
 await check('An account used here before is not called a mistake of the one saved','!__fixture.text().includes("says the account there is")');
 await evaluate('__fixture.found=[{...__fixture.desk,user:"alex",studio:"1.8.55"}];__fixture.button("Look again").click()');await wait(300);
 await check('What SpaleStudio there says still is','__fixture.text().includes("SpaleStudio on Desk says the account there is alex, not other.")');
 await evaluate('__fixture.save([]);__fixture.found=[__fixture.desk];__fixture.asked.length=0;__fixture.button("Look again").click()');await wait(300);
 await evaluate('__fixture.button("Add by address").click()');await frames();
 await evaluate('(()=>{const[address,name]=__fixture.form().querySelectorAll("input");__fixture.type(address,"Desk");__fixture.type(name,"Desk");})()');await frames();
 await evaluate('__fixture.button("Save computer").click()');await frames();
 await check('A name only StarVPN knows becomes its address, and the missing account is asked for before saving','__fixture.form().querySelector("input").value==="192.168.50.3"&&__fixture.form().textContent.includes("did not let sam in, your account name on this computer")&&__fixture.form().textContent.includes("name@192.168.50.3")&&__fixture.computers().length===0&&!!__fixture.button("Save anyway")');
 await shot('form-refused');
 await evaluate('__fixture.type(__fixture.form().querySelector("input"),"alex@desk")');await frames();
 await check('Writing another address takes the refusal away','!__fixture.form().textContent.includes("did not let")&&!!__fixture.button("Save computer")');
 await evaluate('__fixture.button("Save computer").click()');await frames();
 await check('With the account it is saved at that address','!__fixture.form()&&__fixture.computers().length===1&&__fixture.computers()[0].user==="alex"&&__fixture.computers()[0].host==="192.168.50.3"');
 await evaluate('__fixture.save([]);__fixture.tell=async()=>{throw Error("older build")};__fixture.button("Add by address").click()');await frames();
 await evaluate('(()=>{const[address,name]=__fixture.form().querySelectorAll("input");__fixture.type(address,"me@box-2");__fixture.type(name,"Box");})()');await frames();await evaluate('__fixture.button("Save computer").click()');await frames();
 await check('A native side that cannot tell saves it as typed','__fixture.computers()[0]?.user==="me"&&__fixture.computers()[0]?.host==="box-2"');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(artifact,'result.json'),JSON.stringify({pass:true,checks,errors},null,2));console.log(checks+' ssh account page checks passed; '+artifact);
}
main().catch(e=>{fs.writeFileSync(path.join(artifact,'result.json'),JSON.stringify({pass:false,checks,error:String(e),errors},null,2));console.error(e);process.exitCode=1;}).finally(async()=>{try{if(ws?.readyState===1)await call('Browser.close');}catch{}ws?.close();if(browser&&browser.exitCode===null)browser.kill();await server?.close();});
