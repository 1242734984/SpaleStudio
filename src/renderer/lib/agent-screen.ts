import { create } from 'zustand';
import type { IBufferCell, IBufferLine, IDisposable, Terminal } from '@xterm/xterm';
import type { AgentTurnState } from '../../shared/types';

// What an agent CLI says on its own screen: which CLI has started in a terminal, and the model and effort it says
// it runs on. For an agent reached through an ssh typed in a terminal this is the one source that needs nothing of
// the other computer: no second visit, no password, no one-time code.
//
// Truthful or silent. Each form below was read from the CLI's own program text and, where the comment says so,
// from a real first screen of that version, started in a scratch folder with a scratch home and left again with
// Ctrl+C. A screen that is not recognised says nothing. A model is given as the CLI wrote it; matching it to the
// CLI's model list is the caller's (`modelNamed`).
//
// Whose words they are. A conversation can hold any text, also a line that looks like a CLI's own. So:
// - Which CLI started is learned only from what a CLI sends out of band, never from text on the screen: Codex and
//   OpenCode send OSC 7501 with `app=`, Claude Code sets the window title. Only raw escape bytes printed as they
//   are (a file shown with `cat` in a plain shell) could send the same.
// - Model and effort are read only from places in the CLI's frame that the conversation does not reach: Codex's
//   status line under its composer, OpenCode's model line inside the bottom edge of its prompt box, Claude Code's
//   effort hint at its input box, and Claude Code's header only as the first one after its start.

export type ScreenCli = 'claude' | 'codex' | 'opencode';

/** One row of a terminal as text, and optionally a style key for each UTF-16 unit of it (same key, same colour and weight). */
export interface ScreenRow { text: string; styles?: readonly string[] }

/** The permission mode a CLI shows it is in: as `AgentPermissionMode` names them (`skip` is Claude Code's bypass). */
export type ScreenMode = 'manual' | 'edits' | 'auto' | 'skip' | 'plan';

export interface ScreenSays { model?: string; effort?: string; mode?: ScreenMode }

const MODEL_NAME = /^[^\s·…][^·…\u0000-\u001f]{0,79}$/;
const named = (text: string): string | undefined => {
  const name = text.trim();
  return MODEL_NAME.test(name) ? name : undefined;
};

// ---------------------------------------------------------------------------------------------------------------
// Out of band: which CLI started, and when it left.

/**
 * OSC 7501, as Codex and OpenCode send it. Codex 0.174.0 sends `ESC ] 7501 ; state=idle:app=codex ESC \` once its
 * prompt is up (in its program: `]7501;state=`, `:app=codex`, `:kind=`, `:id=`, and `]7501;state=clear`), and
 * `state=clear` as it leaves. OpenCode 2.4.1 sends `state=idle:app=opencode` and `state=clear` the same way
 * (program text `]7501;state=`, `:msg=:title=:app=:progress=:kind=`). Both were seen on their real first screens.
 * Claude Code 2.1.341 only asks `ESC ] 7501 ; ?` and sends states once a terminal answers, which this app does not.
 */
export function statusSignal(data: string): { cli?: ScreenCli; ended?: true; turn?: AgentTurnState } | null {
  if (data.length > 2048) return null;
  const fields = new Map<string, string>();
  for (const part of data.split(':')) {
    const split = part.indexOf('=');
    if (split > 0) fields.set(part.slice(0, split), part.slice(split + 1));
  }
  const state = fields.get('state');
  if (!state) return null;
  if (state === 'clear') return { ended: true };
  const app = fields.get('app');
  if (app !== 'codex' && app !== 'opencode') return null;
  const turn = STATUS_TURNS[state];
  return { cli: app, ...(turn ? { turn } : {}) };
}

const STATUS_TURNS: Record<string, AgentTurnState | undefined> = { working: 'working', blocked: 'waiting', idle: 'idle', done: 'idle', error: 'idle' };

/**
 * The window title Claude Code 2.1.341 sets, as seen on its real first screens: `Claude Code` as it starts, then
 * `✳ Claude Code` (a status mark, a space, its name), and an empty title as it leaves. A conversation that was
 * continued has its own name there from the first moment, never `Claude Code` (2.1.351 with `--resume`: `Three boats`,
 * then `✳ Three boats`). Other programs may set a title like that too, so it is only `maybe`: Claude Code's own mode
 * line on the screen (`readClaudeMode`) settles it.
 */
