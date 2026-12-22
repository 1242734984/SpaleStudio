const { inBrowser } = require('./fixture-browser.cjs');

const page = String.raw`
const f=window.__fixture={};
window.spalestudio=new Proxy({},{get:(_,key)=>typeof key==='string'&&key!=='then'&&key!=='toJSON'?()=>key.startsWith('on')?()=>{}:Promise.resolve(null):undefined});
const {useSwarmStore}=await import('/stores/swarm-store.ts');
const {useTerminalStore}=await import('/stores/terminal-store.ts');
f.view=await import('/lib/swarm/agent-view.ts');
f.swarms=useSwarmStore;f.terminals=useTerminalStore;
const session=id=>({id,type:'agent',name:id,cliId:'claude',cwd:'D:/fixture',shell:'pwsh.exe',createdAt:1,isActive:true});
f.start=(...ids)=>useTerminalStore.setState({sessions:[...useTerminalStore.getState().sessions,...ids.map(session)]});
f.put=(runs,view)=>useSwarmStore.setState({swarms:{ws:{workspaceId:'ws',name:'Fixture',goal:'',status:'running',createdAt:1,goals:[],tasks:[],messages:[],timeline:[],escalations:[],planEventIds:[],removedTaskIds:[],supportingKnowledge:[],selectedSkills:[],fileActivity:[],reviews:[],agents:Object.entries(runs).map(([id,sessionId])=>({id,workspaceId:'ws',label:id,role:'builder',agentType:'claude',status:'running',sessionId:sessionId||undefined})),...(view?{agentView:view}:{})}}});
f.chats=()=>useTerminalStore.getState().sessions.filter(s=>s.guiMode).map(s=>s.id).join(' ');
f.ready=true;
`;

void inBrowser({
  name: 'swarm-agent-view', port: 5238, module: page, packages: ['zustand', '@xterm/xterm', '@xterm/addon-serialize'],
  run: async ({ evaluate, check }) => {
    const are = (name, expected) => check(name, `__fixture.chats()===${JSON.stringify(expected)}||"chats: "+__fixture.chats()`);
    await evaluate('__fixture.start("s1","s2","own");__fixture.put({a1:"s1",a2:"s2",a3:""});__fixture.stop=__fixture.view.watchSwarmAgentViews();true');
    await are('A swarm made before this choice keeps its terminals', '');
    await evaluate('__fixture.view.setSwarmAgentView("ws","chat");true');
    await are('The switch turns every agent of the swarm to its chat, and no other terminal', 's1 s2');
    await check('The swarm keeps the choice, and the next swarm starts with it', '__fixture.swarms.getState().swarms.ws.agentView==="chat"&&__fixture.view.rememberedSwarmAgentView()==="chat"');
    await evaluate('__fixture.start("s3");__fixture.put({a1:"s1",a2:"s2",a3:"s3"},"chat");true');
    await are('An agent that starts later opens as a chat', 's1 s2 s3');
    await evaluate('__fixture.terminals.getState().setGuiMode("s2",false);__fixture.put({a1:"s1",a2:"s2",a3:"s3",a4:""},"chat");true');
    await are('An agent a person turned to its terminal stays there', 's1 s3');
    await evaluate('__fixture.start("s2b");__fixture.put({a1:"s1",a2:"s2b",a3:"s3"},"chat");true');
    await are('Relaunched, it follows the swarm again', 's1 s3 s2b');
    await evaluate('__fixture.view.setSwarmAgentView("ws","terminal");true');
    await are('Back to terminals, all of them', '');
  },
});
