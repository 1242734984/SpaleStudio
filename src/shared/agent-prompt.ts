import {
  CLAUDE_MENU_OPTIONS, CLAUDE_MENU_QUESTIONS,
  CONSENT_ACCEPT, CONSENT_EXIT, CONSENT_TRUST, CONFIRM_FOOTER_RE,
  getAgentCli, permissionPatternFor,
  type MenuWording,
} from './agent-clis';

export interface AgentPromptOption {
  index: number;
  keys: string;
  label: string;
  /** What the CLI writes under the option. */
  description?: string;
  /** Picking this one asks for words, which are typed in the terminal. */
  typed?: true;
}

export interface AgentPrompt {
  kind: 'permission' | 'choice';
  question: string;
  detail?: string;
  options: AgentPromptOption[];
}

const CHROME = /[─-╿▀-▟•▶►]/g;
const OPTION_RE = /^(?:[❯>›*●]\s*)?(\d{1,2})[.)]\s+(.+?)\s*$/;
const YES_NO_RE = /(?:\[y\/n\]|\(y\/n\)|\(Y\)es\s*\/\s*\(N\)o|\[Y\/n\]|\[y\/N\])/i;

const AFFIRMATIVE_RE = /^\s*(?:yes|y|allow|approve|accept|proceed|continue|run it|apply)\b/i;
const NEGATIVE_RE = /^\s*(?:no|n|deny|reject|cancel|stop|abort|quit|esc)\b/i;
const REMEMBER_RE = /(?:don'?t\s+ask\s+again|always\s+allow|yes\s+to\s+all|allow\s+all|remember)/i;

const PERMISSION_WORDS =
  /(?:do you want to (?:proceed|allow|continue|make this edit|run|apply|use)|allow (?:this|the)?\s*(?:command|edit|tool|action|access)?|approve|permission|proceed\?|run this command|apply (?:this|these) (?:change|edit)|add .+ to the chat)/i;

function clean(line: string): string {
  return line.replace(CHROME, ' ').replace(/\s+/g, ' ').trim();
}

export function parseAgentPrompt(text: string): AgentPrompt | null {
  if (!text) return null;
  const lines = text.split(/\r?\n/).map(clean);

  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (OPTION_RE.test(lines[i])) { end = i; break; }
  }

  if (end !== -1) {
    const options: AgentPromptOption[] = [];
    let start = end;
    for (let i = end; i >= 0; i--) {
      const m = OPTION_RE.exec(lines[i]);
      if (m) {
        options.unshift({ index: Number(m[1]), keys: `${m[1]}\r`, label: m[2] });
        start = i;
        continue;
      }
      if (lines[i] === '' && i > 0 && OPTION_RE.test(lines[i - 1])) continue;
      break;
    }

    if (options.length >= 2) {
      let question = '';
      let questionAt = start;
      for (let i = start - 1; i >= 0 && start - i <= 6; i--) {
        const line = lines[i];
        if (!line) continue;
        if (line.endsWith('?') || PERMISSION_WORDS.test(line)) {
          question = line;
          questionAt = i;
          break;
        }
        if (!question) { question = line; questionAt = i; }
      }

      let detail = lines
        .slice(Math.max(0, questionAt - 5), questionAt)
        .filter(Boolean)
        .slice(-3)
        .join(' · ');
      // Claude's warning before Bypass Permissions mode wraps over many lines; ask it as one question.
      if (lines.slice(Math.max(0, start - 14), start).some((line) => /Bypass Permissions mode/i.test(line))) {
        question = 'Run in Bypass Permissions mode? The agent will then run commands without asking first.';
        detail = '';
      }

      const affirmative = options.some((o) => AFFIRMATIVE_RE.test(o.label));
      const negative = options.some((o) => NEGATIVE_RE.test(o.label));
      const kind: AgentPrompt['kind'] =
        (affirmative && negative) || PERMISSION_WORDS.test(question) ? 'permission' : 'choice';

      return { kind, question: question || 'Waiting for an answer', detail: detail || undefined, options };
    }
  }

  const selector = parseConfirmSelector(lines, text);
  if (selector) return selector;

  const glued = parseGluedNumberedMenu(text);
  if (glued) return glued;

  for (let i = lines.length - 1; i >= 0 && lines.length - i <= 6; i--) {
    const line = lines[i];
    if (!line || !YES_NO_RE.test(line)) continue;
    return {
      kind: 'permission',
      question: line,
      options: [
        { index: 0, keys: 'y\r', label: 'Yes' },
        { index: 0, keys: 'n\r', label: 'No' },
      ],
    };
  }

  return null;
}

