import React, { useCallback, useEffect, useState } from 'react';
import { Monitor, Plus, RefreshCw, Smartphone } from 'lucide-react';
import { setSshComputerUser, settleSshAccount, sshComputers, useSshComputers } from '../../stores/ssh-computers-store';
import type { SshFound } from '../../../shared/types';
import { cardNetworksHere, CARD_NETWORKS, listed } from '../../lib/ssh-card-networks';
import './ssh-finder.css';


export const LOOKING = `Looking on ${listed(['Tailscale', ...CARD_NETWORKS.map((card) => card.name)], 'and')} and your private networks…`;

// Looking again does not knock again on a computer that turned the account away.
const turnedAway = new Set<string>();

export function useSshDiscovery(auto: boolean) {
  const [found, setFound] = useState<SshFound[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [note, setNote] = useState('');

  const look = useCallback(async () => {
    if (!window.spalestudio.sshDiscover) { setNote('This build cannot look for computers.'); return; }
    setLooking(true);
    setNote('');
    try {
      const r = await window.spalestudio.sshDiscover();
      setFound(r.found);
      for (const computer of sshComputers()) {
        if (computer.user) continue;
        const here = r.found.filter((f) => sameComputer(computer, f));
        const user = here.find((f) => f.user)?.user;
        const key = `${computer.id} ${computer.host}`;
        if (user) void setSshComputerUser(computer.id, user);
        else if (here.some((f) => f.ssh) && !turnedAway.has(key)) {
          void settleSshAccount(computer.id).then((told) => { if (told?.state === 'refused') turnedAway.add(key); });
        }
      }
      if (!r.found.length) {
        const tailOn = r.tailscale.installed && !!r.tailscale.running;
        const on = [...(tailOn ? ['tailnet'] : []), ...cardNetworksHere(r).filter((card) => card.on).map((card) => `${card.name} network`)];
        setNote(on.length
          ? `Nothing else is on right now on your ${on.join(', your ')} or your private networks.`
          : `Nothing found on your private networks. Turn on ${listed(['Tailscale', ...CARD_NETWORKS.map((card) => card.name)], 'or')} to see your other computers anywhere.`);
      }
    } catch {
      setNote('Looking for computers did not work. Try again.');
    } finally {
      setLooking(false);
    }
  }, []);

  useEffect(() => { if (auto) void look(); }, [auto, look]);
  return { found, looking, note, look };
}

export const sameComputer = (c: { host: string }, f: SshFound) => c.host === f.address
  || (!!f.dns && c.host.toLowerCase() === f.dns.toLowerCase()) || (!!f.name && c.host.toLowerCase() === f.name.toLowerCase());

export const SshFinder: React.FC<{
  onPick: (found: { name: string; address: string }) => void;
  auto?: boolean;
}> = ({ onPick, auto = false }) => {
  const saved = useSshComputers();
  const { found, looking, note, look } = useSshDiscovery(auto);

  const known = (f: SshFound) => saved.some((c) => sameComputer(c, f));
  const list = (found ?? []).filter((f) => !known(f));

  return (
    <div className="sshf">
      <div className="sshf-hd">
        <span className="sshf-title">On your networks now</span>
        <button type="button" className="stg-btn is-ghost sshf-look" disabled={looking} onClick={() => void look()}>
          <RefreshCw size={13} strokeWidth={2} className={looking ? 'is-spinning' : undefined} />
          {looking ? 'Looking…' : found ? 'Look again' : 'Find computers'}
        </button>
      </div>
      {list.length > 0 && (
        <ul className="sshf-list">
          {list.map((f) => (
            <li key={`${f.source}:${f.address}`} className={`sshf-row${f.ssh ? '' : ' is-off'}`}>
              <span className="sshf-glyph" aria-hidden="true">
                {/android|ios/i.test(f.os ?? '') ? <Smartphone size={14} strokeWidth={1.8} /> : <Monitor size={14} strokeWidth={1.8} />}
              </span>
              <span className="sshf-id">
                <span className="sshf-name">
                  <b>{f.name || f.address}</b>
                  {f.studio && <span className="sshf-tag is-studio">SpaleStudio</span>}
                  {!f.ssh && <span className="sshf-tag">ssh off</span>}
                </span>
                <code>{f.user ? `${f.user}@` : ''}{f.address} · {f.network}</code>
              </span>
              <button type="button" className="stg-btn sshf-add" onClick={() => onPick({ name: f.name || f.address, address: f.user ? `${f.user}@${f.address}` : f.address })}
                title={f.ssh ? `Add ${f.name || f.address}` : 'Its ssh server is off. Turn on Host this computer there first.'}>
                <Plus size={13} strokeWidth={2.2} />Add
              </button>
            </li>
          ))}
        </ul>
      )}
      {looking && !found && <p className="sshf-note">{LOOKING}</p>}
      {note && <p className="sshf-note">{note}</p>}
      {found && list.length === 0 && !note && <p className="sshf-note">Every computer that is on is already saved.</p>}
    </div>
  );
};
