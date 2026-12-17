import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pruneClosedToolWindows, toolWindowRestoreFilter, remapToolWindowConfig } from '../src/renderer/lib/tool-windows';

let count = 0;
const check = (name: string, run: () => void) => { run(); count++; console.log(`PASS ${name}`); };
const boardA = 'dock_spale_board_A', boardB = 'dock_spale_board_B', memoryA = 'dock_spale_memory_A';
const tab = (id: string, ownerRowKey: string, component = 'spale-board') => ({type:'tab',id,name:id,component,config:{ownerRowKey,toolInstanceId:id,custom:'preserved'}});
const saved = {global:{},borders:[{type:'border',location:'bottom',selected:1,children:[tab(boardA,'row-a'),tab(memoryA,'row-a','spale-memory')]}],layout:{type:'row',id:'root',children:[
 {type:'tabset',id:'one',selected:1,children:[tab(boardA,'row-a'),tab(boardB,'row-a')]},
 {type:'tabset',id:'empty',children:[tab('dock_spale_board_closed','row-a')]},
 {type:'tabset',id:'terminal',children:[{type:'tab',id:'dock_terminal_t1',name:'Terminal',component:'terminal',config:{sessionId:'t1'}}]},
 {type:'tabset',id:'legacy',children:[tab('dock_spale_memory','legacy','spale-memory')]},
]}};
const original = JSON.stringify(saved);
const rows = [{key:'row-a',toolWindows:[{id:boardB,kind:'board' as const},{id:memoryA,kind:'memory' as const}]}];
const keep = toolWindowRestoreFilter(rows);
const result = pruneClosedToolWindows(saved,keep);
async function main() {
const { Model } = await import('flexlayout-react');
check('inactive closed exact Board ID is removed while sibling ID stays',()=>assert.deepEqual(result.layout.children[0].children.map((t:any)=>t.id),[boardB]));
check('selected surviving tab keeps selection after an earlier sibling is removed',()=>assert.equal(result.layout.children[0].selected,0));
check('containers emptied by closed windows leave no blank cell',()=>assert.ok(!result.layout.children.some((v:any)=>v.id==='empty')));
check('border windows use the same exact lifecycle without dropping their sibling',()=>assert.deepEqual(result.borders[0].children.map((t:any)=>t.id),[memoryA]));
check('legacy singleton and live terminal config remain intact',()=>{assert.equal(result.layout.children[1].children[0].config.sessionId,'t1');assert.equal(result.layout.children[2].children[0].id,'dock_spale_memory');});
check('restore does not mutate the saved snapshot or surviving custom config',()=>{assert.equal(JSON.stringify(saved),original);assert.equal(result.layout.children[0].children[0].config.custom,'preserved');});
check('actual FlexLayout accepts the filtered tree with exact instances',()=>{const model=Model.fromJson(result);assert.ok(model.getNodeById(boardB));assert.ok(!model.getNodeById(boardA));assert.ok(model.getNodeById(memoryA));});
check('an unseen owner in newly opened saved Space is preserved until adoption',()=>assert.ok(toolWindowRestoreFilter([])(boardA,{ownerRowKey:'old-saved-row'})));
check('known retained owner with no remaining windows cannot resurrect one',()=>assert.equal(toolWindowRestoreFilter([{key:'row-a'}])(boardA,{ownerRowKey:'row-a'}),false));
check('explicit project rows are authoritative even before live rows are imported',()=>{const filter=toolWindowRestoreFilter(rows,true);assert.equal(filter(boardA,{ownerRowKey:'closed-owner'}),false);assert.equal(filter(boardB,{ownerRowKey:'row-a'}),true);assert.equal(filter(boardB,{ownerRowKey:'foreign-owner'}),true);});
check('stale floating descriptors obey the same filter without changing other panels',()=>{const panels=[{panelId:boardA,config:{ownerRowKey:'row-a'}},{panelId:memoryA,config:{ownerRowKey:'row-a'}},{panelId:'dock_terminal_t1',config:{sessionId:'t1'}}];assert.deepEqual(panels.filter(p=>keep(p.panelId,p.config)).map(p=>p.panelId),[memoryA,'dock_terminal_t1']);});
check('actual App dock and detached restore both consume the ownership filter',()=>{const source=readFileSync(resolve(__dirname,'../src/renderer/App.tsx'),'utf8');assert.ok(source.includes('snap.openRows ? parseRows(snap.openRows).entries : useOpenWorkspacesStore.getState().entries'));assert.ok(source.includes('pruneClosedToolWindows(pruneDeadTerminalTabs(remapDockLayout(snap.dockLayout, ids), new Set(ids.values())), keep, remap)'));assert.ok(source.includes('snap.floatingPanels.filter(panel => keepToolWindow(panel.panelId, panel.config))'));});
const migrated=[{key:'row-a'},{key:'window:'+boardB,toolWindows:[{id:boardB,kind:'board' as const,state:{version:1 as const,kind:'board' as const,boardId:'selected'}}]},{key:'window:'+memoryA,toolWindows:[{id:memoryA,kind:'memory' as const}]}];
check('migrated exact IDs survive obsolete owner configs in authoritative saved layout',()=>{const keep=toolWindowRestoreFilter(migrated,true);assert(keep(boardB,{ownerRowKey:'row-a'}));assert(keep(memoryA,{ownerRowKey:'row-a'}));assert(!keep(boardA,{ownerRowKey:'row-a'}));});
check('saved dock remaps exact owner and state without mutating original metadata',()=>{const copy=pruneClosedToolWindows(saved,toolWindowRestoreFilter(migrated,true),(id,config)=>remapToolWindowConfig(migrated,id,config));const cfg=copy.layout.children[0].children[0].config;assert.equal(cfg.ownerRowKey,'window:'+boardB);assert.equal(cfg.toolInstanceId,boardB);assert.equal(cfg.toolWindowState.boardId,'selected');assert.equal(cfg.custom,'preserved');assert.equal(JSON.stringify(saved),original);});
check('floating descriptor remap uses exact retained identity and preserves other configuration',()=>{const cfg=remapToolWindowConfig(migrated,memoryA,{ownerRowKey:'row-a',alwaysOnTop:true});assert.equal(cfg.ownerRowKey,'window:'+memoryA);assert.equal(cfg.toolInstanceId,memoryA);assert.equal(cfg.alwaysOnTop,true);const unrelated={sessionId:'t1'};assert.equal(remapToolWindowConfig(migrated,'dock_terminal_t1',unrelated),unrelated);});
check('border tabs receive owner remap as well as main layout tabs',()=>{const copy=pruneClosedToolWindows(saved,toolWindowRestoreFilter(migrated,true),(id,config)=>remapToolWindowConfig(migrated,id,config));assert.equal(copy.borders[0].children[0].config.ownerRowKey,'window:'+memoryA);});
check('returning floating window preserves its latest valid selection while correcting owner',()=>{const cfg=remapToolWindowConfig(migrated,boardB,{ownerRowKey:'row-a',toolWindowState:{version:1,kind:'board',boardId:'new-in-floating'}},true);assert.equal(cfg.ownerRowKey,'window:'+boardB);assert.equal(cfg.toolWindowState.boardId,'new-in-floating');});
console.log(`\n${count} tool-window restore checks passed; no native runtime or provider calls.`);

}
void main().catch(error => { console.error(error); process.exitCode = 1; });
