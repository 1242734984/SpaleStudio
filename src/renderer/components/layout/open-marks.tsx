import React, { useState } from 'react';
import { THEMES } from '../../../shared/types';
import { useThemeStore } from '../../stores/theme-store';

import logoClaude from '../../assets/cli/agent-claude.png';
import logoAntigravity from '../../assets/cli/agent-antigravity.png';
import logoAiderDark from '../../assets/cli/agent-aider-onDark.png';
import logoAiderLight from '../../assets/cli/agent-aider-onLight.png';
import logoCodexDark from '../../assets/cli/agent-codex-onDark.png';
import logoCodexLight from '../../assets/cli/agent-codex-onLight.png';
import logoCopilotDark from '../../assets/cli/agent-copilot-onDark.png';
import logoCopilotLight from '../../assets/cli/agent-copilot-onLight.png';
import logoCursorDark from '../../assets/cli/agent-cursor-onDark.png';
import logoCursorLight from '../../assets/cli/agent-cursor-onLight.png';
import logoDroidDark from '../../assets/cli/agent-droid-onDark.png';
import logoDroidLight from '../../assets/cli/agent-droid-onLight.png';
import logoGeminiDark from '../../assets/cli/agent-gemini-onDark.png';
import logoGeminiLight from '../../assets/cli/agent-gemini-onLight.png';
import logoGrokDark from '../../assets/cli/agent-grok-onDark.png';
import logoGrokLight from '../../assets/cli/agent-grok-onLight.png';
import logoOpencodeDark from '../../assets/cli/agent-opencode-onDark.png';
import logoOpencodeLight from '../../assets/cli/agent-opencode-onLight.png';


export type OpenCliKind =
  | 'claude'
  | 'codex'
  | 'gemini'
  | 'cursor'
  | 'copilot'
  | 'opencode'
  | 'kimi'
  | 'grok-build'
  | 'antigravity'
  | 'aider'
  | 'cline'
  | 'qwen-coder'
  | 'droid';

export type OpenItemKind = OpenCliKind | 'terminal' | 'browser' | 'thread' | 'file' | 'unknown';


interface CliLogo {
  onDark: string;
  onLight: string;
}

const CLI_LOGO: Partial<Record<OpenItemKind, CliLogo>> = {
  claude: { onDark: logoClaude, onLight: logoClaude },
  antigravity: { onDark: logoAntigravity, onLight: logoAntigravity },
  aider: { onDark: logoAiderDark, onLight: logoAiderLight },
  codex: { onDark: logoCodexDark, onLight: logoCodexLight },
  copilot: { onDark: logoCopilotDark, onLight: logoCopilotLight },
  cursor: { onDark: logoCursorDark, onLight: logoCursorLight },
  droid: { onDark: logoDroidDark, onLight: logoDroidLight },
  gemini: { onDark: logoGeminiDark, onLight: logoGeminiLight },
  'grok-build': { onDark: logoGrokDark, onLight: logoGrokLight },
  opencode: { onDark: logoOpencodeDark, onLight: logoOpencodeLight },
};

function useOnLightSurface(): boolean {
  const resolved = useThemeStore((s) => s.resolved);
  return THEMES.some((t) => t.id === resolved && t.kind === 'light');
}

