import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Clock3, ShieldCheck } from 'lucide-react';
import './allow-button.css';

/** How far a yes goes: this one time, as long as the agent's session lasts, or from now on. */
export type AllowScope = 'once' | 'session' | 'always';

const CHOICES: Array<{ scope: AllowScope; Icon: typeof Check; label: string; what: string }> = [
  { scope: 'once', Icon: Check, label: 'Allow once', what: 'Only this time. The next one asks again.' },
  { scope: 'session', Icon: Clock3, label: 'Allow for this session', what: 'Until this agent closes or SpaleStudio restarts.' },
  { scope: 'always', Icon: ShieldCheck, label: 'Always allow', what: 'Every agent, until you change it in Settings.' },
];

/**
 * The button that says yes. Pressed, it allows this one time; the arrow beside it opens a list of how far a yes may
 * go. `what` heads that list, so it is plain which action a wider yes is for. Without `scopes` it is the button alone.
 */
export const AllowButton: React.FC<{
  onAllow: (scope: AllowScope) => void;
  what?: string;
  scopes?: readonly AllowScope[];
  busy?: boolean;
}> = ({ onAllow, what, scopes, busy }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);
  const id = useId();
  const choices = scopes ? CHOICES.filter((choice) => scopes.includes(choice.scope)) : [];

  useEffect(() => { if (busy) setOpen(false); }, [busy]);
  useEffect(() => {
    if (!open) return undefined;
    list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const elsewhere = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', elsewhere, true);
    return () => document.removeEventListener('pointerdown', elsewhere, true);
  }, [open]);

  const onKey = (event: React.KeyboardEvent) => {
    if (!open) {
      if (event.target === arrow.current && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setOpen(true); }
      return;
    }
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault(); event.stopPropagation();
      setOpen(false); arrow.current?.focus();
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + step + items.length) % items.length]?.focus();
  };

  return (
    <span className={`allow-btn${choices.length ? ' is-split' : ''}`} ref={root} onKeyDown={onKey}>
      <button type="button" className="allow-btn-yes swperm-approve" disabled={busy} onClick={() => onAllow('once')}>
        {busy ? 'Saving...' : <><Check size={16} aria-hidden="true" />Allow</>}
      </button>
      {choices.length > 0 && (
        <button type="button" ref={arrow} className="allow-btn-more" disabled={busy} aria-label="More ways to allow" title="More ways to allow"
          aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((was) => !was)}>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      )}
      {open && (
        <div className="allow-list" role="menu" id={id} ref={list} aria-label="How far this goes">
          {what && <div className="allow-list-what" aria-hidden="true">{what}</div>}
          {choices.map(({ scope, Icon, label, what: means }) => (
            <button key={scope} type="button" role="menuitem" tabIndex={-1} className="allow-choice" data-scope={scope}
              onClick={() => { setOpen(false); onAllow(scope); }}>
              <span className="allow-choice-mark" aria-hidden="true"><Icon size={16} /></span>
              <span className="allow-choice-txt"><b>{label}</b><span>{means}</span></span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
};
