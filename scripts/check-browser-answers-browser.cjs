// An agent asks which browser to use. The Claude extension knows them only as "Browser 1", "Browser 2" and an id; what
// the person sees is the browser, the computer it is on and the page in front in it, wherever the question is shown.
const { inBrowser } = require('./fixture-browser.cjs');

const module_ = String.raw `
import React from 'react';import {createRoot} from 'react-dom/client';
import '/styles/tokens.css';import '/styles/themes.css';import '/styles/global.css';import '/styles/components.css';import '/styles/terminal.css';
const f=window.__fixture={asked:[],wrote:[]};
const D=n=>n.repeat(8)+'-2222-4333-8444-555555555555';
const rows=[{device:D('a'),browser:'Brave',profile:null,computer:'Desk',here:true,tab:'Pull requests · example/harbour'},
 {device:D('b'),browser:'Chrome',profile:'Work',computer:'Desk',here:true,tab:null},
 {device:D('c'),browser:'Edge',profile:null,computer:'LAB-PC',here:false,tab:'A very long page title that goes on about the opening hours of every library in the harbour district and then some'}];
let whole;f.whole=new Promise(r=>{whole=r;});f.answer=()=>{whole();return true;};
const base={terminalWrite:async(id,data)=>{f.wrote.push(data);return true;},
 browserPlaces:async others=>{f.asked.push(others);if(!others)return{browsers:rows.map(r=>r.here?r:{...r,tab:null}),silent:[]};await f.whole;return{browsers:rows,silent:[{computer:'Harbour',why:'old'}]};}};
window.spalestudio=new Proxy(base,{get(t,k){if(k in t)return t[k];if(typeof k!=='string'||k==='then'||k==='toJSON')return undefined;return()=>k.startsWith('on')?()=>{}:Promise.resolve(null);}});
const {promptForTail}=await import('/@fs/'+__REPO__+'/src/shared/agent-prompt.ts');
const {PromptAnswers}=await import('/components/notifications/PromptAnswers.tsx');
const {TerminalBrowserAsk}=await import('/components/terminal/TileAsk.tsx');
const {useNotificationStore}=await import('/stores/notification-store.ts');
const line='─'.repeat(100);
const screen=[line,'  Ask · Browser','','  Which browser should I open the page in?','  ❯ 1. Browser 1','       Windows ('+D('a')+')','    2. Browser 2','       Windows ('+D('b')+')',
 '    3. Browser 3','       Windows ('+D('c')+')','    4. Browser 4','       macOS ('+D('d')+')','    5. Show me in every browser',"       A 'Connect' button appears in each one.",'    6. Type something else','','  ↑/↓ to navigate · enter to select · esc to cancel'].join('\n');
const prompt=promptForTail(screen,'claude');
f.prompt=prompt;
const n={id:'n1',sessionId:'s1',type:'space-question',title:'Rey asks',body:'',timestamp:Date.now(),read:false,prompt,promptId:'p1'};
useNotificationStore.setState({notifications:[n],history:[n]});
f.store=()=>useNotificationStore.getState();
const h=React.createElement;
createRoot(document.getElementById('root')).render(h('div',{style:{display:'grid',gap:24,padding:16,justifyItems:'start'}},
 h('div',{id:'wide',className:'tile-ask',style:{width:660,margin:0}},h(PromptAnswers,{notification:n})),
 h('div',{id:'narrow',className:'tile-ask',style:{width:300,margin:0,boxSizing:'border-box'}},h(PromptAnswers,{notification:n})),
 h('div',{id:'term',style:{position:'relative',width:760,height:430,background:'#0c0c0c',border:'1px solid #222',overflow:'hidden'}},h('pre',{style:{margin:12,color:'#bbb',font:'12px/1.4 Consolas'}},screen),h(TerminalBrowserAsk,{sessionId:'s1',who:'Rey'}))));
f.rows=id=>[...document.querySelectorAll('#'+id+' .prompt-answer')].map(b=>({text:[...b.querySelectorAll('.browser-answer-name,.browser-answer-computer,.browser-answer-tab')].map(x=>x.innerText.trim()).join(' | ')||b.querySelector('.prompt-answer-label').innerText.replace(/\n/g,' / '),wait:!!b.querySelector('.browser-answer-wait'),here:!!b.querySelector('.is-here')}));
f.ready=true;`;

