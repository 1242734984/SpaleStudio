import { SWARM_BUILDER_STEPS, SWARM_STEP_LABEL, type SwarmBuilderStep } from '../../lib/workspace-wizard-steps';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgentSlotRow, supportsAutoApprove, supportsPlanMode, type Slot } from './AgentSlotRow';
import { TeamSetup } from './TeamSetup';
import { commonEngine } from '../../lib/swarm/roster-setup';
import { rememberedSkipPermissions, rememberSkipPermissions } from '../../lib/skip-permissions-memory';
import { ReorderableAgentList } from './ReorderableAgentList';
import { reorderSlots, type SlotDropEdge } from '../../lib/swarm/reorder-slots';
import { stepStage, useStageStore } from '../../stores/stage-store';
import { Check, ChevronDown, ChevronRight, FolderOpen, Plus, X } from 'lucide-react';
import { getAgentCli } from '../../../shared/agent-clis';
import { cliDisplayName, useCliNames } from '../../lib/cli-names';
import type { SwarmAgentConfig, SwarmAgentView, SwarmCreateRequest, SwarmKnowledgeFile, SwarmRole } from '../../lib/swarm/types';
import { initialWorkers } from '../../lib/swarm/resource-scheduling';
import { useResourceStore } from '../../stores/resource-store';
import { ROLE_LABEL, SWARM_ROLES, isPairRoster } from '../../lib/swarm/types';
import { SWARM_PRESETS, presetOf, rosterRoles } from '../../lib/swarm/roster';
import {
  SKILL_BODY_MAX, SWARM_SKILL_CATEGORIES, SWARM_SKILL_CATEGORY_LABEL, SWARM_SKILL_CATEGORY_NOTE,
  customSkillId, resolveSkills, skillCatalogue, skillConflicts,
} from '../../lib/swarm/skills';
import type { SwarmSkill, SwarmSkillCategory } from '../../lib/swarm/skills';
import { basename, joinPath, normalizePath, sepOf } from '../../lib/swarm/scope';
import { describeWorkingFolder, workingFolderLaunchError, type FolderProbe } from '../../lib/folder-rules';
import { listFoldersIn, probeFolder } from '../../lib/folder-probe';
import * as fsx from '../../lib/swarm/fs';
import { rebindKnowledgeSources } from '../../lib/swarm/mailbox';
import { useFileExplorerStore } from '../../stores/file-explorer-store';
import { CheckMark, RoleMark, SkillMark, SwarmMark } from './SwarmMarks';
import { useSwarmStyles } from './swarm-styles';
import { pickFolder } from '../common/FolderPicker';
import { SWARM_WIZARD_DRAFT_KEY } from '../../lib/wizard-drafts';
import { clearSwarmDraft, loadSwarmDraft, saveSwarmDraft, swarmDraftIsPinned, registerSwarmDraftWriter } from '../../lib/swarm-wizard-drafts';
import { useProjectStore } from '../../stores/project-store';
import { useSwarmStore } from '../../stores/swarm-store';
import { entityNameError, freeEntityName } from '../../../shared/entity-names';
import { NameTaken } from '../common/NameTaken';
import { rememberSpaceFolder } from '../../lib/recent-space-folders';
import { rememberedSwarmAgentView, rememberSwarmAgentView } from '../../lib/swarm/agent-view';

interface SwarmWizardDraft {
  step: Step;
  fromChooser?: boolean;
  name: string;
  goal: string;
  root: string;
  folderSelected?: boolean;
  slots: Slot[];
  files: SwarmKnowledgeFile[];
  skills: string[];
  customSkills: SwarmSkill[];
  skillOverrides: Record<string, string>;
  preset: string | null;
  expanded?: number | null;
  agentView?: SwarmAgentView;
  parked?: boolean;
}
const SWARM_DRAFT_V = 1;
const projectIdNow = (): string | null => useProjectStore.getState().currentProject?.metadata.id ?? null;

function draftIsMeaningful(d: SwarmWizardDraft): boolean {
  return !!(d.folderSelected && d.root.trim()) || d.step !== 'mission' || d.goal.trim() !== '' || d.name.trim() !== '' || d.files.length > 0 || d.skills.length > 0 || d.customSkills.length > 0;
}


type Step = SwarmBuilderStep;
const STEPS = SWARM_BUILDER_STEPS;
const STEP_LABEL = SWARM_STEP_LABEL;

let slotSeq = 0;
const newSlotId = () => `slot-${++slotSeq}`;

type LaunchMode = 'safe' | 'skip-permissions' | 'custom';

function launchModeOf(slots: Slot[]): LaunchMode {
  if (slots.length === 0) return 'safe';
  if (slots.some((s) => s.approvalMode)) return 'custom';
  let supported = 0;
  let on = 0;
  for (const s of slots) {
    if (!supportsAutoApprove(s.agentType)) { if (s.autoApprove) return 'custom'; continue; }
    supported += 1;
    if (s.autoApprove) on += 1;
  }
  if (supported === 0 || on === 0) return 'safe';
  return on === supported ? 'skip-permissions' : 'custom';
}

function keepsSkip(slots: Slot[]): boolean {
  if (launchModeOf(slots) === 'skip-permissions') return true;
  return !slots.some((s) => supportsAutoApprove(s.agentType)) && rememberedSkipPermissions('swarm');
}

function applyMode(slots: Slot[], mode: LaunchMode): Slot[] {
  return slots.map((s) => ({ ...s, approvalMode: undefined, autoApprove: mode === 'skip-permissions' && supportsAutoApprove(s.agentType) }));
}

function slotsFor(roles: readonly SwarmRole[]): Slot[] {
  return roles.map((role) => ({ id: newSlotId(), agentType: 'claude', role, autoApprove: false }));
}
function generateRoster(count: number): Slot[] {
  return slotsFor(rosterRoles(count));
}

const PRESETS = SWARM_PRESETS;

function withLabels(slots: Slot[]): SwarmAgentConfig[] {
  const counts = new Map<SwarmRole, number>();
  return slots.map((s) => {
    const n = (counts.get(s.role) ?? 0) + 1;
    counts.set(s.role, n);
    return {
      label: (s.role === 'custom' && s.label?.trim()) || `${ROLE_LABEL[s.role]} ${n}`,
      role: s.role, agentType: s.agentType, autoApprove: s.autoApprove,
      launchMode: s.launchMode ?? 'normal', approvalMode: s.autoApprove ? undefined : s.approvalMode, model: s.model, effort: s.effort,
      roleBrief: s.role === 'custom' ? s.roleBrief?.trim() || undefined : undefined,
    };
  });
}

