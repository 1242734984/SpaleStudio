import { useSuppressNativeOverlay } from '../browser/browser-store';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LanguageProvider } from '../../lib/i18n-runtime';
import { KindMark } from '../layout/home-marks';
import { useFileExplorerStore } from '../../stores/file-explorer-store';
import { COMPUTER_LIMITS, HERE_LIMITS, matchesQuery, searchFolders, sortHits, type FolderHit } from '../../lib/folder-search';
import type { FolderSource } from '../../lib/space-on-computer';
import type { PickerFolder, PickerListing, QuickPlace } from '../../../shared/types';


const SEP = /[/\\]/;

const REMEMBER_PREFIX = 'spalestudio.folderPicker.';

function recall(key?: string): string | null {
  try {
    return (
      (key ? window.localStorage.getItem(REMEMBER_PREFIX + key) : null) ||
      window.localStorage.getItem(REMEMBER_PREFIX + 'last')
    );
  } catch {
    return null;
  }
}

function remember(dir: string, key?: string): void {
  try {
    if (key) window.localStorage.setItem(REMEMBER_PREFIX + key, dir);
    window.localStorage.setItem(REMEMBER_PREFIX + 'last', dir);
  } catch { }
}


function baseName(p: string): string {
  const parts = p.split(SEP).filter(Boolean);
  return parts[parts.length - 1] || p;
}

function isWindowsPath(p: string): boolean {
  return /^[A-Za-z]:/.test(p);
}