function lastMatch(re: RegExp, text: string): { index: number; length: number } | null {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let out: { index: number; length: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = g.exec(text)) !== null) {
    out = { index: m.index, length: m[0].length };
    if (m[0].length === 0) g.lastIndex++;
  }
  return out;
}

function selectorKeys(caretAt: number, to: number): string {
  const moves = to - caretAt;
  if (moves === 0) return caretAt === 0 ? '\x1b[B\x1b[A\r' : '\x1b[A\x1b[B\r';
  const arrows = moves > 0 ? '\x1b[B'.repeat(moves) : '\x1b[A'.repeat(-moves);
  return `${arrows}\r`;
}

function respace(raw: string, table: readonly MenuWording[]): string {
  for (const w of table) if (w.re.test(raw)) return w.words;
  return clean(raw.replace(/[❯>›]/g, ' '));
}

function parseConfirmSelector(lines: string[], raw: string): AgentPrompt | null {
  let footerAt = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (CONFIRM_FOOTER_RE.test(lines[i])) { footerAt = i; break; }
  }
  if (footerAt === -1) return null;

  let top = footerAt - 1;
  while (top >= 0 && lines[top] === '') top--;
  const rows: { label: string; caret: boolean }[] = [];
  while (top >= 0 && lines[top] !== '' && rows.length <= 5) {
    const line = lines[top];
    if (line.endsWith('?') || line.length > 80) break;
    rows.unshift({ label: line.replace(/^[❯>›]\s*/, ''), caret: /^[❯>›]/.test(line) });
    top--;
  }

  const caretAt = rows.findIndex((r) => r.caret);
  if (rows.length < 2 || rows.length > 5 || caretAt === -1
    || rows.filter((r) => r.caret).length !== 1) {
    return parseCollapsedSelector(raw);
  }

  let question = '';
  let questionAt = top + 1;
  for (let j = top; j >= 0 && top - j <= 6; j--) {
    const line = lines[j];
    if (!line) continue;
    if (line.endsWith('?') || PERMISSION_WORDS.test(line)) { question = line; questionAt = j; break; }
    if (!question) { question = line; questionAt = j; }
  }
  const detail = lines
    .slice(Math.max(0, questionAt - 5), questionAt)
    .filter(Boolean)
    .slice(-3)
    .join(' · ');

  const options: AgentPromptOption[] = rows.map((r, idx) => ({
    index: 0, keys: selectorKeys(caretAt, idx), label: r.label,
  }));
  const affirmative = options.some((o) => AFFIRMATIVE_RE.test(o.label));
  const negative = options.some((o) => NEGATIVE_RE.test(o.label));
  const kind: AgentPrompt['kind'] =
    (affirmative && negative) || PERMISSION_WORDS.test(question) ? 'permission' : 'choice';
  return { kind, question: question || 'Waiting for an answer', detail: detail || undefined, options };
}

function parseCollapsedSelector(raw: string): AgentPrompt | null {
  const footer = lastMatch(CONFIRM_FOOTER_RE, raw);
  if (!footer) return null;
  const region = raw.slice(0, footer.index);

  const found: { w: MenuWording; at: number }[] = [];
  for (const w of [CONSENT_EXIT, CONSENT_ACCEPT, CONSENT_TRUST]) {
    const m = lastMatch(w.re, region);
    if (m) found.push({ w, at: m.index });
  }
  found.sort((a, b) => a.at - b.at);
  if (found.length < 2) return null;

  const caretPos = Math.max(region.lastIndexOf('❯'), region.lastIndexOf('›'));
  if (caretPos === -1) return null;
  const caretAt = found.findIndex((f) => f.at > caretPos);
  if (caretAt === -1) return null;

  const options: AgentPromptOption[] = found.map((f, idx) => ({
    index: 0, keys: selectorKeys(caretAt, idx), label: f.w.words,
  }));
  const question = found.some((f) => f.w === CONSENT_TRUST)
    ? 'Is this a project you created or one you trust?'
    : 'Run in Bypass Permissions mode? The agent will then run commands without asking first.';
  const affirmative = options.some((o) => AFFIRMATIVE_RE.test(o.label));
  const negative = options.some((o) => NEGATIVE_RE.test(o.label));
  return { kind: affirmative && negative ? 'permission' : 'choice', question, options };
}