export function claudeTitle(title: string): 'start' | 'running' | 'maybe' | 'left' | null {
  if (title === 'Claude Code') return 'start';
  if (/^[^\sA-Za-z0-9] Claude Code$/u.test(title)) return 'running';
  if (/^[^\sA-Za-z0-9] \S/u.test(title)) return 'maybe';
  return title === '' ? 'left' : null;
}

export function claudeTitleTurn(title: string): AgentTurnState | null {
  if (/^\u2733 \S/u.test(title)) return 'idle';
  return /^[\u25d0-\u25d3\u2801-\u28ff] \S/u.test(title) ? 'working' : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Codex 0.174.0

/** Codex's own levels (its program: `noneminimallowmediumhighxhighmaxultrapersistent`); `default` is none set. */
export const CODEX_EFFORTS: ReadonlySet<string> = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);

/**
 * Codex's status line. Its real first screen (120 columns, in its alternate screen and with --no-alt-screen alike):
 *
 *     › Ask Codex to do anything
 *
 *       GPT-6.2-Sol high · ~\work
 *       ← for agents · ? for shortcuts                                    ⚠ 1 warning · f2 to view
 *
 * The composer (`›` in the first column), one empty row, the status line (two spaces in; at 56 columns it wraps
 * onto more rows: `GPT-6.2-Sol high ·`, then the folder), and the row of hints at the bottom. The status line's
 * items are joined by ` · `; its first is by default `model-with-reasoning` (program: `StatuslineItemId = "model" |
 * "model-with-reasoning" | ...`), drawn as the model and its level: `GPT-6.2-Sol high`, or `my-local-model
 * default` when no level is set. A status line set up to start with another item says nothing here.
 *
 * Conversation and the person's draft stand above that empty row; the status line is read only when everything
 * below its block is empty, so a look-alike higher up, or a popup or approval in place of the footer, says nothing.
 */
export function readCodexScreen(rows: readonly string[]): ScreenSays | null {
  let composer = -1;
  for (let y = rows.length - 1; y >= 0; y--) {
    if (rows[y] === '›' || rows[y].startsWith('› ')) { composer = y; break; }
  }
  if (composer < 0) return null;
  let y = composer + 1;
  while (y < rows.length && rows[y].trim()) y++;
  const status = y + 1;
  if (status >= rows.length || !rows[status].trim()) return null;
  let end = status;
  while (end < rows.length && rows[end].trim()) end++;
  for (let below = end; below < rows.length; below++) if (rows[below].trim()) return null;
  const line = rows[status];
  if (!line.startsWith('  ') || line[2] === ' ') return null;
  const first = line.slice(2).replace(/ ·$/, '').split(' · ')[0];
  const said = /^(\S{1,80}) ([a-z]{3,12})$/.exec(first);
  if (!said || !(said[2] === 'default' || CODEX_EFFORTS.has(said[2]))) return null;
  const model = named(said[1]);
  if (!model) return null;
  return said[2] === 'default' ? { model } : { model, effort: said[2] };
}

// ---------------------------------------------------------------------------------------------------------------
// Claude Code 2.1.341

/** The levels Claude Code names on its screen and in its replies (`Set effort level to xhigh ...`). */
export const CLAUDE_EFFORTS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

const CLAUDE_TEXT_COLUMN = 11;
const CLAUDE_LOGO = new RegExp(`^[^A-Za-z0-9]{${CLAUDE_TEXT_COLUMN}}(?=\\S)`);

/**
 * Claude Code's header, as its real first screens drew it, in the classic renderer and the fullscreen one alike:
 *
 *      ▐▛███▛█   Claude Code v2.1.341
 *     ▝▜██████▀  Opus 5.5 with xhigh effort · API Usage Billing
 *      ▝▝   ▝▝   C:\work
 *
 * With no effort given for the run the middle row is `Opus 5.5 · API Usage Billing`; at 40 columns the name moves up
 * a row and the billing down one (`           Claude Code v2.1.341` / ` ▐▛███▛█   Opus 5.5 with max effort` /
 * `▝▜██████▀  API Usage Billing`). The text always starts in column 11, after the logo or blanks. A model cut short
 * with `…` says nothing.
 *
 * The conversation is never drawn there in the first column, but a crafted one can be made to look so: the caller
 * takes this only as the first header after Claude Code's start (see `watchAgentScreen`). With more than one on
 * the rows, the lowest is the newest.
 */
