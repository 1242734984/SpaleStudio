import React, { useEffect, useState } from 'react';
import { Globe2, Laptop, Monitor } from 'lucide-react';
import type { BrowserPlace, BrowserPlaces } from '../../../shared/types';
import type { AgentPromptOption } from '../../../shared/agent-prompt';
import { browserDevice, browserWords, findBrowserPlaces } from '../../lib/browser-places';
import './browser-answer.css';

/** The browsers' own colours and shapes, drawn small: recognised at 20 px, and nothing to load. */
const MARKS: Record<string, React.ReactNode> = {
  Chrome: <>
    <path d="M12 12 3.34 7A10 10 0 0 1 20.66 7Z" fill="#ea4335" /><path d="M12 12 20.66 7A10 10 0 0 1 12 22Z" fill="#fbbc05" /><path d="M12 12v10A10 10 0 0 1 3.34 7Z" fill="#34a853" />
    <circle cx="12" cy="12" r="5" fill="#fff" /><circle cx="12" cy="12" r="3.9" fill="#4285f4" />
  </>,
  Brave: <>
    <path d="M12 1.8 8.4 2.3 6.9 4 4.6 4.3 3.6 7l.7 2.2-.3 1.6 2 7.2 2 2.1L12 22.4l4-2.3 2-2.1 2-7.2-.3-1.6.7-2.2-1-2.7L17.1 4l-1.5-1.7Z" fill="#fb542b" />
    <path d="m12 6.6 3.2-.7 2 2.6-.6 2.1-2 1.9.8 1.3-1.8 1.5L12 17.6l-1.6-2.3-1.8-1.5.8-1.3-2-1.9-.6-2.1 2-2.6Z" fill="#fff" />
  </>,
  Edge: <>
    <path d="M2.2 13.4C1.7 7 6.4 2 12.3 2 18 2 22 6 22 10.3c0 3-2.2 5.2-5.3 5.2-2.3 0-3.2-.9-3.2-1.7 0-.6.7-.9.7-2.2 0-1.8-1.7-3.5-4.4-3.5-3.7 0-6.7 2.5-7.6 5.3Z" fill="#35c1b1" />
    <path d="M2.2 13.4C2.6 18.2 6.7 22 12 22c3.3 0 6.1-1.5 7.9-3.7-1.2.5-2.5.8-4 .8-4.3 0-7.5-2.7-7.5-6 0-1.9 1-3.4 2.4-4.3-4.3-.5-7.9 1.9-8.6 4.6Z" fill="#0c73d0" />
  </>,
  Opera: <path fillRule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 3.6c2.3 0 3.9 2.7 3.9 6.4s-1.6 6.4-3.9 6.4S8.1 15.7 8.1 12 9.7 5.6 12 5.6Z" fill="#ff1b2d" />,
  Vivaldi: <>
    <path d="M12 2c7.8 0 10 2.2 10 10s-2.2 10-10 10S2 19.8 2 12 4.2 2 12 2Z" fill="#ef3939" />
    <path d="m7 8.3 4.2 7.6c.4.7 1.3.7 1.7 0l2.5-4.5" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" /><circle cx="16.3" cy="8.7" r="1.7" fill="#fff" />
  </>,
};

export const BrowserMark: React.FC<{ browser?: string; size?: number }> = ({ browser, size = 20 }) => {
  const mark = browser ? MARKS[browser] : undefined;
  return mark
    ? <svg className="browser-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">{mark}</svg>
    : <Globe2 className="browser-mark browser-mark--any" size={size} aria-hidden="true" />;
};

/** The browsers behind the answers of a question, by their id; null for a question that is about something else. */
export function useBrowserAnswers(options: readonly AgentPromptOption[] | undefined): { places: BrowserPlaces | null; whole: boolean } | null {
  const devices = (options ?? []).map(browserDevice).filter(Boolean).join();
  const [found, setFound] = useState<{ for: string; places: BrowserPlaces; whole: boolean } | null>(null);
  useEffect(() => {
    if (!devices) return undefined;
    let live = true;
    void findBrowserPlaces((places, whole) => { if (live) setFound({ for: devices, places, whole }); });
    return () => { live = false; };
  }, [devices]);
  if (!devices) return null;
  return found?.for === devices ? found : { places: null, whole: false };
}

/** One browser as an answer: which browser, on which computer, and the page it has in front. */
export const BrowserAnswer: React.FC<{ option: AgentPromptOption; answers: NonNullable<ReturnType<typeof useBrowserAnswers>> }> = ({ option, answers }) => {
  const device = browserDevice(option);
  const place: BrowserPlace | undefined = answers.places?.browsers.find((one) => one.device === device);
  const looking = !answers.whole;
  if (!place) {
    const silent = answers.places?.silent ?? [];
    const note = looking ? '' : !silent.length ? 'No connected computer knows this browser'
      : silent.some((one) => one.why === 'old') ? `Update SpaleStudio on ${silent.filter((one) => one.why === 'old').map((one) => one.computer).join(', ')} to see its name`
        : `${silent.map((one) => one.computer).join(', ')} did not answer`;
    return <>
      <BrowserMark />
      <span className="browser-answer">
        <span className="browser-answer-name">{browserWords(option) || option.label}</span>
        <span className="browser-answer-computer"><Monitor size={11} aria-hidden="true" />{looking ? 'Looking…' : 'Another computer'}</span>
        {looking ? <span className="browser-answer-wait" aria-hidden="true" /> : <span className="browser-answer-tab browser-answer-tab--note" title={note}>{note}</span>}
      </span>
    </>;
  }
  return <>
    <BrowserMark browser={place.browser} />
    <span className="browser-answer">
      <span className="browser-answer-name">{place.browser}{place.profile && <small>{place.profile}</small>}</span>
      <span className={`browser-answer-computer${place.here ? ' is-here' : ''}`} title={place.here ? `This computer, ${place.computer}` : place.computer}>
        {place.here ? <Laptop size={11} aria-hidden="true" /> : <Monitor size={11} aria-hidden="true" />}{place.here ? 'This computer' : place.computer}
      </span>
      {place.tab ? <span className="browser-answer-tab" title={place.tab}>{place.tab}</span>
        : looking && !place.here ? <span className="browser-answer-wait" aria-hidden="true" />
          : <span className="browser-answer-tab browser-answer-tab--note">{place.here ? 'No page to show' : 'Its page is not known'}</span>}
    </span>
  </>;
};