function parseGluedNumberedMenu(text: string): AgentPrompt | null {
  const markerRe = /(\d{1,2})[.)](?=[A-Za-z(])/g;
  const ms: { n: number; at: number; len: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = markerRe.exec(text)) !== null) ms.push({ n: Number(m[1]), at: m.index, len: m[0].length });

  let best: typeof ms = [];
  let run: typeof ms = [];
  for (const mk of ms) {
    if (mk.n === 1) run = [mk];
    else if (run.length > 0 && mk.n === run[run.length - 1].n + 1) run.push(mk);
    else run = [];
    if (run.length >= 2) best = run;
  }
  if (best.length < 2 || best.length > 9) return null;
  if (!best.every((mk, idx) => idx === 0 || mk.at - best[idx - 1].at <= 120)) return null;

  const footer = lastMatch(CONFIRM_FOOTER_RE, text);
  const endAll = footer && footer.index > best[best.length - 1].at ? footer.index : text.length;
  const options: AgentPromptOption[] = best.map((mk, idx) => {
    const to = idx + 1 < best.length ? best[idx + 1].at : endAll;
    let rawLabel = text.slice(mk.at + mk.len, to);
    const nl = rawLabel.search(/[\r\n]/);
    if (nl !== -1) rawLabel = rawLabel.slice(0, nl);
    if (rawLabel.length > 120) rawLabel = '';
    return { index: mk.n, keys: `${mk.n}\r`, label: respace(rawLabel, CLAUDE_MENU_OPTIONS) };
  });
  if (options.some((o) => o.label === '')) return null;

  const before = text.slice(0, best[0].at);
  let question = '';
  let qAt = -1;
  for (const w of CLAUDE_MENU_QUESTIONS) {
    const qm = lastMatch(w.re, before);
    if (qm && qm.index > qAt) { qAt = qm.index; question = w.words; }
  }
  const knownQuestion = qAt !== -1 && best[0].at - qAt <= 200;
  const knownOption = options.some((o) =>
    o.label === 'Yes' || o.label === 'No' || CLAUDE_MENU_OPTIONS.some((w) => w.re.test(o.label)));
  if (!knownQuestion && !knownOption) return null;

  const affirmative = options.some((o) => AFFIRMATIVE_RE.test(o.label));
  const negative = options.some((o) => NEGATIVE_RE.test(o.label));
  const kind: AgentPrompt['kind'] =
    (affirmative && negative) || (question !== '' && PERMISSION_WORDS.test(question)) ? 'permission' : 'choice';
  return { kind, question: question || 'Waiting for an answer', options };
}


function parseCodexWrappedPermission(text: string): AgentPrompt | null | undefined {
  const raw = text.slice(-16000).split(/\r?\n/).slice(-100).map(line => line.replace(CHROME, ' '));
  const lines = raw.map(clean);
  const questionRe = /^(?:(?:Would you like|Do you want) to run (?:this|the following) command\?|Allow command\?|Run this command\?|Approve (?:this|the) (?:command|edit|change|tool)\?|Do you trust the contents.*\?)$/i;
  let questionAt = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (questionRe.test(lines[i])) { questionAt = i; break; }
  if (questionAt < 0) return undefined;
  const first = lines.findIndex((line, i) => i > questionAt && OPTION_RE.test(line));
  if (first < 0) return null;
  const options: AgentPromptOption[] = [];
  const carets: number[] = [];
  let continuationRows = 0;
  for (let i = first; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (/^(?:Press )?enter to (?:confirm|select)\b/i.test(line)) {
      if (lines.slice(i + 1).some(Boolean)) return null;
      break;
    }
    const match = OPTION_RE.exec(line);
    if (match) {
      if (Number(match[1]) !== options.length + 1 || options.length >= 20) return null;
      if (/^[❯>›*●]/.test(line)) carets.push(options.length);
      options.push({ index: Number(match[1]), keys: '', label: match[2] });
      continuationRows = 0;
    } else {
      if (!/^\s{2,}\S/.test(raw[i]) || /^[❯>›*●•]/.test(line) || ++continuationRows > 6) return null;
      const option = options.at(-1)!;
      if (option.label.length + line.length > 800) return null;
      option.label += ` ${line}`;
    }
  }
  if (options.length < 2 || carets.length !== 1) return null;
  return {
    kind: 'permission', question: lines[questionAt],
    detail: lines.slice(questionAt + 1, first).filter(Boolean).join('\n') || undefined,
    options: options.map((option, index) => ({ ...option, keys: selectorKeys(carets[0], index) })),
  };
}