function samePath(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

function parentOf(dir: string): string | null {
  const trimmed = dir.replace(/[/\\]+$/, '');
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (idx < 0) return null;
  if (isWindowsPath(trimmed)) {
    if (idx <= 2) return trimmed.length <= 3 ? null : trimmed.slice(0, 2) + '\\';
    return trimmed.slice(0, idx);
  }
  if (idx === 0) return trimmed === '' ? null : '/';
  return trimmed.slice(0, idx);
}

function segmentsOf(dir: string): Array<{ label: string; path: string }> {
  const out: Array<{ label: string; path: string }> = [];
  if (isWindowsPath(dir)) {
    const parts = dir.split(SEP).filter(Boolean);
    let acc = parts[0];
    out.push({ label: acc, path: acc + '\\' });
    for (const part of parts.slice(1)) {
      acc = acc + '\\' + part;
      out.push({ label: part, path: acc });
    }
    return out;
  }
  out.push({ label: '/', path: '/' });
  let acc = '';
  for (const part of dir.split('/').filter(Boolean)) {
    acc += '/' + part;
    out.push({ label: part, path: acc });
  }
  return out;
}


type PickMark =
  | 'folder' | 'folder-open' | 'drive' | 'up' | 'chevron'
  | 'search' | 'new-folder' | 'path' | 'refresh' | 'spinner';

const MARK_BODY: Record<PickMark, React.ReactNode> = {
  folder: (
    <path d="M3.4 7 Q3.4 4.8 5.6 4.8 L9.3 4.8 L11.5 7.2 L18.4 7.2 Q20.6 7.2 20.6 9.4 L20.6 16.8 Q20.6 19.2 18.4 19.2 L5.6 19.2 Q3.4 19.2 3.4 16.8 Z" />
  ),
  'folder-open': (
    <>
      <path d="M3.4 17.2 L3.4 7 Q3.4 4.8 5.6 4.8 L9.3 4.8 L11.5 7.2 L17.2 7.2 Q19.4 7.2 19.4 9.4 L19.4 10.4" />
      <path d="M6.3 10.4 L21.3 10.4 L18.8 17.5 Q18.2 19.2 16.5 19.2 L5.6 19.2 Q3.4 19.2 3.4 17.2 Z" />
    </>
  ),
  drive: (
    <>
      <rect x="3" y="6.6" width="18" height="10.8" rx="2.8" />
      <path d="M6.6 12 L12.6 12" />
      <circle cx="17" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  up: (
    <>
      <path d="M12 19.2 L12 6.2" />
      <path d="M6.6 11.6 L12 6.2 L17.4 11.6" />
    </>
  ),
  chevron: <path d="M9.8 5.8 L16 12 L9.8 18.2" />,
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.2" />
      <path d="M15.4 15.4 L20.2 20.2" />
    </>
  ),
  'new-folder': (
    <>
      <path d="M3.4 7 Q3.4 4.8 5.6 4.8 L9.3 4.8 L11.5 7.2 L18.4 7.2 Q20.6 7.2 20.6 9.4 L20.6 16.8 Q20.6 19.2 18.4 19.2 L5.6 19.2 Q3.4 19.2 3.4 16.8 Z" />
      <path d="M12 10.8 L12 16" />
      <path d="M9.4 13.4 L14.6 13.4" />
    </>
  ),
  path: (
    <>
      <rect x="3.2" y="5.8" width="17.6" height="12.4" rx="3" />
      <path d="M7.4 9.8 L7.4 14.2" />
      <path d="M10.8 14.2 L16.8 14.2" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.4 12 A7.4 7.4 0 1 1 16.4 6.1" />
      <path d="M20.4 3.4 L20 8.5 L15 7.6 Z" fill="currentColor" stroke="none" />
    </>
  ),
  spinner: (
    <>
      <circle cx="12" cy="12" r="8" opacity="0.22" />
      <path d="M20 12 A8 8 0 0 0 12 4" />
    </>
  ),
};

const Mark: React.FC<{ kind: PickMark; size?: number; className?: string }> = ({
  kind, size = 14, className,
}) => (
  <svg
    viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
    strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    className={className}
  >
    {MARK_BODY[kind]}
  </svg>
);

const PlaceMark: React.FC<{ kind: QuickPlace['kind'] }> = ({ kind }) => {
  if (kind === 'home') return <KindMark kind="home" size={14} />;
  if (kind === 'drive') return <Mark kind="drive" />;
  return <Mark kind="folder" />;
};


export interface PickFolderOptions {
  title?: string;
  hint?: string;
  confirmLabel?: string;
  startIn?: string | null;
  key?: string;
  /** The folders of another computer instead of the ones here. */
  there?: FolderSource;
}

const MAX_ROWS = 500;

const TYPE_AHEAD_MS = 900;

type SearchScope = 'here' | 'computer';

const SCOPE_LABEL: Record<SearchScope, string> = {
  here: 'This folder',
  computer: 'Whole computer',
};

const STREAM_FLUSH_MS = 80;

interface Row {
  name: string;
  path: string;
  isHidden?: boolean;
  isSystem?: boolean;
  sub?: string;
}

interface DialogProps {
  title?: string;
  hint?: string;
  confirmLabel?: string;
  startIn?: string | null;
  rememberKey?: string;
  there?: FolderSource;
  onDone: (dir: string | null) => void;
}

const FolderPickerDialog: React.FC<DialogProps> = ({
  title = 'Choose a folder',
  hint,
  confirmLabel = 'Select',
  startIn = null,
  rememberKey,
  there,
  onDone,
}) => {
  useSuppressNativeOverlay(true);
  const rootHere = useFileExplorerStore((s) => s.rootPath);
  const rootPath = there ? null : rootHere;
  const listFolders = useCallback((path: string): Promise<PickerListing> => (there ? there.list(path) : window.spalestudio.pickerListFolders(path)), [there]);

  const [dir, setDir] = useState<string | null>(null);
  const [folders, setFolders] = useState<PickerFolder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(-1);
  const [places, setPlaces] = useState<QuickPlace[]>([]);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState('');
  const [scope, setScope] = useState<SearchScope>('here');
  const [deep, setDeep] = useState<FolderHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [cutShort, setCutShort] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const loadToken = useRef(0);
  const searchToken = useRef(0);
  const typeAhead = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const open = useCallback(async (target: string, focusOn?: string) => {
    const token = ++loadToken.current;
    setLoading(true);
    setError(null);
    setNotice(null);
    setNaming(false);
    let listing: PickerListing;
    try {
      listing = await listFolders(target);
    } catch (e: any) {
      listing = { ok: false, error: e?.message ? String(e.message) : String(e) };
    }
    if (token !== loadToken.current) return;

    if (!listing || !listing.ok) {
      setDir(listing?.path || target);
      setFolders([]);
      setError(listing?.error || 'That folder could not be read.');
      setQuery('');
      setCursor(-1);
      setLoading(false);
      return;
    }

    const next = listing.folders ?? [];
    setDir(listing.path || target);
    setFolders(next);
    setQuery('');
    setLoading(false);
    setCursor(focusOn ? next.findIndex((f) => samePath(f.path, focusOn)) : -1);
  }, [listFolders]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const candidates: string[] = [];
      const add = (p: string | null | undefined) => {
        if (p && !candidates.some((c) => samePath(c, p))) candidates.push(p);
      };
      add(startIn);
      if (there) add('~');
      else {
        add(recall(rememberKey));
        add(rootPath);
        try { add(await window.spalestudio.getHomePath()); } catch { }
      }

      let firstError: string | null = null;
      for (const candidate of candidates) {
        if (cancelled) return;
        let listing;
        try {
          listing = await listFolders(candidate);
        } catch {
          listing = null;
        }
        if (cancelled) return;
        if (listing && listing.ok) {
          setDir(listing.path || candidate);
          setFolders(listing.folders ?? []);
          setLoading(false);
          listRef.current?.focus();
          return;
        }
        if (!firstError) firstError = listing?.error ?? null;
      }
      if (cancelled) return;
      setDir(candidates[0] ?? null);
      setError(firstError || 'There is nowhere to start from.');
      setLoading(false);
      listRef.current?.focus();
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    (there ? there.places() : window.spalestudio.getPlaces()).then(setPlaces).catch(() => setPlaces([]));
  }, [there]);

  const listedPlaces = useMemo(
    () => places.filter((p) => !rootPath || !samePath(p.path, rootPath)),
    [places, rootPath],
  );

  useEffect(() => {
    const token = ++searchToken.current;
    const needle = query.trim();
    setDeep([]);
    if (there || !needle || (scope === 'here' && !dir)) {
      setSearching(false);
      setCutShort(false);
      return;
    }
    setSearching(true);
    setCutShort(false);
    const roots = scope === 'here' ? [dir as string] : listedPlaces.map((p) => p.path);
    const buffer: FolderHit[] = [];
    let flush: ReturnType<typeof setTimeout> | null = null;
    const paint = () => {
      flush = null;
      if (token !== searchToken.current || buffer.length === 0) return;
      const batch = buffer.splice(0, buffer.length);
      setDeep((prev) => sortHits([...prev, ...batch]));
    };
    void searchFolders({
      roots,
      query: needle,
      limits: scope === 'here' ? HERE_LIMITS : COMPUTER_LIMITS,
      cancelled: () => token !== searchToken.current,
      onHit: (hit) => {
        if (scope === 'here' && hit.depth === 1) return;
        buffer.push(hit);
        if (flush === null) flush = setTimeout(paint, STREAM_FLUSH_MS);
      },
    }).then((result) => {
      if (token !== searchToken.current) return;
      if (flush !== null) { clearTimeout(flush); flush = null; }
      paint();
      setSearching(false);
      setCutShort(result.stop === 'cap' || result.stop === 'time');
    });
    return () => {
      searchToken.current += 1;
      if (flush !== null) clearTimeout(flush);
    };
  }, [there, query, scope, dir, listedPlaces]);

  const rows = useMemo<Row[]>(() => {
    const needle = query.trim();
    if (!needle) return folders;
    const near: Row[] = scope === 'here'
      ? folders.filter((f) => matchesQuery(f.name, needle))
      : [];
    return [...near, ...deep.map((h) => ({ name: h.name, path: h.path, sub: h.path }))];
  }, [folders, query, scope, deep]);

  const searchingNow = query.trim().length > 0;
  const shown = rows.slice(0, MAX_ROWS);
  const overflow = rows.length - shown.length;

  const chosen = cursor >= 0 && shown[cursor] ? shown[cursor].path : dir;

  useEffect(() => {
    const row = listRef.current?.querySelector('[data-row="' + cursor + '"]');
    row?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const goUp = useCallback(() => {
    if (!dir) return;
    const up = parentOf(dir);
    if (up) void open(up, dir);
  }, [dir, open]);

  const confirm = useCallback(async () => {
    if (!chosen || error) return;
    if (there) {
      const why = there.refuses(chosen);
      if (why) setNotice(why); else onDone(chosen);
      return;
    }
    remember(dir ?? chosen, rememberKey);
    try {
      await window.spalestudio.pickerNotePicked(chosen);
    } catch {
    }
    onDone(chosen);
  }, [chosen, dir, error, rememberKey, there, onDone]);

  const createFolder = useCallback(async () => {
    const name = newName.trim();
    if (!dir || !name) { setNaming(false); setNewName(''); return; }
    setNaming(false);
    setNewName('');
    let result: { success: boolean; path?: string; error?: string };
    try {
      result = there ? await there.create(dir, name) : window.spalestudio.fsCreateFolderAnywhere
        ? await window.spalestudio.fsCreateFolderAnywhere(dir, name)
        : await window.spalestudio.fsCreateFolder(dir, name);
    } catch (e: any) {
      result = { success: false, error: e?.message ? String(e.message) : String(e) };
    }
    if (!result.success) {
      setNotice(result.error || 'That folder could not be made.');
      return;
    }
    await open(dir, result.path);
  }, [dir, newName, there, open]);

  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (naming) { setNaming(false); setNewName(''); return; }
      if (editingPath) { setEditingPath(false); return; }
      if (query) { setQuery(''); setCursor(-1); return; }
      onDone(null);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [naming, editingPath, query, onDone]);

  const jumpTo = useCallback((prefix: string) => {
    const lower = prefix.toLowerCase();
    const at = shown.findIndex((f) => f.name.toLowerCase().startsWith(lower));
    if (at >= 0) setCursor(at);
  }, [shown]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');
    const inControls = !!target?.closest?.('[data-keys="own"]') && !typing;

    e.stopPropagation();

    if (e.key === 'Escape') return;

    if (editingPath || naming) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, shown.length - 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, -1));
      return;
    }
    if (e.key === 'Home' && !typing && !inControls) { e.preventDefault(); setCursor(shown.length ? 0 : -1); return; }
    if (e.key === 'End' && !typing && !inControls) { e.preventDefault(); setCursor(shown.length - 1); return; }
    if (e.key === 'Enter' || e.key === ' ') { if (inControls) return; }
    if (e.key === 'Enter') { e.preventDefault(); void confirm(); return; }
    if (e.key === 'ArrowRight' && !typing && !inControls) {
      e.preventDefault();
      const row = shown[cursor];
      if (row) void open(row.path);
      return;
    }
    if (e.key === 'ArrowLeft' && !typing && !inControls) { e.preventDefault(); goUp(); return; }
    if (e.key === 'Backspace' && !typing && !inControls) { e.preventDefault(); goUp(); return; }
    if (e.key === 'f' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      filterRef.current?.focus();
      filterRef.current?.select();
      return;
    }

    if (!typing && !inControls && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      const prefix =
        now - typeAhead.current.at > TYPE_AHEAD_MS ? e.key : typeAhead.current.text + e.key;
      typeAhead.current = { text: prefix, at: now };
      jumpTo(prefix);
      e.preventDefault();
    }
  };

  const crumbs = dir ? segmentsOf(dir) : [];

  return (
    <div
      className="fdp-overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onDone(null); }}
    >
      <div
        className="fdp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={onKeyDown}
      >
        <header className="fdp-header">
          <div className="fdp-heading">
            <div className="fdp-title">{title}</div>
            {hint && <div className="fdp-hint">{hint}</div>}
          </div>
        </header>

        <div className="fdp-pathbar">
          <button
            className="fdp-icon-btn"
            onClick={goUp}
            disabled={!dir || !parentOf(dir)}
            title="Up one folder (Backspace)"
            aria-label="Up one folder"
          >
            <Mark kind="up" />
          </button>

          {editingPath ? (
            <input
              className="fdp-path-input"
              autoFocus
              spellCheck={false}
              autoComplete="off"
              value={pathDraft}
              aria-label="Folder path"
              placeholder={dir ?? ''}
              onChange={(e) => setPathDraft(e.target.value)}
              onBlur={() => setEditingPath(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const target = pathDraft.trim().replace(/^"|"$/g, '');
                  setEditingPath(false);
                  if (target) void open(target);
                }
              }}
            />
          ) : (
            <div
              className="fdp-crumbs"
              title="Double-click to type or paste a path"
              onDoubleClick={() => { setPathDraft(dir ?? ''); setEditingPath(true); }}
            >
              {crumbs.map((seg, i) => (
                <React.Fragment key={seg.path}>
                  {i > 0 && <Mark kind="chevron" size={11} className="fdp-crumb-sep" />}
                  <button
                    className="fdp-crumb"
                    onClick={() => void open(seg.path)}
                    title={seg.path}
                  >
                    {seg.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
          )}

          <button
            className="fdp-icon-btn"
            onClick={() => { setPathDraft(dir ?? ''); setEditingPath(true); }}
            title="Type or paste a path"
            aria-label="Type or paste a path"
          >
            <Mark kind="path" />
          </button>
          <button
            className="fdp-icon-btn"
            onClick={() => { if (dir) void open(dir, chosen ?? undefined); }}
            disabled={!dir}
            title="Read this folder again"
            aria-label="Read this folder again"
          >
            <Mark kind="refresh" size={13} />
          </button>
        </div>

        <div className="fdp-body">
          <aside className="fdp-sidebar">
            {rootPath && (
              <>
                <div className="fdp-side-label">Project</div>
                <button
                  className={'fdp-place' + (samePath(dir, rootPath) ? ' is-here' : '')}
                  onClick={() => void open(rootPath)}
                  title={rootPath}
                >
                  <Mark kind="folder-open" />
                  <span>{baseName(rootPath)}</span>
                </button>
              </>
            )}

            <div className="fdp-side-label">Places</div>
            {listedPlaces.map((place) => (
              <button
                key={place.id}
                className={'fdp-place' + (samePath(dir, place.path) ? ' is-here' : '')}
                onClick={() => void open(place.path)}
                title={place.path}
              >
                <PlaceMark kind={place.kind} />
                <span>{place.label}</span>
              </button>
            ))}
          </aside>

          <section className="fdp-main">
            <div className="fdp-toolbar" data-keys="own">
              <div className="fdp-filter">
                <Mark kind="search" size={13} className="fdp-filter-mark" />
                <input
                  ref={filterRef}
                  className="fdp-filter-input"
                  value={query}
                  placeholder={scope === 'here' ? 'Search this folder' : 'Search folder names on this computer'}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="Search folder names"
                  onChange={(e) => { setQuery(e.target.value); setCursor(-1); }}
                />
              </div>
              {!there && <div className="fdp-scope" role="radiogroup" aria-label="Where to search">
                {(['here', 'computer'] as SearchScope[]).map((s) => (
                  <button
                    key={s}
                    role="radio"
                    aria-checked={scope === s}
                    className={'fdp-scope-opt' + (scope === s ? ' is-on' : '')}
                    onClick={() => { setScope(s); setCursor(-1); filterRef.current?.focus(); }}
                  >
                    {SCOPE_LABEL[s]}
                  </button>
                ))}
              </div>}
              <button
                className="fdp-quiet-btn"
                onClick={() => { setNotice(null); setNewName(''); setNaming(true); }}
                disabled={!dir || naming}
                title="Make a folder here"
              >
                <Mark kind="new-folder" size={13} />
                <span>New folder</span>
              </button>
            </div>

            {notice && <div className="fdp-notice">{notice}</div>}

            <div
              className="fdp-list"
              ref={listRef}
              tabIndex={0}
              role="listbox"
              aria-label="Folders"
            >
              {naming && (
                <div className="fdp-new-row">
                  <Mark kind="folder" />
                  <input
                    className="fdp-new-input"
                    autoFocus
                    spellCheck={false}
                    autoComplete="off"
                    value={newName}
                    placeholder="Name for the new folder"
                    aria-label="Name for the new folder"
                    onChange={(e) => setNewName(e.target.value)}
                    onBlur={() => { setNaming(false); setNewName(''); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); void createFolder(); }
                    }}
                  />
                </div>
              )}

              {loading && (
                <div className="fdp-state">
                  <Mark kind="spinner" size={16} className="fdp-spinner" />
                  <span>{there ? `Asking ${there.name} for this folder…` : 'Reading this folder…'}</span>
                </div>
              )}

              {!loading && error && <p className="fdp-state is-bad">{error}</p>}

              {!loading && !error && shown.length === 0 && (
                <p className="fdp-state">
                  {searching
                    ? <><Mark kind="spinner" size={16} className="fdp-spinner" /><span>Looking…</span></>
                    : searchingNow
                      ? scope === 'here' ? 'Nothing under this folder is called that.' : 'Nothing on this computer is called that.'
                      : 'There are no folders inside this one.'}
                </p>
              )}

              {!loading && !error && shown.map((folder, i) => {
                const classes = ['fdp-row'];
                if (cursor === i) classes.push('is-chosen');
                if (folder.isHidden || folder.isSystem) classes.push('is-quiet');
                if (folder.sub) classes.push('is-found');
                return (
                  <button
                    key={folder.path}
                    data-row={i}
                    role="option"
                    aria-selected={cursor === i}
                    className={classes.join(' ')}
                    onClick={() => setCursor(i)}
                    onDoubleClick={() => void open(folder.path)}
                    title={folder.path}
                  >
                    <Mark kind={cursor === i ? 'folder-open' : 'folder'} />
                    <span className="fdp-row-text">
                      <span className="fdp-row-name">{folder.name}</span>
                      {folder.sub && <span className="fdp-row-path">{folder.sub}</span>}
                    </span>
                    {folder.isSystem && <span className="fdp-row-tag">system</span>}
                  </button>
                );
              })}

              {!loading && !error && searching && shown.length > 0 && (
                <p className="fdp-more"><Mark kind="spinner" size={13} className="fdp-spinner" /> Still looking…</p>
              )}

              {!loading && !error && !searching && cutShort && (
                <p className="fdp-more">
                  {shown.length} found before the search reached its limit — type more of the name to narrow it.
                </p>
              )}

              {overflow > 0 && (
                <p className="fdp-more">{overflow} more folders here — filter to reach them.</p>
              )}
            </div>
          </section>
        </div>

        <footer className="fdp-footer">
          <div className="fdp-chosen">
            {chosen
              ? <span className="fdp-chosen-path">{chosen}</span>
              : <span className="fdp-chosen-idle">No folder chosen</span>}
          </div>
          <div className="fdp-actions">
            <button className="fdp-btn" onClick={() => onDone(null)}>Cancel</button>
            <button
              className="fdp-btn is-primary"
              disabled={!chosen || !!error}
              onClick={() => void confirm()}
            >
              {confirmLabel}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};

let live: (() => void) | null = null;

export function pickFolder(opts: PickFolderOptions = {}): Promise<string | null> {
  live?.();

  return new Promise<string | null>((resolve) => {
    const host = document.createElement('div');
    host.className = 'folder-picker-host';
    document.body.appendChild(host);
    const root = createRoot(host);

    let settled = false;
    const finish = (dir: string | null) => {
      if (settled) return;
      settled = true;
      if (live === close) live = null;
      setTimeout(() => {
        root.unmount();
        host.remove();
      }, 0);
      resolve(dir);
    };
    const close = () => finish(null);
    live = close;

    root.render(
      <LanguageProvider>
        <FolderPickerDialog
          title={opts.title}
          hint={opts.hint}
          confirmLabel={opts.confirmLabel}
          startIn={opts.startIn}
          rememberKey={opts.key}
          there={opts.there}
          onDone={finish}
        />
      </LanguageProvider>,
    );
  });
}
