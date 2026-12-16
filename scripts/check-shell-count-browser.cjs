// The number of shells in "Edit SpaleSpace" follows the agents put into it, as they are put there, with no limit.
const { inBrowser } = require('./fixture-browser.cjs');

const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';
const f=window.__fixture={};
const base={cliResolve:async bin=>['claude','codex','opencode'].includes(bin)?{path:bin}:null,
 terminalDetectShells:async()=>[{id:'powershell',name:'Windows PowerShell',path:'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',kind:'powershell',isDefault:false},{id:'cmd',name:'Command Prompt',path:'C:/Windows/System32/cmd.exe',kind:'cmd',isDefault:true}]};
window.spalestudio=new Proxy(base,{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {WorkspaceEditor}=await import('/components/workspace/WorkspaceEditor.tsx');
const nothing=()=>{};
// What WorkspaceRail does with a new number: agents past it are let go.
const trimmed=(prev,n)=>{let used=0;const next={};for(const [id,c] of Object.entries(prev)){const v=Math.min(c,Math.max(0,n-used));if(v>0)next[id]=v;used+=v;}return next;};
function Page(){
 const [layout,setLayout]=React.useState(4),[allocation,setAllocation]=React.useState({claude:4}),[custom,setCustom]=React.useState([{id:'custom:1',command:''}]);
 f.state=()=>({layout,allocation:Object.fromEntries(Object.entries(allocation).filter(([,n])=>n>0))});
 f.reset=(n,a)=>{setLayout(n);setAllocation(a);return true;};
 return React.createElement(WorkspaceEditor,{name:'work',onNameChange:nothing,nameError:null,nameSuggestion:null,folder:'C:/work/projects/Harbour',onChangeFolder:nothing,
  layout,onLayoutChange:n=>{setLayout(n);setAllocation(prev=>trimmed(prev,n));},allocation,onAllocationChange:setAllocation,customCommands:custom,onCustomCommandsChange:setCustom,live:[1,2,3,4].map(n=>({id:'s'+n,cliId:'claude'})),
  skipPermissions:false,onSkipPermissionsChange:nothing,approval:'ask',onApprovalChange:nothing,agentView:'terminal',onAgentViewChange:nothing,progress:null,error:null,onApply:nothing,onCancel:nothing});}
createRoot(document.getElementById('root')).render(React.createElement(Page));
f.see=()=>{const on=[...document.querySelectorAll('.wed-tile.is-on')].map(n=>n.querySelector('.stg-n').textContent),grid=document.querySelector('.wed-tile.is-on .stg-mini');
 return{...f.state(),tile:on.join(),drawn:grid.querySelectorAll('i').length,input:Number(document.querySelector('.stg-count-input').value),filled:document.querySelector('.stg-fill-count').textContent,cells:document.querySelectorAll('.stg-fill-cells i').length,shape:document.querySelector('.wed-label em').textContent,change:document.querySelector('.wed-change').textContent};};
f.is=want=>{const now=f.see();return Object.entries(want).every(([k,v])=>JSON.stringify(now[k])===JSON.stringify(v))||now;};
f.ready=true;`;

const plus = name => `.stg-step[aria-label="${name} count"] button:last-child`;
const minus = name => `.stg-step[aria-label="${name} count"] button:first-child`;
const is = want => `__fixture.is(${JSON.stringify(want)})`;

void inBrowser({ name: 'shell-count', port: 5241, module: module_, viewport: [1100, 820], run: async ({ check, click, evaluate, settle, shot, theme, type }) => {
  await settle(`!!document.querySelector('${plus('Claude')}')&&!document.querySelector('${plus('Claude')}').disabled`);
  await check('Four shells with four agents: every shell is taken', is({ layout: 4, tile: '4', filled: 'All 4 filled' }));
  await click(plus('Claude'));
  await check('One more agent opens a fifth shell at once: the number, the tile, the little grid and the line all say five', is({ layout: 5, allocation: { claude: 5 }, tile: 'Custom', drawn: 5, input: 5, filled: 'All 5 filled', cells: 5, change: 'Opens 1' }));
  await shot('custom-5', '.wed');
  await click(plus('Claude'));
  await check('A sixth lands on the tile for six', is({ layout: 6, tile: '6', input: 6, filled: 'All 6 filled' }));
  await click(minus('Claude'));
  await click(minus('Claude'));
  await check('Taking them back leaves the four that were chosen', is({ layout: 4, allocation: { claude: 4 }, tile: '4', change: 'The shells stay as they are.' }));
  await click(minus('Claude'));
  await check('Below that the shell stays, as a plain terminal', is({ layout: 4, allocation: { claude: 3 }, filled: '3 of 4 filled' }));
  await click(plus('Codex'));
  await check('An agent goes into a shell with nothing in it before a new one is opened', is({ layout: 4, allocation: { claude: 3, codex: 1 }, filled: 'All 4 filled' }));
  await click(plus('Codex'));
  await check('Any agent may open the next one', is({ layout: 5, allocation: { claude: 3, codex: 2 }, tile: 'Custom' }));
  await click('.wed-tile:last-child');
  await check('The Custom tile hands over the number, to be typed', `document.activeElement===document.querySelector('.stg-count-input')`);
  await type('30');
  await check('More than any tile, and more than the old limit of 24: thirty shells', is({ layout: 30, tile: 'Custom', input: 30, filled: '5 of 30 filled' }));
  await evaluate(`__fixture.reset(12,{claude:12})`);
  await click(plus('Claude'));
  await check('Thirteen is Custom too', is({ layout: 13, allocation: { claude: 13 }, tile: 'Custom', filled: 'All 13 filled' }));
  await evaluate(`(()=>{for(let n=0;n<20;n++)document.querySelector(${JSON.stringify(plus('Claude'))}).click();return true})()`);
  await check('Pressed twenty times in a row, not one press is lost', is({ layout: 33, allocation: { claude: 33 } }));
  await check('The tiles stand in two even rows, with no word cut', `(()=>{const t=[...document.querySelectorAll('.wed-tile')].map(n=>({top:Math.round(n.getBoundingClientRect().top),cut:n.scrollWidth>n.clientWidth}));return (t.length===8&&new Set(t.map(x=>x.top)).size===2&&!t.some(x=>x.cut))||t})()`);
  await evaluate(`__fixture.reset(4,{claude:2})`);
  await check('PowerShell has a row of its own above the commands, with no field to fill', `(()=>{const rows=[...document.querySelectorAll('.stg-cust')],p=rows[0];return (rows.length===2&&p.querySelector('.stg-cust-title').textContent==='PowerShell'&&!p.querySelector('input')&&!!p.querySelector('svg')&&document.querySelector('.stg-own .stg-label').textContent==='PowerShell and your own commands')||rows.map(r=>r.textContent)})()`);
  await click(plus('PowerShell'));
  await check('A PowerShell terminal goes into a shell that is still free', is({ layout: 4, allocation: { claude: 2, 'shell:powershell': 1 }, filled: '3 of 4 filled' }));
  await click(plus('PowerShell'));
  await click(plus('PowerShell'));
  await check('With none free, one more PowerShell opens one more shell', is({ layout: 5, allocation: { claude: 2, 'shell:powershell': 3 }, tile: 'Custom' }));
  await click(minus('PowerShell'));
  await click(minus('PowerShell'));
  await check('Taken back, the four that were chosen stay', is({ layout: 4, allocation: { claude: 2, 'shell:powershell': 1 } }));
  await check('The PowerShell row is as high as the one under it, and its numbers stand in one column with the others', `(()=>{const r=[...document.querySelectorAll('.stg-cust')].map(n=>n.getBoundingClientRect()),s=[...document.querySelectorAll('.stg-cust .stg-step')].map(n=>Math.round(n.getBoundingClientRect().right));return (Math.round(r[0].height)===Math.round(r[1].height)&&s[0]===s[1])||[r.map(x=>x.height),s]})()`);
  await evaluate(`(()=>{document.querySelector('.stg-own').scrollIntoView({block:'center'});return true})()`);
  await shot('powershell', '.wed');
  await theme('light');
  await shot('powershell-light', '.wed');
} });