const BODY: Record<OpenItemKind, React.ReactNode> = {

  claude: (
    <g strokeWidth={2.4}>
      <path d="M12 12 L12 3.4" />
      <path d="M12 12 L17.59 6.41" />
      <path d="M12 12 L20.5 12" />
      <path d="M12 12 L17.66 17.66" />
      <path d="M12 12 L12 20.6" />
      <path d="M12 12 L6.41 17.59" />
      <path d="M12 12 L3.5 12" />
      <path d="M12 12 L6.34 6.34" />
    </g>
  ),
  codex: (
    <>
      <circle cx="12" cy="9.9" r="4.4" />
      <circle cx="9.66" cy="13.95" r="4.4" />
      <circle cx="14.34" cy="13.95" r="4.4" />
    </>
  ),
  gemini: (
    <>
      <path d="M10.6 6.2 C10.6 10.07 13.73 13.2 17.6 13.2 C13.73 13.2 10.6 16.33 10.6 20.2 C10.6 16.33 7.47 13.2 3.6 13.2 C7.47 13.2 10.6 10.07 10.6 6.2 Z" />
      <path d="M18.4 2.6 C18.4 4.26 19.74 5.6 21.4 5.6 C19.74 5.6 18.4 6.94 18.4 8.6 C18.4 6.94 17.06 5.6 15.4 5.6 C17.06 5.6 18.4 4.26 18.4 2.6 Z" fill="currentColor" stroke="none" />
    </>
  ),
  cursor: (
    <>
      <path d="M6.4 3.2 L6.4 17.9 L10.4 14.1 L17.5 13.1 Z" />
      <path d="M10.7 14.5 L13.9 20.3 L15.9 19.2 L12.7 13.4 Z" fill="currentColor" stroke="none" />
    </>
  ),
  copilot: (
    <>
      <rect x="4.8" y="7.6" width="14.4" height="11.2" rx="3.6" />
      <path d="M12 7.6 L12 4.2" />
      <circle cx="9.2" cy="13" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="14.8" cy="13" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  opencode: (
    <>
      <path d="M9.6 7.6 L5.2 12 L9.6 16.4" />
      <path d="M14.4 7.6 L18.8 12 L14.4 16.4" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),

  kimi: (
    <>
      <path d="M20.18 14.98 A8.7 8.7 0 1 1 10.79 3.39 A9.5 9.5 0 0 0 20.18 14.98 Z" fill="currentColor" stroke="none" />
      <circle cx="19.8" cy="5.4" r="1.45" fill="currentColor" stroke="none" />
    </>
  ),
  'grok-build': (
    <>
      <path d="M5 19.5 L16.5 4.5" />
      <path d="M7.5 4.5 L10.3 8.14" />
      <path d="M13.7 12.58 L19 19.5" />
    </>
  ),
  antigravity: (
    <>
      <circle cx="12" cy="8.8" r="5.2" />
      <circle cx="12" cy="8.8" r="1.7" fill="currentColor" stroke="none" />
      <path d="M8.2 19.6 L12 16 L15.8 19.6" />
    </>
  ),
  aider: (
    <>
      <circle cx="4.6" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <path d="M8.4 6.8 L13.6 12 L8.4 17.2" />
      <path d="M14.4 6.8 L19.6 12 L14.4 17.2" />
    </>
  ),

  cline: (
    <>
      <path d="M15.66 13.97 A5.7 5.7 0 1 1 15.66 5.23" strokeWidth={3} />
      <rect x="4.6" y="19.2" width="14.8" height="2.7" rx="1.35" fill="currentColor" stroke="none" />
    </>
  ),
  'qwen-coder': (
    <>
      <circle cx="12" cy="10.8" r="5.6" strokeWidth={3.2} />
      <path d="M13.5 12.4 L17.4 16.9" strokeWidth={3} />
    </>
  ),
  droid: (
    <>
      <rect x="4.4" y="6.6" width="15.2" height="12.4" rx="4.4" />
      <path d="M8.2 6.6 L6.4 3.4" />
      <path d="M15.8 6.6 L17.6 3.4" />
      <rect x="8" y="11.2" width="8" height="2.8" rx="1.4" fill="currentColor" stroke="none" />
    </>
  ),


  terminal: (
    <>
      <path d="M5 7.2 L10.8 12 L5 16.8" />
      <rect x="12.6" y="15.85" width="6.8" height="1.9" rx="0.95" fill="currentColor" stroke="none" />
    </>
  ),
  browser: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M3.4 12 L20.6 12" />
      <path d="M12 3.4 C15.7 6.9 15.7 17.1 12 20.6 C8.3 17.1 8.3 6.9 12 3.4 Z" />
    </>
  ),
  thread: (
    <path d="M6.6 3.6 L17.4 3.6 Q20.6 3.6 20.6 6.8 L20.6 13.2 Q20.6 16.4 17.4 16.4 L10.6 16.4 L6.4 20.4 L6.4 16.4 Q3.4 16.4 3.4 13.2 L3.4 6.8 Q3.4 3.6 6.6 3.6 Z" />
  ),
  file: (
    <>
      <rect x="5.5" y="3" width="13" height="18" rx="2.8" />
      <rect x="8.6" y="9.2" width="6.8" height="1.8" rx="0.9" fill="currentColor" stroke="none" />
      <path d="M8.8 14.2 L15 14.2" />
    </>
  ),
  unknown: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M9.7 9.6 C9.7 7.6 10.7 6.4 12.1 6.4 C13.7 6.4 14.7 7.6 14.7 9.1 C14.7 11.3 12 11.6 12 14" />
      <circle cx="12" cy="16.9" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
};

