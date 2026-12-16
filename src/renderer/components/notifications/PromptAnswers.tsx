import React, { useEffect, useState } from 'react';
import { isNegativeOption, type AgentPromptOption } from '../../../shared/agent-prompt';
import type { PermissionNotification } from '../../lib/permission-consent';
import { browserDevice } from '../../lib/browser-places';
import { BrowserAnswer, useBrowserAnswers } from './BrowserAnswer';
import './prompt-answers.css';

type Status = 'ready' | 'stale' | 'failed';

/**
 * A question an agent CLI asks in its terminal, answered from any GUI: what it asks, what it wants to run, and every
 * option the CLI offers, the approving ones too. The answer is sent only while the terminal still shows the same question.
 */
export const PromptAnswers: React.FC<{
  notification: PermissionNotification;
  /** Checked again right before an answer is sent; false means the request is no longer this GUI's to answer. */
  guard?: () => boolean;
  onSent?: (option: AgentPromptOption) => void;
  /** An answer that takes words was picked: they are typed in the terminal, so this shows it. */
  onTyped?: () => void;
  /** Hides the question when the surface shows it itself. */
  hideQuestion?: boolean;
  className?: string;
}> = ({ notification: n, guard, onSent, onTyped, hideQuestion, className }) => {
  const [pending, setPending] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>('ready');
  useEffect(() => { setPending(null); setStatus('ready'); }, [n.promptId]);
  const prompt = n.prompt;
  const browsers = useBrowserAnswers(prompt?.options);
  if (!prompt) return null;
  const permission = prompt.kind === 'permission';
  const yes = permission ? prompt.options.findIndex(option => !isNegativeOption(option)) : -1;
  const blocked = pending !== null || status !== 'ready' || !!n.promptError;

  const answer = async (index: number) => {
    if (blocked) return;
    if (guard && !guard()) { setStatus('stale'); return; }
    setPending(index);
    const { answerPromptOption } = await import('../../lib/permission-consent');
    const result = await answerPromptOption(n, index).catch(() => 'failed' as const);
    setPending(null);
    if (result === 'sent') { onSent?.(prompt.options[index]); if (prompt.options[index].typed) onTyped?.(); }
    else setStatus(result);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing || !/^[1-9]$/.test(e.key)) return;
    const index = Number(e.key) - 1;
    if (index < prompt.options.length) { e.preventDefault(); e.stopPropagation(); void answer(index); }
  };

  const problem = n.promptError || (status === 'stale' ? 'The question changed. Open the terminal to see what it asks now.'
    : status === 'failed' ? 'The answer was not confirmed. Open the terminal to check.' : '');
  return <div className={`prompt-answers${className ? ' ' + className : ''}`} onKeyDown={onKeyDown}>
    {!hideQuestion && <p className="prompt-answers-question">{prompt.question}</p>}
    {prompt.detail && <pre className="prompt-answers-detail">{prompt.detail.split(' · ').join('\n')}</pre>}
    <div className="prompt-answers-options" role="group" aria-label="Answers">
      {prompt.options.map((option, i) => <button type="button" key={`${i}-${option.label}`} disabled={blocked} aria-busy={pending === i || undefined}
        className={`prompt-answer${browsers && browserDevice(option) ? ' prompt-answer--browser' : ''}${i === yes ? ' prompt-answer--yes' : ''}${permission && isNegativeOption(option) ? ' prompt-answer--no' : ''}`}
        onClick={() => void answer(i)}>
        <span className="prompt-answer-key" aria-hidden="true">{i + 1}</span>
        {pending !== i && browsers && browserDevice(option) ? <BrowserAnswer option={option} answers={browsers} />
          : <span className="prompt-answer-label">{pending === i ? 'Sending…' : option.label}
            {pending !== i && option.description && <small>{option.description}</small>}</span>}
      </button>)}
    </div>
    {problem && <p className="prompt-answers-problem" role="alert">{problem}</p>}
  </div>;
};
