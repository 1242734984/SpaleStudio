import React, { useEffect, useState } from 'react';
import { KeyRound, LockKeyhole, Monitor, Plus, Server, Terminal as TerminalIcon, X } from 'lucide-react';
import { AGENT_CLIS } from '../../../shared/agent-clis';
import { OpenMark, SshMark, openMarkKind } from '../layout/open-marks';
import { SshComputerForm } from './SshComputerForm';
import { SshAccountAsk } from './SshAccountAsk';
import { SshFinder } from './SshFinder';
import { forgetSshComputer, setSshComputerAdmin, useSshComputers } from '../../stores/ssh-computers-store';
import { useSshPanelStore } from '../../stores/ssh-panel-store';
import { SSH_PLAIN, computerAddress, type SshComputer } from '../../lib/ssh-computers';
import { cliDisplayName, type CliNameMap } from '../../lib/cli-names';
import { newCustomId, sshRow, sshRowLabel, type CustomCommand } from './AgentAllocator';

export interface SshComputersSectionProps {
  rows: CustomCommand[];
  onRowsChange: (next: CustomCommand[]) => void;
  allocation: Record<string, number>;
  onDropShells: (ids: string[]) => void;
  names: CliNameMap;
  isMissing: (cliId: string) => boolean;
  renderStepper: (row: CustomCommand, label: string, enabled: boolean) => React.ReactNode;
  onAddShell: (id: string) => void;
}

