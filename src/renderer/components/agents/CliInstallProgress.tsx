import React, { useEffect, useRef, useState } from 'react';
import { useCliInstallStore, PHASE_LABEL } from '../../stores/cli-install-store';
import { getAgentCli } from '../../../shared/agent-clis';
import { installAgentCli } from '../../lib/install-agent-cli';
import { updateAgentCli } from '../../lib/update-agent-cli';

function useSmoothPercent(target: number): number {
  const [shown, setShown] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    let frame = 0;
    const step = () => {
      const gap = target - current.current;
      current.current = Math.abs(gap) < 0.05 ? target : current.current + gap * 0.12;
      setShown(current.current);
      if (current.current !== target) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return Math.round(shown);
}

export const CliInstallProgress: React.FC<{ cliId: string }> = ({ cliId }) => {
  const install = useCliInstallStore((s) => s.installs[cliId]);
  const [showOutput, setShowOutput] = useState(false);
  const pct = useSmoothPercent(install ? install.progress * 100 : 0);
  if (!install) return null;

  const failed = install.phase === 'failed';
  const native = install.source === 'native';
  const retry = () => {
    const cli = getAgentCli(cliId);
    useCliInstallStore.getState().dismiss(cliId);
    setShowOutput(false);
    if (cli) void (install.update ? updateAgentCli(cli) : installAgentCli(cli));
  };

  return (
    <span className={`cli-install cli-install-${install.phase}`}>
      <span className="cli-install-track" role="progressbar" aria-label={`${install.cliName} install`}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={failed ? undefined : pct}>
        <span className="cli-install-fill" style={{ width: `${failed ? 100 : pct}%` }} />
      </span>
      <span className="cli-install-meta">
        <span className="cli-install-phase" title={failed ? install.error : undefined}>
          {failed ? (native ? install.error || 'Installation needs attention' : install.update ? `Update failed${install.error ? `: ${install.error}` : ''}` : `Install failed${install.error ? ` — ${install.error}` : ''}`)
            : install.update && install.phase === 'done' ? 'Updated' : PHASE_LABEL[install.phase]}
        </span>
        {!failed && <span className="cli-install-pct">{pct}%</span>}
        {failed && !native && <span className="cli-install-actions">
          {install.output && <button type="button" className="cli-install-link" aria-expanded={showOutput} onClick={() => setShowOutput(v => !v)}>{showOutput ? 'Hide output' : 'Output'}</button>}
          <button type="button" className="cli-install-link" onClick={retry}>Retry</button>
          <button type="button" className="cli-install-link" aria-label={`Dismiss ${install.cliName} install`} onClick={() => useCliInstallStore.getState().dismiss(cliId)}>Dismiss</button>
        </span>}
      </span>
      {failed && showOutput && install.output && <pre className="cli-install-output">{install.output}</pre>}
    </span>
  );
};
