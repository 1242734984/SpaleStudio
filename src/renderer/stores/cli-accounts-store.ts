import { create } from 'zustand';
import type { CliAccount, CliAccountsAnswer } from '../../shared/types';
import { AGENT_CLI_BY_ID } from '../../shared/agent-clis';
import { useChatStore } from './chat-store';

export type AccountCli = 'claude' | 'codex';

interface CliAccountsState {
  loaded: boolean;
  accounts: CliAccount[];
  active: Partial<Record<AccountCli, string>>;
  scopes: Record<string, string>;
  ownNames: Partial<Record<AccountCli, string>>;
  load: () => Promise<void>;
  activate: (cli: AccountCli, id: string | null) => Promise<void>;
  assign: (scope: string, id: string | null) => Promise<void>;
  add: (input: { cli: AccountCli; name: string; kind: CliAccount['kind']; key?: string }) => Promise<void>;
  remove: (id: string) => Promise<void>;
  rename: (cli: AccountCli, id: string, name: string) => Promise<void>;
}

export function accountName(store: Pick<CliAccountsState, 'accounts' | 'ownNames'>, cli: string, id: string): string {
  const named = id === 'own' ? undefined : store.accounts.find(account => account.id === id)?.name;
  return named || store.ownNames[cli as AccountCli] || `${AGENT_CLI_BY_ID[cli]?.name ?? cli} login`;
}

export function chosenAccount(store: Pick<CliAccountsState, 'accounts' | 'active' | 'scopes'>, cli: string, scope?: string): string {
  const assigned = scope ? store.scopes[scope] : undefined;
  if (assigned === 'own' || store.accounts.some(account => account.cli === cli && account.id === assigned)) return assigned!;
  return store.active[cli as AccountCli] ?? 'own';
}

/** An account chip's pick: for its scope from the agent's next start, or as the default for new agents when it has none. */
export function pickAccount(store: Pick<CliAccountsState, 'active' | 'assign' | 'activate'>, cli: AccountCli, scope: string | undefined, id: string): Promise<void> {
  const fallback = store.active[cli] ?? 'own';
  return scope ? store.assign(scope, id === fallback ? null : id) : store.activate(cli, id === 'own' ? null : id);
}

/** What an account chip lists, by name only: the CLI's own login first, then the accounts added for it. */
export function accountChoices(store: Pick<CliAccountsState, 'accounts' | 'active' | 'scopes' | 'ownNames'>, cli: AccountCli, scope?: string) {
  const fallback = store.active[cli] ?? 'own';
  return {
    chosen: chosenAccount(store, cli, scope),
    accounts: [
      { id: 'own', name: accountName(store, cli, 'own'), kind: 'login' as const, isDefault: fallback === 'own' },
      ...store.accounts.filter(account => account.cli === cli).map(account => ({ id: account.id, name: accountName(store, cli, account.id), kind: account.kind, isDefault: fallback === account.id })),
    ],
  };
}

type AccountsCall = (op: string, input: Record<string, unknown>) => Promise<CliAccountsAnswer> | undefined;

/** The accounts of one computer: `ask` reaches the SpaleStudio they are in, `changed` runs after a pick. */
export const createCliAccounts = (ask: AccountsCall, changed: () => void) => create<CliAccountsState>((set, get) => {
  const call = async (op: string, input: Record<string, unknown> = {}): Promise<CliAccountsAnswer> => {
    const out = await ask(op, input);
    if (!out?.ok) throw new Error(out?.error || 'Accounts are unavailable.');
    return out;
  };
  const apply = (out: CliAccountsAnswer) => set({ loaded: true, accounts: out.accounts, active: out.active ?? {}, scopes: out.scopes ?? {}, ownNames: out.ownNames ?? {} });
  const settle = (out: CliAccountsAnswer) => { apply(out); changed(); };
  return {
    loaded: false,
    accounts: [],
    active: {},
    scopes: {},
    ownNames: {},
    load: async () => { if (!get().loaded) apply(await call('list')); },
    activate: async (cli, id) => settle(await call('activate', { cli, id })),
    assign: async (scope, id) => settle(await call('assign', { scope, id })),
    add: async (input) => settle(await call('add', input)),
    remove: async (id) => settle(await call('remove', { id })),
    rename: async (cli, id, name) => apply(await call('rename', { cli, id, name })),
  };
});
export type CliAccountsStore = ReturnType<typeof createCliAccounts>;

/** The accounts on this computer. */
export const useCliAccountsStore = createCliAccounts(
  (op, input) => window.spalestudio.cliAccounts?.(op, input),
  () => { void useChatStore.getState().stopIdle(); },
);
