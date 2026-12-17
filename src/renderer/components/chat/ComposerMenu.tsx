import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Folder, TerminalSquare } from 'lucide-react';
import { matchCommands, type ComposerRow, type ComposerTrigger } from './chat-assist';

// Adapted from T3 Code (apps/web/src/components/chat/ComposerCommandMenu.tsx),
// Copyright (c) 2026 T3 Tools Inc., MIT licence. See THIRD-PARTY-NOTICES.md.


export interface MenuFile { name: string; path: string; isDirectory: boolean }

const MAX_FILES = 8;
const SEARCH_DELAY_MS = 140;

function rankFiles(files: MenuFile[], query: string): MenuFile[] {
  const wanted = query.toLowerCase();
  const score = (file: MenuFile) => (file.name.toLowerCase().startsWith(wanted) ? 0 : 2) + (file.isDirectory ? 1 : 0);
  return [...files].sort((a, b) => score(a) - score(b) || a.path.length - b.path.length).slice(0, MAX_FILES);
}

export interface ComposerMenuProps {
  trigger: ComposerTrigger | null;
  commands: ComposerRow[];
  root: string;
  /** Where the files are looked for, when not on this computer. */
  find?: (root: string, query: string) => Promise<MenuFile[]>;
  onCommand: (row: ComposerRow) => void;
  onFile: (file: MenuFile) => void;
  keys: React.MutableRefObject<((event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean) | null>;
  onDismiss: () => void;
  className?: string;
}

/** A command of the agent's CLI that is already typed in full: Enter sends it instead of completing it again. */
const typedInFull = (row: ComposerRow | undefined, query: string): boolean => {
  if (!row?.insert) return false;
  const wanted = query.toLowerCase();
  return (row.name ?? row.id).toLowerCase() === wanted || !!row.aliases?.some(alias => alias.toLowerCase() === wanted);
};

export const ComposerMenu: React.FC<ComposerMenuProps> = ({ trigger, commands, root, find, onCommand, onFile, keys, onDismiss, className }) => {
  const [files, setFiles] = useState<MenuFile[]>([]);
  const [searching, setSearching] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const query = trigger?.query ?? '';
  const pathQuery = trigger?.kind === 'path' ? query : null;

  useEffect(() => {
    setFiles([]);
    if (pathQuery === null || !pathQuery.trim() || !root || !(find || window.spalestudio?.fsSearch)) { setSearching(false); return; }
    let live = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void (find ?? window.spalestudio.fsSearch)(root, pathQuery).then(found => {
        if (live) setFiles(rankFiles(found ?? [], pathQuery));
      }).catch(() => { if (live) setFiles([]); }).finally(() => { if (live) setSearching(false); });
    }, SEARCH_DELAY_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [pathQuery, root, find]);

  const rows = useMemo(() => (trigger?.kind === 'slash' ? matchCommands(commands, query) : []), [trigger?.kind, commands, query]);
  const count = trigger?.kind === 'slash' ? rows.length : files.length;
  useEffect(() => { setHighlight(0); }, [trigger?.kind, query]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [highlight]);

  const choose = (index: number) => {
    if (trigger?.kind === 'slash' && rows[index]) onCommand(rows[index]);
    if (trigger?.kind === 'path' && files[index]) onFile(files[index]);
  };
  keys.current = !trigger || (!count && trigger.kind === 'slash') ? null : event => {
    if (event.nativeEvent.isComposing) return false;
    if (event.key === 'Escape') { onDismiss(); return true; }
    if (!count) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlight(index => (index + step + count) % count);
      return true;
    }
    if (event.key === 'Enter' && !event.shiftKey && trigger.kind === 'slash' && typedInFull(rows[highlight], query)) return false;
    if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') { choose(highlight); return true; }
    return false;
  };

  if (!trigger || (trigger.kind === 'slash' && !rows.length)) return null;
  const note = trigger.kind === 'path' && !files.length
    ? (!root ? 'Choose a working folder first' : !query.trim() ? 'Type to find a file in this folder' : searching ? 'Searching…' : 'No matching files')
    : '';
  return <div className={`chat-command-anchor${className ? ` ${className}` : ''}`}>
    <div ref={list} className="chat-command-menu" role="listbox" aria-label={trigger.kind === 'slash' ? 'Commands' : 'Files'}>
      {note && <p className="chat-command-note">{note}</p>}
      {trigger.kind === 'slash' && rows.map((row, index) => (
        <button key={row.id} type="button" role="option" aria-selected={index === highlight} tabIndex={-1} onPointerDown={event => event.preventDefault()} onClick={() => choose(index)}>
          <TerminalSquare size={13} aria-hidden="true" /><strong>{row.title}</strong>{row.hint && <em>{row.hint}</em>}<span>{row.detail}</span>
          {row.only && <i>{row.only}</i>}
          {row.shows && <i title={row.shows === 'terminal' ? 'Its answer shows in the terminal' : 'Sent alone, it opens a picker in the terminal'}>{row.shows === 'terminal' ? 'in terminal' : 'picker'}</i>}
        </button>
      ))}
      {trigger.kind === 'path' && files.map((file, index) => (
        <button key={file.path} type="button" role="option" aria-selected={index === highlight} tabIndex={-1} title={file.path} onPointerDown={event => event.preventDefault()} onClick={() => choose(index)}>
          {file.isDirectory ? <Folder size={13} aria-hidden="true" /> : <FileText size={13} aria-hidden="true" />}<strong>{file.name}</strong><span>{file.path.startsWith(root) ? file.path.slice(root.length).replace(/^[\\/]+/, '') : file.path}</span>
        </button>
      ))}
    </div>
  </div>;
};