export function readClaudeHeader(rows: readonly string[]): ScreenSays | null {
  for (let y = rows.length - 2; y >= 0; y--) {
    if (!CLAUDE_LOGO.test(rows[y]) || !/^Claude Code v\d+\.\d+\.\d+(?:\s|$)/.test(rows[y].slice(CLAUDE_TEXT_COLUMN))) continue;
    const next = rows[y + 1];
    if (!CLAUDE_LOGO.test(next)) return null;
    const said = /^(.+?)(?: with ([a-z]+) effort)?(?: · .+)?$/.exec(next.slice(CLAUDE_TEXT_COLUMN).trimEnd());
    if (!said) return null;
    const model = named(said[1]);
    if (!model || / with \S+ effort$/.test(said[1]) || /^Claude Code\b/.test(model)) return null;
    if (said[2] !== undefined && !CLAUDE_EFFORTS.has(said[2])) return null;
    return said[2] ? { model, effort: said[2] } : { model };
  }
  return null;
}

const isRule = (row: string, cols: number): boolean => {
  const text = row.trim();
  return text.length >= cols - 2 && /^─+$/.test(text);
};

/**
 * Claude Code's input box: the lowest two rows of `─` the full width of the terminal, with the box between them
 * (`>` and the person's draft), as on its real first screens. Its header is drawn before it.
 */
export function claudeInputBox(rows: readonly string[], cols: number): { upper: number; lower: number } | null {
  let lower = -1;
  for (let y = rows.length - 1; y >= 0; y--) if (isRule(rows[y], cols)) { lower = y; break; }
  for (let y = lower - 1; y >= 0; y--) if (isRule(rows[y], cols)) return { upper: y, lower };
  return null;
}

const EFFORT_HINT = /(?:^|\s\s)([^\sA-Za-z0-9]) ([a-z]+) · \/effort$/u;

/**
 * Claude Code's effort hint by its input box: a mark, the level and `/effort` (seen: `○ low`, `◐ medium`, `● high`,
 * `◉ xhigh`, `◈ max`, each followed by ` · /effort`). On its real first screens:
 * - classic renderer (normal screen): at the right end of the row under the box's lower rule, or on the row after
 *   it when the row is narrow (`  ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents      ◐ medium · /effort`);
 * - fullscreen renderer (alternate screen): alone, at the right, on the row above the box's upper rule.
 * The rules are rows of `─` the full width of the terminal. In the classic renderer the row above the upper rule
 * is the conversation's, so it is not read there.
 */
export function readClaudeEffort(rows: readonly string[], cols: number, fullscreen: boolean): string | undefined {
  const box = claudeInputBox(rows, cols);
  if (!box) return undefined;
  const places = fullscreen ? [box.upper - 1] : [box.lower + 1, box.lower + 2];
  for (const y of places) {
    const row = (rows[y] ?? '').trimEnd();
    if (row.length < cols - 3) continue;
    const said = EFFORT_HINT.exec(row);
    if (said && CLAUDE_EFFORTS.has(said[2])) return said[2];
  }
  return undefined;
}

/** What Claude Code's line over its input box says while it works: since when it has, and how many tokens it wrote. */
export interface ScreenWork { seconds?: number; tokens?: string; thinking?: boolean }

const WORK_LINE = /^\s{0,3}[·✢✳✶✻✽*•◦]\s+(?:\S.{0,70}…|Working)\s*(?:\((.*?)\)?)?\s*$/u;
const WORK_TIME = /^(?:(\d+)d\s*)?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$/;
const WORK_TOKENS = /([\d.,]+\s?[kKmM]?) tokens?/;

/**
 * Claude Code's line while it works, the newest on the screen: `✻ Pondering… (12s · ↓ 1.2k tokens · esc to interrupt)`.
 * On a narrow terminal it leaves the clock or the tokens out. SPX reads the same line (`remote/LiveScreen.kt`).
 */
export function readClaudeWork(rows: readonly string[]): ScreenWork | null {
  for (let y = rows.length - 1; y >= 0; y--) {
    const line = WORK_LINE.exec(rows[y].trimEnd());
    if (!line) continue;
    const work: ScreenWork = {};
    for (const part of (line[1] ?? '').split(/[·•]/).map((one) => one.trim()).filter(Boolean)) {
      const time = WORK_TIME.exec(part);
      if (time && work.seconds === undefined) work.seconds = Number(time[1] ?? 0) * 86_400 + Number(time[2] ?? 0) * 3600 + Number(time[3] ?? 0) * 60 + Number(time[4] ?? 0);
      const tokens = WORK_TOKENS.exec(part);
      if (tokens && work.tokens === undefined) work.tokens = tokens[1].replace(/\s/g, '');
      if (part.startsWith('thinking')) work.thinking = true;
    }
    return work;
  }
  return null;
}

