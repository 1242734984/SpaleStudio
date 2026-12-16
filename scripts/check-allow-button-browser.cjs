// "Allow this action?": Allow is this one time, and the arrow beside it opens how far a yes may go: once, as long as
// the agent's session lasts, or always. How each is kept is tested in src-tauri/src/swarm_permissions.rs.
const { inBrowser, repo } = require('./fixture-browser.cjs');

const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';
import catalogue from '/@fs/__REPO__/src/shared/swarm-permissions.json';
const f=window.__fixture={decisions:[],events:new Set(),revision:0,requests:[],values:Object.fromEntries(catalogue.map(d=>[d.key,d.default]))};
f.snapshot=()=>structuredClone({revision:f.revision,values:f.values,requests:f.requests,connection:{available:true}});
f.emit=()=>{f.revision++;f.events.forEach(cb=>cb(f.snapshot()));return true;};
const base={swarmPermissionsGet:async()=>f.snapshot(),onSwarmPermissionsChanged:cb=>{f.events.add(cb);return()=>f.events.delete(cb);},
 swarmPermissionsDecide:async(id,allow,scope)=>{f.decisions.push([id,allow,scope]);const r=f.requests.find(r=>r.id===id);r.status=allow?'approved':'denied';if(allow&&scope==='always')f.values[r.key]='allow';f.revision++;return{ok:true,snapshot:f.snapshot()};}};
window.spalestudio=new Proxy(base,{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {SwarmPermissionCenter}=await import('/components/settings/SwarmPermissionsSection.tsx');
createRoot(document.getElementById('root')).render(React.createElement(SwarmPermissionCenter));
let n=0;
f.ask=(over={})=>{f.requests.unshift({id:'r'+(++n),kind:'action',key:'workspace.browser',value:'once',previous:'ask',from:'terminal-a',archive:'archive-a',status:'pending',createdAt:Date.now()+n,target:'https://docs.example.com/guide',...over});return f.emit();};
f.last=()=>JSON.stringify(f.decisions);
f.ready=true;`;

const OPEN = '.allow-btn-more', LIST = '.allow-list';
void inBrowser({ name: 'allow-button', port: 5243, module: module_.replace('__REPO__', repo.replace(/\\/g, '/')), viewport: [760, 720], run: async ({ check, click, evaluate, settle, shot, theme, press }) => {
  const ask = async over => { await evaluate(`__fixture.ask(${over ? JSON.stringify(over) : ''})`); await settle(`!!document.querySelector('.swperm-approve')&&!document.querySelector('.swperm-approve').disabled`); };
  const choices = `[...document.querySelectorAll('.allow-choice b')].map(n=>n.textContent)`;
  await ask();
  await check('The dialog has a yes that says what it does, and an arrow beside it', `document.querySelector('.swperm-approve').textContent==='Allow'&&!!document.querySelector('${OPEN}')&&!document.querySelector('${LIST}')`);
  await shot('closed-dark', '.swperm-dialog');
  await click('.swperm-approve');
  await check('Allow is this one time', `__fixture.last()==='[["r1",true,"once"]]'||__fixture.last()`);

  await ask();
  await click(OPEN);
  await check('The arrow opens the three ways, and names what they are for', `(()=>{const c=${choices};return c.join()==='Allow once,Allow for this session,Always allow'&&document.querySelector('.allow-list-what').textContent==='Open pages in the workspace Browser'||c})()`);
  await check('The list is whole on the screen and over the dialog', `(()=>{const b=document.querySelector('${LIST}').getBoundingClientRect();const top=document.elementFromPoint(b.x+b.width/2,b.y+14);return b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight&&!!top.closest('${LIST}')||[b.top,b.right,b.bottom,top.className]})()`);
  await check('With the first one ready for the keyboard', `document.activeElement.dataset.scope==='once'`);
  await shot('open-dark', '.swperm-dialog');
  await press('Escape');
  await check('Escape closes the list and leaves the question', `!document.querySelector('${LIST}')&&!!document.querySelector('.swperm-dialog')&&document.activeElement.matches('${OPEN}')`);
  await press('ArrowDown');
  await press('ArrowDown');
  await press('Enter');
  await check('With the keyboard alone: the second way, for this session', `JSON.stringify(__fixture.decisions.at(-1))==='["r2",true,"session"]'||__fixture.last()`);

  await ask();
  await ask({ from: 'terminal-b', archive: 'archive-b' });
  await click(OPEN);
  await click('.allow-choice[data-scope="always"]');
  await settle('__fixture.decisions.length===4');
  await check('Always answers the same question of another agent too, and is kept', `JSON.stringify(__fixture.decisions.slice(2))==='[["r3",true,"always"],["r4",true,"once"]]'&&__fixture.values['workspace.browser']==='allow'||__fixture.last()`);

  await ask({ key: 'workspace.spawn', target: '2 agent(s): claude' });
  await click(OPEN);
  await click('.swperm-dialog h2');
  await check('A press beside the list closes it', `!document.querySelector('${LIST}')&&!!document.querySelector('.swperm-dialog')`);
  await click('.swperm-deny');
  await check('No is no', `JSON.stringify(__fixture.decisions.at(-1).slice(0,2))==='["r5",false]'||__fixture.last()`);

  await ask({ kind: 'setting', key: 'cli.mode', value: 'skip', previous: 'inherit', target: '' });
  await check('A change of a setting is yes or no: it has no further ways', `!document.querySelector('${OPEN}')&&document.querySelector('.swperm-approve').textContent==='Allow'`);
  await click('.swperm-deny');
  await theme('light');
  await ask();
  await click(OPEN);
  await evaluate(`document.querySelector('.allow-choice[data-scope="session"]').focus();true`);
  await shot('open-light', '.swperm-dialog');
} });
