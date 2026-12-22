import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, RefreshCw } from 'lucide-react';
import { useSettingsStore } from '../../stores/settings-store';
import { useChatStore } from '../../stores/chat-store';
import type { CustomApi, CustomApiModel, CustomApiOp } from '../../../shared/types';

const ID_RE = /^[a-z][a-z0-9-]{0,39}$/;
const DEFAULT_CONTEXT = 32768;
const DEFAULT_OUTPUT = 8192;

interface ModelDraft { id: string; label: string; context: string; maxOutput: string }
interface Draft { id: string; name: string; baseUrl: string; key: string; models: ModelDraft[]; isNew: boolean }

type Answer = Record<string, unknown> & { ok?: boolean; error?: string };

const call = (op: CustomApiOp, input: Record<string, unknown>): Promise<Answer> =>
  window.spalestudio.customApi(op, input).then(answer => answer ?? { ok: false, error: 'No answer from SpaleStudio.' });

const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').replace(/-+$/, '').slice(0, 40);

const toDraft = (api: CustomApi): Draft => ({
  id: api.id, name: api.name, baseUrl: api.baseUrl, key: '', isNew: false,
  models: api.models.map(m => ({ id: m.id, label: m.label ?? '', context: String(m.context ?? DEFAULT_CONTEXT), maxOutput: String(m.maxOutput ?? DEFAULT_OUTPUT) })),
});

const emptyModel = (): ModelDraft => ({ id: '', label: '', context: String(DEFAULT_CONTEXT), maxOutput: String(DEFAULT_OUTPUT) });

function problems(draft: Draft, taken: string[]): string[] {
  const out: string[] = [];
  if (!ID_RE.test(draft.id)) out.push('Provider ID: start with a lowercase letter; then lowercase letters, digits, and dashes.');
  else if (draft.isNew && taken.includes(draft.id)) out.push('A provider already uses this ID.');
  if (!draft.baseUrl.trim()) out.push('A custom provider needs a base URL.');
  else if (!/^https?:\/\/[^\s/]+/.test(draft.baseUrl.trim())) out.push('Enter a valid HTTP or HTTPS URL.');
  const models = draft.models.filter(m => m.id.trim());
  if (!models.length) out.push('A custom provider needs at least one model.');
  for (const m of models) {
    const context = Number(m.context), output = Number(m.maxOutput);
    if (!Number.isInteger(context) || context < 1024) out.push(`${m.id}: the context window must be a whole number of at least 1024 tokens.`);
    else if (!Number.isInteger(output) || output < 256 || output > context / 2) out.push(`${m.id}: max output must be between 256 and half the context window.`);
  }
  return out;
}

function toApi(draft: Draft): CustomApi {
  return {
    id: draft.id, name: draft.name.trim() || draft.id, protocol: 'openai-chat', baseUrl: draft.baseUrl.trim().replace(/\/+$/, ''),
    models: draft.models.filter(m => m.id.trim()).map((m): CustomApiModel => ({
      id: m.id.trim(), ...(m.label.trim() ? { label: m.label.trim() } : {}), context: Number(m.context), maxOutput: Number(m.maxOutput),
    })),
  };
}