function codexReturnedToInput(text: string): boolean {
  const lines = text.split(/\r?\n/).map(clean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (OPTION_RE.test(lines[i]) || permissionPatternFor('codex').test(lines[i])) return false;
    if (/^[›❯](?:\s|$)/.test(lines[i])) return true;
  }
  return false;
}

const CLAUDE_RULE_RE = /^─{10,}\s*$/;
const CLAUDE_FOOTER_RE = /^\s*(?:↑\/↓ to navigate\b.*)?\besc to cancel\s*$/;
/** What Claude Code writes under a question of its own, which is when the screen is worth reading for one. */
export const CLAUDE_QUESTION_RE = /(?:↑\/↓ to navigate|enter to select|space to toggle)|^\s*esc to cancel\s*$/m;
const cells = (text: string): number => [...text].reduce((sum, ch) => sum + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}]/u.test(ch) ? 2 : 1), 0);

/**
 * A question Claude Code asks the person itself (its AskUserQuestion), read from its screen: the question, and each
 * answer with what is written under it. `undefined` when no such question is on the screen, null when one is that
 * cannot be answered with one key (several answers to tick, or words being typed).
 *
 * An answer's own text may wrap, and what is written under it starts on a new line at the same column. The two are
 * told apart by the room that was left: a line that wraps is one whose next word no longer fitted.
 */