export const OpenMark: React.FC<{ kind: OpenItemKind; size?: number; className?: string }> = ({ kind, size = 16, className }) => {
  const onLight = useOnLightSurface();
  const [logoFailed, setLogoFailed] = useState(false);
  const logo = CLI_LOGO[kind];

  if (logo && !logoFailed) {
    return (
      <img
        src={onLight ? logo.onLight : logo.onDark}
        width={size}
        height={size}
        style={{ display: 'block', width: size, height: size }}
        alt=""
        aria-hidden="true"
        draggable={false}
        className={className}
        onError={() => setLogoFailed(true)}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}
    >
      {BODY[kind]}
    </svg>
  );
};

export const SshMark: React.FC<{ size?: number; className?: string }> = ({ size = 16, className }) => (
  <svg
    viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
    strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}
  >
    <rect x="2.4" y="15.85" width="5.4" height="1.9" rx="0.95" fill="currentColor" stroke="none" />
    <path d="M7 16.8 H12.4 C17.2 16.8 17.2 11.6 12.4 11.6 H11.6 C6.8 11.6 6.8 6.4 11.6 6.4 H14.6" />
    <circle cx="17.7" cy="6.4" r="2.9" />
  </svg>
);

/** PowerShell: its slanted blue panel with the prompt in it, the same on light and dark. */
export const PowerShellMark: React.FC<{ size?: number; className?: string }> = ({ size = 16, className }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    <path d="M6.5 4.6 H21.1 L17.5 19.4 H2.9 Z" fill="#2f74c8" stroke="#2f74c8" strokeWidth={2} />
    <path d="M8.3 8.2 L12.2 12 L7 15.8" stroke="#fff" strokeWidth={1.9} />
    <path d="M12.4 15.8 H15.6" stroke="#fff" strokeWidth={1.9} />
  </svg>
);

export const OPEN_MARK: Record<OpenItemKind, React.ReactNode> = {
  claude: <OpenMark kind="claude" />,
  codex: <OpenMark kind="codex" />,
  gemini: <OpenMark kind="gemini" />,
  cursor: <OpenMark kind="cursor" />,
  copilot: <OpenMark kind="copilot" />,
  opencode: <OpenMark kind="opencode" />,
  kimi: <OpenMark kind="kimi" />,
  'grok-build': <OpenMark kind="grok-build" />,
  antigravity: <OpenMark kind="antigravity" />,
  aider: <OpenMark kind="aider" />,
  cline: <OpenMark kind="cline" />,
  'qwen-coder': <OpenMark kind="qwen-coder" />,
  droid: <OpenMark kind="droid" />,
  terminal: <OpenMark kind="terminal" />,
  browser: <OpenMark kind="browser" />,
  thread: <OpenMark kind="thread" />,
  file: <OpenMark kind="file" />,
  unknown: <OpenMark kind="unknown" />,
};

export const OPEN_ITEM_KINDS: OpenItemKind[] = Object.keys(BODY) as OpenItemKind[];

const CLI_ALIAS: Record<string, OpenItemKind> = {
  grok: 'grok-build',
  qwen: 'qwen-coder',
  'cursor-agent': 'cursor',
};

export function openMarkKind(cliId: string | undefined | null): OpenItemKind {
  const id = (cliId ?? '').trim();
  if (!id) return 'terminal';
  if (id in BODY) return id as OpenItemKind;
  return CLI_ALIAS[id] ?? 'unknown';
}