const Editor: React.FC<{ initial: Draft; taken: string[]; onDone: () => void }> = ({ initial, taken, onDone }) => {
  const [draft, setDraft] = useState(initial);
  const [keyStatus, setKeyStatus] = useState<string>('unset');
  const [found, setFound] = useState<string[]>([]);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState<'' | 'fetch' | 'save'>('');
  const [tried, setTried] = useState(false);
  const issues = problems(draft, taken);
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }));
  const setModel = (index: number, patch: Partial<ModelDraft>) => setDraft(d => ({ ...d, models: d.models.map((m, i) => (i === index ? { ...m, ...patch } : m)) }));

  useEffect(() => {
    if (initial.isNew) return;
    void call('keyStatus', { id: initial.id }).then(a => setKeyStatus(String(a.status ?? 'unset')));
  }, [initial.id, initial.isNew]);

  const fetchModels = async () => {
    setBusy('fetch'); setMessage(null);
    const answer = await call('models', { baseUrl: draft.baseUrl.trim(), id: draft.id, ...(draft.key.trim() ? { apiKey: draft.key.trim() } : {}) });
    setBusy('');
    if (!answer.ok) { setMessage({ text: answer.error ?? 'The model list could not be read.', bad: true }); return; }
    const ids = Array.isArray(answer.models) ? (answer.models as string[]) : [];
    setFound(ids);
    if (ids.length && !draft.models.some(m => m.id.trim())) setDraft(d => ({ ...d, models: [{ ...emptyModel(), id: ids[0] }] }));
    setMessage({ text: ids.length ? `Models on this server: ${ids.length}. Pick them in the Model ID fields.` : 'The server lists no models; type the model ID.', bad: false });
  };

  const save = async () => {
    setTried(true);
    if (issues.length || busy) return;
    setBusy('save'); setMessage(null);
    try {
      if (draft.key.trim()) {
        const stored = await call('setKey', { id: draft.id, value: draft.key.trim() });
        if (stored.status !== 'set') throw new Error(stored.error ?? 'The API key was not accepted.');
      }
      const current = useSettingsStore.getState().settings.customApis ?? [];
      const api = toApi(draft);
      const next = draft.isNew ? [...current, api] : current.map(a => (a.id === api.id ? api : a));
      await useSettingsStore.getState().updateSettings({ customApis: next });
      await useChatStore.getState().loadProviders(true).catch(() => undefined);
      onDone();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : String(error), bad: true });
    } finally { setBusy(''); }
  };

  const listId = `custom-api-models-${draft.id || 'new'}`;
  return (
    <div className="settings-card custom-api-editor">
      <div className="settings-row is-stacked">
        <div>
          <div className="settings-row-label">Display name</div>
          <div className="settings-row-desc">How this API is named next to its models in the chat.</div>
        </div>
        <input className="input" value={draft.name} placeholder="Home server" spellCheck={false}
          onChange={e => set(draft.isNew ? { name: e.target.value, id: slug(e.target.value) } : { name: e.target.value })} />
      </div>
      <div className="settings-row is-stacked">
        <div>
          <div className="settings-row-label">Provider ID</div>
          <div className="settings-row-desc">Lowercase identifier, starting with a letter, that names this API in chats and as its key’s name.</div>
        </div>
        <input className="input" value={draft.id} disabled={!draft.isNew} spellCheck={false} placeholder="home-server" onChange={e => set({ id: e.target.value })} />
      </div>
      <div className="settings-row is-stacked">
        <div>
          <div className="settings-row-label">API protocol</div>
          <div className="settings-row-desc">OpenAI Chat Completions, with streaming and tool calls: tabbyAPI, vLLM, llama.cpp, LM Studio, Ollama, OpenRouter, DeepSeek and most relays.</div>
        </div>
        <select className="input" value="openai-chat" disabled><option value="openai-chat">OpenAI Chat Completions</option></select>
      </div>
      <div className="settings-row is-stacked">
        <div>
          <div className="settings-row-label">Base URL</div>
          <div className="settings-row-desc">The address up to and including /v1. /chat/completions and /models are added for you.</div>
        </div>
        <input className="input" value={draft.baseUrl} placeholder="https://gateway.example/v1" spellCheck={false} onChange={e => set({ baseUrl: e.target.value })} />
      </div>
      <div className="settings-row is-stacked">
        <div>
          <div className="settings-row-label">
            API key
            {keyStatus === 'set' && <span className="settings-row-badge"> stored</span>}
          </div>
          <div className="settings-row-desc">Sent as a Bearer token. Stored encrypted on this computer and never shown again. Leave empty for a server without a key.</div>
        </div>
        <div className="settings-url-row">
          <input className="input" type="password" autoComplete="off" spellCheck={false} value={draft.key}
            placeholder={keyStatus === 'set' ? 'Replace the stored key' : 'Optional'} onChange={e => set({ key: e.target.value })} />
          {keyStatus === 'set' && !draft.isNew && (
            <button className="btn btn-secondary btn-sm" onClick={() => void call('deleteKey', { id: draft.id }).then(a => setKeyStatus(String(a.status ?? 'unset')))}>Remove key</button>
          )}
        </div>
      </div>
      <div className="settings-row is-stacked">
        <div>
          <div className="settings-row-label">Models</div>
          <div className="settings-row-desc">The model ID as the server knows it, the context window it was loaded with, and how many tokens one answer may take.</div>
        </div>
        <datalist id={listId}>{found.map(id => <option key={id} value={id} />)}</datalist>
        <div className="custom-api-models">
          <div className="custom-api-model custom-api-model--head">
            <span>Model ID</span><span>Display name</span><span>Context</span><span>Max output</span><span />
          </div>
          {draft.models.map((m, i) => (
            <div className="custom-api-model" key={i}>
              <input className="input" list={listId} value={m.id} placeholder="model-id" spellCheck={false} onChange={e => setModel(i, { id: e.target.value })} />
              <input className="input" value={m.label} placeholder="(the ID)" onChange={e => setModel(i, { label: e.target.value })} />
              <input className="input" inputMode="numeric" value={m.context} onChange={e => setModel(i, { context: e.target.value.replace(/\D/g, '') })} />
              <input className="input" inputMode="numeric" value={m.maxOutput} onChange={e => setModel(i, { maxOutput: e.target.value.replace(/\D/g, '') })} />
              <button className="btn-icon" aria-label="Remove this model" title="Remove this model" disabled={draft.models.length < 2}
                onClick={() => setDraft(d => ({ ...d, models: d.models.filter((_, j) => j !== i) }))}><Trash2 size={14} /></button>
            </div>
          ))}
          <div className="custom-api-actions">
            <button className="btn btn-secondary btn-sm" onClick={() => setDraft(d => ({ ...d, models: [...d.models, emptyModel()] }))}><Plus size={13} /> Add model</button>
            <button className="btn btn-secondary btn-sm" disabled={!draft.baseUrl.trim() || busy !== ''} onClick={() => void fetchModels()}>
              <RefreshCw size={13} className={busy === 'fetch' ? 'animate-spin' : undefined} /> Fetch models
            </button>
          </div>
        </div>
      </div>
      {(message || (tried && issues.length > 0)) && (
        <div className="settings-row is-stacked">
          {message && <div className={message.bad ? 'custom-api-error' : 'settings-row-desc'}>{message.text}</div>}
          {tried && issues.map(issue => <div key={issue} className="custom-api-error">{issue}</div>)}
        </div>
      )}
      <div className="settings-row is-stacked">
        <div className="custom-api-actions">
          <button className="btn btn-primary btn-sm" disabled={busy !== ''} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          <button className="btn btn-secondary btn-sm" disabled={busy === 'save'} onClick={onDone}>Cancel</button>
        </div>
      </div>
    </div>
  );
};