export const SshComputersSection: React.FC<SshComputersSectionProps> = ({
  rows, onRowsChange, allocation, onDropShells, names, isMissing, renderStepper, onAddShell,
}) => {
  const computers = useSshComputers();
  const openPanel = useSshPanelStore((s) => s.open);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<{ name: string; address: string } | null>(null);
  const [confirmForget, setConfirmForget] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmForget) return undefined;
    const timer = setTimeout(() => setConfirmForget(null), 3500);
    return () => clearTimeout(timer);
  }, [confirmForget]);

  const sshRows = rows.filter((row) => row.ssh);
  const removeRows = (ids: string[]) => {
    onDropShells(ids);
    onRowsChange(rows.filter((row) => !ids.includes(row.id)));
  };
  const setCli = (row: CustomCommand, cli: string) =>
    onRowsChange(rows.map((r) => (r.id === row.id ? sshRow(row.id, { ...row.ssh!, cli }, computers) : r)));
  const addRun = (computer: SshComputer, list: SshComputer[] = computers) => {
    const used = new Set(sshRows.filter((row) => row.ssh!.computer === computer.id).map((row) => row.ssh!.cli));
    const cli = AGENT_CLIS.find((a) => !a.extra && !isMissing(a.id) && !used.has(a.id))?.id ?? SSH_PLAIN;
    const id = newCustomId(rows);
    onRowsChange([...rows, sshRow(id, { computer: computer.id, cli }, list)]);
    onAddShell(id);
  };
  const forget = (computer: SshComputer) => {
    if (confirmForget !== computer.id) { setConfirmForget(computer.id); return; }
    setConfirmForget(null);
    removeRows(sshRows.filter((row) => row.ssh!.computer === computer.id).map((row) => row.id));
    void forgetSshComputer(computer.id);
  };
  const orphans = sshRows.filter((row) => !computers.some((c) => c.id === row.ssh!.computer));

  const run = (row: CustomCommand) => {
    const label = sshRowLabel(row, computers, (id) => cliDisplayName(id, names));
    const computer = computers.find((c) => c.id === row.ssh!.computer);
    const cli = row.ssh!.cli;
    return (
      <div key={row.id} className={`sshc-run${(allocation[row.id] ?? 0) > 0 ? ' is-used' : ''}`}>
        <span className="sshc-run-mark" aria-hidden="true">
          {cli === SSH_PLAIN ? <TerminalIcon size={15} strokeWidth={1.9} /> : <OpenMark kind={openMarkKind(cli)} size={16} />}
        </span>
        <select className="sshc-pick" value={cli} aria-label={`What runs on ${computer?.name ?? 'this computer'}`} onChange={(e) => setCli(row, e.target.value)}>
          <option value={SSH_PLAIN}>Shell, no agent</option>
          {AGENT_CLIS.map((a) => <option key={a.id} value={a.id}>{cliDisplayName(a.id, names)}</option>)}
        </select>
        {renderStepper(row, label, !!computer)}
        <button type="button" className="sshc-icon" onClick={() => removeRows([row.id])} title="Remove" aria-label={`Remove ${label}`}>
          <X size={13} strokeWidth={2} />
        </button>
      </div>
    );
  };

  return (
    <div className="stg-own sshc">
      <div className="stg-rule" />
      <span className="stg-label sshc-title"><Monitor size={14} strokeWidth={2} />On another computer</span>

      {computers.length === 0 && !adding && (
        <div className="sshc-empty">
          <span className="sshc-empty-art" aria-hidden="true">
            <Monitor size={22} strokeWidth={1.7} />
            <SshMark size={20} />
            <Monitor size={22} strokeWidth={1.7} />
          </span>
          <b>Work on your other computers</b>
          <span>Save a computer you reach with ssh. Its shells and agents then open here, beside the rest.</span>
          <button type="button" className="stg-btn is-primary" onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={2.2} />Add a computer
          </button>
        </div>
      )}

      {computers.map((computer) => {
        const mine = sshRows.filter((row) => row.ssh!.computer === computer.id);
        const confirming = confirmForget === computer.id;
        return (
          <div key={computer.id} className={`sshc-card${mine.some((row) => (allocation[row.id] ?? 0) > 0) ? ' is-used' : ''}`}>
            <div className="sshc-card-hd">
              <span className="sshc-glyph" aria-hidden="true"><Monitor size={16} strokeWidth={1.8} /></span>
              <span className="sshc-id">
                <b>{computer.name}</b>
                <code>{computerAddress(computer)}</code>
              </span>
              {computer.password && <span className="sshc-lock" title="Its password is saved"><LockKeyhole size={12} /></span>}
              <button type="button" className={`sshc-forget${confirming ? ' is-confirm' : ''}`} onClick={() => forget(computer)}
                title={confirming ? undefined : `Forget ${computer.name}${computer.password ? ' and its password' : ''}`}>
                {confirming ? 'Forget it?' : 'Forget'}
              </button>
            </div>
            <SshAccountAsk computer={computer} />
            <label className="sshc-own" title="The shells there are an administrator's. Allow administrator terminals once in Settings > SSH on that computer.">
              <input type="checkbox" checked={!!computer.admin} onChange={(e) => { void setSshComputerAdmin(computer.id, e.target.checked); }} />
              <span>As administrator</span>
            </label>
            {mine.length > 0 && <div className="sshc-runs">{mine.map(run)}</div>}
            <button type="button" className="sshc-add-run" onClick={() => addRun(computer)}>
              <Plus size={13} strokeWidth={2.2} />
              {mine.length ? 'Run something else here' : 'Open shells or agents here'}
            </button>
          </div>
        );
      })}

      {orphans.length > 0 && (
        <div className="sshc-card is-gone">
          <div className="sshc-card-hd">
            <span className="sshc-glyph" aria-hidden="true"><Monitor size={16} strokeWidth={1.8} /></span>
            <span className="sshc-id"><b>A computer that is no longer saved</b><code>Remove these, or save it again</code></span>
          </div>
          <div className="sshc-runs">{orphans.map(run)}</div>
        </div>
      )}

      {adding ? (
        <SshComputerForm
          key={picked ? picked.address : 'typed'}
          initial={picked ?? undefined}
          onSaved={(computer) => { setAdding(false); setPicked(null); addRun(computer, [...computers, computer]); }}
          onCancel={() => { setAdding(false); setPicked(null); }}
        />
      ) : computers.length > 0 && (
        <button type="button" className="stg-btn sshc-add" onClick={() => setAdding(true)}>
          <Plus size={14} strokeWidth={2.2} />Add a computer
        </button>
      )}
      <SshFinder auto onPick={(found) => { setPicked(found); setAdding(true); }} />

      <div className="sshc-tools">
        <button type="button" className="sshc-tool" onClick={() => openPanel('key')}>
          <KeyRound size={16} />
          <span><b>Make an SSH key</b><i>Sign in without a password</i></span>
        </button>
        <button type="button" className="sshc-tool" onClick={() => openPanel('host')}>
          <Server size={16} />
          <span><b>Host this computer</b><i>Let your other computers in</i></span>
        </button>
      </div>
    </div>
  );
};
