import React, { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { BookOpen, RotateCcw, X } from 'lucide-react';
import { openUrl } from '../../lib/browser/open-url';
import { useChatHost } from '../../lib/chat-host';


export interface ChatSource {
  href: string;
  label: string;
  host: string;
}

const MAX_SOURCES = 40;
const INLINE_CHIPS = 3;

const hostOf = (href: string): string => {
  try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return ''; }
};

export function sourcesFrom(html: string): ChatSource[] {
  if (!html.includes('<a ')) return [];
  let doc: Document;
  try { doc = new DOMParser().parseFromString(html, 'text/html'); } catch { return []; }
  const out: ChatSource[] = [];
  const seen = new Set<string>();
  for (const anchor of Array.from(doc.querySelectorAll('a[href]'))) {
    const href = anchor.getAttribute('href') ?? '';
    if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;
    const host = hostOf(href);
    if (!host) continue;
    seen.add(href);
    const text = (anchor.textContent ?? '').trim();
    const title = (anchor.getAttribute('title') ?? '').trim();
    const label = title || (text && !/^https?:\/\//i.test(text) ? text : host);
    out.push({ href, label, host });
    if (out.length >= MAX_SOURCES) break;
  }
  return out;
}

function hue(host: string): number {
  let h = 0;
  for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) % 360;
  return h;
}

const Mark: React.FC<{ host: string }> = ({ host }) => (
  <span className="chat-source-mark" style={{ '--source-hue': hue(host) } as React.CSSProperties} aria-hidden="true">
    {(host[0] ?? '?').toUpperCase()}
  </span>
);

interface SourcesPanel {
  sources: ChatSource[];
  open: boolean;
  show: (sources: ChatSource[]) => void;
  close: () => void;
}
export const useSourcesPanel = create<SourcesPanel>((set) => ({
  sources: [],
  open: false,
  show: (sources) => set({ sources, open: sources.length > 0 }),
  close: () => set({ open: false }),
}));

export const SourceChips: React.FC<{ sources: ChatSource[] }> = ({ sources }) => {
  if (sources.length === 0) return null;
  const shown = sources.slice(0, INLINE_CHIPS);
  return (
    <>
      {shown.map(source => (
        <button
          key={source.href}
          type="button"
          className="chat-source-chip"
          onClick={() => openUrl(source.href)}
          title={`${source.label}\n${source.href}`}
        >
          <Mark host={source.host} />
          <span>{source.label}</span>
        </button>
      ))}
      <button
        type="button"
        className="chat-row-action"
        onClick={() => useSourcesPanel.getState().show(sources)}
        aria-label={`View sources (${sources.length})`}
      >
        <BookOpen size={12} aria-hidden="true" />
        <span>View sources · {sources.length}</span>
      </button>
    </>
  );
};

export const RetryAnswer: React.FC<{ threadId: string; text: string }> = ({ threadId, text }) => {
  const { store: useChatStore } = useChatHost();
  const thread = useChatStore(state => state.threads[threadId]);
  const providers = useChatStore(state => state.providers);
  const busy = useChatStore(state => !!state.busy[threadId]);
  const used = useMemo(() => {
    if (!thread) return '';
    const provider = providers.find(p => p.provider === thread.provider);
    const label = provider?.label ?? thread.provider;
    if (!thread.model) return `${label}'s own default model`;
    return provider?.models.find(m => m.id === thread.model)?.label ?? thread.model;
  }, [thread, providers]);
  if (!thread || !text.trim()) return null;
  const idle = thread.status === 'idle' || thread.status === 'error';
  return (
    <button
      type="button"
      className="chat-row-action"
      disabled={!idle || busy}
      onClick={() => { void useChatStore.getState().send(threadId, text); }}
      title={used ? `Try again — used ${used}` : 'Try again'}
      aria-label={used ? `Try again, used ${used}` : 'Try again'}
    >
      <RotateCcw size={12} aria-hidden="true" />
      <span>Try again</span>
    </button>
  );
};

export const ChatSourcesPanel: React.FC<{ threadId?: string }> = ({ threadId }) => {
  const { sources, open, close } = useSourcesPanel();
  useEffect(() => { close(); }, [threadId, close]);
  if (!open || sources.length === 0) return null;
  return (
    <aside className="chat-sources-panel" aria-label="Sources">
      <header>
        <span className="chat-sources-panel__title">Sources · {sources.length}</span>
        <button type="button" onClick={close} aria-label="Close sources"><X size={14} aria-hidden="true" /></button>
      </header>
      <div className="chat-sources-panel__list">
        {sources.map(source => (
          <button key={source.href} type="button" onClick={() => openUrl(source.href)} title={source.href}>
            <span className="chat-source-site"><Mark host={source.host} />{source.host}</span>
            <span className="chat-source-title">{source.label}</span>
          </button>
        ))}
      </div>
    </aside>
  );
};