export type Ink = 'plain' | 'grey' | 'other';
export interface InkRow { text: string; ink: (at: number) => Ink }

const startOf = (text: string): number => text.search(/\S/);
const stepRow = (row: InkRow): boolean => /^● [^\s⎿]/u.test(row.text) && row.ink(0) === 'grey' && row.ink(2) !== 'grey';

export function readClaudeSaid(rows: readonly InkRow[], cols: number, box: { upper: number } | null): string | null {
  const end = box?.upper ?? rows.length;
  let start = end - 1;
  for (; start >= 0; start--) {
    const row = rows[start];
    if (/^❯ \S/u.test(row.text)) return null;
    if (row.text.startsWith('● ') && row.ink(0) === 'plain' && row.ink(2) !== 'grey') break;
  }
  if (start < 0) return null;
  let text = rows[start].text.slice(2).trim();
  let before = rows[start].text.trimEnd().length;
  let gap = false;
  for (let y = start + 1; y < end; y++) {
    const line = rows[y].text.trimEnd();
    if (!line) { gap = true; continue; }
    const at = startOf(line);
    if (at < 2 || line[at] === '⎿' || rows[y].ink(at) === 'grey') break;
    const wrapped = !gap && before + 1 + line.slice(at).split(' ')[0].length > cols - 3;
    text += (gap ? '\n\n' : wrapped ? ' ' : '\n') + line.slice(wrapped ? at : 2);
    before = line.length;
    gap = false;
  }
  return text.trim() || null;
}

export function readClaudeDoing(rows: readonly InkRow[], box: { upper: number } | null): string | null {
  const end = box?.upper ?? rows.length;
  let start = end - 1;
  while (start >= 0 && !stepRow(rows[start])) start--;
  if (start < 0) return null;
  let text = rows[start].text.slice(2).trim();
  for (let y = start + 1; y < end; y++) {
    const line = rows[y].text;
    const at = startOf(line);
    if (at !== 2 || line[at] === '⎿' || rows[y].ink(at) === 'grey') break;
    text += ` ${line.trim()}`;
  }
  return text.replace(/\s+/g, ' ').replace(/ · \d+[smh](?: \d+[smh])*$/u, '').trim() || null;
}

const CLAUDE_MODE_LINE = /^ {2}(?:⏸|⏵⏵) (manual mode|accept edits|auto mode|bypass permissions|plan mode) on(?: |$)/u;
const CLAUDE_MODES: Record<string, ScreenMode> = {
  'manual mode': 'manual', 'accept edits': 'edits', 'auto mode': 'auto', 'bypass permissions': 'skip', 'plan mode': 'plan',
};

/**
 * Claude Code's permission mode, on the row right under its input box's lower rule. Read from real screens of
 * Claude Code 2.1.345 (classic renderer, 120 and 60 columns), started with each mode's flag and moved through them
 * with Shift+Tab:
 *
 *       ⏸ manual mode on · ? for shortcuts · ← for agents
 *       ⏵⏵ accept edits on (shift+tab to cycle) · ← for agents
 *       ⏸ plan mode on (shift+tab to cycle)
 *       ⏵⏵ auto mode on (shift+tab to cycle) · ← for agents
 *       ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents
 *
 * Only a box whose first row is the prompt (`❯`, `>` in older versions) counts, so a dialog drawn between rules
 * says nothing. While Claude Code shows something else on that row (a hint, `esc to interrupt`), it says nothing.
 */