function formatSize(n?: number): string {
  if (!Number.isFinite(n) || n === undefined) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function shortPath(p: string, home: string): string {
  if (home && normalizePath(p).toLowerCase().startsWith(normalizePath(home).toLowerCase())) return `~${p.slice(home.length)}`;
  return p;
}


const DirectoryPicker: React.FC<{ value: string; home: string; startIn?: string; probe: FolderProbe; inputRef: React.RefObject<HTMLInputElement>; onChange: (v: string) => void; onPicked?: (v: string) => void }> = ({ value, home, startIn, probe, inputRef, onChange, onPicked }) => {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<string[]>([]);
  const [hi, setHi] = useState(0);
  const reqRef = useRef(0);

  useEffect(() => {
    const v = value.trim();
    const req = ++reqRef.current;
    setOptions([]);
    if (!v || probe === 'unknown') return;
    const t = setTimeout(async () => {
      const isDir = probe === 'folder';
      const sep = sepOf(v);
      const cut = Math.max(v.lastIndexOf('/'), v.lastIndexOf('\\'));
      const parent = isDir && !/[\\/]$/.test(v) ? v : cut > 0 ? v.slice(0, cut) : v;
      const partial = isDir && !/[\\/]$/.test(v) ? '' : v.slice(cut + 1).toLowerCase();
      const entries = await listFoldersIn(parent);
      if (req !== reqRef.current) return;
      const names = (entries ?? []).filter((e) => !e.name.startsWith('.') && e.name.toLowerCase().startsWith(partial)).map((e) => e.name).sort().slice(0, 12);
      setOptions(names.map((n) => joinPath(parent.replace(/[\\/]+$/, '') || `${sep}`, n)));
      setHi(0);
    }, 140);
    return () => clearTimeout(t);
  }, [value, probe]);

  const verdict = describeWorkingFolder(value, { home, probe });

  const browse = useCallback(async () => {
    const dir = await pickFolder({ title: 'Working directory', startIn: value || startIn, key: 'swarmCwd' });
    if (dir) { onChange(dir); onPicked?.(dir); setOpen(false); }
  }, [value, startIn, onChange, onPicked]);

  return (
    <div className="ssw-dir">
      <div className={`ssw-dir-field${verdict.message ? ' is-bad' : ''}`}>
        <FolderOpen size={14} />
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => { onChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (!open || options.length === 0) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % options.length); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + options.length) % options.length); }
            else if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); onChange(options[hi]); onPicked?.(options[hi]); }
            else if (e.key === 'Escape') setOpen(false);
          }}
          placeholder="D:\projects\my-app, or a folder name inside the current one"
          spellCheck={false}
          aria-label="Working folder"
        />
        <button type="button" className="ssw-dir-browse" onClick={browse}>Browse</button>
      </div>
      {open && options.length > 0 && (
        <div className="ssw-dir-menu" role="listbox">
          {options.map((o, i) => (
            <button key={o} type="button" role="option" aria-selected={i === hi} className={`ssw-dir-opt${i === hi ? ' is-hi' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); onChange(o); onPicked?.(o); setOpen(false); }}>
              <span className="ssw-dir-opt-name">{basename(o)}</span>
              <span className="ssw-dir-opt-path">{o}</span>
            </button>
          ))}
        </div>
      )}
      {verdict.message && <div className="ssw-field-warn">{verdict.message}</div>}
    </div>
  );
};


const MENTION_RE = /(^|\s)@([\w./\\-]*)$/;

const BriefEditor: React.FC<{ value: string; onChange: (v: string) => void; rootPath: string; inputRef: React.RefObject<HTMLTextAreaElement> }> = ({ value, onChange, rootPath, inputRef }) => {
  const [hits, setHits] = useState<string[]>([]);
  const [hi, setHi] = useState(0);
  const [query, setQuery] = useState<string | null>(null);
  const reqRef = useRef(0);

  useEffect(() => {
    const m = value.match(MENTION_RE);
    if (!m || !rootPath) { setQuery(null); setHits([]); return; }
    const q = m[2];
    setQuery(q);
    const req = ++reqRef.current;
    const t = setTimeout(async () => {
      try {
        const found = q.length >= 1 ? await window.spalestudio.fsSearch(rootPath, q) : await window.spalestudio.fsReadDirectory(rootPath);
        if (req !== reqRef.current) return;
        const rel = found.slice(0, 8).map((e) => normalizePath(e.path).replace(`${normalizePath(rootPath)}/`, ''));
        setHits(rel);
        setHi(0);
      } catch {
        if (req === reqRef.current) setHits([]);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [value, rootPath]);

  const pick = (hit: string) => {
    onChange(value.replace(MENTION_RE, `$1@${hit} `));
    setHits([]);
    setQuery(null);
    inputRef.current?.focus();
  };

  return (
    <div className="ssw-brief">
      <textarea
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (query === null || hits.length === 0) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % hits.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + hits.length) % hits.length); }
          else if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); pick(hits[hi]); }
          else if (e.key === 'Escape') { setHits([]); setQuery(null); }
        }}
        rows={6}
        placeholder="What should this swarm accomplish? Type @ to reference files. Agents will read this as their mission brief."
        aria-label="Mission brief"
        spellCheck={false}
      />
      <span className="ssw-brief-count">{value.length} chars</span>
      {query !== null && hits.length > 0 && (
        <div className="ssw-mention-menu" role="listbox">
          {hits.map((h, i) => (
            <button key={h} type="button" role="option" aria-selected={i === hi} className={`ssw-dir-opt${i === hi ? ' is-hi' : ''}`} onMouseDown={(e) => { e.preventDefault(); pick(h); }}>
              <span className="ssw-dir-opt-name">@{h}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};


function rolesSentence(skill: SwarmSkill): string {
  if (!skill.roles || skill.roles.length === 0) return 'Every agent';
  const names = skill.roles.map((r) => `${ROLE_LABEL[r].toLowerCase()}s`);
  if (names.length === 1) return `Only ${names[0]}`;
  return `Only ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

interface SkillRowProps {
  skill: SwarmSkill;
  on: boolean;
  open: boolean;
  body: string;
  edited: boolean;
  clash: SwarmSkill | null;
  onToggle: () => void;
  onOpen: () => void;
  onBody: (v: string) => void;
  onReset: () => void;
  onDelete?: () => void;
}

const SkillRow: React.FC<SkillRowProps> = ({ skill, on, open, body, edited, clash, onToggle, onOpen, onBody, onReset, onDelete }) => (
  <div className={`ssw-skill${on ? ' is-on' : ''}${open ? ' is-open' : ''}`} data-cat={skill.category}>
    <div className="ssw-skill-row">
      <button type="button" role="checkbox" aria-checked={on} aria-label={`Hand ${skill.title} to this swarm`} className="ssw-skill-check" onClick={onToggle}>
        <span className="ssw-skill-box">{on && <CheckMark size={11} strokeWidth={2.6} />}</span>
      </button>
      <button type="button" className="ssw-skill-open" aria-expanded={open} onClick={onOpen}>
        <span className="ssw-skill-mark"><SkillMark icon={skill.icon} size={16} /></span>
        <span className="ssw-skill-text">
          <b>{skill.title}</b>
          <span>{skill.description}</span>
        </span>
        <span className="ssw-skill-who">{rolesSentence(skill)}</span>
        <ChevronRight size={13} className={`ssw-chev-r${open ? ' is-open' : ''}`} />
      </button>
    </div>
    {clash && (
      <p className="ssw-skill-clash">
        Contradicts {clash.title}. An agent handed both picks one mid-task and will not tell you which. Turn one off.
      </p>
    )}
    {open && (
      <div className="ssw-skill-body">
        <label className="ssw-skill-body-label" htmlFor={`ssw-sk-${skill.id}`}>What the agents read, word for word</label>
        <textarea
          id={`ssw-sk-${skill.id}`}
          className="ssw-skill-edit"
          value={body}
          rows={6}
          maxLength={SKILL_BODY_MAX}
          spellCheck={false}
          onChange={(e) => onBody(e.target.value)}
        />
        <div className="ssw-skill-body-foot">
          <span>{body.length} of {SKILL_BODY_MAX} characters{edited ? ' · rewritten' : ''}</span>
          {edited && !skill.custom && <button type="button" className="ssw-link" onClick={onReset}>Put the original wording back</button>}
          {onDelete && <button type="button" className="ssw-link ssw-danger" onClick={onDelete}>Delete this rule</button>}
        </div>
        {skill.checklist && skill.checklist.length > 0 && (
          <div className="ssw-skill-done">
            <span>A finished task has to be able to show</span>
            <ul>{skill.checklist.map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
        )}
      </div>
    )}
  </div>
);

const SkillComposer: React.FC<{ category: SwarmSkillCategory; onCancel: () => void; onAdd: (s: { title: string; description: string; body: string }) => void }> = ({ category, onCancel, onAdd }) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const ready = title.trim().length > 1 && body.trim().length > 10;
  return (
    <div className="ssw-skill-new" data-cat={category}>
      <label className="ssw-skill-body-label" htmlFor="ssw-new-title">Your own {SWARM_SKILL_CATEGORY_LABEL[category].toLowerCase()} rule</label>
      <input ref={ref} id="ssw-new-title" className="ssw-skill-new-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What it is called, like Ship Behind A Flag" />
      <input className="ssw-skill-new-title" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="One line for the list, optional" />
      <textarea
        className="ssw-skill-edit"
        value={body}
        rows={5}
        maxLength={SKILL_BODY_MAX}
        spellCheck={false}
        placeholder="What every agent is told, word for word. Write it as an instruction, and end it with something a finished task can show."
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="ssw-skill-body-foot">
        <span>{body.length} of {SKILL_BODY_MAX} characters</span>
        <button type="button" className="ssw-link" onClick={onCancel}>Cancel</button>
        <button type="button" className="ssw-link" disabled={!ready} onClick={() => onAdd({ title: title.trim(), description: description.trim(), body: body.trim() })}>Add this rule</button>
      </div>
    </div>
  );
};


export interface SwarmWizardProps {
  onCreateSwarm: (req: SwarmCreateRequest) => void | Promise<void>;
  onCancel?: () => void;
  fromChooser?: boolean;
  onReturnToChooser?: () => void;
  defaultRootPath?: string;
  draftKey?: string;
  onStageChange?: (label:string,fromChooser:boolean) => void;
  replacesWorkspaceId?: string;
}

export const SwarmWizard: React.FC<SwarmWizardProps> = ({ onCreateSwarm, onCancel, fromChooser: cameFromChooser, onReturnToChooser, defaultRootPath, draftKey = SWARM_WIZARD_DRAFT_KEY, onStageChange, replacesWorkspaceId }) => {
  useSwarmStyles();
  const cliNames = useCliNames();
  const maximumAgents = useResourceStore(s => s.snapshot?.settings.maxLogicalAgents ?? 100);
  const explorerRoot = useFileExplorerStore((s) => s.rootPath);
  const draftProjectId = useRef(projectIdNow()).current;
  const draft = useMemo(() => loadSwarmDraft<SwarmWizardDraft>(draftKey, SWARM_DRAFT_V, draftProjectId), []);
  const [draftPinned, setDraftPinned] = useState(() => swarmDraftIsPinned(draftKey, draftProjectId));
  const fromChooser = cameFromChooser === true || draft?.fromChooser === true || (cameFromChooser === undefined && !!onCancel);
  const leaveBuilder = fromChooser ? (onReturnToChooser ?? onCancel) : onCancel;
  if (draft) for (const s of draft.slots) { const n = Number(s.id.replace(/^slot-/, '')); if (Number.isFinite(n) && n > slotSeq) slotSeq = n; }
  const [step, setStep] = useState<Step>(draft?.folderSelected && draft.root ? draft.step : 'mission');
  const [name, setName] = useState(draft?.name ?? '');
  const [goal, setGoal] = useState(draft?.goal ?? '');
  const [root, setRoot] = useState(draft?.root ?? '');
  const [folderSelected, setFolderSelected] = useState(draft?.folderSelected ?? false);
  const [folderCheck, setFolderCheck] = useState<{ path: string; probe: FolderProbe }>({ path: '', probe: 'unknown' });
  const [folderPick, setFolderPick] = useState(0);
  const checkedPick = useRef(0);
  const [slots, setSlots] = useState<Slot[]>(() => (draft && draft.slots.length > 0 ? draft.slots : applyMode(generateRoster(3), rememberedSkipPermissions('swarm') ? 'skip-permissions' : 'safe')));
  const [files, setFiles] = useState<SwarmKnowledgeFile[]>(draft?.files ?? []);
  const [skills, setSkills] = useState<string[]>(draft?.skills ?? []);
  const [skillOpen, setSkillOpen] = useState<string | null>(null);
  const [customSkills, setCustomSkills] = useState<SwarmSkill[]>(draft?.customSkills ?? []);
  const [skillOverrides, setSkillOverrides] = useState<Record<string, string>>(draft?.skillOverrides ?? {});
  const [composing, setComposing] = useState<SwarmSkillCategory | null>(null);
  const [agentView, setAgentView] = useState<SwarmAgentView>(() => draft?.agentView ?? rememberedSwarmAgentView());
  const pickAgentView = (view: SwarmAgentView) => { rememberSwarmAgentView(view); setAgentView(view); };
  const [expanded, setExpanded] = useState<number | null>(draft?.expanded ?? null);
  const preset = useMemo(() => presetOf(slots.map((s) => s.role))?.id ?? null, [slots]);
  const [home, setHome] = useState('');
  const [dragging, setDragging] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [launching, setLaunching] = useState(false);
  const briefRef = useRef<HTMLTextAreaElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => { void fsx.homeDir().then(setHome); }, []);
  useEffect(() => {
    const path = root.trim();
    const picked = checkedPick.current !== folderPick;
    checkedPick.current = folderPick;
    let current = true;
    const timer = setTimeout(async () => {
      const probe = await probeFolder(path);
      if (current) setFolderCheck({ path, probe });
    }, picked ? 0 : 140);
    return () => { current = false; clearTimeout(timer); };
  }, [root, folderPick]);
  const folderProbe = folderCheck.path === root.trim() ? folderCheck.probe : 'unknown';
  const folderReady = folderSelected && describeWorkingFolder(root, { home, probe: folderProbe }).ok;
  const changeRoot = useCallback((value: string) => {
    setRoot(value);
    setFolderSelected(!!value.trim());
    if (value !== root) setFolderCheck({ path: '', probe: 'unknown' });
    setDragging(false);
  }, [root]);
  useEffect(() => {
    if (folderProbe !== 'unknown' && !folderReady) setStep('mission');
  }, [folderProbe, folderReady]);
  useEffect(() => {
    const t = setTimeout(() => { if (step === 'mission') (folderReady ? briefRef : folderRef).current?.focus(); if (step === 'review' && folderReady) nameRef.current?.focus(); }, 120);
    return () => clearTimeout(t);
  }, [step]);
  useEffect(() => { setConfirmSkip(false); setError(null); }, [step]);

  const spent = useRef(false);
  const latest = useRef<SwarmWizardDraft | null>(null);
  const writeDraft = (d: SwarmWizardDraft) => {
    if (spent.current) return;
    if (draftIsMeaningful(d)) setDraftPinned(!saveSwarmDraft(draftKey, SWARM_DRAFT_V, draftProjectId, d));
    else clearSwarmDraft(draftKey, draftProjectId);
  };
  latest.current = { step, fromChooser, name, goal, root, folderSelected, slots, files, skills, customSkills, skillOverrides, preset, expanded, agentView };
  useEffect(() => {
    const d = latest.current!;
    const t = setTimeout(() => writeDraft(d), 250);
    return () => clearTimeout(t);
  }, [step, fromChooser, name, goal, root, folderSelected, slots, files, skills, customSkills, skillOverrides, preset, expanded, agentView]);
  useEffect(() => {
    const write = () => { if (latest.current) writeDraft(latest.current); };
    const unregister = registerSwarmDraftWriter(write);
    return () => { unregister(); write(); };
  }, []);

  const stepIndex = STEPS.indexOf(step);
  const stepOffset = fromChooser ? 1 : 0;
  useEffect(() => {
    const label = stepStage(STEP_LABEL[step], stepIndex + 1 + stepOffset, STEPS.length + stepOffset);
    useStageStore.getState().setStage('swarm', label);
    onStageChange?.(label,fromChooser);
    return () => useStageStore.getState().setStage('swarm', null);
  }, [step, stepIndex, stepOffset, fromChooser, onStageChange]);
  const mode = useMemo(() => launchModeOf(slots), [slots]);
  const noSkip = [...new Set(slots.filter((s) => !supportsAutoApprove(s.agentType)).map((s) => cliDisplayName(s.agentType, cliNames)))];
  const pickMode = (next: LaunchMode) => { rememberSkipPermissions('swarm', next === 'skip-permissions'); setSlots((c) => applyMode(c, next)); };
  const roleCounts = useMemo(() => {
    const c: Partial<Record<SwarmRole, number>> = {};
    for (const s of slots) c[s.role] = (c[s.role] ?? 0) + 1;
    return c;
  }, [slots]);
  const selection = useMemo(
    () => ({ selectedSkills: skills, customSkills, skillOverrides }),
    [skills, customSkills, skillOverrides],
  );
  const catalogue = useMemo(() => skillCatalogue(selection), [selection]);
  const skillsByCat = useMemo(() => {
    const out: Record<SwarmSkillCategory, SwarmSkill[]> = { workflow: [], quality: [], ops: [], analysis: [] };
    for (const s of catalogue) out[s.category].push(s);
    return out;
  }, [catalogue]);
  const clashes = useMemo(() => skillConflicts(selection), [selection]);
  const skillsPerRole = useMemo(() => {
    const seen: SwarmRole[] = [];
    for (const s of slots) if (!seen.includes(s.role)) seen.push(s.role);
    return seen.map((role) => ({ role, count: slots.filter((s) => s.role === role).length, carried: resolveSkills(selection, role) }));
  }, [slots, selection]);

  const bodyOf = useCallback((sk: SwarmSkill) => skillOverrides[sk.id] ?? sk.body, [skillOverrides]);
  const setBody = useCallback((sk: SwarmSkill, v: string) => {
    if (sk.custom) { setCustomSkills((c) => c.map((x) => (x.id === sk.id ? { ...x, body: v } : x))); return; }
    setSkillOverrides((c) => {
      if (v.trim() === sk.body || !v.trim()) { const { [sk.id]: _drop, ...rest } = c; return rest; }
      return { ...c, [sk.id]: v };
    });
  }, []);
  const toggleSkill = useCallback((id: string) => {
    setSkills((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  }, []);
  const addCustomSkill = useCallback((category: SwarmSkillCategory, draft: { title: string; description: string; body: string }) => {
    const id = customSkillId(draft.title, customSkills.map((x) => x.id));
    setCustomSkills((c) => [...c, {
      id, category, title: draft.title, description: draft.description || 'Written for this swarm', body: draft.body, icon: 'pen', custom: true,
    }]);
    setSkills((sel) => (sel.includes(id) ? sel : [...sel, id]));
    setSkillOpen(null);
    setComposing(null);
  }, [customSkills]);
  const deleteCustomSkill = useCallback((id: string) => {
    setCustomSkills((c) => c.filter((x) => x.id !== id));
    setSkills((c) => c.filter((x) => x !== id));
    setSkillOpen((o) => (o === id ? null : o));
  }, []);

  const savedSwarms = useSwarmStore((s) => s.swarms);
  const otherSwarms = useMemo(() => Object.values(savedSwarms)
    .filter((s) => s.workspaceId !== replacesWorkspaceId)
    .map((s) => ({ id: s.workspaceId, name: s.name })), [savedSwarms, replacesWorkspaceId]);
  const nameError = entityNameError('swarm', otherSwarms, name);
  const autoName = freeEntityName(otherSwarms, basename(root) || 'SpaleSwarm', null, 'SpaleSwarm');

  const canNext = folderReady && (step === 'mission' ? goal.trim().length > 0 : step === 'agents' ? slots.length > 0 : true);
  const canLaunch = folderReady && slots.length > 0 && goal.trim().length > 0 && !nameError;

  const addFiles = useCallback(async (paths: string[]) => {
    if (!folderReady) return;
    const added: SwarmKnowledgeFile[] = [];
    for (const p of paths) {
      try {
        const st = await window.spalestudio.fsStat(p);
        if (st.isDirectory) { setError('Directories are not supported in supporting knowledge yet'); continue; }
        added.push({ sourcePath: p, fileName: basename(p), size: st.size, modified: st.modifiedAt ? new Date(st.modifiedAt).toISOString() : undefined });
      } catch {
        added.push({ sourcePath: p, fileName: basename(p) });
      }
    }
    setFiles((cur) => {
      const seen = new Set(cur.map((f) => normalizePath(f.sourcePath).toLowerCase()));
      return [...cur, ...added.filter((f) => !seen.has(normalizePath(f.sourcePath).toLowerCase()))];
    });
  }, [folderReady]);

  const pickFiles = useCallback(async () => {
    if (picking || !folderReady) return;
    setPicking(true);
    setError(null);
    const guard = setTimeout(() => { setPicking(false); setError('The file picker did not respond. Try again, or drag files into this area.'); }, 15_000);
    try {
      const paths = await window.spalestudio.systemSelectFiles?.({ title: 'Select Supporting Knowledge Files' });
      if (paths && paths.length > 0) await addFiles(paths);
    } catch {
      setError('Could not open the file picker. You can still drag files into this area.');
    } finally {
      clearTimeout(guard);
      setPicking(false);
    }
  }, [addFiles, picking, folderReady]);

  const importFiles = useCallback(async (items: File[]) => {
    if (!folderReady) return;
    const withPath = items.map((f) => (f as File & { path?: string }).path).filter((p): p is string => !!p);
    const withoutPath = items.filter((f) => !(f as File & { path?: string }).path);
    const saved: string[] = [];
    if (withoutPath.length > 0) {
      if (!root) { setError('Pick the swarm folder first: that is where pasted and dropped files are kept.'); return; }
      const tmp = joinPath(root, '.spale', '.tmp-knowledge');
      for (const f of withoutPath) {
        try {
          const original = basename(f.name) || 'attachment';
          const dot = original.lastIndexOf('.');
          const name = dot > 0 ? `${original.slice(0, dot)}-${crypto.randomUUID()}${original.slice(dot)}` : `${original}-${crypto.randomUUID()}`;
          const dst = joinPath(tmp, name);
          const bytes = new Uint8Array(await f.arrayBuffer());
          let binary = '';
          for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          const writeBytes = window.spalestudio.fsWriteFileBase64;
          if (typeof writeBytes === 'function') {
            const r = await writeBytes(dst, btoa(binary));
            if (!r?.success) throw new Error(r?.error || 'write refused');
          } else {
            if (!/^text\/|\/(json|xml|javascript|csv|markdown)$/.test(f.type) && !/\.(txt|md|json|log|csv|ts|tsx|js|rs|py|toml|yaml|yml|html|css)$/i.test(f.name)) {
              throw new Error('this build of the shell can only paste text files');
            }
            await fsx.writeFile(dst, await f.text());
          }
          saved.push(dst);
        } catch (err) {
          console.warn('[SpaleSwarm] Failed to save a pasted or dropped file:', f.name, err);
          setError(`Could not attach "${f.name}": ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    const all = [...withPath, ...saved];
    if (all.length > 0) await addFiles(all);
  }, [addFiles, root, folderReady]);

  const onDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    await importFiles(Array.from(e.dataTransfer.files ?? []));
  }, [importFiles]);

  const onPaste = useCallback((e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.files ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    void importFiles(items);
  }, [importFiles]);

  const updateSlot = (i: number, patch: Partial<Slot>) => {
    setSlots((cur) => {
      const m = launchModeOf(cur);
      return cur.map((s, j) => {
        if (j !== i) return s;
        const next = { ...s, ...patch };
        if (patch.agentType !== undefined && patch.autoApprove === undefined) next.autoApprove = keepsSkip(cur) && supportsAutoApprove(next.agentType);
        if (patch.autoApprove !== undefined && !supportsAutoApprove(next.agentType)) next.autoApprove = false;
        return next;
      });
    });
  };

  const withCli = (cur: Slot[], id: string): Slot[] => cur.map((s) => ({ ...s, agentType: id, autoApprove: keepsSkip(cur) && supportsAutoApprove(id), model: undefined, effort: undefined }));
  const cliForAll = (id: string) => setSlots((c) => withCli(c, id));
  const starter = () => commonEngine(slots).engine;

  const moveSlot = (from: string, target: string, edge: SlotDropEdge) => {
    const next = reorderSlots(slots, from, target, edge);
    if (next === slots) return;
    const openId = expanded === null ? null : slots[expanded]?.id;
    setSlots(next);
    setExpanded(openId ? next.findIndex(slot => slot.id === openId) : null);
  };

  const launch = async () => {
    if (!canLaunch || launching) return;
    const refusal = workingFolderLaunchError(root, { home, probe: await probeFolder(root.trim()) });
    if (refusal) { setError(refusal); return; }
    try {
      const governor=await window.spalestudio.resourceSnapshot();
      if(slots.length>governor.settings.maxLogicalAgents) {
        setError('This roster exceeds the maximum logical agents in Performance settings ('+governor.settings.maxLogicalAgents+').');return;
      }
    } catch {
      setError('The resource manager is unavailable. Try again when the application has finished starting.');return;
    }
    setError(null);
    if (mode !== 'safe' && !confirmSkip) { setConfirmSkip(true); return; }
    setLaunching(true);
    try {
      const knowledge = await rebindKnowledgeSources(root.trim(), files);
      setFiles(knowledge);
      await onCreateSwarm({
        name: name.trim() || autoName,
        nameAuto: !name.trim(),
        goal: goal.trim(),
        rootPath: root.trim(),
        shape: isPairRoster(slots) ? 'pair' : 'swarm',
        agents: withLabels(slots),
        supportingKnowledge: knowledge,
        selectedSkills: skills,
        customSkills: customSkills.length > 0 ? customSkills : undefined,
        skillOverrides: Object.keys(skillOverrides).length > 0 ? skillOverrides : undefined,
        agentView,
      });
      spent.current = true;
      rememberSpaceFolder(root.trim());
      clearSwarmDraft(draftKey, draftProjectId);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setLaunching(false);
    }
  };

  const next = () => { const i = stepIndex + 1; if (canNext && i < STEPS.length) setStep(STEPS[i]); };
  const returnToChooser = () => {
    if (!leaveBuilder) return;
    if (latest.current) writeDraft({ ...latest.current, parked: true });
    spent.current = true;
    leaveBuilder();
  };
  const back = () => {
    const i = stepIndex - 1;
    if (i >= 0) { setStep(STEPS[i]); return; }
    returnToChooser();
  };

  return (
    <div className="ssw-root" onDragEnter={(e) => { e.preventDefault(); if (folderReady && e.dataTransfer.types.includes('Files')) setDragging(true); }} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = folderReady ? 'copy' : 'none'; }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }} onDrop={onDrop} onPaste={onPaste}>
      {dragging && (
        <div className="ssw-drop-veil"><div className="ssw-drop-card"><b>Drop files to add context</b><span>Files will be attached as supporting knowledge</span></div></div>
      )}
      <div className="ssw-scroll">
        <div className="ssw-col">
          {draftPinned && <p role="alert">This draft could not be saved to disk. It is kept in this app session; keep SpaleStudio open until storage is available.</p>}
          <div className="ssw-steps" role="tablist" aria-label="Builder steps">
            {fromChooser && (
              <>
                <button type="button" role="tab" aria-selected={false} className="ssw-step is-done" onClick={returnToChooser} title="Back to the opening step">
                  <Check size={12} />Start
                </button>
                <span className="ssw-step-line is-done" />
              </>
            )}
            {STEPS.map((s, i) => (
              <React.Fragment key={s}>
                <button type="button" role="tab" aria-selected={s === step} disabled={i > stepIndex || (i > 0 && !folderReady)} className={`ssw-step${s === step ? ' is-on' : i < stepIndex ? ' is-done' : ''}`} onClick={() => { if (i <= stepIndex && (i === 0 || folderReady)) setStep(s); }}>
                  {i < stepIndex ? <Check size={12} /> : <span className="ssw-step-n">{i + 1 + stepOffset}</span>}
                  {STEP_LABEL[s]}
                </button>
                {i < STEPS.length - 1 && <span className={`ssw-step-line${i < stepIndex ? ' is-done' : ''}`} />}
              </React.Fragment>
            ))}
          </div>

          {step === 'mission' && (
            <div className="ssw-page">
              <header className="ssw-hero">
                <span className="ssw-hero-mark"><SwarmMark size={26} /></span>
                <h2>Define the <em>mission</em></h2>
                <p>Where your swarm works, what it should accomplish, and any context it should read first.</p>
              </header>
              <section className="ssw-block">
                <label className="ssw-label">Working folder</label>
                <DirectoryPicker value={root} home={home} startIn={defaultRootPath || explorerRoot || undefined} probe={folderProbe} inputRef={folderRef} onChange={changeRoot} onPicked={() => {
                  setFolderPick(n => n + 1);
                }} />
                <p id="ssw-folder-required" className="ssw-muted" aria-hidden={folderReady} style={{ visibility: folderReady ? 'hidden' : undefined }}>Choose a working folder first to unlock the mission and other settings.</p>
              </section>
              <fieldset disabled={!folderReady} aria-label="Mission settings" aria-describedby={!folderReady ? 'ssw-folder-required' : undefined} style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 22, opacity: folderReady ? 1 : 0.4 }}>
              <section className="ssw-block">
                <label className="ssw-label">Mission brief</label>
                <BriefEditor value={goal} onChange={setGoal} rootPath={root} inputRef={briefRef} />
                <div className="ssw-callout">Shared with all agents so they can coordinate and stay aligned.</div>
              </section>
              <section className="ssw-block">
                <label className="ssw-label">Context files <span>optional</span></label>
                {files.length > 0 && (
                  <div className="ssw-files-head"><span>{files.length} file{files.length !== 1 ? 's' : ''} attached</span><button type="button" onClick={() => setFiles([])}>Clear all</button></div>
                )}
                <div className={`ssw-drop${files.length > 0 ? ' has-files' : ''}`}>
                  {files.length === 0 ? (
                    <button type="button" className="ssw-drop-cta" onClick={pickFiles} disabled={picking}>
                      <b>{picking ? 'Opening file picker…' : 'Add context files'}</b>
                      <span>{picking ? 'If the dialog does not appear, you can drag files here instead.' : 'Drag & drop, paste (Ctrl+V) or click to attach PDFs, logs, specs, or images.'}</span>
                    </button>
                  ) : (
                    <>
                      <div className="ssw-files">
                        {files.map((f) => (
                          <div key={f.sourcePath} className="ssw-file">
                            <span className="ssw-file-name">{f.fileName}</span>
                            <span className="ssw-file-meta" title={f.sourcePath}>{shortPath(f.sourcePath, home)}{f.size !== undefined ? ` · ${formatSize(f.size)}` : ''}</span>
                            <button type="button" className="ssw-icon-btn ssw-danger" title="Remove" onClick={() => setFiles((cur) => cur.filter((x) => x.sourcePath !== f.sourcePath))}><X size={13} /></button>
                          </div>
                        ))}
                      </div>
                      <button type="button" className="ssw-link" onClick={pickFiles} disabled={picking}><Plus size={12} /> {picking ? 'Opening picker…' : 'Add more files'}</button>
                    </>
                  )}
                </div>
                {error && <div className="ssw-field-warn">{error}</div>}
              </section>
              </fieldset>
            </div>
          )}

          <fieldset disabled={!folderReady} style={{ border: 0, margin: 0, padding: 0, minWidth: 0, opacity: folderReady ? 1 : 0.4 }}>
          {step === 'agents' && (
            <div className="ssw-page">
              <header className="ssw-hero">
                <span className="ssw-hero-mark"><SwarmMark size={26} /></span>
                <h2>Build your <em>roster</em></h2>
                <p>Pick a preset, then add or remove agents. This is the team that will ship your code.</p>
              </header>
              <section className="ssw-block">
                <label className="ssw-label">Quick presets</label>
                <div className="ssw-presets">
                  {PRESETS.map((p) => (
                    <button key={p.id} type="button" className={`ssw-preset${preset === p.id ? ' is-on' : ''}`} title={p.description} onClick={() => { setSlots(applyMode(slotsFor(p.roles).map((s) => ({ ...s, ...starter() })), launchModeOf(slots) === 'custom' ? 'safe' : launchModeOf(slots))); setExpanded(null); }}>
                      <b>{p.count}</b><span>{p.label}</span>
                    </button>
                  ))}
                </div>
                {preset && <div className="ssw-muted center">{PRESETS.find((p) => p.id === preset)?.description}</div>}
              </section>
              <section className="ssw-block">
                <div className="ssw-label-row"><label className="ssw-label">Launch mode</label>{mode === 'custom' && <span className="ssw-pill warn">Custom</span>}</div>
                <div className="ssw-modes">
                  <button type="button" className={`ssw-mode${mode === 'safe' ? ' is-on' : ''}`} aria-pressed={mode === 'safe'} onClick={() => pickMode('safe')}>
                    <b>Safe</b><span>Agents ask before privileged file or command actions.</span>
                  </button>
                  <button type="button" className={`ssw-mode warn${mode === 'skip-permissions' ? ' is-on' : ''}`} aria-pressed={mode === 'skip-permissions'} onClick={() => pickMode('skip-permissions')}>
                    <b>Skip Permissions</b><span>Only for your own local projects. Applies each CLI approval-bypass preset.</span>
                  </button>
                </div>
                {mode === 'skip-permissions' && <div className="ssw-field-warn">Skip Permissions starts supported CLIs with their approval-bypass preset. Use only in your own local projects.{noSkip.length > 0 && ` ${noSkip.join(', ')} has no skip mode and keeps asking.`}</div>}
                {slots.some((s) => s.role === 'coordinator' && supportsPlanMode(s.agentType)) && (
                  <label className="ssw-check">
                    <input type="checkbox" checked={slots.filter((s) => s.role === 'coordinator' && supportsPlanMode(s.agentType)).every((s) => s.launchMode === 'plan')} onChange={(e) => setSlots((c) => c.map((s) => (s.role === 'coordinator' && supportsPlanMode(s.agentType) ? { ...s, launchMode: e.target.checked ? 'plan' : 'normal' } : s)))} />
                    <span>Coordinator plans first</span>
                    <em>starts in its CLI's plan mode: reads and plans, no edits and no task dispatch until you approve its plan in its terminal</em>
                  </label>
                )}
                {mode === 'custom' && <div className="ssw-muted">Some agents have custom auto-approve settings. Expand individual agents to adjust them.</div>}
              </section>
              <section className="ssw-block">
                <label className="ssw-label">Agents open as</label>
                <div className="ssw-modes">
                  <button type="button" className={`ssw-mode${agentView === 'chat' ? '' : ' is-on'}`} aria-pressed={agentView !== 'chat'} onClick={() => pickAgentView('terminal')}>
                    <b>Terminal</b><span>Each agent shows its own terminal.</span>
                  </button>
                  <button type="button" className={`ssw-mode${agentView === 'chat' ? ' is-on' : ''}`} aria-pressed={agentView === 'chat'} onClick={() => pickAgentView('chat')}>
                    <b>Chat</b><span>The whole swarm as chats. Any agent switches to its terminal from its header.</span>
                  </button>
                </div>
              </section>
              <section className="ssw-block">
                <label className="ssw-label">Agents run on <span>CLI, model and effort</span></label>
                <TeamSetup agents={slots}
                  onCli={(id) => { if (slots.some((s) => s.agentType !== id)) cliForAll(id); }}
                  onModel={(model) => setSlots((c) => c.map((s) => ({ ...s, model })))}
                  onEffort={(effortOf) => setSlots((c) => c.map((s) => ({ ...s, effort: effortOf(s) })))} />
              </section>
              <section className="ssw-block">
                <div className="ssw-roster-bar">
                  <label className="ssw-label">Each agent <span>change any one on its own</span></label>
                  <span className="ssw-muted">{slots.length} total</span>
                </div>
                <div className="ssw-role-pills">
                  {SWARM_ROLES.filter((r) => roleCounts[r]).map((r) => (
                    <span key={r} className="ssw-role-pill" data-role={r}><RoleMark role={r} size={11} />{roleCounts[r]} {ROLE_LABEL[r]}{(roleCounts[r] ?? 0) > 1 ? 's' : ''}</span>
                  ))}
                </div>
                <ReorderableAgentList onMove={moveSlot}>
                  {slots.map((s, i) => (
                    <AgentSlotRow key={s.id} slot={s} index={i} expanded={expanded === i} canRemove={slots.length > 1} reorderable={slots.length > 1}
                      setupOnCard
                      onToggle={() => setExpanded(expanded === i ? null : i)}
                      onRemove={() => { setSlots((c) => c.filter((_, j) => j !== i)); setExpanded(null); }}
                      onUpdate={(p) => updateSlot(i, p)}
                      onApplyCliToAll={cliForAll} />
                  ))}
                  <button type="button" className="ssw-add" disabled={slots.length >= maximumAgents} onClick={() => { const from = starter(); setExpanded(slots.length); setSlots((c) => [...c, { id: newSlotId(), role: 'builder', ...from, autoApprove: launchModeOf(c) === 'skip-permissions' && supportsAutoApprove(from.agentType) }]); }}>
                    <Plus size={13} /> {slots.length >= maximumAgents ? `${maximumAgents} agents max` : 'Add Agent'}
                  </button>
                </ReorderableAgentList>
              </section>
            </div>
          )}

          {step === 'skills' && (
            <div className="ssw-page">
              <header className="ssw-hero">
                <span className="ssw-hero-mark"><SwarmMark size={26} /></span>
                <h2>Set the <em>rules</em></h2>
                <p>Whatever you switch on here is written into every agent's brief, on the first session and on every one after it. Open a rule to read what they are actually told, and rewrite it if it is not what you meant.</p>
              </header>
              {SWARM_SKILL_CATEGORIES.map((cat) => (
                <section key={cat} className="ssw-block ssw-skill-cat">
                  <div className="ssw-skill-cat-head" data-cat={cat}>
                    <span>{SWARM_SKILL_CATEGORY_LABEL[cat]}</span>
                    <i />
                    <em>{SWARM_SKILL_CATEGORY_NOTE[cat]}</em>
                  </div>
                  <div className="ssw-skills">
                    {skillsByCat[cat].map((sk) => {
                      const clash = clashes.find(([a, b]) => a.id === sk.id || b.id === sk.id);
                      const other = clash ? (clash[0].id === sk.id ? clash[1] : clash[0]) : null;
                      const saysIt = other !== null && skills.indexOf(sk.id) > skills.indexOf(other.id);
                      return (
                        <SkillRow
                          key={sk.id}
                          skill={sk}
                          on={skills.includes(sk.id)}
                          open={skillOpen === sk.id}
                          body={bodyOf(sk)}
                          edited={skillOverrides[sk.id] !== undefined}
                          clash={saysIt ? other : null}
                          onToggle={() => toggleSkill(sk.id)}
                          onOpen={() => setSkillOpen((o) => (o === sk.id ? null : sk.id))}
                          onBody={(v) => setBody(sk, v)}
                          onReset={() => setSkillOverrides((c) => { const { [sk.id]: _drop, ...rest } = c; return rest; })}
                          onDelete={sk.custom ? () => deleteCustomSkill(sk.id) : undefined}
                        />
                      );
                    })}
                  </div>
                  {composing === cat
                    ? <SkillComposer category={cat} onCancel={() => setComposing(null)} onAdd={(d) => addCustomSkill(cat, d)} />
                    : <button type="button" className="ssw-skill-add" onClick={() => { setComposing(cat); setSkillOpen(null); }}><Plus size={12} /> Write your own {SWARM_SKILL_CATEGORY_LABEL[cat].toLowerCase()} rule</button>}
                </section>
              ))}
              <section className="ssw-block">
                <div className="ssw-block-head">
                  <span>What each agent will be handed</span>
                  <i />
                </div>
                <div className="ssw-skill-roster">
                  {skillsPerRole.map(({ role, count, carried }) => (
                    <div key={role} className="ssw-skill-roster-row" data-role={role}>
                      <span className="ssw-skill-roster-who">
                        <RoleMark role={role} size={13} />
                        <b>{ROLE_LABEL[role]}{count > 1 ? `s (${count})` : ''}</b>
                      </span>
                      <p className={carried.length > 0 ? undefined : 'is-none'}>{carried.length > 0 ? carried.map((s) => s.title).join(', ') : 'Nothing yet. The mission brief and the swarm rules only.'}</p>
                    </div>
                  ))}
                </div>
                <p className="ssw-skill-roster-sum">
                  {skills.length === 0
                    ? 'No rules chosen yet. Every agent gets the mission brief and the swarm rules, and nothing else.'
                    : <><b>{skills.length} rule{skills.length === 1 ? '' : 's'}</b> go into the board and into every brief: the first session and every one after it.</>}
                </p>
              </section>
            </div>
          )}

          {step === 'review' && (
            <div className="ssw-page" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); void launch(); } }}>
              <header className="ssw-hero">
                <span className="ssw-hero-mark"><SwarmMark size={26} /></span>
                <h2>Review & <em>launch</em></h2>
                <p>Name your swarm and double-check the briefing. Everything can still be changed mid-flight.</p>
              </header>
              <section className="ssw-block">
                <label className="ssw-label">Swarm name <span>“{autoName}” if left blank</span></label>
                <input ref={nameRef} className="ssw-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. auth-refactor" aria-label="Swarm name"
                  aria-invalid={!!nameError || undefined} aria-describedby={nameError ? 'ssw-name-taken' : undefined} />
                <NameTaken id="ssw-name-taken" message={nameError} suggestion={nameError ? freeEntityName(otherSwarms, name, null, 'SpaleSwarm') : null} onUse={setName} />
              </section>
              <section className="ssw-block ssw-summary">
                {[
                  { k: 'Mission', v: goal.trim() || 'Not set' },
                  { k: 'Folder', v: shortPath(root, home) },
                  { k: 'Roster', v: `${slots.length} agent${slots.length === 1 ? '' : 's'}: ${SWARM_ROLES.filter((r) => roleCounts[r]).map((r) => `${roleCounts[r]} ${ROLE_LABEL[r].toLowerCase()}${(roleCounts[r] ?? 0) > 1 ? 's' : ''}`).join(' · ')}` },
                  { k: 'Mode', v: mode === 'safe' ? 'Safe: agents ask before privileged actions' : mode === 'skip-permissions' ? 'Skip Permissions: approval bypass' : 'Custom: mixed per agent' },
                  { k: 'View', v: agentView === 'chat' ? 'Every agent as a chat' : 'Every agent as its terminal' },
                  { k: 'Start', v: initialWorkers(slots).length < slots.length ? 'Start the planning agents first; assigned workers queue for safe resource slots' : 'Agents queue automatically for safe resource slots' },
                  { k: 'Rules', v: skills.length > 0 ? resolveSkills(selection).map((s) => s.title).join(' · ') : 'None: the plain brief' },
                  { k: 'Context', v: files.length > 0 ? `${files.length} file${files.length === 1 ? '' : 's'}` : 'None' },
                ].map((row) => (
                  <div key={row.k} className="ssw-summary-row"><span>{row.k}</span><p>{row.v}</p></div>
                ))}
                {error && <div className="ssw-field-warn strong">{error}</div>}
                {confirmSkip && <div className="ssw-field-warn">Agents will run with approval bypass inside <code>{shortPath(root, home)}</code>. Press Confirm Launch to proceed.</div>}
              </section>
            </div>
          )}
          </fieldset>
        </div>
      </div>

      <footer className="ssw-foot">
        <button type="button" className="btn btn-secondary" disabled={stepIndex === 0 && !leaveBuilder} onClick={back}>{'← Back'}</button>
        <span className="ssw-foot-status">Step {stepIndex + 1 + stepOffset} of {STEPS.length + stepOffset}{name.trim() ? ` · ${name.trim()}` : ''}</span>
        {step === 'review'
          ? <button type="button" className="btn btn-primary ssw-launch" disabled={!canLaunch || launching} onClick={() => void launch()}>{launching ? 'Launching…' : confirmSkip ? 'Confirm Launch' : 'Launch Swarm'}</button>
          : <button type="button" className="btn btn-primary ssw-launch" disabled={!canNext} onClick={next}>Next →</button>}
      </footer>
    </div>
  );
};