void inBrowser({ name: 'browser-answers', port: 5242, module: module_.replace('__REPO__', JSON.stringify(require('./fixture-browser.cjs').repo.replace(/\\/g, '/'))), viewport: [900, 1500], run: async ({ check, click, settle, shot, theme, evaluate }) => {
  await settle(`__fixture.rows('wide')[0]?.text.startsWith('Brave')`);
  await check('At once: the browsers here by name, with the page in front', `(()=>{const r=__fixture.rows('wide');return r[0].text==='Brave | This computer | Pull requests · example/harbour'&&r[0].here&&r[1].text.startsWith('Chrome')&&r[1].text.includes('Work')||r})()`);
  await check('One on another computer says which, while its page is still asked for', `(()=>{const r=__fixture.rows('wide')[2];return r.text==='Edge | LAB-PC'&&r.wait&&!r.here||r})()`);
  await check('One nobody knows yet says that it is looked for', `(()=>{const r=__fixture.rows('wide')[3];return r.text==='Browser 4 | Looking…'&&r.wait||r})()`);
  await shot('wide-looking', '#wide');
  await evaluate('__fixture.answer()');
  await settle(`!__fixture.rows('wide')[2].wait`);
  await check('Then its page as well', `(()=>{const r=__fixture.rows('wide')[2];return r.text.startsWith('Edge | LAB-PC | A very long page title')||r})()`);
  await check('And for one that stays unknown, what would make it known', `(()=>{const r=__fixture.rows('wide')[3];return r.text==='Browser 4 | Another computer | Update SpaleStudio on Harbour to see its name'||r})()`);
  await check('Answers that are no browser keep their words', `(()=>{const r=__fixture.rows('wide');return r[4].text.startsWith('Show me in every browser')&&r[4].text.includes('Connect')&&r[5].text==='Type something else'||r})()`);
  await check('No id is shown anywhere in a card', `!/[0-9a-f]{8}-2222/.test(document.querySelector('#wide').innerText)||document.querySelector('#wide').innerText`);
  await check('A long title ends in dots instead of making the card wider', `(()=>{const t=document.querySelectorAll('#wide .browser-answer-tab')[2];const c=document.querySelector('#wide');return (t.scrollWidth>t.clientWidth&&c.scrollWidth<=c.clientWidth)||[t.scrollWidth,t.clientWidth]})()`);
  await check('In a narrow tile nothing sticks out either', `(()=>{const c=document.querySelector('#narrow').getBoundingClientRect();const out=[...document.querySelectorAll('#narrow .prompt-answer *')].filter(n=>n.getBoundingClientRect().right>c.right);return !out.length||out.map(n=>n.className)})()`);
  await check('Over the terminal the same card lies on the list it stands for', `(()=>{const r=__fixture.rows('term');const t=document.querySelector('#term').getBoundingClientRect(),c=document.querySelector('.terminal-browser-ask').getBoundingClientRect();return (r[0].text.startsWith('Brave | This computer')&&c.bottom<t.bottom&&c.left>t.left&&c.right<t.right)||r})()`);
  await check('Asked there, it is not a pop-up as well, and stays in the list of notifications', `(()=>{const s=__fixture.store();return s.notifications.length===0&&!!s.history[0].prompt||[s.notifications.length,s.history]})()`);
  await shot('wide-dark', '#wide');
  await shot('narrow-dark', '#narrow');
  await shot('term-dark', '#term');
  await theme('light');
  await shot('wide-light', '#wide');
  await shot('narrow-light', '#narrow');
  await theme('graphite');
  await click('.terminal-browser-ask .tile-ask-terminal');
  await check('It can be put aside, and the terminal is there as it was', `!document.querySelector('.terminal-browser-ask')`);
  await check('Each browser answers with the key the terminal takes', `JSON.stringify(__fixture.prompt.options.map(o=>o.keys))==='["1","2","3","4","5","6"]'||__fixture.prompt.options`);
} });