export function readClaudeMode(rows: readonly string[], cols: number): ScreenMode | undefined {
  const box = claudeInputBox(rows, cols);
  if (!box || box.lower - box.upper < 2 || !/^[❯›>]/u.test(rows[box.upper + 1] ?? '')) return undefined;
  const said = CLAUDE_MODE_LINE.exec(rows[box.lower + 1] ?? '');
  return said ? CLAUDE_MODES[said[1]] : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// OpenCode 2.4.1

/** The row index of OpenCode's prompt edge (`╹▀▀▀…`) lowest on the screen, or -1. */
export function openCodeEdge(rows: readonly string[]): number {
  for (let y = rows.length - 1; y > 0; y--) if (/^\s*╹▀+\s*$/.test(rows[y])) return y;
  return -1;
}

/**
 * OpenCode's model line, the last row inside its prompt box, just above the box's lower edge:
 *
 *     ┃  Build · Stand Model 2 Stand In · high
 *     ╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀
 *
 * (real first screen, a model named `Stand Model 2` from a provider named `Stand In`, variant `high`; with no
 * variant it was `Build · Big Pickle OpenCode`). The program draws it in its prompt (function `ca`, with `nu`/`ou`
 * choosing the form that fits): the agent, `auto` when it edits without asking, `·`, the model's name, the
 * provider's name, then `· variant` and `· speed` when set. Name and provider are separate texts with one space
 * between, so the text alone cannot say where the model's name ends: the program draws the name in the text colour
 * and the provider in the muted colour of the `·` before the name (`Nr(c.text.muted, i.modelAlpha)` for both), and
 * the variant bold in a warning colour, the speed in the name's colour. So the name is the run after that `·` in
 * a colour of its own, and it counts only when the provider follows in the `·`'s colour: the forms that leave the
 * provider out (narrow terminals, where the agent is left out too) and the muted line (name and provider in one
 * colour) say nothing. A box in the conversation drawn in one colour cannot pass for it.
 */
export function readOpenCodeLine(row: ScreenRow, border: number): ScreenSays | null {
  const { text, styles } = row;
  if (!styles || styles.length < text.length || text[border] !== '┃') return null;
  const skip = (at: number) => { while (at < text.length && text[at] === ' ') at++; return at; };
  const start = skip(border + 1);
  const separator = text.indexOf(' · ', start);
  if (separator <= start) return null;
  const dot = separator + 1;
  const muted = styles[dot];
  if (styles[start] === muted) return null;
  const from = skip(dot + 1);
  if (from >= text.length || styles[from] === muted) return null;
  const own = styles[from];
  let to = from;
  while (to < text.length && styles[to] === own) to++;
  const providerFrom = skip(to);
  let providerTo = providerFrom;
  while (providerTo < text.length && styles[providerTo] === muted && !text.startsWith(' · ', providerTo)) providerTo++;
  const provider = text.slice(providerFrom, providerTo).trim();
  if (!provider || provider.startsWith('·') || provider === 'Connect a provider') return null;
  const model = named(text.slice(from, to));
  if (!model || model === 'No provider selected' || model.endsWith('(unavailable)')) return null;
  let at = skip(providerTo);
  if (text[at] !== '·') return { model };
  const variantDot = styles[at];
  at = skip(at + 1);
  let variantTo = at;
  while (variantTo < text.length && styles[variantTo] === styles[at] && text[variantTo] !== ' ') variantTo++;
  const variant = text.slice(at, variantTo);
  if (styles[at] === own || styles[at] === variantDot || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(variant)) return { model };
  return { model, effort: variant };
}

/** OpenCode's model line on a screen whose rows are given as text, with styles for the row `styled` gives. */
export function readOpenCodeScreen(rows: readonly string[], styled: (y: number) => ScreenRow | null): ScreenSays | null {
  const edge = openCodeEdge(rows);
  if (edge < 1) return null;
  const border = rows[edge].search(/╹/);
  const row = styled(edge - 1);
  return row ? readOpenCodeLine(row, border) : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The store, and the watcher that fills it.

export interface AgentScreen {
  /** The CLI whose start was seen in this terminal. */
  cli?: string;
  model?: string;
  effort?: string;
  /** The permission mode the CLI shows (Claude Code's line under its input box), kept while that line shows something else. */
  mode?: ScreenMode;
  /** What Claude Code says of its work while it works: since when (milliseconds), and the tokens it wrote. */
  work?: { since?: number; tokens?: string; thinking?: boolean; writing?: boolean };
  turn?: AgentTurnState;
  turnAt?: number;
  live?: { said?: string; doing?: string };
  /** When what this says last changed (milliseconds, always rising): the larger `at`, the newer the statement. */
  at: number;
  /** When `model` was last read anew. Claude Code names its model once, at the start of a run; its effort hint changes later. */
  modelAt?: number;
}

interface AgentScreenState { byId: Record<string, AgentScreen> }
export const useAgentScreenStore = create<AgentScreenState>(() => ({ byId: {} }));

/** What the agent in a terminal says on its screen, once a CLI has been seen to start there. */
export const useAgentScreen = (id: string): AgentScreen | undefined => useAgentScreenStore((state) => state.byId[id]);

let lastAt = 0;
const nextAt = (): number => (lastAt = Math.max(Date.now(), lastAt + 1));

function put(id: string, next: AgentScreen | null): void {
  const byId = { ...useAgentScreenStore.getState().byId };
  if (next) byId[id] = next; else delete byId[id];
  useAgentScreenStore.setState({ byId });
}

/** The CLI started in a terminal is known while its run lasts, with whether its header may still be read. */
interface Run { cli: ScreenCli; header: boolean }
const runs = new Map<string, Run>();
/** Terminals whose title may be a continued Claude Code's, until its screen says so. */
const maybeClaude = new Set<string>();

function begin(id: string, cli: ScreenCli, header: boolean): void {
  maybeClaude.delete(id);
  runs.set(id, { cli, header });
  put(id, { cli, at: nextAt() });
}

function said(id: string, cli: ScreenCli, says: ScreenSays, whole: boolean): void {
  const had = useAgentScreenStore.getState().byId[id];
  if (!had || had.cli !== cli) return;
  const model = says.model ?? (whole ? undefined : had.model);
  const effort = says.effort ?? (whole ? undefined : had.effort);
  const mode = says.mode ?? had.mode;
  if (model === had.model && effort === had.effort && mode === had.mode) return;
  const at = nextAt();
  const modelAt = model ? (model === had.model ? had.modelAt ?? had.at : at) : undefined;
  const { model: _model, modelAt: _modelAt, effort: _effort, mode: _mode, ...rest } = had;
  put(id, { ...rest, ...(model ? { model, modelAt } : {}), ...(effort ? { effort } : {}), ...(mode ? { mode } : {}), at });
}

function turned(id: string, turn: AgentTurnState): void {
  const had = useAgentScreenStore.getState().byId[id];
  if (had && had.turn !== turn) put(id, { ...had, turn, turnAt: Date.now() });
}

/** The clock on the screen is whole seconds, read now and then: one that says the same start stays as it is. */
const SAME_START_MS = 2_500;
const WRITING_MS = 1_500;
const DOING_MS = 2_500;
const grew = new Map<string, number>();
const didAt = new Map<string, number>();
const followers = new Map<string, number>();
function works(id: string, seen: ScreenWork | null): void {
  const had = useAgentScreenStore.getState().byId[id];
  if (!had || had.cli === 'opencode') return;
  if (!seen) {
    grew.delete(id);
    if (had.work || had.live) { const { work: _over, live: _live, ...rest } = had; put(id, rest); }
    return;
  }
  const start = seen.seconds === undefined ? undefined : Date.now() - seen.seconds * 1000;
  const anew = start !== undefined && had.work?.since !== undefined && start - had.work.since > SAME_START_MS;
  const since = start === undefined ? had.work?.since : had.work?.since !== undefined && Math.abs(start - had.work.since) <= SAME_START_MS ? had.work.since : start;
  const tokens = seen.tokens ?? (anew ? undefined : had.work?.tokens);
  if (seen.tokens && seen.tokens !== had.work?.tokens) grew.set(id, Date.now());
  const thinking = seen.thinking === true;
  const writing = !thinking && followers.has(id) && Date.now() - (grew.get(id) ?? 0) < WRITING_MS;
  if (had.work && had.work.since === since && had.work.tokens === tokens && !!had.work.thinking === thinking && !!had.work.writing === writing) return;
  put(id, { ...had, work: { ...(since === undefined ? {} : { since }), ...(tokens ? { tokens } : {}), ...(thinking ? { thinking } : {}), ...(writing ? { writing } : {}) } });
}

export function followAgentScreen(id: string): () => void {
  followers.set(id, (followers.get(id) ?? 0) + 1);
  watches.get(id)?.read();
  let over = false;
  return () => {
    if (over) return;
    over = true;
    const left = (followers.get(id) ?? 1) - 1;
    if (left > 0) { followers.set(id, left); return; }
    followers.delete(id);
    const had = useAgentScreenStore.getState().byId[id];
    if (had?.live) { const { live: _live, ...rest } = had; put(id, rest); }
  };
}

const LIVE_ABOVE = 300;
function inkAt(line: IBufferLine | undefined, at: number, cell: IBufferCell): Ink {
  if (!line?.getCell(at, cell)) return 'other';
  if (cell.isDim()) return 'grey';
  if (cell.isFgDefault()) return 'plain';
  const colour = cell.getFgColor();
  if (cell.isFgPalette()) return colour === 7 || colour === 15 ? 'plain' : colour === 8 ? 'grey' : 'other';
  const red = (colour >> 16) & 255;
  if (red !== ((colour >> 8) & 255) || red !== (colour & 255)) return 'other';
  return red === 0 || red === 255 ? 'plain' : red >= 0x40 && red <= 0xd8 ? 'grey' : 'other';
}

function readLive(id: string, term: Terminal): void {
  const had = useAgentScreenStore.getState().byId[id];
  if (!had || had.cli !== 'claude' || !had.work || !followers.has(id)) return;
  const buffer = term.buffer.active;
  const top = Math.max(0, buffer.baseY - LIVE_ABOVE);
  const cell = buffer.getNullCell();
  const rows: InkRow[] = [];
  for (let y = top; y < buffer.baseY + term.rows; y++) {
    const line = buffer.getLine(y);
    rows.push({ text: textOf(line), ink: at => inkAt(line, at, cell) });
  }
  const above = rows.length - term.rows;
  const seen = claudeInputBox(rows.slice(above).map(row => row.text), term.cols);
  const box = seen ? { upper: seen.upper + above } : null;
  const said = readClaudeSaid(rows, term.cols, box) ?? undefined;
  let doing = readClaudeDoing(rows, box) ?? undefined;
  if (doing) didAt.set(id, Date.now());
  else if (Date.now() - (didAt.get(id) ?? 0) < DOING_MS) doing = had.live?.doing;
  if (had.live?.said === said && had.live?.doing === doing) return;
  put(id, { ...had, live: { ...(said ? { said } : {}), ...(doing ? { doing } : {}) } });
}

/** The agent in a terminal ended: what it said is forgotten, and the next CLI to start there is learned anew. */
export function forgetAgentScreen(id: string): void {
  maybeClaude.delete(id);
  runs.delete(id);
  grew.delete(id);
  didAt.delete(id);
  if (id in useAgentScreenStore.getState().byId) put(id, null);
}

/** Output is read once it has been still this long: a screen is drawn in bursts, and a burst is read once. */
const SETTLE_MS = 300;
/** A working agent redraws its spinner without a pause: its mode line is read this often all the same. */
const BUSY_MS = 1500;
const FOLLOWED_MS = 400;
/** Rows above the screen read for Claude Code's header, which the classic renderer soon scrolls up. */
const ABOVE = 12;

const textOf = (line: IBufferLine | undefined): string => line?.translateToString(true) ?? '';

function styledRow(term: Terminal, y: number): ScreenRow | null {
  const buffer = term.buffer.active;
  const line = buffer.getLine(y);
  if (!line) return null;
  const cell = buffer.getNullCell();
  let text = '';
  const styles: string[] = [];
  for (let x = 0; x < line.length; x++) {
    line.getCell(x, cell);
    if (cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    const style = `${cell.getFgColorMode()}/${cell.getFgColor()}/${cell.isBold()}`;
    text += chars;
    for (let unit = 0; unit < chars.length; unit++) styles.push(style);
  }
  return { text, styles };
}

/** A title like a continued Claude Code's, with Claude Code's mode line on the screen: it is Claude Code. */
function settleMaybe(id: string, term: Terminal): void {
  if (!maybeClaude.has(id)) return;
  const buffer = term.buffer.active;
  const screen: string[] = [];
  for (let y = 0; y < term.rows; y++) screen.push(textOf(buffer.getLine(buffer.baseY + y)));
  // Its header may have scrolled away, and the conversation shown again may hold another: none is taken.
  if (readClaudeMode(screen, term.cols)) begin(id, 'claude', false);
}

function readScreen(id: string, term: Terminal): void {
  settleMaybe(id, term);
  const run = runs.get(id);
  if (!run) return;
  const buffer = term.buffer.active;
  const bottom = buffer.baseY + term.rows;
  const top = Math.max(0, buffer.baseY - (run.cli === 'claude' && run.header ? ABOVE : 0));
  const rows: string[] = [];
  for (let y = top; y < bottom; y++) rows.push(textOf(buffer.getLine(y)));
  const screen = rows.slice(rows.length - term.rows);
  if (run.cli === 'codex') {
    const says = readCodexScreen(screen);
    if (says) said(id, 'codex', says, true);
    works(id, readClaudeWork(screen));
  } else if (run.cli === 'opencode') {
    const says = readOpenCodeScreen(screen, (y) => styledRow(term, buffer.baseY + y));
    if (says) said(id, 'opencode', says, true);
  } else {
    const header = run.header ? readClaudeHeader(rows) : null;
    // The header is drawn before the input box, and nothing of the conversation before either: once the box has
    // been seen, a header not found with it is gone, and any found later is not Claude Code's.
    if (header || claudeInputBox(screen, term.cols)) run.header = false;
    const effort = readClaudeEffort(screen, term.cols, buffer.type === 'alternate');
    const mode = readClaudeMode(screen, term.cols);
    if (header || effort || mode) said(id, 'claude', { ...header, ...(effort ? { effort } : {}), ...(mode ? { mode } : {}) }, false);
    works(id, readClaudeWork(screen));
    readLive(id, term);
  }
}

/** Claude Code's mode and its work, while its screen is still being drawn: one line of its own frame each, or nothing. */
function readMode(id: string, term: Terminal): void {
  settleMaybe(id, term);
  const cli = runs.get(id)?.cli;
  if (cli !== 'claude' && cli !== 'codex') return;
  const buffer = term.buffer.active;
  const screen: string[] = [];
  for (let y = 0; y < term.rows; y++) screen.push(textOf(buffer.getLine(buffer.baseY + y)));
  const mode = cli === 'claude' ? readClaudeMode(screen, term.cols) : undefined;
  if (mode) said(id, 'claude', { mode }, false);
  const work = readClaudeWork(screen);
  if (work) works(id, work);
  readLive(id, term);
}

interface Watch { term: Terminal; dispose: () => void; read: () => void }
const watches = new Map<string, Watch>();

/**
 * Watches a terminal's screen for what its agent CLI says. Cheap: nothing is read until a CLI has started there,
 * and then only once output has been still for a moment, only the rows on show (and, until Claude Code's header
 * has been read, a few above). Watching another view of the same terminal keeps what was learned.
 *
 * `replaying` tells when what is written into the view is saved history rather than output as it comes: a start
 * or an end written then is not taken.
 */
export function watchAgentScreen(id: string, term: Terminal, options?: { replaying?: () => boolean }): void {
  const existing = watches.get(id);
  if (existing?.term === term) return;
  existing?.dispose();
  const replaying = options?.replaying ?? (() => false);
  const disposables: IDisposable[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = 0;
  let unread = 0;
  const fire = () => {
    const wait = due - Date.now();
    if (wait > 0) {
      if (Date.now() - unread >= (followers.has(id) ? FOLLOWED_MS : BUSY_MS)) {
        unread = Date.now();
        try { readMode(id, term); } catch { /* the view was disposed before it was unwatched */ }
      }
      timer = setTimeout(fire, wait);
      return;
    }
    timer = null;
    try { readScreen(id, term); } catch { /* the view was disposed before it was unwatched */ }
  };
  const arm = () => {
    if (!runs.has(id) && !maybeClaude.has(id)) return;
    due = Date.now() + SETTLE_MS;
    if (!timer) { unread = Date.now(); timer = setTimeout(fire, SETTLE_MS); }
  };
  disposables.push(term.parser.registerOscHandler(7501, (data) => {
    const signal = replaying() ? null : statusSignal(data);
    if (signal?.ended) forgetAgentScreen(id);
    else if (signal?.cli && runs.get(id)?.cli !== signal.cli) begin(id, signal.cli, false);
    if (signal?.turn) turned(id, signal.turn);
    arm();
    return false;
  }));
  disposables.push(term.onTitleChange((title) => {
    const seen = replaying() ? null : claudeTitle(title);
    const run = runs.get(id);
    // Joined late (`✳ Claude Code` with no start seen), its header may have scrolled away: none is taken.
    if ((seen === 'start' || seen === 'running') && run?.cli !== 'claude') begin(id, 'claude', seen === 'start');
    else if (seen === 'maybe' && run?.cli !== 'claude') maybeClaude.add(id);
    else if (seen === 'left' && run?.cli === 'claude') forgetAgentScreen(id);
    else maybeClaude.delete(id);
    const turn = !replaying() && runs.get(id)?.cli === 'claude' ? claudeTitleTurn(title) : null;
    if (turn) turned(id, turn);
    arm();
  }));
  disposables.push(term.onWriteParsed(arm));
  watches.set(id, {
    term,
    read: arm,
    dispose: () => {
      if (timer) clearTimeout(timer);
      for (const disposable of disposables) disposable.dispose();
      if (watches.get(id)?.term === term) watches.delete(id);
    },
  });
  arm();
}

/** A view of the terminal went away: stop watching it. What its agent said stays for the next view. */
export function unwatchAgentScreen(id: string, term?: Terminal): void {
  const watch = watches.get(id);
  if (watch && (!term || watch.term === term)) watch.dispose();
}
