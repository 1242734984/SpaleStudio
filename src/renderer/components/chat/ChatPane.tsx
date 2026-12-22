import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Bot, CircleAlert, FolderOpen, Hammer, ListChecks, Paperclip, PencilRuler, Plus, Shield, SlidersHorizontal, X } from 'lucide-react';
import { AGENT_CLI_BY_ID } from '../../../shared/agent-clis';
import { CHAT_EFFORT_LABEL, CHAT_MODE_LABEL, type ChatModelChoice, type ChatPermissionMode, type ChatThreadConfig } from '../../../shared/chat-types';
import { modelLabel as modelName } from '../terminal/tile-chat-items';
import { ChatComposer, ChipSelect, type ChipRow } from '../terminal/chat-composer';
import { EffortChip } from '../terminal/effort-dial';
import { sameModel, savedEffort, useCliDefaults } from '../../lib/cli-defaults';
import { draftByteLength, isAgentDraftCloseLocked, MAX_AGENT_DRAFT_BYTES, subscribeAgentDraftCloseLock } from '../terminal/agent-session-gui-drafts';
import { chatCapable, chatProviderLabel, sortedChatThreads } from '../../stores/chat-store';
import { useFileExplorerStore } from '../../stores/file-explorer-store';
import { useChatHost } from '../../lib/chat-host';
import { tokenCount } from './tool-runs';
import { ChatUsage } from './ChatUsage';
import { AgentSpeed } from './AgentSpeed';
import { AccountChip } from './AccountChip';
import { UsageLimitsChip } from './UsageLimits';
import { HeldMessages } from './HeldMessages';
import { ComposerMenu, type MenuFile } from './ComposerMenu';
import { folderOn, useSlashRows, type SlashAgent } from '../../lib/cli-slash-commands';
import { detectComposerTrigger, mentionPath, planIsReady, promptHistory, replaceTrigger, stepPromptHistory, type ComposerRow, type PromptPosition } from './chat-assist';
import { holdMessage, useHeldMessages } from '../../lib/held-messages';
import { ChatTranscript } from './ChatTranscript';
import { AgentCliProgress, AgentCliUpdate, startAgentInstall, useAgentsInstalling } from '../agents/AgentCliCare';
import { useCliInstallStore } from '../../stores/cli-install-store';
import { CustomApiDialog } from './CustomApiDialog';
import { ChatSourcesPanel } from './ChatSources';
import { ChatSurfaces } from './ChatSurfaces';
import '../terminal/agent-session-gui.css';
import './chat-pane.css';
import { AttachmentCard } from './ChatAttachments';
import { dragHasPaths, readDroppedPaths } from '../../lib/dropped-paths';
import { trackPendingAgentSend } from '../terminal/agent-session-gui-drafts';
import { tr } from '../../lib/i18n-runtime';


const folderName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The CLIs whose own saved model and effort are read, so a conversation with nothing chosen names what it runs on. */
const SAVES_DEFAULTS = new Set(['claude', 'codex', 'opencode']);

/** What was written for a chat that does not exist yet, per computer. */
const freshDrafts = new Map<string, string>();
const dismissedErrors = new Map<string, string>();

export interface ChatPaneProps {
  threadId: string | null;
  onCreated?: (id: string) => void;
  hero?: React.ReactNode;
}

