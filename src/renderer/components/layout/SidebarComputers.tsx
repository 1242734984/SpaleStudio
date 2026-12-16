import React, { useState } from 'react';
import { ChevronDown, Laptop, Monitor } from 'lucide-react';
import type { OtherComputer, OtherSpace } from '../../../shared/types';
import { useOtherSpaces } from '../../lib/other-spaces';
import { sshComputer } from '../../stores/ssh-computers-store';
import { useDestinationStore } from '../../stores/destination-store';
import { useRemoteStudio } from '../workspace/RemoteStudio';
import { KindMark } from './home-marks';
import './sidebar-computers.css';

const FOLDED = 'spalestudio.sidebar.foldedComputers';
function readFolded(): string[] {
  try { const kept = JSON.parse(localStorage.getItem(FOLDED) ?? '[]'); return Array.isArray(kept) ? kept.filter((one) => typeof one === 'string') : []; } catch { return []; }
}

/** The computers that answered: the ones whose SpaleSpaces the sidebar can show. */
export const useComputersOn = (): OtherComputer[] => {
  const computers = useOtherSpaces((s) => s.computers);
  return computers.filter((one) => one.state === 'on');
};

const openSpace = (computer: OtherComputer, space?: OtherSpace) => {
  const saved = sshComputer(computer.id);
  if (!saved) return;
  useDestinationStore.getState().close();
  useRemoteStudio.getState().open(saved, space);
};

/** Over the SpaleSpaces of this computer, once there are others beside them. */
export const ThisComputer: React.FC = () => (
  <div className="sb-computer is-here" role="presentation">
    <span className="sb-computer-mark" aria-hidden="true"><Laptop size={12} strokeWidth={2} /></span>
    <span className="sb-computer-name">This computer</span>
  </div>
);

/** On a SpaleSpace of this computer whose terminals are all on another one over ssh. */
export const RunsOn: React.FC<{ computer: string }> = ({ computer }) => (
  <span className="sb-runs-on" title={`Its terminals are on ${computer}, over ssh`}>
    <Monitor size={10} strokeWidth={2} aria-hidden="true" />
    <span>{computer}</span>
  </span>
);

const counted = (space: OtherSpace) => (space.terminals.length === 1 ? '1 terminal' : `${space.terminals.length} terminals`);

export const OtherComputers: React.FC<{
  collapsed: boolean;
  onTip: (target: HTMLElement, name: string, detail: string | null) => void;
  onTipGone: () => void;
}> = ({ collapsed, onTip, onTipGone }) => {
  const computers = useComputersOn();
  const [folded, setFolded] = useState<string[]>(readFolded);
  const fold = (id: string) => setFolded((all) => {
    const next = all.includes(id) ? all.filter((one) => one !== id) : [...all, id];
    try { localStorage.setItem(FOLDED, JSON.stringify(next)); } catch { /* it is only remembered for next time */ }
    return next;
  });

  if (collapsed) {
    return (
      <>
        {computers.map((computer) => {
          const names = computer.spaces.map((space) => space.name).join(', ') || 'No SpaleSpace open';
          const tip = (e: React.SyntheticEvent<HTMLElement>) => onTip(e.currentTarget, computer.name, names);
          return (
            <button key={computer.id} type="button" className="sb-computer-tile" aria-label={`SpaleSpaces on ${computer.name}: ${names}`}
              onClick={() => openSpace(computer)} onMouseEnter={tip} onMouseLeave={onTipGone} onFocus={tip} onBlur={onTipGone}>
              <Monitor size={16} strokeWidth={1.8} />
              {computer.spaces.length > 0 && <span className="sb-computer-count">{computer.spaces.length}</span>}
            </button>
          );
        })}
      </>
    );
  }

  return (
    <>
      {computers.map((computer) => {
        const open = !folded.includes(computer.id);
        return (
          <div key={computer.id} className="sb-computer-group" role="group" aria-label={`SpaleSpaces on ${computer.name}`}>
            <button type="button" className={`sb-computer is-other${open ? ' is-open' : ''}`} aria-expanded={open} onClick={() => fold(computer.id)}
              title={open ? `Hide the SpaleSpaces on ${computer.name}` : `Show the SpaleSpaces on ${computer.name}`}>
              <span className="sb-computer-mark" aria-hidden="true"><Monitor size={12} strokeWidth={2} /><i /></span>
              <span className="sb-computer-name">{computer.name}</span>
              <span className="sb-computer-said">{computer.spaces.length === 0 ? 'nothing open' : open ? '' : computer.spaces.length}</span>
              {computer.spaces.length > 0 && <ChevronDown className="sb-computer-fold" size={12} strokeWidth={2} aria-hidden="true" />}
            </button>
            {open && computer.spaces.map((space) => (
              <button key={space.id} type="button" className="sb-elsewhere" onClick={() => openSpace(computer, space)}
                title={`${space.name}\nOn ${computer.name} · ${counted(space)}`}>
                <span className="sb-row-icon" aria-hidden="true"><KindMark kind="space" size={16} /></span>
                <span className="sb-elsewhere-name">{space.name}</span>
                {space.terminals.length > 1 && <span className="sb-elsewhere-count" aria-label={counted(space)}>{space.terminals.length}</span>}
              </button>
            ))}
          </div>
        );
      })}
    </>
  );
};
