import { clearDraft, loadDraft, saveDraft, SPACE_WIZARD_DRAFT_KEY } from './wizard-drafts';
import type { SpaceSetupStage } from '../stores/space-stage-store';
import { SHELL_DIGITS_MOST } from './shell-count';
import { POWERSHELL_BUCKET } from './powershell';

export type SpaceWizardStep = 'start' | 'open' | 'layout' | 'agents';
export interface SpaceWizardDraft {
  parked?: boolean; withStart: boolean; step: SpaceWizardStep; folder: string; name: string; layout: number;
  allocation: Record<string, number>; customCommands: Array<{id:string;command:string}>;
  isSwarm: boolean; swarmGoal: string; pairShape: {mainIndex:number;reviewerIndex:number} | null;
  skipPermissions?: boolean;
  approval?: 'ask' | 'edits' | 'auto';
  agentView?: 'terminal' | 'chat';
  /** The other computer it is being made for, by the id it is saved under. */
  computer?: string | null;
}
export interface SpaceSetupDraft { id:string; value:SpaceWizardDraft }
export interface SpaceSetupCatalog { drafts:SpaceSetupDraft[]; activeId:string|null }
const VERSION=1;
export const spaceSetupDraftKey=(projectId:string|null)=>'spale.draft.space-setups:'+encodeURIComponent(projectId??'__unowned__');
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(id);
function validDraft(value:unknown):value is SpaceWizardDraft {
  if (!value || typeof value!=='object') return false;
  const d=value as SpaceWizardDraft;
  return ['start','open','layout','agents'].includes(d.step)&&typeof d.folder==='string'&&typeof d.name==='string'
    &&Number.isInteger(d.layout)&&d.layout>=1&&d.layout<=SHELL_DIGITS_MOST&&typeof d.withStart==='boolean'
    &&!!d.allocation&&typeof d.allocation==='object'&&!Array.isArray(d.allocation)
    &&Object.values(d.allocation).every(n=>Number.isInteger(n)&&n>=0&&n<=SHELL_DIGITS_MOST)
    &&Array.isArray(d.customCommands)&&d.customCommands.every(c=>c&&typeof c.id==='string'&&typeof c.command==='string')
    &&typeof d.isSwarm==='boolean'&&typeof d.swarmGoal==='string'
    &&(d.skipPermissions===undefined||typeof d.skipPermissions==='boolean')
    &&(d.approval===undefined||d.approval==='ask'||d.approval==='edits'||d.approval==='auto')
    &&(d.agentView===undefined||d.agentView==='terminal'||d.agentView==='chat')
    &&(d.computer===undefined||d.computer===null||typeof d.computer==='string');
}
export function loadSpaceSetupCatalog(projectId:string|null):SpaceSetupCatalog {
  const raw=loadDraft<SpaceSetupCatalog>(spaceSetupDraftKey(projectId),VERSION,projectId,Date.now(),Number.POSITIVE_INFINITY);
  if(raw&&Array.isArray(raw.drafts)) {
    const seen=new Set<string>();
    const drafts=raw.drafts.filter(d=>d&&validId(d.id)&&validDraft(d.value)&&!seen.has(d.id)&&(seen.add(d.id),true));
    return {drafts,activeId:drafts.some(d=>d.id===raw.activeId&&!d.value.parked)?raw.activeId:null};
  }
  const legacy=loadDraft<SpaceWizardDraft>(SPACE_WIZARD_DRAFT_KEY,1,projectId);
  if(!validDraft(legacy))return{drafts:[],activeId:null};
  const id=crypto.randomUUID(),catalog={drafts:[{id,value:legacy}],activeId:legacy.parked?null:id};
  if(saveSpaceSetupCatalog(projectId,catalog))clearDraft(SPACE_WIZARD_DRAFT_KEY);
  return catalog;
}
export function saveSpaceSetupCatalog(projectId:string|null,catalog:SpaceSetupCatalog):boolean {
  return saveDraft(spaceSetupDraftKey(projectId),VERSION,projectId,catalog);
}
export function spaceSetupPlan(draft:SpaceWizardDraft,cliName:(id:string)=>string=(id)=>id):string {
  const counts=new Map<string,number>();
  const add=(label:string,n:number)=>counts.set(label,(counts.get(label)??0)+n);
  let used=0;
  for (const [bucket,raw] of Object.entries(draft.allocation)) {
    const n=Math.max(0,Math.min(raw,draft.layout-used));
    if (n<=0) continue;
    used+=n;
    const row=draft.customCommands.find(c=>c.id===bucket) as {ssh?:{cli?:string}}|undefined;
    if (row?.ssh) add(row.ssh.cli&&row.ssh.cli!=='terminal'?`${cliName(row.ssh.cli)} ssh`:'ssh shell',n);
    else if (row) add('command',n);
    else if (bucket===POWERSHELL_BUCKET) add('PowerShell',n);
    else add(cliName(bucket),n);
  }
  if (draft.layout-used>0) add('shell',draft.layout-used);
  const plural=(label:string,n:number)=>n===1||!/(shell|command)$/.test(label)?label:`${label}s`;
  return [...counts].map(([label,n])=>`${n} ${plural(label,n)}`).join(' · ');
}
export function spaceSetupStage(draft:SpaceSetupDraft,cliName?:(id:string)=>string):SpaceSetupStage {
  const step=draft.value.step;
  return {draftId:draft.id,name:draft.value.name||null,mode:'create',workspaceId:null,...(draft.value.computer?{computer:draft.value.computer}:{}),
    step:step==='start'?'Choosing workspace type':step==='open'?'Choosing a start':`Setup · ${spaceSetupPlan(draft.value,cliName)}`};
}

export function removeSpaceSetupDraft(projectId:string|null,id:string):boolean {
  const catalog=loadSpaceSetupCatalog(projectId);
  return saveSpaceSetupCatalog(projectId,{drafts:catalog.drafts.filter(d=>d.id!==id),activeId:catalog.activeId===id?null:catalog.activeId});
}
export function retainSpaceSetupDrafts(projectId:string|null,ids:ReadonlySet<string>):SpaceSetupCatalog {
  const catalog=loadSpaceSetupCatalog(projectId);
  const next={drafts:catalog.drafts.filter(d=>ids.has(d.id)),activeId:catalog.activeId&&ids.has(catalog.activeId)?catalog.activeId:null};
  saveSpaceSetupCatalog(projectId,next);
  return next;
}