const ApiRow: React.FC<{ api: CustomApi; onEdit: () => void }> = ({ api, onEdit }) => {
  const [test, setTest] = useState<{ text: string; bad: boolean } | null>(null);
  const [testing, setTesting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const remove = async () => {
    if (!confirming) { setConfirming(true); return; }
    const next = (useSettingsStore.getState().settings.customApis ?? []).filter(a => a.id !== api.id);
    await useSettingsStore.getState().updateSettings({ customApis: next });
    await call('deleteKey', { id: api.id });
    await useChatStore.getState().loadProviders(true).catch(() => undefined);
  };
  const runTest = async () => {
    setTesting(true); setTest(null);
    const answer = await call('test', { id: api.id });
    setTesting(false);
    setTest(answer.ok
      ? { text: `Answered “${String(answer.reply ?? '')}” in ${Number(answer.ms ?? 0) / 1000} s.`, bad: false }
      : { text: answer.error ?? 'No answer.', bad: true });
  };
  return (
    <div className="settings-row">
      <div>
        <div className="settings-row-label">{api.name}</div>
        <div className="settings-row-desc">
          {api.baseUrl} · {api.models.map(m => m.label || m.id).join(', ')}
        </div>
        {test && <div className={test.bad ? 'custom-api-error' : 'settings-row-desc'}>{test.text}</div>}
      </div>
      <div className="custom-api-actions">
        <button className="btn btn-secondary btn-sm" disabled={testing} onClick={() => void runTest()}>{testing ? 'Testing…' : 'Test'}</button>
        <button className="btn btn-secondary btn-sm" onClick={onEdit}>Edit</button>
        <button className="btn btn-secondary btn-sm" onBlur={() => setConfirming(false)} onClick={() => void remove()}>{confirming ? 'Click again to remove' : 'Remove'}</button>
      </div>
    </div>
  );
};

const newDraft = (): Draft => ({ id: '', name: '', baseUrl: '', key: '', isNew: true, models: [emptyModel()] });

export const CustomApisSection: React.FC<{ startWithNew?: boolean }> = ({ startWithNew }) => {
  const apis = useSettingsStore(s => s.settings.customApis);
  const list = useMemo(() => apis ?? [], [apis]);
  const [editing, setEditing] = useState<Draft | null>(() => (startWithNew && !list.length ? newDraft() : null));
  return (
    <>
      <div className="settings-group-label">Custom APIs</div>
      <p className="settings-page-note">
        Connect your own model server, a relay, or any OpenAI-compatible endpoint by its base URL, key and models.
        Each model shows up in the chat under the Custom API agent, which reads, edits and runs commands in the
        chat’s folder with the same permission modes as the other agents: Read only, Ask before acting,
        Auto-accept edits inside the folder, and Full access.
      </p>
      {list.length > 0 && (
        <div className="settings-card">
          {list.map(api => <ApiRow key={api.id} api={api} onEdit={() => setEditing(toDraft(api))} />)}
        </div>
      )}
      {editing
        ? <Editor key={editing.id || 'new'} initial={editing} taken={list.map(a => a.id)} onDone={() => setEditing(null)} />
        : (
          <div className="custom-api-actions" style={{ marginTop: 10 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setEditing(newDraft())}>
              <Plus size={13} /> Add custom API
            </button>
          </div>
        )}
    </>
  );
};