export const ChatPane: React.FC<ChatPaneProps> = ({ threadId, onCreated, hero }) => {
  const host = useChatHost();
  const { store: useChatStore, folder: chatFolder, resolveFolder: resolveChatFolder, pickFolder } = host;
  const { useChatPreferencesStore, beginChatPreferenceChange, rememberChatPreferences, chatConfigForProvider, preferredChatConfig } = host.preferences;
  const pendingCreation=useChatStore(s=>s.pendingCreation);
  const thread = useChatStore(s => (threadId ? s.threads[threadId] : undefined));
  const items = useChatStore(s => (threadId ? s.items[threadId] : undefined));
  const moreItems = useChatStore(s => (threadId ? !!s.moreItems[threadId] : false));
  const draft = useChatStore(s => (threadId ? s.drafts[threadId] : undefined));
  const storeError = useChatStore(s => (threadId ? s.errors[threadId] ?? '' : ''));
  const busy = useChatStore(s => (threadId ? s.busy[threadId] : undefined));
  const attachments = useChatStore(s => threadId ? s.attachments[threadId] : undefined) ?? [];
  const pendingSend = useChatStore(s => threadId ? s.outgoing[threadId] : undefined);
  const providers = useChatStore(s => s.providers);
  const lastUsedProvider = useChatStore(s => sortedChatThreads(s.threads)[0]?.provider ?? null);
  const rootHere = useFileExplorerStore(s => s.rootPath);
  const rootPath = host.computer ? null : rootHere;
  const locked = useSyncExternalStore(subscribeAgentDraftCloseLock, isAgentDraftCloseLocked, isAgentDraftCloseLocked);
  const [freshText, setFreshText] = useState(() => freshDrafts.get(host.computerId) ?? '');
  const preferences = useChatPreferencesStore();
  const [freshError, setFreshError] = useState('');
  const [starting, setStarting] = useState(false);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [choosingProvider, setChoosingProvider] = useState(false);
  const folderChoice = useRef<AbortController | null>(null);
  const folderOwner = useRef(new AbortController());
  useEffect(() => {
    folderOwner.current = new AbortController();
    setChoosingFolder(false);
    return () => { folderOwner.current.abort(); folderChoice.current?.abort(); folderChoice.current = null; };
  }, [threadId]);
  const [attaching, setAttaching] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const surfaceNode = useRef<HTMLElement>(null);
  const composerInput = useRef<HTMLTextAreaElement | null>(null);
  const menuKeys = useRef<((event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean) | null>(null);
  const recall = useRef<PromptPosition | null>(null);
  const [caret, setCaret] = useState(0);
  const [dismissedMenu, setDismissedMenu] = useState('');
  const uploading = useRef(false);
  const visibleThread = useRef(threadId);
  visibleThread.current = threadId;
  const [, bump] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { freshDrafts.set(host.computerId, freshText); }, [freshText, host.computerId]);
  useEffect(() => {
    const store = useChatStore.getState();
    store.wire();
    void store.loadProviders().catch(() => { });
  }, []);
  useEffect(() => { if (threadId) void useChatStore.getState().open(threadId); }, [threadId]);

  const config: ChatThreadConfig = thread
    ? thread
    : preferredChatConfig(providers, chatFolder() || rootPath || '', lastUsedProvider);
  const provider = providers.find(p => p.provider === config.provider);
  const providerLabel = provider?.label ?? chatProviderLabel(providers, config.provider);
  const models = provider?.models ?? [];
  // With nothing chosen the CLI runs on what it has saved itself, so that is what the chips name: never the first row of a list.
  // A conversation on an account of its own has that account's saved defaults: its scope is the one it is started in.
  const saved = useCliDefaults(SAVES_DEFAULTS.has(config.provider) ? config.provider : '', config.cwd ?? '', false, { scope: threadId ? `chat:${threadId}` : undefined, computer: host.computerId || undefined });
  const savedModel = saved?.model ? models.find(m => m.id === saved.model) ?? models.find(m => sameModel(m.id, saved.model ?? '')) : undefined;
  // A saved model the list does not hold is still the one the CLI starts on: it is named as it is, not replaced by the list's own default.
  const defaultModel: ChatModelChoice | undefined = savedModel
    ?? (saved?.model ? { id: saved.model, label: modelName(saved.model), efforts: [] } : models.find(m => m.isDefault));
  const resolvedModel = (config.model ? models.find(m => m.id === config.model) : undefined) ?? defaultModel;
  const efforts = resolvedModel?.efforts ?? [];
  const savedLevel = savedEffort(saved, resolvedModel?.id ?? saved?.model ?? '');
  const defaultEffort = efforts.find(e => e.id === savedLevel) ?? efforts.find(e => e.isDefault);
  const modes = provider?.modes ?? [];
  const running = !!thread && (thread.status === 'running' || thread.status === 'waiting');
  const loading = (!threadId && pendingCreation!==null) || (!!threadId && (!thread || !items));
  const draftState = !threadId || (!!items && items.length === 0 && !running && !pendingSend);
  const configLocked = locked || loading || running || starting || attaching || choosingFolder || choosingProvider || !!busy;

  const applyConfig = (patch: Partial<Pick<ChatThreadConfig, 'provider' | 'model' | 'effort' | 'mode' | 'plan'>>) => {
    if (threadId) void useChatStore.getState().configure(threadId, patch);
    else rememberChatPreferences(patch.provider ?? config.provider, patch, providers);
  };
  const chooseProvider = async (id: string) => {
    if (configLocked || id === config.provider) return;
    const cap = providers.find(p => p.provider === id);
    if (!cap || !chatCapable(cap)) return;
    const next = chatConfigForProvider(providers, id, config.cwd);
    if (thread?.hasContent) next.mode = cap.modes.includes(config.mode) ? config.mode
      : cap.modes.includes('readOnly') ? 'readOnly' : cap.modes.includes('ask') ? 'ask' : cap.modes[0];
    const target = threadId, previousProvider = config.provider;
    const change = beginChatPreferenceChange();
    setChoosingProvider(true);
    try {
      const broadens = thread?.hasContent && config.mode !== 'fullAccess'
        && (next.mode === 'fullAccess' || (next.mode === 'acceptEdits' && config.mode !== 'acceptEdits'));
      if (broadens && !await window.spalestudio.showConfirmDialog(`Switch to ${cap.label}?`,
        `${cap.label} does not support ${CHAT_MODE_LABEL[config.mode].title.toLowerCase()} in Chat. Continue with ${CHAT_MODE_LABEL[next.mode].title.toLowerCase()}? Your messages and files will stay in this conversation.`, 'Switch agent')) return;
      if (!mounted.current || visibleThread.current !== target || isAgentDraftCloseLocked()) return;
      if (target) {
        const state = useChatStore.getState(), current = state.threads[target];
        if (!current || current.provider !== previousProvider || state.busy[target] || current.status === 'running' || current.status === 'waiting') return;
        await state.configure(target, { provider: next.provider, model: next.model, effort: next.effort, mode: next.mode, plan: next.plan });
      } else rememberChatPreferences(next.provider, next, providers, change);
    } catch (error) {
      if (target) useChatStore.getState().setError(target, errorText(error));
      else if (mounted.current) setFreshError(errorText(error));
    } finally { if (mounted.current) setChoosingProvider(false); }
  };
  const chooseFolder = () => {
    const target = threadId;
    const change = beginChatPreferenceChange();
    folderChoice.current?.abort();
    const request = new AbortController();
    folderChoice.current = request;
    setChoosingFolder(true);
    const current = () => {
      if (request.signal.aborted || folderChoice.current !== request
        || !mounted.current || visibleThread.current !== target || isAgentDraftCloseLocked()) return false;
      if (!target) return true;
      const state = useChatStore.getState(), row = state.threads[target];
      return !!row && !row.hasContent && row.nativeSessionId == null
        && row.status !== 'running' && row.status !== 'waiting' && !state.busy[target];
    };
    void pickFolder({ title: 'Chat working folder', confirmLabel: 'Choose', key: 'chatFolder', startIn: config.cwd || null })
      .then(async folder => {
        if (!folder || !current()) return;
        if (target) await useChatStore.getState().configure(target, { cwd: folder });
        else rememberChatPreferences(config.provider, { cwd: folder }, providers, change);
      })
      .catch(failure => { if (current()) {
        if (target) useChatStore.getState().setError(target, errorText(failure)); else setFreshError(errorText(failure));
      } })
      .finally(() => {
        if (folderChoice.current !== request) return;
        folderChoice.current = null;
        if (mounted.current) setChoosingFolder(false);
      });
  };

  const here = !host.computer;
  const [apiDialog, setApiDialog] = useState<'' | 'manage' | 'use'>('');
  const installsDone = useCliInstallStore(s => Object.values(s.installs).filter(i => i.phase === 'done').length);
  useEffect(() => { if (here && installsDone) void useChatStore.getState().loadProviders(true).catch(() => undefined); }, [here, installsDone, useChatStore]);
  const closeApiDialog = useCallback(() => {
    setApiDialog(was => {
      const custom = useChatStore.getState().providers.find(p => p.provider === 'custom');
      if (was === 'use' && custom && chatCapable(custom)) chooseLatest.current('custom');
      return '';
    });
  }, [useChatStore]);
  const chooseLatest = useRef<(id: string) => void>(() => undefined);
  chooseLatest.current = id => { void chooseProvider(id); };
  const installing = useAgentsInstalling().split(' ');
  const providerRows: ChipRow[] = providers.map(p => {
    const row: ChipRow = {
      id: p.provider,
      title: p.label,
      detail: chatCapable(p) ? (AGENT_CLI_BY_ID[p.provider]?.tag ?? (p.provider === 'custom' ? 'Your own model API' : undefined)) : (p.reason || (p.installed ? 'No structured chat mode' : 'Not installed')),
      disabled: !chatCapable(p),
    };
    if (!here) return row;
    if (p.provider === 'custom') {
      return chatCapable(p)
        ? { ...row, beside: <button type="button" className="agent-cli-update" aria-label="Add or change models" title="Add or change models" onMouseDown={event => event.preventDefault()} onClick={() => setApiDialog('manage')}><SlidersHorizontal size={12} aria-hidden="true" /></button> }
        : { ...row, detail: 'Your own model API', disabled: false, act: { label: 'Add', closes: true, run: () => setApiDialog('use') } };
    }
    if (!AGENT_CLI_BY_ID[p.provider]) return row;
    const below = <AgentCliProgress cliId={p.provider} />;
    return p.installed ? { ...row, beside: <AgentCliUpdate cliId={p.provider} />, below }
      : { ...row, detail: 'Not installed', disabled: installing.includes(p.provider), act: { label: installing.includes(p.provider) ? 'Installing…' : 'Install', run: () => startAgentInstall(p.provider) }, below };
  });
  const shortModelLabel = (label: string) => (label.startsWith(providerLabel + ' ') ? label.slice(providerLabel.length + 1) : label);
  const modelRows: ChipRow[] = [
    { id: '', title: 'Automatic', detail: defaultModel ? `${defaultModel.label} · ${providerLabel}'s default` : `${providerLabel}'s own default` },
    ...models.map((m, index) => ({ id: m.id, title: m.label, detail: m.detail, badge: m.isDefault ? 'Default' : undefined, ruleBefore: index === 0 })),
  ];
  const modelLabel = !config.model
    ? (defaultModel ? `Automatic · ${shortModelLabel(defaultModel.label)}` : 'Automatic')
    : (resolvedModel?.id === config.model ? resolvedModel.label : config.model);
  const effortRows: ChipRow[] = efforts.map(e => ({ id: e.id, title: CHAT_EFFORT_LABEL[e.id]?.title ?? e.label, detail: e.detail ?? CHAT_EFFORT_LABEL[e.id]?.detail, badge: e.isDefault ? 'Default' : undefined }));
  const effortValue = config.effort ?? defaultEffort?.id ?? '';
  const modeRows: ChipRow[] = modes.map(m => ({ id: m, title: CHAT_MODE_LABEL[m]?.title ?? m, detail: config.provider === 'antigravity' && m === 'acceptEdits' ? 'Edits apply; commands follow Antigravity policies. Actions needing approval are declined.' : CHAT_MODE_LABEL[m]?.detail }));

  const addFiles = async (files: File[], paths: string[] = []) => {
    if (locked || running || starting || uploading.current || busy || (!files.length && !paths.length)) return;
    if (files.some(f => f.size > 20 * 1024 * 1024)) {
      const error = 'Each attachment must be 20 MiB or smaller.';
      if(threadId) useChatStore.getState().setError(threadId,error); else setFreshError(error);
      return;
    }
    if (attachments.length + files.length + paths.length > 10) {
      const error = 'A message can include at most 10 files.';
      if(threadId) useChatStore.getState().setError(threadId,error); else setFreshError(error);
      return;
    }
    uploading.current = true; setAttaching(true);
    await trackPendingAgentSend((async () => {
      let id = threadId;
      try {
        const store = useChatStore.getState();
        if (!id) {
          const cwd = config.cwd || await resolveChatFolder(rootPath, folderOwner.current.signal);
          if (!cwd) return;
          const created = await store.create({ ...config, cwd });
          id = created.id;
          store.setDraft(id, freshText);
          await store.persistDraft(id);
          freshDrafts.delete(host.computerId);
          if (mounted.current && visibleThread.current === threadId) { setFreshText(''); onCreated?.(id); store.select(id); }
        }
        await store.stageFiles(id, files, paths);
      } catch (error) {
        if (id) useChatStore.getState().setError(id,errorText(error));
        else if (mounted.current) setFreshError(errorText(error));
      } finally {
        uploading.current = false;
        if (mounted.current) setAttaching(false);
      }
    })());
  };

  const controls = <>
    <input ref={fileInput} type="file" multiple hidden aria-label="Choose attachments" onChange={event => {
      const files = Array.from(event.target.files ?? []); event.target.value = ''; void addFiles(files);
    }} />
    <button type="button" className="asg-chip chat-attach-button" aria-label="Attach files" title="Attach files or images" disabled={configLocked || !!busy} onClick={() => fileInput.current?.click()}><Paperclip size={14} /></button>
    <ChipSelect label="Provider" value={config.provider} rows={providerRows} disabled={configLocked || providers.length === 0} icon={<Bot size={13} />}
      triggerLabel={providerLabel} panelTitle="Coding agents" panelDetail="Switch agents while keeping this conversation and its files."
      help="Provider" onSelect={chooseProvider} foot={here ? { label: 'Add a model API', icon: <Plus size={12} aria-hidden="true" />, run: () => setApiDialog('manage') } : undefined} />
    <ChipSelect label="Model" value={config.model ?? ''} rows={modelRows} disabled={configLocked || models.length === 0} triggerLabel={modelLabel}
      panelTitle={`${providerLabel} models`} panelDetail="Choose the model for this chat."
      help={models.length ? 'Model' : `${providerLabel} offers no model list here`} onSelect={id => applyConfig({ model: id || null, effort: null })}
      foot={here && config.provider === 'custom' ? { label: 'Add or change models', icon: <Plus size={12} aria-hidden="true" />, run: () => setApiDialog('manage') } : undefined} />
    {apiDialog && <CustomApiDialog onClose={closeApiDialog} />}
    {efforts.length > 0 && <EffortChip value={effortValue} levels={effortRows.map(row => ({ id: row.id, title: row.title, detail: row.detail, isDefault: !!row.badge }))}
      disabled={configLocked} onSelect={id => applyConfig({ effort: id })} />}
    <span className="asg-composer-divider" aria-hidden="true" />
    <ChipSelect label="Permissions" value={config.mode} rows={modeRows} disabled={configLocked || modes.length < 2} icon={<Shield size={13} />}
      triggerLabel={CHAT_MODE_LABEL[config.mode]?.title ?? config.mode} panelTitle="Permissions" panelDetail="How far a turn may go without asking." help="Permissions"
      onSelect={id => applyConfig({ mode: id as ChatPermissionMode })} />
    {provider?.supportsPlan && <button type="button" className={`asg-chip-toggle${config.plan ? ' asg-chip-toggle--active' : ''}`} aria-label="Planning mode" aria-pressed={config.plan} disabled={configLocked}
      title={config.plan ? 'Plan mode — return to build mode' : 'Build mode — enter plan mode'} onClick={() => applyConfig({ plan: !config.plan })}>
      {config.plan ? <PencilRuler size={13} /> : <Hammer size={13} />}{config.plan ? 'Plan' : 'Build'}
    </button>}
    <span className="asg-composer-divider" aria-hidden="true" />
    <button type="button" className="asg-chip" aria-label="Working folder" title={config.cwd || 'Choose the folder the agent works in'} disabled={configLocked || (!!threadId && (!thread || thread.nativeSessionId != null || thread.hasContent))} onClick={chooseFolder}>
      <span className="asg-chip-icon"><FolderOpen size={13} /></span><span className="asg-chip-label">{config.cwd ? folderName(config.cwd) : 'Folder'}</span>
    </button>
  </>;

  const text = threadId ? (draft?.value ?? '') : freshText;
  const draftReady = threadId ? !!draft?.loaded : true;
  const tooLong = draftByteLength(text) > MAX_AGENT_DRAFT_BYTES;
  const canSend = (!!text.trim() || attachments.length > 0) && !busy && !tooLong && !running && !locked && !starting && !choosingFolder && !choosingProvider && busy !== 'send' && draftReady && !draft?.error && (threadId ? true : !!provider && chatCapable(provider));
  const onChange = (value: string) => {
    if (locked) return;
    if (threadId) useChatStore.getState().setDraft(threadId, value);
    else setFreshText(value);
  };
  const placeCaret = (position: number) => {
    setCaret(position);
    window.requestAnimationFrame(() => { composerInput.current?.focus(); composerInput.current?.setSelectionRange(position, position); });
  };
  const openChip = (label: string) => surfaceNode.current?.querySelector<HTMLButtonElement>(`.asg-composer .asg-chip[aria-label="${CSS.escape(tr(label))}"]:not(:disabled)`)?.click();
  const slashAgents = useMemo<SlashAgent[]>(() => (config.provider === 'claude' ? [{ cli: 'claude', cwd: folderOn(host.computer, config.cwd || ''), local: true }] : []), [config.provider, config.cwd, host.computer]);
  const cliCommands = useSlashRows(slashAgents, text.startsWith('/'), 'chat');
  const commands: ComposerRow[] = [
    ...(configLocked ? [] : [
      ...(models.length ? [{ id: 'model', title: '/model', detail: 'Switch the model for this chat' }] : []),
      ...(efforts.length ? [{ id: 'effort', title: '/effort', detail: 'Change the reasoning effort' }] : []),
      ...(provider?.supportsPlan ? [config.plan
        ? { id: 'default', title: '/default', detail: 'Switch this chat back to build mode' }
        : { id: 'plan', title: '/plan', detail: 'Switch this chat into plan mode' }] : []),
    ]),
    ...cliCommands,
  ];
  const typedTrigger = locked ? null : detectComposerTrigger(text, caret);
  const menuKey = typedTrigger ? `${typedTrigger.kind}:${typedTrigger.start}` : '';
  const trigger = menuKey === dismissedMenu ? null : typedTrigger;
  useEffect(() => { if (!menuKey) setDismissedMenu(''); }, [menuKey]);
  const runCommand = (row: ComposerRow) => {
    if (!trigger) return;
    const id = row.id;
    const next = replaceTrigger(text, trigger, row.insert ?? '');
    onChange(next.text);
    if (row.insert) { placeCaret(next.cursor); return; }
    if (id === 'model' || id === 'effort') { setCaret(next.cursor); openChip(id === 'model' ? 'Model' : 'Reasoning effort'); return; }
    placeCaret(next.cursor);
    applyConfig({ plan: id === 'plan' });
  };
  const mentionFile = (file: MenuFile) => {
    if (!trigger) return;
    const next = replaceTrigger(text, trigger, mentionPath(file.path, config.cwd || ''));
    onChange(next.text);
    placeCaret(next.cursor);
  };
  const composerKey = (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (menuKeys.current?.(event)) return true;
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return false;
    const area = event.currentTarget;
    if (area.readOnly || area.selectionStart !== area.selectionEnd) return false;
    const back = event.key === 'ArrowUp';
    if (back ? text.slice(0, area.selectionStart).includes('\n') : text.slice(area.selectionEnd).includes('\n')) return false;
    const step = stepPromptHistory(back ? 'back' : 'forward', promptHistory(items), recall.current, text);
    if (!step) return false;
    recall.current = step.position;
    onChange(step.prompt);
    placeCaret(step.prompt.length);
    return true;
  };
  const quote = (selected: string) => {
    const block = selected.split(/\r?\n/).map(line => `> ${line}`).join('\n');
    const next = `${text.trim() ? `${text.replace(/\s+$/, '')}\n\n` : ''}${block}\n\n`;
    onChange(next);
    placeCaret(next.length);
  };
  const planReady = !!threadId && !!provider?.supportsPlan && config.plan && thread?.status === 'idle' && !busy && !pendingSend && !starting && !locked && planIsReady(items);
  const implementPlan = async () => {
    if (!threadId) return;
    const store = useChatStore.getState();
    try {
      await store.configure(threadId, { plan: false });
      await store.send(threadId, 'Please implement the plan above.');
    } catch (failure) { store.setError(threadId, errorText(failure)); }
  };
  const canHold = running && !!threadId && !!text.trim() && !attachments.length && !tooLong && !locked && !busy && !pendingSend;
  const held = useHeldMessages(`chat:${threadId ?? ''}`, {
    ready: !!threadId && thread?.status === 'idle' && !busy && !pendingSend && !locked && !starting,
    deliver: async value => { if (threadId) await useChatStore.getState().send(threadId, value); },
    onRestore: value => { if (threadId) useChatStore.getState().setDraft(threadId, text ? `${value}\n${text}` : value); },
    onError: failure => { if (threadId) useChatStore.getState().setError(threadId, errorText(failure)); },
  });
  const send = async () => {
    if (canHold && threadId) {
      holdMessage(`chat:${threadId}`, text);
      useChatStore.getState().setDraft(threadId, '');
      void useChatStore.getState().persistDraft(threadId);
      return;
    }
    if (!canSend) return;
    const store = useChatStore.getState();
    if (threadId) {
      const target = threadId;
      setStarting(true);
      try {
        if (!store.threads[target]?.cwd) {
          const cwd = await resolveChatFolder(rootPath, folderOwner.current.signal);
          if (!cwd || !mounted.current || visibleThread.current !== target || isAgentDraftCloseLocked()) return;
          await store.configure(target, { cwd });
          if (!mounted.current || visibleThread.current !== target || isAgentDraftCloseLocked() ||
              useChatStore.getState().threads[target]?.cwd !== cwd) return;
        }
        await store.send(target, text);
      } catch (failure) { store.setError(target, errorText(failure)); }
      finally { if (mounted.current) setStarting(false); }
      return;
    }
    setStarting(true); setFreshError('');
    try {
      const cwd = config.cwd || await resolveChatFolder(rootPath, folderOwner.current.signal);
      if (!cwd) return;
      const created = await store.create({ ...config, cwd });
      store.setDraft(created.id, text);
      freshDrafts.delete(host.computerId);
      if (mounted.current) setFreshText('');
      onCreated?.(created.id);
      store.select(created.id);
      await store.send(created.id, text);
    } catch (error) {
      if (mounted.current) setFreshError(errorText(error));
    } finally {
      if (mounted.current) setStarting(false);
    }
  };
  const stop = () => { if (threadId) void useChatStore.getState().cancel(threadId); };

  const failedTurn = thread?.status === 'error' && thread.lastError && dismissedErrors.get(thread.id) !== thread.lastError ? thread.lastError : '';
  const error = threadId ? (storeError || failedTurn) : freshError;
  const dismiss = () => {
    if (!threadId) { setFreshError(''); return; }
    if (storeError) useChatStore.getState().dismissError(threadId);
    else if (thread?.lastError) { dismissedErrors.set(threadId, thread.lastError); bump(n => n + 1); }
  };
  const wrote = useChatStore(s => (threadId ? s.turnTokens[threadId] : undefined));
  const work = useMemo(() => (wrote ? { tokens: tokenCount(wrote) } : undefined), [wrote]);
  const conflict = !!draft?.error && /Reload the saved draft|another window/i.test(draft.error);
  const composer = <>
    {preferences.error && <p className="chat-composer-note chat-composer-note--error" role="alert">{preferences.error}</p>}
    {draft?.error && <p className="chat-composer-note chat-composer-note--error" role="alert">
      <span>{draft.error}</span>
      {conflict && threadId && <button type="button" disabled={locked} onClick={() => { void useChatStore.getState().reloadDraft(threadId); }}>Reload saved draft</button>}
    </p>}
    {tooLong && !draft?.error && <p className="chat-composer-note chat-composer-note--error" role="alert">A message is at most 16 KiB. Shorten it before sending.</p>}
    <HeldMessages queue={held} />
    {planReady && <div className="chat-status-line"><ListChecks size={13} aria-hidden="true" /><span>Plan ready</span><span aria-hidden="true">·</span><button type="button" onClick={() => { void implementPlan(); }}>Implement</button></div>}
    <ComposerMenu trigger={trigger} commands={commands} root={config.cwd || ''} find={host.findFiles} onCommand={runCommand} onFile={mentionFile} keys={menuKeys} onDismiss={() => setDismissedMenu(menuKey)} />
    <ChatComposer value={pendingSend || busy === 'send' ? '' : text} onChange={onChange} onSend={() => { void send(); }} onStop={running ? stop : undefined}
      placeholder={running ? 'Working. A message now waits for its turn.' : 'Ask anything…'}
      readOnly={locked || !!pendingSend || busy === 'send'} sendDisabled={!canSend && !canHold} stopDisabled={locked || busy === 'cancel'} sending={starting || busy === 'send'}
      attachments={!pendingSend && busy !== 'send' && (attachments.length > 0 || attaching) && <div className="chat-attachment-strip" aria-label="Attachments">
        {attachments.map(a => <AttachmentCard key={a.id} threadId={threadId!} attachment={a} compact onRemove={configLocked ? undefined : () => { if(threadId) void useChatStore.getState().detach(threadId,a.id); }} />)}
        {attaching && !attachments.length && <span className="chat-attachment-progress" role="status">Uploading…</span>}
      </div>}
      onPaste={event => { const files = Array.from(event.clipboardData.files); if(files.length) {event.preventDefault(); void addFiles(files);} }}
      controls={controls} status={<AccountChip cli={config.provider} scope={threadId ? `chat:${threadId}` : undefined} where={threadId ? 'chat' : undefined} iconOnly />} ariaLabel={threadId ? 'Message' : 'First message'} autoFocus
      inputRef={composerInput} onInputKeyDown={composerKey} onCaret={setCaret} />
    <div className="chat-meta"><span className="chat-meta-start"><UsageLimitsChip cli={config.provider} scope={threadId ? `chat:${threadId}` : undefined} busy={running} /></span>{thread && !host.computer && <AgentSpeed cli={config.provider} nativeId={thread.nativeSessionId} rootPath={config.cwd || rootPath || ''} busy={running} />}<ChatUsage key={threadId ?? 'new'} thread={thread} /></div>
  </>;

  const surface = `chat-surface asg${loading ? ' chat-surface--loading' : draftState ? ' chat-surface--draft' : ''}`;
  return (
    <section ref={surfaceNode} className={`${surface}${dragging ? ' chat-surface--drop' : ''}`} aria-label={thread ? thread.title : 'New chat'} aria-busy={loading}
      onKeyDown={event => {
        if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.repeat) return;
        const chip = event.key.toLowerCase() === 'm' ? 'Model' : event.key.toLowerCase() === 'a' ? 'Permissions' : '';
        if (chip) { event.preventDefault(); event.stopPropagation(); openChip(chip); }
      }}
      onDragOver={event => { if(dragHasPaths(event.dataTransfer)) {event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect=configLocked ? 'none' : 'copy'; if(!configLocked)setDragging(true);} }}
      onDragLeave={event => {if(!event.currentTarget.contains(event.relatedTarget as Node | null))setDragging(false);}}
      onDrop={event => {
        if(!dragHasPaths(event.dataTransfer)) return;
        event.preventDefault(); event.stopPropagation(); setDragging(false);
        const files=Array.from(event.dataTransfer.files);
        void addFiles(files, files.length ? [] : readDroppedPaths(event.dataTransfer));
      }}>
      {dragging && <div className="chat-drop-hint" aria-hidden="true"><Paperclip size={16} />Drop files or images</div>}
      <ChatSourcesPanel threadId={threadId ?? undefined} />
      {!loading && <ChatSurfaces folder={config.cwd || null} pulse={thread?.status} />}
      {error && <div className="chat-inline-error" role="alert">
        <CircleAlert size={13} aria-hidden="true" /><span>{error}</span>
        <button type="button" aria-label="Dismiss chat error" onClick={dismiss}><X size={12} aria-hidden="true" /></button>
      </div>}
      {loading
        ? <><div className="chat-loading__line" /><div className="chat-loading__composer" /></>
        : draftState
          ? <div className="chat-draft-layout">
            {hero ?? <div className="chat-draft-hero"><h1>What&rsquo;s on your mind?</h1><p>Pick an agent. Then ask.</p></div>}
            {composer}
          </div>
          : <div className="chat-thread-layout">
            <ChatTranscript threadId={threadId ?? undefined} items={items ?? []} pending={pendingSend} status={thread?.status ?? 'idle'} moreItems={moreItems}
              onLoadOlder={() => { if (threadId) void useChatStore.getState().loadOlder(threadId); }}
              onApprove={(requestId, decision) => { if (threadId) void useChatStore.getState().approve(threadId, requestId, decision); }} onQuote={quote}
              receipts="answered" work={work} onInterrupt={locked || busy === 'cancel' ? undefined : stop} />
            <div className="chat-thread-layout__composer">{composer}</div>
          </div>}
    </section>
  );
};