export function claudeQuestion(tail: string): AgentPrompt | null | undefined {
  const lines = tail.split(/\r?\n/).map((line) => line.replace(/\s+$/, ''));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  const foot = lines.length - 1;
  if (foot < 4 || !CLAUDE_FOOTER_RE.test(lines[foot])) return undefined;
  let rule = foot - 1;
  while (rule >= 0 && !CLAUDE_RULE_RE.test(lines[rule])) rule--;
  if (rule < 0 || !/^\s{1,3}Ask(?:\s+·\s|\s{2,})/.test(lines[rule + 1] ?? '')) return undefined;
  const reviewing = /\sSubmit$/.test(lines[rule + 1]);
  if (/space to toggle|enter to submit/.test(lines[foot])) return null;
  const width = cells(lines[rule]) - 2;

  const body = lines.slice(rule + 2, foot);
  const optionAt = (line: string) => /^\s{2}(❯|\s)\s(\d)\. (.*)$/.exec(line);
  const first = body.findIndex((line) => optionAt(line));
  if (first < 0) return null;
  const asked = body.slice(0, first).map((line) => line.replace(/^\s*(?:│\s?)?/, '').trim()).filter(Boolean);

  const options: AgentPromptOption[] = [];
  let carets = 0;
  let wraps = false;
  let before = '';
  for (const line of body.slice(first)) {
    if (!line.trim()) continue;
    const option = optionAt(line);
    if (option) {
      if (Number(option[2]) !== options.length + 1 || /^\[[ ✔x]\]/.test(option[3])) return null;
      if (option[1] === '❯') carets++;
      options.push({ index: options.length + 1, keys: option[2], label: option[3].trim() });
      wraps = true;
    } else {
      const text = line.trim();
      const last = options[options.length - 1];
      if (!/^\s{4,}/.test(line)) return null;
      // A sentence that ended on a full line is over: what follows it is what is written under the answer.
      wraps = wraps && cells(before) + 1 + cells(text.split(' ')[0]) > width && !(/[.!?]$/.test(before) && /^[\p{Lu}'"“]/u.test(text));
      if (wraps) last.label += ` ${text}`;
      else last.description = last.description ? `${last.description} ${text}` : text;
    }
    before = line;
  }
  if (options.length < 2 || carets !== 1) return null;
  if (reviewing && options.length === 2 && options[0].label === 'Submit answers') {
    return { kind: 'choice', question: 'Send these answers?', detail: asked.map((line) => line.replace(/:\s{2,}/, ': ')).join(' · ') || undefined, options };
  }
  const last = options[options.length - 1];
  if (last.label === 'Type something else') last.typed = true;
  return { kind: 'choice', question: asked.join(' ') || 'Waiting for an answer', options };
}

export const FOLDER_TRUST_QUESTION = 'Is this a project you created or one you trust?';

function knownDialog(prompt: AgentPrompt, tail: string): AgentPrompt {
  const labels = prompt.options.map((o) => o.label.trim());
  const trust = prompt.options.some((o) => CONSENT_TRUST.re.test(o.label))
    || (labels.some((l) => /^Yes,\s*proceed$/i.test(l)) && labels.some((l) => /^No,\s*exit$/i.test(l))
      && /one\s+you\s+trust\?|trust\s+the\s+(?:files|contents)\s+(?:in|of)\s+this\s+folder/i.test(tail.slice(-1500)));
  return trust ? { ...prompt, question: FOLDER_TRUST_QUESTION, detail: undefined } : prompt;
}

export function promptForTail(tail: string, cliId?: string | null): AgentPrompt | null {
  if (cliId === 'claude') {
    const asked = claudeQuestion(tail);
    if (asked !== undefined) return asked;
  }
  if (cliId === 'codex' && codexReturnedToInput(tail)) return null;
  const codexMenu = cliId === 'codex' ? parseCodexWrappedPermission(tail) : undefined;
  const raw = codexMenu === undefined ? parseAgentPrompt(tail) : codexMenu;
  const parsed = raw ? knownDialog(raw, tail) : raw;
  if (parsed) {
    if (cliId === 'codex' && parsed.options.every((o) => o.index > 0)) {
      const rows = tail.split(/\r?\n/).map(clean).filter((line) => OPTION_RE.test(line)).slice(-parsed.options.length);
      const caret = rows.findIndex((line) => /^[❯>›*]/.test(line));
      if (caret >= 0 && rows.filter((line) => /^[❯>›*]/.test(line)).length === 1) {
        return { ...parsed, options: parsed.options.map((o, i) => ({ ...o, keys: selectorKeys(caret, i) })) };
      }
    }
    if (cliId === 'gemini') return { ...parsed, options: parsed.options.map((o) => ({
      ...o, keys: /^\d{1,2}\r$/.test(o.keys) ? o.keys.slice(0, -1) : o.keys,
    })) };
    return parsed;
  }
  if (!permissionPatternFor(cliId).test(tail)) return null;
  return permissionMenuMarker(getAgentCli(cliId ?? undefined)?.name);
}

export function permissionMenuMarker(cliName?: string): AgentPrompt {
  return {
    kind: 'permission',
    question: `${cliName?.trim() || 'The agent'} is waiting on a permission menu`,
    options: [],
  };
}

const CONSENT_OPTION_RE = /I\s*accept|I\s*trust/i;

export function pickAutoAcceptOption(prompt: AgentPrompt | null): AgentPromptOption | null {
  if (!prompt || prompt.kind !== 'permission') return null;
  const usable = prompt.options.filter(
    (o) => !NEGATIVE_RE.test(o.label) && !CONSENT_OPTION_RE.test(o.label));
  const remembered = usable.find((o) => REMEMBER_RE.test(o.label) && AFFIRMATIVE_RE.test(o.label));
  if (remembered) return remembered;
  const plainYes = usable.find((o) => AFFIRMATIVE_RE.test(o.label));
  return plainYes ?? null;
}

export function isNegativeOption(option: AgentPromptOption): boolean {
  return NEGATIVE_RE.test(option.label);
}

const LASTING_RE = /(?:this session|for the session|from now on|all future|always|permanent|do not ask|don't ask|never ask)/i;

export function pickOneTimeOption(prompt: AgentPrompt | null): AgentPromptOption | null {
  if (!prompt || prompt.kind !== 'permission') return null;
  return prompt.options.find(o => AFFIRMATIVE_RE.test(o.label)
    && !NEGATIVE_RE.test(o.label) && !REMEMBER_RE.test(o.label)
    && !CONSENT_OPTION_RE.test(o.label)
    && !LASTING_RE.test(o.label)) ?? null;
}

export function pickAlwaysOption(prompt: AgentPrompt | null): AgentPromptOption | null {
  if (!prompt || prompt.kind !== 'permission') return null;
  return prompt.options.find(o => AFFIRMATIVE_RE.test(o.label) && (REMEMBER_RE.test(o.label) || LASTING_RE.test(o.label))
    && !NEGATIVE_RE.test(o.label) && !CONSENT_OPTION_RE.test(o.label)) ?? null;
}
