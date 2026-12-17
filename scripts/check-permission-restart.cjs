const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),ts=require('typescript');
let state={sessions:[]},workspace='a',active=true,available=true,history,closed=[],written=[],launches=[],keptInSpace=[],timeoutHook;
const store={getState:()=>state,setState:p=>Object.assign(state,typeof p==='function'?p(state):p)};
state.removeSession=id=>state.sessions=state.sessions.filter(s=>s.id!==id);
const resolution={file:'C:/test/codex.cmd',args:[]};
const capabilities={};new Function('exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/renderer/lib/native-history-capabilities.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(capabilities);
const mocks={
 './native-history-capabilities':capabilities,
 '../../shared/agent-clis':{getAgentCli:id=>({id,autoApproveFlag:'--full',resumeStrategy:'native-id'})},
 '../stores/terminal-store':{useTerminalStore:store},
 '../stores/cli-caps-store':{useCliCapsStore:{getState:()=>({ensureLoaded:async()=>null})}},
 './resource-provider':{resolveAgentCli:async()=>available?resolution:{error:'missing'},resolvedShellCommand:()=> 'codex'},
 '../stores/enhanced-workspace-store':{useEnhancedWorkspaceStore:{getState:()=>({currentWorkspaceId:workspace})},captureWorkspaceProjectContext:()=>({signal:new AbortController().signal,isCurrent:()=>active})},
 './resume-agent-history':{canResumeAgentHistory:t=>t.nativeSessionId==='verified-id',agentHistoryResumeCommand:(t,s,r,c,mode)=>`resume ${t.nativeSessionId} ${mode.autoApprove}`},
 './swarm/command':{buildPermissionCommand:input=>`fresh ${input.autoApprove}`,detectShellType:()=> 'cmd',envPreamble:()=>''},
 './terminal-io':{terminalArchiveId:()=> 'archive'},
 './terminal-input':{writeTerminal:(id,data)=>bridge.terminalWrite(id,data)},
 './agent-mode-memory':{keepSpaceMode:id=>keptInSpace.push(id)},
 './create-terminal-session':{createCommandSession:async(options,background)=>{const session={id:'new',pid:2,cwd:options.cwd,shell:options.shell,isActive:true};options.onSessionCreated(session);const command=options.command(session,resolution);launches.push({options,command,background});state.sessions.push(session);return session;}},
};
const bridge={terminalContinuation:async()=>history,terminalWrite:async(id,data)=>written.push([id,data]),terminalClose:async id=>closed.push(id)};
const exportsObject={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/renderer/lib/permission-restart.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsObject,require:id=>{assert(mocks[id],id);return mocks[id]},window:{spalestudio:bridge},setTimeout:fn=>{timeoutHook?.();fn()},Error,Promise});
const {preparePermissionRestart,restartWithPermissions}=exportsObject;
const old={id:'old',pid:1,type:'agent',cliId:'codex',isActive:true,shell:'cmd',cwd:'C:/project',name:'Finn',workspaceId:'a',historyKey:'key',archiveId:'archive',agentAvatar:'avatar'};
function reset(){state.sessions=[{id:'before'},old,{id:'after'}];active=available=true;workspace='a';history={provider:'codex',resumeStatus:'verified',nativeSessionId:'verified-id',archiveIds:['archive']};closed=[];written=[];launches=[];keptInSpace=[];timeoutHook=undefined;}
(async()=>{
 reset();const plan=await preparePermissionRestart(old,true);assert.equal(plan.canResume,true);assert.equal(closed.length,0);assert.equal(written.length,0);
 const next=await restartWithPermissions(plan);assert.equal(next.autoAccept,true);assert.deepEqual(keptInSpace,['new'],'the saved Space is told the mode it restarted in');assert.equal(next.workspaceId,'a');assert.equal(next.agentAvatar,'avatar');assert.equal(next.name,undefined);assert.deepEqual(Array.from(state.sessions,x=>x.id),['before','new','after']);assert.equal(launches[0].command,'resume verified-id true');assert.equal(launches[0].options.resumeNativeSessionId,'verified-id');assert.equal(launches[0].options.name,'Finn');assert.deepEqual(closed,['old']);
 reset();history.resumeStatus='missing';const fresh=await preparePermissionRestart(old,false);assert.equal(fresh.canResume,false);await restartWithPermissions(fresh);assert.equal(launches[0].command,'fresh false');assert.equal(launches[0].options.resumeNativeSessionId,undefined);assert.equal(launches[0].options.historyArchiveId,'archive');
 reset();available=false;await assert.rejects(preparePermissionRestart(old,true),/could not be found/);assert.equal(closed.length,0);
 reset();const stale=await preparePermissionRestart(old,true);workspace='b';await assert.rejects(restartWithPermissions(stale),/SpaleSpace changed/);assert.equal(written.length,0);
 reset();const cancelled=await preparePermissionRestart(old,true);timeoutHook=()=>active=false;await assert.rejects(restartWithPermissions(cancelled),/project or SpaleSpace changed/);assert.equal(closed.length,0);assert.equal(launches.length,0);
 reset();const replaced=await preparePermissionRestart(old,true);state.sessions=[{...old,pid:9}];await assert.rejects(restartWithPermissions(replaced),/terminal changed/);assert.equal(written.length,0);
 console.log('Permission restart: 7 preflight, resume, isolation and cancellation checks passed');
})().catch(error=>{console.error(error);process.exitCode=1});
