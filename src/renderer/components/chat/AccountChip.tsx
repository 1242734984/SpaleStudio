import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, KeyRound, Pencil, Plus, Star, Trash2, UserRound } from 'lucide-react';
import { Popover } from '../common/Popover';
import { accountName, chosenAccount, pickAccount, type AccountCli } from '../../stores/cli-accounts-store';
import { AGENT_CLI_BY_ID } from '../../../shared/agent-clis';
import { useChatHost } from '../../lib/chat-host';
import { AccountLimits } from './UsageLimits';
import './account-chip.css';

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const OWN = 'own';

export interface AccountChipProps {
  cli: string;
  scope?: string;
  where?: 'chat' | 'tile' | 'agent';
  iconOnly?: boolean;
}

export const AccountChip: React.FC<AccountChipProps> = ({ cli, scope, where, iconOnly }) => {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'login' | 'apiKey'>('login');
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const editing = useRef<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { accounts: useCliAccountsStore, computer } = useChatHost();
  const store = useCliAccountsStore();
  const supported = cli === 'claude' || cli === 'codex';
  const id = cli as AccountCli;
  const load = store.load;
  useEffect(() => { if (supported) void load().catch(() => {}); }, [supported, load]);
  const close = useCallback(() => { setOpen(false); setAdding(false); setError(''); setKey(''); editing.current = null; setRenaming(null); }, []);
  if (!supported) return null;

  const mine = store.accounts.filter(account => account.cli === cli);
  const fallback = store.active[id] ?? OWN;
  const chosen = chosenAccount(store, cli, scope);
  const cliName = AGENT_CLI_BY_ID[cli]?.name ?? cli;
  const nameOf = (accountId: string) => accountName(store, cli, accountId);
  const run = (work: Promise<void>) => { setError(''); return work.catch(failure => { setError(errorText(failure)); throw failure; }); };
  const pick = (accountId: string) => {
    void run(pickAccount(store, id, scope, accountId)).then(close).catch(() => {});
  };
  const heading = where === 'chat' ? 'This chat runs on' : where === 'tile' ? 'This tile, from its next start' : where === 'agent' ? 'This agent, from its next start' : 'New agents start on';

  const startRename = (accountId: string) => { editing.current = accountId; setDraft(nameOf(accountId)); setRenaming(accountId); setError(''); };
  const finishRename = (accountId: string, save: boolean) => {
    if (editing.current !== accountId) return;
    editing.current = null;
    setRenaming(null);
    const next = draft.trim();
    if (!save || next === nameOf(accountId) || (!next && accountId !== OWN)) return;
    void run(store.rename(id, accountId, next)).catch(() => {});
  };

  const card = (accountId: string, title: string, detail: string, isKey: boolean, removable: boolean) => renaming === accountId ? (
    <form key={accountId} className="acct-card acct-rename" data-selected={chosen === accountId || undefined}
      onSubmit={event => { event.preventDefault(); finishRename(accountId, true); }}>
      <span className="acct-icon" aria-hidden="true">{isKey ? <KeyRound size={14} /> : <UserRound size={14} />}</span>
      <input autoFocus value={draft} maxLength={40} aria-label={`New name for ${title}`} placeholder={accountId === OWN ? `${cliName} login` : 'Name'}
        onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={() => finishRename(accountId, true)}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishRename(accountId, false); } }} />
      <button type="submit" className="acct-action" aria-label="Save name" title="Save" disabled={!draft.trim() && accountId !== OWN}
        onMouseDown={event => event.preventDefault()}><Check size={12} aria-hidden="true" /></button>
    </form>
  ) : (
    <div key={accountId} className="acct-card" data-selected={chosen === accountId || undefined}>
      <button type="button" role="option" aria-selected={chosen === accountId} className="acct-pick" onClick={() => pick(accountId)}>
        <span className="acct-icon" aria-hidden="true">{isKey ? <KeyRound size={14} /> : <UserRound size={14} />}</span>
        <span className="acct-text">
          <span className="acct-title"><span className="acct-name">{title}</span>{fallback === accountId && <em>Default</em>}</span>
          <AccountLimits cli={cli} account={accountId} detail={detail} />
        </span>
        {chosen === accountId && <Check size={13} strokeWidth={3} aria-hidden="true" />}
      </button>
      {!computer && <button type="button" className="acct-action" aria-label={`Rename ${title}`} title="Rename"
        onClick={() => startRename(accountId)}><Pencil size={12} aria-hidden="true" /></button>}
      {fallback !== accountId && <button type="button" className="acct-action" aria-label={`Make ${title} the default`} title="Make default"
        onClick={() => { void run(store.activate(id, accountId === OWN ? null : accountId)).catch(() => {}); }}><Star size={12} aria-hidden="true" /></button>}
      {removable && !computer && <button type="button" className="acct-action acct-remove" aria-label={`Remove ${title}`} title="Remove"
        onClick={() => { void run(store.remove(accountId)).catch(() => {}); }}><Trash2 size={12} aria-hidden="true" /></button>}
    </div>
  );
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    void run(store.add({ cli: id, name, kind, key: kind === 'apiKey' ? key : undefined })).then(() => {
      setName(''); setKey(''); setAdding(false);
    }).catch(() => {});
  };

  const isKey = mine.find(account => account.id === chosen)?.kind === 'apiKey';
  return <>
    <button ref={button} type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={`${cliName} account`}
      title={`${cliName} account: ${nameOf(chosen)}`} className={`asg-chip acct-chip${iconOnly ? ' acct-chip--icon' : ''}${open ? ' asg-chip--open' : ''}`}
      data-chosen={chosen !== OWN || undefined} onClick={() => setOpen(value => !value)}>
      <span className="asg-chip-icon" aria-hidden="true">{isKey ? <KeyRound size={13} /> : <UserRound size={13} />}</span>
      {!iconOnly && <span className="asg-chip-label">{nameOf(chosen)}</span>}
      {!iconOnly && <ChevronDown size={10} className="asg-chip-chevron" aria-hidden="true" />}
    </button>
    {open && <Popover anchorRef={button} align="right" gap={6} className="asg-menu acct-menu" role="listbox" aria-label={`${cliName} accounts`} onClose={close}>
      <div className="acct-head">{heading}</div>
      <div className="acct-cards">
        {card(OWN, nameOf(OWN), computer ? `Signed in on ${computer}` : 'Signed in on this computer', false, false)}
        {mine.map(account => card(account.id, account.name, account.kind === 'apiKey' ? 'API key' : `${cliName} login`, account.kind === 'apiKey', true))}
      </div>
      {adding
        ? <form className="acct-form" onSubmit={submit}>
          <input autoFocus value={name} maxLength={40} placeholder="Name" aria-label="Account name" onChange={event => setName(event.target.value)} />
          <div className="acct-kinds" role="radiogroup" aria-label="Account type">
            <button type="button" role="radio" aria-checked={kind === 'login'} onClick={() => setKind('login')}>Login</button>
            <button type="button" role="radio" aria-checked={kind === 'apiKey'} onClick={() => setKind('apiKey')}>API key</button>
          </div>
          {kind === 'apiKey'
            ? <input type="password" value={key} placeholder="API key" aria-label="API key" autoComplete="off" onChange={event => setKey(event.target.value)} />
            : <p>{cliName} asks you to sign in the first time it starts on this account. SpaleStudio never sees that login.</p>}
          <div className="acct-form-actions">
            <button type="button" className="acct-cancel" onClick={() => { setAdding(false); setError(''); }}>Cancel</button>
            <button type="submit" className="acct-save" disabled={!name.trim() || (kind === 'apiKey' && !key.trim())}>Add account</button>
          </div>
        </form>
        : computer ? <p className="acct-kind">Accounts are added in SpaleStudio on {computer}.</p>
        : <button type="button" className="acct-add" onClick={() => setAdding(true)}><Plus size={13} aria-hidden="true" /> Add account</button>}
      {error && <p className="acct-error" role="alert">{error}</p>}
    </Popover>}
  </>;
};
