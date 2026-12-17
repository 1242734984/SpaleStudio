import React, { useMemo, useState } from 'react';
import type { SshComputer } from '../../lib/ssh-computers';
import { planSpaceEdit, type LiveShell } from '../../lib/space-edit-plan';
import { foldersOn, rememberFolderOn } from '../../lib/space-on-computer';
import { POWERSHELL_BUCKET } from '../../lib/powershell';
import { rememberSkipPermissions, rememberSpaceApproval, rememberedSkipPermissions, rememberedSpaceApproval } from '../../lib/skip-permissions-memory';
import { getAgentCli } from '../../../shared/agent-clis';
import { pickFolder } from '../common/FolderPicker';
import { isCustomBucket } from './AgentAllocator';
import { WorkspaceEditor } from './WorkspaceEditor';
import { seedFromLive } from './seed-shells';
import { reason, type Call, type ThereSession } from './RemoteTiles';

/** What a terminal there was opened to run from this menu: its SpaleStudio only says that it is a terminal. */
const ranThere = new Map<string, Pick<LiveShell, 'command' | 'powershell'>>();
const shellOf = (session: ThereSession): LiveShell => ({ id: session.id, ...(session.cliId ? { cliId: session.cliId } : ranThere.get(session.id)) });

/** From this release on the other side renames its SpaleSpace, brings it to the front and starts an agent with the permissions asked for. */
export function canEditFully(version: string | undefined): boolean {
  const [major = 0, minor = 0, patch = 0] = (version ?? '').split('.').map((part) => parseInt(part, 10) || 0);
  return major !== 1 ? major > 1 : minor !== 8 ? minor > 8 : patch >= 96;
}

/** The same menu as Edit SpaleSpace, for one that is open on another computer: its terminals are opened and closed there. */
export const RemoteSpaceEditor: React.FC<{
  computer: SshComputer; space: { id: string; name: string }; sessions: readonly ThereSession[]; full: boolean; call: Call;
  onDone: (name: string) => void; onCancel: () => void;
}> = ({ computer, space, sessions, full, call, onDone, onCancel }) => {
  const live = useMemo(() => sessions.map(shellOf), [sessions]);
  const [seed] = useState(() => seedFromLive(live));
  const [name, setName] = useState(space.name);
  const [folder, setFolder] = useState(() => sessions.find((one) => one.cwd)?.cwd ?? '');
  const [layout, setLayout] = useState(Math.max(1, live.length));
  const [allocation, setAllocation] = useState(seed.allocation);
  const [commands, setCommands] = useState(seed.rows);
  const [skip, setSkip] = useState(() => rememberedSkipPermissions('space'));
  const [approval, setApproval] = useState(() => rememberedSpaceApproval());
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openOne = async (bucket: string | null, powershell: string | undefined) => {
    const agent = bucket ? getAgentCli(bucket) : undefined;
    const command = bucket && isCustomBucket(bucket) ? commands.find((row) => row.id === bucket)?.command.trim() ?? '' : '';
    const made = await call('session.create', {
      kind: agent ? 'agent' : 'terminal', workspaceId: space.id, ...(folder ? { cwd: folder } : {}),
      ...(agent ? { cli: agent.id, permission: skip ? 'skip' : approval } : {}), ...(bucket === POWERSHELL_BUCKET && powershell ? { shell: powershell } : {}),
    }) as { sessionId: string };
    if (bucket === POWERSHELL_BUCKET) ranThere.set(made.sessionId, { powershell: true });
    if (command) { ranThere.set(made.sessionId, { command }); await call('terminal.write', { sessionId: made.sessionId, data: `${command}\r` }); }
  };

  const apply = async () => {
    setError(null);
    const plan = planSpaceEdit(live, layout, allocation, commands);
    const opens: Array<string | null> = [...plan.open, ...Array.from({ length: plan.plain }, () => null)];
    try {
      const wanted = name.trim();
      if (full && wanted && wanted !== space.name) { setProgress(`Renaming it on ${computer.name}…`); await call('workspaces.rename', { workspaceId: space.id, name: wanted }); }
      let powershell: string | undefined;
      if (opens.includes(POWERSHELL_BUCKET)) {
        const shells = ((await call('create.options')) as { shells?: Array<{ id: string; label?: string }> }).shells ?? [];
        powershell = shells.find((one) => /powershell|pwsh/i.test(`${one.id} ${one.label ?? ''}`))?.id;
        if (!powershell) throw new Error(`${computer.name} has no PowerShell.`);
      }
      // A terminal is only opened in the SpaleSpace on the screen there, so that one comes to the front first.
      if (full && opens.length) await call('workspaces.show', { workspaceId: space.id });
      for (const [index, bucket] of opens.entries()) {
        setProgress(opens.length === 1 ? `Opening it on ${computer.name}…` : `Opening ${index + 1} of ${opens.length} on ${computer.name}…`);
        await openOne(bucket, powershell);
      }
      for (const [index, sessionId] of plan.close.entries()) {
        setProgress(`Closing ${index + 1} of ${plan.close.length}…`);
        await call('session.close', { sessionId });
        ranThere.delete(sessionId);
      }
      if (folder && opens.length) rememberFolderOn(computer.id, folder);
      onDone(full && wanted ? wanted : space.name);
    } catch (failure) { setError(reason(failure)); } finally { setProgress(null); }
  };

  return (
    <WorkspaceEditor
      there={computer}
      openThere={{ full }}
      name={name} onNameChange={setName} nameError={null} nameSuggestion={null}
      folder={folder}
      onChangeFolder={() => { void pickFolder({ title: `Folder on ${computer.name}`, startIn: folder || null, there: foldersOn(computer) }).then((picked) => { if (picked) setFolder(picked); }); }}
      layout={layout} onLayoutChange={setLayout}
      allocation={allocation} onAllocationChange={setAllocation}
      customCommands={commands} onCustomCommandsChange={setCommands}
      live={live}
      skipPermissions={skip} onSkipPermissionsChange={(on) => { rememberSkipPermissions('space', on); setSkip(on); }}
      approval={approval} onApprovalChange={(value) => { rememberSpaceApproval(value); setApproval(value); }}
      agentView="terminal" onAgentViewChange={() => undefined}
      progress={progress} error={error}
      onApply={() => { void apply(); }} onCancel={onCancel}
    />
  );
};
