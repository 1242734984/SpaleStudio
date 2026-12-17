import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { UsageLimits, UsageWindow } from '../../../shared/types';
import { Popover } from '../common/Popover';
import { AGENT_CLI_BY_ID } from '../../../shared/agent-clis';
import { accountName, chosenAccount } from '../../stores/cli-accounts-store';
import { useChatHost } from '../../lib/chat-host';
import { useUsageLimits } from '../../stores/usage-limits-store';
import { elapsedShare, formatDuration, headline, isExhausted, paceOf, resetsIn, toneOf, type LimitPace } from '../../lib/usage-limits';
import { OpenMark, openMarkKind } from '../layout/open-marks';
import './usage-limits.css';

const PACE: Record<LimitPace, string> = { ahead: 'Ahead of pace', on: 'On pace', under: 'Under pace' };
const percent = (window: UsageWindow) => `${Math.round(window.usedPercent)}%`;

const WHY: Partial<Record<UsageLimits['status'], string>> = {
  apiKey: 'API key: billed per token, no plan limit.',
  signedOut: 'Not signed in yet.',
  none: 'This account reports no plan limits.',
};
const SHORT: Record<Exclude<UsageLimits['status'], 'ok'>, string> = { apiKey: 'API', signedOut: 'Sign in', none: 'No limit', failed: 'Unread' };

const Meter: React.FC<{ window: UsageWindow; now: number }> = ({ window, now }) => {
  const elapsed = elapsedShare(window, now);
  return <span className="limit-meter" data-tone={toneOf(window, now)}>
    <span className="limit-meter-fill" style={{ width: `${window.usedPercent}%` }} />
    {elapsed !== null && <span className="limit-meter-pace" style={{ left: `${elapsed * 100}%` }} />}
  </span>;
};

const LimitRow: React.FC<{ window: UsageWindow; now: number }> = ({ window, now }) => {
  const out = isExhausted(window, now);
  const pace = out ? null : paceOf(window, now);
  const reset = resetsIn(window, now);
  return <div className="limit-row">
    <div className="limit-row-top"><span>{window.label}</span><b data-tone={toneOf(window, now)}>{out ? 'Limit reached' : `${percent(window)} used`}</b></div>
    <Meter window={window} now={now} />
    {(reset || pace) && <div className="limit-row-foot"><span>{reset}</span>{pace && <span data-pace={pace}>{PACE[pace]}</span>}</div>}
  </div>;
};

export const AccountLimits: React.FC<{ cli: string; account: string; detail: string }> = ({ cli, account, detail }) => {
  const { limits } = useUsageLimits(cli, account, false, true, false, useChatHost().limits);
  const now = Date.now();
  if (limits?.status === 'signedOut') return <span className="acct-kind">Not signed in yet</span>;
  if (limits?.status !== 'ok' || !limits.windows.length) return <span className="acct-kind" title={limits?.message}>{detail}</span>;
  return <span className="limit-line">
    {limits.plan && <span className="limit-plan">{limits.plan}</span>}
    {headline(limits.windows, false).map(window => <span key={window.id} className="limit-pair" title={resetsIn(window, now) ?? undefined}>
      <span>{window.label}</span><Meter window={window} now={now} /><b data-tone={toneOf(window, now)}>{percent(window)}</b>
    </span>)}
  </span>;
};

export interface UsageLimitsChipProps {
  cli: string;
  scope?: string;
  busy?: boolean;
  compact?: boolean;
  account?: string;
  mark?: boolean;
  usedBy?: string[];
  live?: boolean;
}

export const UsageLimitsChip: React.FC<UsageLimitsChipProps> = ({ cli, scope, busy = false, compact = false, account: named, mark = false, usedBy, live = false }) => {
  const supported = cli === 'claude' || cli === 'codex';
  const host = useChatHost();
  const accounts = host.accounts();
  const load = accounts.load;
  useEffect(() => { if (supported) void load().catch(() => {}); }, [supported, load]);
  const account = named ?? chosenAccount(accounts, cli, scope);
  const { limits, checking, refresh } = useUsageLimits(cli, account, busy, supported && accounts.loaded, live, host.limits);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  if (!supported) return null;
  if (!mark && (!limits || limits.status === 'none')) return null;

  const now = Date.now();
  const cliName = AGENT_CLI_BY_ID[cli]?.name ?? cli;
  const shown = limits ? headline(limits.windows, compact) : [];
  const ok = limits?.status === 'ok' && shown.length > 0;
  const shownName = accountName(accounts, cli, account);
  const word = !limits ? 'Checking' : limits.status === 'apiKey' ? 'API key' : limits.status === 'signedOut' ? 'Not signed in' : limits.status === 'none' ? 'No plan limit' : 'Usage unavailable';
  const trigger = ok
    ? shown.map(window => <span key={window.id} className="limit-pair">
      {!mark && <span>{window.label}</span>}<Meter window={window} now={now} /><b data-tone={toneOf(window, now)}>{percent(window)}</b>
    </span>)
    : <span>{!mark ? word : !limits ? '…' : limits.status === 'ok' ? SHORT.none : SHORT[limits.status]}</span>;
  const said = ok ? shown.map(window => `${window.label} ${percent(window)} used`).join(', ') : word;
  const title = mark ? `${cliName}${limits?.plan ? ` ${limits.plan}` : ''} · ${shownName}: ${said}` : `${cliName} usage limits`;

  return <>
    <button ref={anchor} type="button" className={`limit-chip${mark ? ' limit-chip--mark' : ''}`} aria-haspopup="dialog" aria-expanded={open}
      aria-label={mark ? `${cliName} usage limits: ${said}` : `${cliName} usage limits`} title={title} onClick={() => setOpen(value => !value)}>
      {mark && <OpenMark kind={openMarkKind(cli)} size={13} />}
      {trigger}
    </button>
    {open && <Popover anchorRef={anchor} align="left" gap={8} className="asg-menu limit-menu" role="dialog" aria-label={`${cliName} usage limits`} onClose={close}>
      <div className="limit-head">
        <div className="limit-head-text"><strong>{cliName}{limits?.plan ? ` · ${limits.plan}` : ''}</strong><span>{shownName}</span></div>
        <button type="button" className="held-action" aria-label="Check usage again" title="Check again" disabled={checking} onClick={() => { void refresh(); }}>
          <RefreshCw size={12} className={checking ? 'limit-spin' : undefined} aria-hidden="true" />
        </button>
      </div>
      {usedBy && usedBy.length > 0 && <p className="limit-used"><span>Used by</span>{usedBy.join(', ')}</p>}
      {!limits
        ? <p className="limit-note">Asking {cliName} what this account has used…</p>
        : limits.status === 'ok' && limits.windows.length > 0
          ? <div className="limit-rows">{limits.windows.map(window => <LimitRow key={window.id} window={window} now={now} />)}</div>
          : <p className="limit-note">{limits.status === 'failed' ? limits.message || 'Usage could not be read.' : WHY[limits.status]}</p>}
      {limits && <p className="limit-note">{limits.windows.some(window => elapsedShare(window, now) !== null) ? 'The line marks even spending for the window. ' : ''}{now - limits.checkedAt < 60_000 ? 'Checked just now.' : `Checked ${formatDuration(now - limits.checkedAt)} ago.`}</p>}
    </Popover>}
  </>;
};
