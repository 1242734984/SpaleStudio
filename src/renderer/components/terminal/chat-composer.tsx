import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowUp, Check, ChevronDown, Loader2, Lock, Square } from 'lucide-react';
import { Popover } from '../common/Popover';


export interface ChipRow { id: string; title: string; detail?: string; badge?: string; disabled?: boolean; ruleBefore?: boolean;
  act?: { label: string; run: () => void; closes?: boolean }; beside?: React.ReactNode; below?: React.ReactNode; }

export interface ChipSelectProps {
  label: string;
  value: string;
  rows: ChipRow[];
  onSelect: (id: string) => void;
  disabled?: boolean;
  locked?: boolean;
  icon?: React.ReactNode;
  triggerLabel?: string;
  panelTitle?: string;
  panelDetail?: string;
  help?: string;
  foot?: { label: string; icon?: React.ReactNode; run: () => void };
}

const FILTER_FROM_ROWS = 8;

export const ChipSelect: React.FC<ChipSelectProps> = ({ label, value, rows, onSelect, disabled, locked, icon, triggerLabel, panelTitle, panelDetail, help, foot }) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [marked, setMarked] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const filterBox = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const close = useCallback(() => { setOpen(false); setFilter(''); setMarked(''); }, []);
  // The keys go to the list from wherever it was opened: the filter box when there is one, else the chip itself.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => (filterBox.current ?? button.current)?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const current = rows.find(row => row.id === value);
  const text = triggerLabel ?? current?.title ?? value;
  const wanted = filter.trim().toLowerCase();
  const shown = wanted ? rows.filter(row => `${row.title} ${row.detail ?? ''}`.toLowerCase().includes(wanted)) : rows;
  const usable = shown.filter(row => !row.disabled);
  // One row is always marked: the one the arrows or the pointer last went to, else the chosen one, and the first match while filtering.
  const active = (usable.find(row => row.id === marked) ?? (wanted ? undefined : usable.find(row => row.id === value)) ?? usable[0])?.id ?? null;
  // Kept beside the state so key presses that arrive faster than a render (a held arrow) each start from the last one.
  const activeNow = useRef(active);
  activeNow.current = active;
  const optionId = (id: string) => `${listId}-${shown.findIndex(row => row.id === id)}`;
  useEffect(() => {
    if (open && active !== null) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);
  const pick = (id: string) => {
    const act = rows.find(row => row.id === id)?.act;
    if (!act) { onSelect(id); close(); return; }
    if (act.closes) close();
    act.run();
  };
  const onKey = (event: React.KeyboardEvent<HTMLElement>) => {
    const typing = event.currentTarget instanceof HTMLInputElement;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); }
      return;
    }
    const at = usable.findIndex(row => row.id === activeNow.current);
    const go = (to: number) => {
      event.preventDefault(); event.stopPropagation();
      if (!usable.length) return;
      const next = usable[(to + usable.length) % usable.length].id;
      activeNow.current = next;
      setMarked(next);
    };
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at < 0 ? usable.length - 1 : at - 1);
    else if (event.key === 'PageDown') go(Math.min(usable.length - 1, Math.max(0, at) + 8));
    else if (event.key === 'PageUp') go(Math.max(0, at - 8));
    else if (event.key === 'Home' && !typing) go(0);
    else if (event.key === 'End' && !typing) go(usable.length - 1);
    else if (event.key === 'Enter' || (event.key === ' ' && !typing)) {
      event.preventDefault(); event.stopPropagation();
      if (activeNow.current !== null) pick(activeNow.current);
    } else if (event.key === 'Tab') close();
  };
  return <>
    <button ref={button} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-label={label} title={help ?? label}
      aria-controls={open ? listId : undefined} aria-activedescendant={open && active !== null ? optionId(active) : undefined}
      className={`asg-chip${open ? ' asg-chip--open' : ''}`} disabled={disabled || locked} onKeyDown={onKey} onClick={() => { if (open) close(); else setOpen(true); }}>
      {icon && <span className="asg-chip-icon" aria-hidden="true">{icon}</span>}
      <span className="asg-chip-label">{text}</span>
      {locked ? <Lock size={9} className="asg-chip-lock" aria-hidden="true" /> : <ChevronDown size={10} className="asg-chip-chevron" aria-hidden="true" />}
    </button>
    {open && <Popover anchorRef={button} gap={6} className="asg-menu" role="listbox" arrowItems={false} aria-label={panelTitle ?? label} onClose={close}>
      {panelTitle && <div className="asg-menu-head"><span className="asg-menu-title">{panelTitle}</span>{panelDetail && <span className="asg-menu-detail">{panelDetail}</span>}</div>}
      {rows.length >= FILTER_FROM_ROWS && <input ref={filterBox} className="asg-menu-filter" value={filter} placeholder="Filter" aria-label={`Filter ${label}`} spellCheck={false}
        aria-controls={listId} aria-activedescendant={active !== null ? optionId(active) : undefined}
        onChange={event => { setFilter(event.target.value); setMarked(''); }} onKeyDown={onKey} />}
      <div ref={list} id={listId} className="asg-menu-rows">
        {wanted && !shown.length && <p className="asg-menu-empty">No matches</p>}
        {shown.map(row => <React.Fragment key={row.id}>
          {row.ruleBefore && !wanted && <span className="asg-menu-rule" aria-hidden="true" />}
          <div className="asg-menu-item"><button type="button" role="option" id={optionId(row.id)} tabIndex={-1} aria-selected={row.id === value} aria-disabled={row.disabled || undefined} className="asg-menu-row" disabled={row.disabled}
            data-active={row.id === active || undefined} onMouseMove={() => { if (!row.disabled && row.id !== active) setMarked(row.id); }}
            onMouseDown={event => event.preventDefault()} onClick={() => pick(row.id)}>
            <span className="asg-menu-row-text"><span className="asg-menu-row-title">{row.title}</span>{row.detail && <span className="asg-menu-row-detail">{row.detail}</span>}</span>
            {row.badge && <span className="asg-menu-row-badge">{row.badge}</span>}
            {row.act ? <span className="asg-menu-row-action">{row.act.label}</span>
              : <span className="asg-menu-row-check">{row.id === value && <Check size={13} strokeWidth={3} aria-hidden="true" />}</span>}
          </button>{row.beside}</div>
          {row.below}
        </React.Fragment>)}
      </div>
      {foot && <button type="button" className="asg-menu-foot" onMouseDown={event => event.preventDefault()} onClick={() => { close(); foot.run(); }}>{foot.icon}{foot.label}</button>}
    </Popover>}
  </>;
};

export interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop?: () => void;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  sendDisabled?: boolean;
  stopDisabled?: boolean;
  sending?: boolean;
  attachments?: React.ReactNode;
  onPaste?: React.ClipboardEventHandler<HTMLTextAreaElement>;
  controls?: React.ReactNode;
  status?: React.ReactNode;
  ariaLabel?: string;
  autoFocus?: boolean;
  className?: string;
  inputRef?: React.MutableRefObject<HTMLTextAreaElement | null>;
  onInputKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
  onCaret?: (position: number) => void;
}

export const ChatComposer: React.FC<ChatComposerProps> = ({ value, onChange, onSend, onStop, placeholder = 'Ask anything…', disabled, readOnly, sendDisabled, stopDisabled, sending, attachments, onPaste, controls, status, ariaLabel = 'Message', autoFocus, className, inputRef, onInputKeyDown, onCaret }) => {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (inputRef) inputRef.current = area.current; });
  useEffect(() => {
    const node = area.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = Math.min(node.scrollHeight, 192) + 'px';
  }, [value]);
  useEffect(() => { if (autoFocus) area.current?.focus(); }, [autoFocus]);
  return <form className={`asg-composer${className ? ' ' + className : ''}`} onSubmit={event => { event.preventDefault(); if (!sendDisabled) onSend(); }}>
    {attachments}
    <label className="asg-sr-only" htmlFor="asg-composer-input">{ariaLabel}</label>
    <textarea ref={area} id="asg-composer-input" aria-label={ariaLabel} placeholder={placeholder} value={value} rows={1} disabled={disabled} readOnly={readOnly}
      onPaste={onPaste}
      onChange={event => { onChange(event.target.value); onCaret?.(event.target.selectionStart); }}
      onSelect={event => onCaret?.(event.currentTarget.selectionStart)}
      onKeyDown={event => {
        if (onInputKeyDown?.(event)) { event.preventDefault(); return; }
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!sendDisabled) onSend(); }
      }} />
    <div className="asg-composer-footer">
      <div className="asg-composer-controls">{controls}</div>
      <span className="asg-composer-spacer" />
      {status && <span className="asg-draft-status">{status}</span>}
      {onStop && <button type="button" className="asg-stop" aria-label="Stop the agent" title="Stop the agent (Ctrl+C)" disabled={stopDisabled} onClick={onStop}><Square size={10} fill="currentColor" aria-hidden="true" /></button>}
      <button type="submit" className="asg-send" aria-label="Send message" title="Send (Enter) — Shift+Enter for a new line" disabled={sendDisabled}>{sending ? <Loader2 size={16} className="asg-spin" aria-hidden="true" /> : <ArrowUp size={16} aria-hidden="true" />}</button>
    </div>
  </form>;
};
