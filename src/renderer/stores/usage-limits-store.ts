import { useEffect } from 'react';
import { create } from 'zustand';
import type { UsageLimits } from '../../shared/types';

const REFRESH_MS = 5 * 60_000;
const AFTER_TURN_MS = 3_000;
const LIVE_MS = 2 * 60_000;

interface UsageLimitsState {
  limits: Record<string, UsageLimits>;
  checking: Record<string, boolean>;
  read: (cli: string, account: string, force?: boolean) => Promise<void>;
}

const keyOf = (cli: string, account: string) => `${cli}:${account}`;

type LimitsAsk = (input: { cli: string; account: string; force: boolean }) => Promise<UsageLimits> | undefined;

/** The usage limits of one computer's accounts; `ask` reaches the SpaleStudio that reads them. */
export const createUsageLimits = (ask: LimitsAsk) => create<UsageLimitsState>((set, get) => ({
  limits: {},
  checking: {},
  read: async (cli, account, force = false) => {
    const key = keyOf(cli, account);
    if (get().checking[key]) return;
    set(state => ({ checking: { ...state.checking, [key]: true } }));
    try {
      const answer = await ask({ cli, account, force });
      if (answer) set(state => ({ limits: { ...state.limits, [key]: answer } }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      set(state => ({ limits: { ...state.limits, [key]: { status: 'failed', message, plan: null, windows: [], checkedAt: Date.now() } } }));
    } finally {
      set(state => ({ checking: { ...state.checking, [key]: false } }));
    }
  },
}));
export type UsageLimitsStore = ReturnType<typeof createUsageLimits>;

export const useUsageLimitsStore = createUsageLimits((input) => window.spalestudio.usageLimits?.(input));

export function useUsageLimits(cli: string, account: string, busy = false, enabled = true, live = false, useStore: UsageLimitsStore = useUsageLimitsStore) {
  const key = keyOf(cli, account);
  const limits = useStore(state => state.limits[key]);
  const checking = useStore(state => !!state.checking[key]);
  const read = useStore(state => state.read);
  const moving = live && busy;
  useEffect(() => {
    if (!enabled) return;
    void read(cli, account);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void read(cli, account);
    }, moving ? LIVE_MS : REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [cli, account, enabled, read, moving]);
  useEffect(() => {
    if (!enabled || busy) return;
    const timer = window.setTimeout(() => { void read(cli, account); }, AFTER_TURN_MS);
    return () => window.clearTimeout(timer);
  }, [cli, account, busy, enabled, read]);
  return { limits, checking, refresh: () => read(cli, account, true) };
}
