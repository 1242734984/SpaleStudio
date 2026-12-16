import React, { useEffect } from 'react';
import { KeyRound, Monitor, PanelLeft, RefreshCw } from 'lucide-react';
import type { OtherComputer } from '../../../shared/types';
import { lookForOtherSpaces, useOtherSpaces } from '../../lib/other-spaces';
import { useSettingsStore } from '../../stores/settings-store';

const Told: React.FC<{ computer: OtherComputer }> = ({ computer }) => {
  const many = computer.spaces.length;
  const names = computer.spaces.map((space) => space.name).join(', ');
  if (computer.state === 'on') return many === 0 ? <>Connected. No SpaleSpace is open there.</> : many === 1 ? <>1 SpaleSpace open: {names}</> : <>{many} SpaleSpaces open: {names}</>;
  if (computer.state === 'off') return <>Off, or out of reach now.</>;
  if (computer.state === 'old') return <>Update SpaleStudio there to see its SpaleSpaces.</>;
  if (computer.state === 'none') return <>No SpaleStudio there.</>;
  if (computer.state === 'refused') return <>It did not take this computer’s sign-in. Add your key there, or save its password here.</>;
  return <>SpaleStudio is closed there.</>;
};

/** Settings → SSH: whether the sidebar also shows what is open on the saved computers, and what each one said. */
export const OtherSpacesSection: React.FC = () => {
  const on = useSettingsStore((s) => s.settings.otherComputersSpaces !== false);
  const computers = useOtherSpaces((s) => s.computers);
  const looking = useOtherSpaces((s) => s.looking);
  useEffect(() => { if (on) void lookForOtherSpaces(); }, [on]);
  return (
    <section className="sss-sec">
      <header className="sss-sec-hd">
        <h3>SpaleSpaces on your computers</h3>
        {on && (
          <span className="sss-hd-acts">
            <button type="button" className="sss-btn is-ghost" disabled={looking} onClick={() => void lookForOtherSpaces(true)}>
              <RefreshCw size={13} className={looking ? 'is-spinning' : undefined} />{looking ? 'Asking…' : 'Ask again'}
            </button>
          </span>
        )}
      </header>
      <div className="sss-list">
        <label className="sss-line is-toggle">
          <span className="sss-glyph" aria-hidden="true"><PanelLeft size={14} strokeWidth={1.8} /></span>
          <span className="sss-id">
            <b>Show them on the left, by computer</b>
            <span className="sss-hint">Yours stand under This computer, the others under the name of the computer they are open on. Press one to open it here.</span>
          </span>
          <input type="checkbox" className="sss-switch" checked={on} aria-label="Show the SpaleSpaces of your other computers"
            onChange={(e) => void useSettingsStore.getState().updateSettings({ otherComputersSpaces: e.target.checked })} />
        </label>
        {on && computers.map((computer) => (
          <div key={computer.id} className="sss-line" data-state={computer.state}>
            <span className={`sss-glyph${computer.state === 'on' ? ' is-on' : ''}`} aria-hidden="true"><Monitor size={14} strokeWidth={1.8} /><i /></span>
            <span className="sss-id">
              <b>{computer.name}</b>
              <span className="sss-hint"><Told computer={computer} /></span>
            </span>
          </div>
        ))}
        {on && (
          <div className="sss-line">
            <span className="sss-glyph" aria-hidden="true"><KeyRound size={14} strokeWidth={1.8} /></span>
            <span className="sss-id">
              <b>Only computers you connected</b>
              <span className="sss-hint">Each is asked over ssh with your own sign-in, and answers only to the secret token its SpaleStudio makes anew at every start. Nobody else on the network can ask.</span>
            </span>
          </div>
        )}
      </div>
    </section>
  );
};
