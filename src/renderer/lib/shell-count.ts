// How many shells a SpaleSpace has, and how that number follows the agents put into it. A Space has no limit of its
// own: the sizes offered are only the usual ones, and any other number is "Custom".

/** The sizes offered as tiles. */
export const SHELL_SIZES: readonly number[] = [1, 2, 4, 6, 8, 10, 12];
export const isShellSize = (count: number): boolean => SHELL_SIZES.includes(count);

/** The box a number is typed into takes three digits: a guard against a slip of the keys, not a limit on a Space. */
export const SHELL_DIGITS_MOST = 999;
export function shellCount(value: number): number | null {
  const whole = Math.floor(value);
  return Number.isFinite(whole) ? Math.max(1, Math.min(SHELL_DIGITS_MOST, whole)) : null;
}

export type Allocation = Record<string, number>;
export const allocated = (allocation: Allocation): number =>
  Object.values(allocation).reduce((sum, count) => (typeof count === 'number' && count > 0 ? sum + count : sum), 0);

export interface ShellChange { shells: number; allocation: Allocation }

/** One more of an agent: in a shell that has nothing in it yet, else in a new shell. */
export function oneMore({ shells, allocation }: ShellChange, id: string): ShellChange {
  const next = { ...allocation, [id]: (allocation[id] ?? 0) + 1 };
  return { shells: Math.min(SHELL_DIGITS_MOST, Math.max(shells, allocated(next))), allocation: next };
}

/**
 * One fewer of an agent. Its shell stays as a plain terminal, unless it was one made for an agent: `chosen` is the
 * number of shells the person chose, and the ones above it go with the agents they were made for.
 */
export function oneFewer({ shells, allocation }: ShellChange, id: string, chosen: number): ShellChange {
  const had = allocation[id] ?? 0;
  if (had <= 0) return { shells, allocation };
  const next = { ...allocation, [id]: had - 1 };
  return { shells: shells > chosen ? Math.max(chosen, allocated(next)) : shells, allocation: next };
}
