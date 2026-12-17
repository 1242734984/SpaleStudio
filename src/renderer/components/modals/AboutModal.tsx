import { useSuppressNativeOverlay } from '../browser/browser-store';
import React, { useState } from 'react';
import {
  X, Copy, Check,
  BookOpen, Shield, Cpu, RefreshCw,
} from 'lucide-react';
import { useToastStore } from '../../stores/toast-store';
import { checkForUpdate, useAppUpdateStore } from '../../stores/app-update-store';
import { useSettingsStore } from '../../stores/settings-store';
import { SpaleAppIcon } from '../common/SpaleLogo';

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SHELL = 'Tauri 2 · WebView2';

export const AboutModal: React.FC<AboutModalProps> = ({ isOpen, onClose }) => {
  const { addToast } = useToastStore();
  const [copied, setCopied] = useState(false);
  const version = useAppUpdateStore((s) => s.state?.installed ?? '');


  useSuppressNativeOverlay(isOpen);
  if (!isOpen) return null;

  const handleCopyVersion = () => {
    const info = `SpaleStudio v${version}\nShell ${SHELL}\nPlatform: ${navigator.platform}`;
    navigator.clipboard.writeText(info);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    addToast('info', 'Version info copied to clipboard');
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="about-modal animate-scale-in" onClick={(e) => e.stopPropagation()}>
        <button className="about-close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div className="about-header">
          <div className="about-logo">
            <SpaleAppIcon size={64} />
          </div>
          <h1 className="about-title">SpaleStudio</h1>
          <div className="about-version-badge">
            v{version}
          </div>
        </div>

        <p className="about-desc">
          A modular, AI-powered desktop workspace that unifies terminal management,
          code editing, file exploration, version control, note-taking, and media playback
          into a single premium development environment.
        </p>

        <div className="about-specs">
          <div className="about-spec">
            <span className="about-spec-label">Version</span>
            <span className="about-spec-value">{version}</span>
          </div>
          <div className="about-spec">
            <span className="about-spec-label">Shell</span>
            <span className="about-spec-value">{SHELL}</span>
          </div>
          <div className="about-spec">
            <span className="about-spec-label">Platform</span>
            <span className="about-spec-value">{navigator.platform}</span>
          </div>
        </div>

        <div className="about-features">
          <div className="about-feature">
            <Cpu size={14} />
            <span>Multi-terminal workspace with dockable panels</span>
          </div>
          <div className="about-feature">
            <BookOpen size={14} />
            <span>Integrated code editor, notes, and study tools</span>
          </div>
          <div className="about-feature">
            <Shield size={14} />
            <span>Built-in Git integration and project management</span>
          </div>
        </div>

        <div className="about-actions">
          <button className="about-action-btn" onClick={handleCopyVersion}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy Version Info'}
          </button>
          <button className="about-action-btn" onClick={() => { onClose(); useSettingsStore.getState().openSettings('general'); void checkForUpdate(); }}>
            <RefreshCw size={14} />
            Check for updates
          </button>
        </div>

        <div className="about-footer">
          <span>Built with Rust, Tauri, React and TypeScript</span>
          <span className="about-copyright">&copy; {new Date().getFullYear()} spixyy7. Open source under the MIT License.</span>
        </div>
      </div>
    </div>
  );
};
