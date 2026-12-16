import React from 'react';
import { OpenMark, PowerShellMark, SshMark, openMarkKind } from '../layout/open-marks';
import { gridShape } from '../../stores/dock-store';


export interface StageShell {
  key: string;
  cliId?: string;
  title: string;
  command?: string;
  role?: string;
  remote?: string;
  powershell?: boolean;
}

export interface WorkspaceStageProps {
  name: string;
  folder: string;
  shells: StageShell[];
  tally: React.ReactNode;
  placeholder?: string;
}

function basename(p: string): string {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}


const Shell: React.FC<{ shell: StageShell; path: string; cwd: string }> = ({ shell, path, cwd }) => {
  const cast = !!shell.cliId || !!shell.command || !!shell.powershell;
  return (
    <div className={`stg-shell${cast ? ' is-cast' : ' is-free'}`}>
      <div className="stg-shell-hd">
        {shell.remote ? (
          <>
            <span className="stg-link">
              <span className="stg-link-box"><OpenMark kind={shell.cliId ? openMarkKind(shell.cliId) : 'terminal'} size={14} /></span>
              <span className="stg-link-box is-far"><SshMark size={14} /></span>
            </span>
            <span className="stg-who">{shell.title}</span>
            <span className="stg-ssh-word">SSH</span>
            {shell.cliId && <span className="stg-ssh-device">{shell.remote}</span>}
          </>
        ) : (
          <>
            {shell.cliId && <OpenMark kind={openMarkKind(shell.cliId)} size={15} className="stg-logo" />}
            {shell.powershell && <PowerShellMark size={15} className="stg-logo" />}
            <span className="stg-who">{shell.title}</span>
            {shell.role && <span className="stg-role">{shell.role}</span>}
            {cwd && <span className="stg-cwd">{cwd}</span>}
          </>
        )}
      </div>
      <div className="stg-shell-bd">
        <div className="stg-p">
          {shell.powershell && <span className="stg-ps">PS</span>}
          {path && <span className="stg-path"><bdi>{path}</bdi></span>}
          <span className="stg-tip">
            {'>'}
            {shell.command ? (
              <span className="stg-cmd" key={shell.command} title={shell.command}>{shell.command}</span>
            ) : null}
            <span className="stg-caret" />
          </span>
        </div>
      </div>
    </div>
  );
};


const StageGrid: React.FC<{ shells: StageShell[]; folder: string }> = React.memo(
  ({ shells, folder }) => {
    const { cols, rows } = gridShape(Math.max(1, shells.length));
    const cwd = folder && cols < 3 ? basename(folder) : '';
    return (
      <div
        className="stg-grid"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
      >
        {shells.map((s) => (
          <Shell key={s.key} shell={s} path={folder} cwd={cwd} />
        ))}
      </div>
    );
  },
);
StageGrid.displayName = 'StageGrid';


export const WorkspaceStage: React.FC<WorkspaceStageProps> = React.memo(
  ({ name, folder, shells, tally, placeholder = 'Untitled workspace' }) => {
    const shown = name.trim();
    return (
      <div className="stg-stage">
        <div className="stg-bar">
          <span className={`stg-bar-nm${shown ? '' : ' is-empty'}`}>{shown || placeholder}</span>
          {folder && <span className="stg-bar-sep" />}
          {folder && <span className="stg-bar-pth" title={folder}><bdi>{folder}</bdi></span>}
          <span className="stg-bar-shape">{tally}</span>
        </div>
        <StageGrid shells={shells} folder={folder} />
      </div>
    );
  },
);
WorkspaceStage.displayName = 'WorkspaceStage';

export default WorkspaceStage;
