import '../../lib/resource-activity';
import { PerformanceSection } from '../settings/PerformanceSection';
import { DEFAULT_EMULATOR_SETTINGS, emulatorHardwareLimits, emulatorSettingPercent, normalizeEmulatorSettings, loadEmulatorPreferences, saveEmulatorPreferences, isSoftwareEmulatorMode, readEmulatorGpuAdapters, type EmulatorGpuAdapter, type EmulatorSettings } from '../../lib/android/emulator-settings';
import { useSuppressNativeOverlay } from '../browser/browser-store';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  Settings,
  Palette,
  Keyboard,
  Terminal,
  Shield,
  User,
  Bell,
  Check,
  Trash2,
  Link,
  Unlink,
  Music,
  Loader,
  Smartphone,
  Cpu,
  MemoryStick,
  Zap,
  Info,
  GitBranch,
  AlertTriangle,
  FolderOpen,
  FileCode,
  Sparkles,
  Globe,
  Search,
  Battery,
  Scale,
  Gamepad2,
  Monitor,
  MonitorPlay,
  RefreshCw,
  Plug, Webhook, Languages,
  ChevronRight,
  Sun, Moon,} from 'lucide-react';
import { useSettingsStore } from '../../stores/settings-store';
import { AgentLogViewer } from './AgentLogViewer';
import { useThemeStore } from '../../stores/theme-store';
import { THEMES } from '../../../shared/types';
import { useNotificationStore } from '../../stores/notification-store';
import { sourcePrefKey } from '../../lib/notify/centre';
import type { NotifySource } from '../../lib/notify/types';
import { useGitStore } from '../../stores/git-store';
import { useToastStore } from '../../stores/toast-store';
import { TERMINAL_THEMES, DEFAULT_SETTINGS } from '../../../shared/constants';
import type { ThemeMode, CursorStyle, AppSettings, NotificationSettings, EditorSettings, RenderWhitespace, StartupBehavior, OpenWindow } from '../../../shared/types';
import { FilePickerDialog } from '../common/FilePickerDialog';
import { useExtensionsStore } from '../../stores/extensions-store';
import { getAllExtensionManifests } from '../../extensions/registry';
import { SpaleProvidersSection } from '../settings/SpaleProvidersSection';
import { CustomApisSection } from '../settings/CustomApisSection';
import { CodeAssistSection } from '../settings/CodeAssistSection';
import { SwarmPermissionsSection } from '../settings/SwarmPermissionsSection';
import { InAppShortcutsSection } from '../settings/InAppShortcutsSection';
import { AgentsMark } from '../settings/AgentsMark';
import { DataHandlingNote } from '../settings/SecurityPrivacySection';
import { McpServersSection } from '../settings/McpServersSection';
import { AutomationSection } from '../settings/AutomationSection';
import { MemoryClaudeSection } from '../settings/MemoryClaudeSection';
import { AgentHooksSection } from '../settings/AgentHooksSection';
import { SystemSection } from '../settings/SystemSection';
import { UpdateSettings } from '../update/AppUpdate';
import { LanguageSection } from '../settings/LanguageSection';
import { textMatches } from '../../lib/i18n-runtime';
import { GlobalShortcutsSection } from '../settings/GlobalShortcutsSection';
import { useAndroidStore } from '../../stores/android-store';
import { SshSettingsPage } from '../workspace/SshSettingsPage';
import { pickFolder } from '../common/FolderPicker';

const SECTIONS = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'performance', label: 'Performance', icon: Settings },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'language', label: 'Language', icon: Languages },
  { id: 'editor', label: 'Editor', icon: FileCode },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
  { id: 'ssh', label: 'SSH', icon: Monitor },
  { id: 'keyboard', label: 'Shortcuts', icon: Keyboard },
  { id: 'ai-agents', label: 'Agents & AI', icon: AgentsMark },
  { id: 'mcp', label: 'MCP Servers', icon: Plug },
  { id: 'automation', label: 'Agent Access', icon: Plug },
  { id: 'hooks', label: 'Agent Hooks', icon: Webhook },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'integrations', label: 'Integrations', icon: Link },
  { id: 'security', label: 'Security & Privacy', icon: Shield },
];

const NAV_GROUPS: Array<{ label: string; ids: string[] }> = [
  { label: 'Application', ids: ['appearance', 'language', 'editor', 'terminal', 'ssh', 'keyboard', 'notifications'] },
  { label: 'Agents & AI', ids: ['ai-agents', 'mcp', 'automation', 'hooks', 'integrations'] },
  { label: 'System', ids: ['general', 'performance', 'security', 'emulator'] },
];

const IN_DEVELOPMENT_SECTIONS = new Set(['performance']);

const CONDITIONAL_SECTIONS = [
  { id: 'emulator', label: 'Android Emulator', icon: Smartphone },
];

const AUTOSAVE_MIN_MS = 3_000;
const AUTOSAVE_MAX_MS = 60 * 60_000;
const AutosaveInterval: React.FC<{ ms: number; onChange: (ms: number) => void }> = ({ ms, onChange }) => {
  const [unit, setUnit] = useState<'sec' | 'min'>(() => (ms >= 60_000 && ms % 60_000 === 0 ? 'min' : 'sec'));
  const perUnit = unit === 'min' ? 60_000 : 1_000;
  const shown = Math.max(1, Math.round(ms / perUnit));
  const [text, setText] = useState(String(shown));
  useEffect(() => { setText(String(Math.max(1, Math.round(ms / perUnit)))); }, [ms, perUnit]);

  const commit = (raw: string, u: 'sec' | 'min') => {
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) { setText(String(shown)); return; }
    const next = Math.min(AUTOSAVE_MAX_MS, Math.max(AUTOSAVE_MIN_MS, n * (u === 'min' ? 60_000 : 1_000)));
    onChange(next);
  };

  return (
    <div className="settings-row-control">
      <input
        type="number"
        className="input settings-input-num"
        aria-label={`Autosave interval in ${unit === 'min' ? 'minutes' : 'seconds'}`}
        value={text}
        min={unit === 'min' ? 1 : 3}
        max={unit === 'min' ? 60 : 3600}
        step={1}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value, unit)}
        onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value, unit); }}
      />
      <select
        className="select settings-select-unit"
        aria-label="Autosave interval unit"
        value={unit}
        onChange={(e) => {
          const u = e.target.value as 'sec' | 'min';
          setUnit(u);
          setText(String(Math.max(1, Math.round(ms / (u === 'min' ? 60_000 : 1_000)))));
        }}
      >
        <option value="sec">sec</option>
        <option value="min">min</option>
      </select>
    </div>
  );
};

const ThemeGrid: React.FC<{ mode: ThemeMode; setMode: (m: ThemeMode) => void }> = ({ mode, setMode }) => {
  const [filter, setFilter] = useState<'all' | 'dark' | 'light'>('all');
  const [q, setQ] = useState('');
  const list = THEMES.filter((t) => (filter === 'all' || t.kind === filter))
    .filter((t) => !q || t.label.toLowerCase().includes(q.toLowerCase()) || (t.was ?? '').toLowerCase().includes(q.toLowerCase()));
  const counts = { all: THEMES.length, dark: THEMES.filter((t) => t.kind === 'dark').length, light: THEMES.filter((t) => t.kind === 'light').length };
  return (
    <>
      <div className="theme-head">
        <div className="settings-search" style={{ flex: '0 1 280px', marginBottom: 0 }}>
          <Search size={13} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search themes…" aria-label="Search themes" />
        </div>
        <div className="theme-filters">
          {(['all', 'dark', 'light'] as const).map((f) => (
            <button key={f} type="button" className={`theme-filter${filter === f ? ' is-on' : ''}`} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All' : f === 'dark' ? 'Dark' : 'Light'} <span>{counts[f]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="theme-grid">
        {list.map((t) => {
          const on = t.id === mode;
          const [g, sf, ac] = t.preview;
          return (
            <button key={t.id} type="button" className={`theme-card${on ? ' is-on' : ''}`} onClick={() => setMode(t.id)} aria-pressed={on} title={t.was ? `${t.label} (was ${t.was})` : t.label}>
              <span className="theme-mini" style={{ background: g }}>
                <span className="theme-mini-bar"><i style={{ background: sf }} /><i style={{ background: sf }} /><i style={{ background: sf }} /></span>
                <span className="theme-mini-row"><span className="theme-mini-ln" style={{ background: sf }} /><span className="theme-mini-chip" style={{ background: ac }} /></span>
                {on && <span className="theme-mini-active">Active</span>}
              </span>
              <span className="theme-meta">
                <b>{t.label}{t.kind === 'light' ? <Sun size={11} /> : <Moon size={11} />}</b>
                <span>{t.tagline}</span>
                {t.was && <em>was: {t.was}</em>}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
};

const NOTIFY_SOURCES: Array<{ id: NotifySource; label: string; desc: string }> = [
  { id: 'swarm',    label: 'Swarm',    desc: 'Agents finishing, failing, or going quiet mid-task' },
  { id: 'space',    label: 'Space',    desc: 'Agents in the grid asking permission or finishing a turn' },
  { id: 'board',    label: 'Board',    desc: 'Tasks moved to review or done by something other than you' },
  { id: 'emulator', label: 'Emulator', desc: 'A device crashing, finishing its boot, or needing you to allow debugging' },
];

const NotificationsSection: React.FC<{
  settings: AppSettings;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  hooks: HookState | null;
}> = ({ settings, updateSettings }) => {
  const notif = settings.notifications || {
    enabled: true, soundEnabled: true, soundVolume: 0.5,
    position: 'top-right',
  };
  const { playSound } = useNotificationStore();

  const update = (partial: Partial<NotificationSettings>) => {
    updateSettings({ notifications: { ...notif, ...partial } });
  };

  return (
    <>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Enable Notifications</div>
          <div className="settings-row-desc">Show updates and requests from enabled sources</div>
        </div>
        <button
          className={`toggle ${notif.enabled ? 'active' : ''}`}
          onClick={() => update({ enabled: !notif.enabled })}
          aria-label="Toggle notifications"
        />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Enable Sound</div>
          <div className="settings-row-desc">Play quiet cues for updates, requests, and errors</div>
        </div>
        <button
          className={`toggle ${notif.soundEnabled ? 'active' : ''}`}
          onClick={() => update({ soundEnabled: !notif.soundEnabled })}
          aria-label="Toggle sound"
        />
      </div>

      {notif.soundEnabled && (
        <div className="settings-row">
          <div>
            <div className="settings-row-label">Sound volume</div>
            <div className="settings-row-desc">{Math.round(notif.soundVolume * 100)}%</div>
          </div>
          <div className="settings-row-control">
            <input
              type="range"
              className="settings-range"
              aria-label="Notification sound volume"
              min={0}
              max={1}
              step={0.05}
              value={notif.soundVolume}
              onChange={(e) => update({ soundVolume: parseFloat(e.target.value) })}
            />
            <button
              className="btn btn-secondary btn-sm"
              onClick={playSound}
              title="Test sound"
            >
              Test
            </button>
          </div>
        </div>
      )}

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Position</div>
          <div className="settings-row-desc">Where notifications appear on screen</div>
        </div>
        <select
          className="select"
          value={notif.position}
          onChange={(e) => update({ position: e.target.value as 'top-right' | 'bottom-right' })}
        >
          <option value="top-right">Top Right</option>
          <option value="bottom-right">Bottom Right</option>
        </select>
      </div>

      <div className="settings-group-label">Sources</div>

      {NOTIFY_SOURCES.map(({ id, label, desc }) => {
        const on = settings.notifPrefs?.perTypeEnabled?.[sourcePrefKey(id)] !== false;
        return (
          <div className="settings-row" key={id}>
            <div>
              <div className="settings-row-label">{label}</div>
              <div className="settings-row-desc">{desc}</div>
            </div>
            <button
              className={`toggle ${on ? 'active' : ''}`}
              onClick={() => updateSettings({
                notifPrefs: {
                  ...(settings.notifPrefs ?? { perTypeEnabled: {} }),
                  perTypeEnabled: {
                    ...(settings.notifPrefs?.perTypeEnabled ?? {}),
                    [sourcePrefKey(id)]: !on,
                  },
                },
              })}
              aria-label={`Toggle ${label} notifications`}
            />
          </div>
        );
      })}

    </>
  );
};


const FONT_FAMILIES = [
  { value: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'Consolas', monospace", label: 'JetBrains Mono' },
  { value: "'Cascadia Code', 'Fira Code', 'Consolas', monospace", label: 'Cascadia Code' },
  { value: "'Fira Code', 'Consolas', monospace", label: 'Fira Code' },
  { value: "'Source Code Pro', 'Consolas', monospace", label: 'Source Code Pro' },
  { value: "'IBM Plex Mono', 'Consolas', monospace", label: 'IBM Plex Mono' },
  { value: "'Consolas', monospace", label: 'Consolas' },
  { value: "'Monaco', monospace", label: 'Monaco' },
  { value: "monospace", label: 'System Monospace' },
];

const EditorSettingsSection: React.FC<{
  settings: AppSettings;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
}> = ({ settings, updateSettings }) => {
  const ed = settings.editor;
  const update = (partial: Partial<EditorSettings>) => {
    updateSettings({ editor: { ...ed, ...partial } });
  };

  return (
    <>

      <div className="settings-group-label">Font</div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Font Family</div>
          <div className="settings-row-desc">Monospace font used in the editor</div>
        </div>
        <select
          className="select"
          value={ed.fontFamily}
          onChange={(e) => update({ fontFamily: e.target.value })}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.label} value={f.value}>{f.label}</option>
          ))}
        </select>
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Font size</div>
          <div className="settings-row-desc">{ed.fontSize}px</div>
        </div>
        <div className="settings-row-control">
          <input
            type="range"
            className="settings-range"
            aria-label="Editor font size"
            min={10}
            max={24}
            step={1}
            value={ed.fontSize}
            onChange={(e) => update({ fontSize: parseInt(e.target.value) })}
          />
        </div>
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Tab Size</div>
          <div className="settings-row-desc">Number of spaces per tab</div>
        </div>
        <select
          className="select"
          value={ed.tabSize}
          onChange={(e) => update({ tabSize: parseInt(e.target.value) })}
        >
          <option value={2}>2 spaces</option>
          <option value={4}>4 spaces</option>
          <option value={8}>8 spaces</option>
        </select>
      </div>


      <div className="settings-group-label">Display</div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Line Numbers</div>
          <div className="settings-row-desc">Show line numbers in the gutter</div>
        </div>
        <button
          className={`toggle ${ed.lineNumbers ? 'active' : ''}`}
          onClick={() => update({ lineNumbers: !ed.lineNumbers })}
        />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Highlight Active Line</div>
          <div className="settings-row-desc">Highlight the line the cursor is on</div>
        </div>
        <button
          className={`toggle ${ed.highlightActiveLine ? 'active' : ''}`}
          onClick={() => update({ highlightActiveLine: !ed.highlightActiveLine })}
        />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Word Wrap</div>
          <div className="settings-row-desc">Wrap long lines instead of horizontal scroll</div>
        </div>
        <button
          className={`toggle ${ed.wordWrap ? 'active' : ''}`}
          onClick={() => update({ wordWrap: !ed.wordWrap })}
        />
      </div>


      <div className="settings-row">
        <div>
          <div className="settings-row-label">Indent Guides</div>
          <div className="settings-row-desc">Show vertical lines at indentation levels</div>
        </div>
        <button
          className={`toggle ${ed.indentGuides ? 'active' : ''}`}
          onClick={() => update({ indentGuides: !ed.indentGuides })}
        />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Render Whitespace</div>
          <div className="settings-row-desc">Show dots for spaces and arrows for tabs</div>
        </div>
        <select
          className="select"
          value={ed.renderWhitespace}
          onChange={(e) => update({ renderWhitespace: e.target.value as RenderWhitespace })}
        >
          <option value="none">None</option>
          <option value="boundary">Boundary (leading/trailing only)</option>
          <option value="all">All</option>
        </select>
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Smooth Scrolling</div>
          <div className="settings-row-desc">Animate scrolling in the editor</div>
        </div>
        <button
          className={`toggle ${ed.smoothScrolling ? 'active' : ''}`}
          onClick={() => update({ smoothScrolling: !ed.smoothScrolling })}
        />
      </div>

      <div className="settings-group-label">Brackets & Folding</div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Bracket Matching</div>
          <div className="settings-row-desc">Highlight matching brackets</div>
        </div>
        <button
          className={`toggle ${ed.bracketMatching ? 'active' : ''}`}
          onClick={() => update({ bracketMatching: !ed.bracketMatching })}
        />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Auto Close Brackets</div>
          <div className="settings-row-desc">Automatically insert closing brackets</div>
        </div>
        <button
          className={`toggle ${ed.autoCloseBrackets ? 'active' : ''}`}
          onClick={() => update({ autoCloseBrackets: !ed.autoCloseBrackets })}
        />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Rainbow Brackets</div>
          <div className="settings-row-desc">Colorize nested bracket pairs</div>
        </div>
        <button
          className={`toggle ${ed.rainbowBrackets ? 'active' : ''}`}
          onClick={() => update({ rainbowBrackets: !ed.rainbowBrackets })}
        />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Code Folding</div>
          <div className="settings-row-desc">Allow collapsing code blocks</div>
        </div>
        <button
          className={`toggle ${ed.folding ? 'active' : ''}`}
          onClick={() => update({ folding: !ed.folding })}
        />
      </div>

    </>
  );
};









const EMU_PROFILES = {
  low: { ramMb: 2048, cpuCores: 2, gpuMode: 'software' as const, label: 'Low', icon: Battery, desc: 'Light on resources' },
  balanced: { ramMb: 4096, cpuCores: 4, gpuMode: 'auto' as const, label: 'Balanced', icon: Scale, desc: 'Everyday use' },
  high: { ramMb: 8192, cpuCores: 8, gpuMode: 'host' as const, label: 'High', icon: Zap, desc: 'More resources' },
};

const GPU_OPTIONS = [
  { value: 'auto', label: 'Automatic', desc: 'Let the emulator choose a compatible renderer', icon: RefreshCw },
  { value: 'software', label: 'Software', desc: 'Render graphics on the CPU', icon: Cpu },
  { value: 'host', label: 'Hardware', desc: 'Use a graphics adapter on this computer', icon: MonitorPlay },
];


type HookState = { installed: boolean; listening: boolean; port: number };

function useClaudeHooks(): { st: HookState | null; read: () => void } {
  const [st, setSt] = useState<HookState | null>(null);
  const read = useCallback(() => {
    if (!window.spalestudio.claudeHooksState) { setSt(null); return; }
    void window.spalestudio.claudeHooksState().then(setSt).catch(() => setSt(null));
  }, []);
  useEffect(read, [read]);
  return { st, read };
}

const ClaudeReportsSection: React.FC<{ st: HookState | null; read: () => void }> = ({ st, read }) => {
  const [busy, setBusy] = useState(false);
  const { addToast } = useToastStore();

  const flip = async () => {
    if (!st || busy) return;
    setBusy(true);
    try {
      const r = st.installed
        ? await window.spalestudio.claudeHooksUninstall?.()
        : await window.spalestudio.claudeHooksInstall?.();
      if (r?.ok) {
        addToast('success', st.installed
          ? 'Claude will stop reporting to SpaleStudio.'
          : 'Claude will report to SpaleStudio from its next session.');
      } else {
        addToast('error', r?.message ?? 'Could not change your Claude settings.');
      }
    } finally {
      setBusy(false);
      read();
    }
  };

  if (!window.spalestudio.claudeHooksState) return null;

  return (
    <>
      <div className="settings-group-label">Claude Code</div>

      <div className="settings-row">
        <div>
          <div className="settings-row-label">Let Claude report itself</div>
          <div className="settings-row-desc">
            Claude tells SpaleStudio when it has finished and when it needs you, instead of
            SpaleStudio guessing from what the terminal prints. Adds hooks to your Claude
            settings; removing this takes them back out.
          </div>
        </div>
        <button className="btn" onClick={() => void flip()} disabled={!st || busy}>
          {busy ? 'Working…' : st?.installed ? 'Disable' : 'Enable'}
        </button>
      </div>

      {st?.installed && !st.listening && (
        <div className="settings-row-desc" style={{ color: 'var(--danger)', padding: '0 0 12px' }}>
          Nothing is listening on port {st.port}. Something else on this computer has taken it,
          so Claude is reporting into thin air. Turn this off and on again after freeing it.
        </div>
      )}
    </>
  );
};



const GitSettingsSection: React.FC = () => {
  const { repoPath, repoStatus, branches, setRepoPath, refreshAll } = useGitStore();
  const [gitUser, setGitUser] = useState<{ name: string; email: string } | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [remotes, setRemotes] = useState<{ name: string; url: string }[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    loadGitConfig();
    if (repoPath) loadRemotes();
  }, [repoPath]);

  const loadGitConfig = async () => {
    try {
      const name = await window.spalestudio.gitGetConfig?.('user.name') || '';
      const email = await window.spalestudio.gitGetConfig?.('user.email') || '';
      setGitUser({ name, email });
      setEditName(name);
      setEditEmail(email);
    } catch {
      try {
        const result = await window.spalestudio.runCommand?.('git config --global user.name');
        const result2 = await window.spalestudio.runCommand?.('git config --global user.email');
        setGitUser({ name: result?.trim() || '', email: result2?.trim() || '' });
        setEditName(result?.trim() || '');
        setEditEmail(result2?.trim() || '');
      } catch {}
    }
  };

  const loadRemotes = async () => {
    if (!repoPath) return;
    try {
      const r = repoStatus?.remotes || [];
      setRemotes(r.map((rm: any) => ({ name: rm.name, url: rm.fetchUrl || rm.url || '' })));
    } catch {}
  };

  const handleSaveIdentity = async () => {
    setSaving(true);
    setStatus('');
    try {
      await window.spalestudio.gitSetConfig?.('user.name', editName);
      await window.spalestudio.gitSetConfig?.('user.email', editEmail);
      setGitUser({ name: editName, email: editEmail });
      setEditing(false);
      setStatus('Identity saved');
      setTimeout(() => setStatus(''), 2000);
    } catch (e: any) {
      setStatus('Error: ' + (e.message || 'Failed to save'));
    }
    setSaving(false);
  };

  const handleDeleteRepo = async (remoteName: string) => {
    if (!repoPath) return;
    try {
      const result = await window.spalestudio.gitRemoveRemote?.(repoPath, remoteName);
      if (result?.success) {
        setRemotes(prev => prev.filter(r => r.name !== remoteName));
        setStatus(`Remote "${remoteName}" removed`);
        refreshAll();
      } else {
        setStatus(result?.error || 'Failed to remove remote');
      }
    } catch (e: any) {
      setStatus('Error: ' + e.message);
    }
    setConfirmDelete(null);
    setTimeout(() => setStatus(''), 3000);
  };

  const handleOpenFolder = async () => {
    try {
      const dir = await pickFolder({ title: 'Open a repository', confirmLabel: 'Open', key: 'gitRepo' });
      if (dir) {
        await setRepoPath(dir);
      }
    } catch {}
  };

  return (
    <>
      <div className="settings-group-label">Git &amp; GitHub</div>

      <div className="git-settings-card">
        <div className="git-settings-card-header">
          <User size={16} />
          <span>Git Identity</span>
        </div>
        <div className="git-settings-card-body">
          {!editing ? (
            <>
              <div className="git-identity-row">
                <span className="git-identity-label">Name</span>
                <span className="git-identity-value">{gitUser?.name || <em className="settings-placeholder">Not set</em>}</span>
              </div>
              <div className="git-identity-row">
                <span className="git-identity-label">Email</span>
                <span className="git-identity-value">{gitUser?.email || <em className="settings-placeholder">Not set</em>}</span>
              </div>
              <button className="git-btn git-btn-outline" onClick={() => setEditing(true)}>
                Edit Identity
              </button>
            </>
          ) : (
            <>
              <div className="git-input-group">
                <label className="git-input-label">Name</label>
                <input
                  className="git-input"
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  placeholder="Your Name"
                />
              </div>
              <div className="git-input-group">
                <label className="git-input-label">Email</label>
                <input
                  className="git-input"
                  value={editEmail}
                  onChange={e => setEditEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>
              <div className="git-btn-row">
                <button className="git-btn git-btn-primary" onClick={handleSaveIdentity} disabled={saving}>
                  {saving ? <Loader size={14} className="spin" /> : <Check size={14} />}
                  Save
                </button>
                <button className="git-btn git-btn-ghost" onClick={() => { setEditing(false); setEditName(gitUser?.name || ''); setEditEmail(gitUser?.email || ''); }}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="git-settings-card">
        <div className="git-settings-card-header">
          <GitBranch size={16} />
          <span>Repository</span>
        </div>
        <div className="git-settings-card-body">
          {repoPath ? (
            <>
              <div className="git-identity-row">
                <span className="git-identity-label">Path</span>
                <span className="git-identity-value git-path">{repoPath}</span>
              </div>
              <div className="git-identity-row">
                <span className="git-identity-label">Branch</span>
                <span className="git-identity-value">
                  <span className="git-branch-badge">{repoStatus?.currentBranch || '—'}</span>
                </span>
              </div>
              <div className="git-identity-row">
                <span className="git-identity-label">Changes</span>
                <span className="git-identity-value">{repoStatus?.files.length || 0} files</span>
              </div>
              <button className="git-btn git-btn-outline" onClick={handleOpenFolder}>
                <FolderOpen size={14} /> Change Repository
              </button>
            </>
          ) : (
            <div className="git-empty-state">
              <GitBranch size={24} strokeWidth={1.5} />
              <span>No repository detected</span>
              <button className="git-btn git-btn-primary" onClick={handleOpenFolder}>
                <FolderOpen size={14} /> Open Repository
              </button>
            </div>
          )}
        </div>
      </div>

      {repoPath && remotes.length > 0 && (
        <div className="git-settings-card">
          <div className="git-settings-card-header">
            <Link size={16} />
            <span>Remotes</span>
          </div>
          <div className="git-settings-card-body">
            {remotes.map(r => (
              <div key={r.name} className="git-remote-item">
                <div className="git-remote-info">
                  <span className="git-remote-name">{r.name}</span>
                  <span className="git-remote-url">{r.url}</span>
                </div>
                {confirmDelete === r.name ? (
                  <div className="git-btn-row">
                    <button className="git-btn git-btn-danger-sm" onClick={() => handleDeleteRepo(r.name)}>
                      Confirm Delete
                    </button>
                    <button className="git-btn git-btn-ghost-sm" onClick={() => setConfirmDelete(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button className="git-btn git-btn-ghost-sm git-btn-danger-hover" onClick={() => setConfirmDelete(r.name)} title="Remove remote">
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="git-settings-card">
        <div className="git-settings-card-header">
          <Shield size={16} />
          <span>Push Protection</span>
        </div>
        <div className="git-settings-card-body">
          <div className="git-protection-notice">
            <AlertTriangle size={16} />
            <span>Git push is <strong>always manual</strong>. Nothing is pushed to remote without your explicit approval.</span>
          </div>
        </div>
      </div>

      {status && (
        <div className={`git-status-toast ${status.startsWith('Error') ? 'error' : ''}`}>
          {status}
        </div>
      )}
    </>
  );
};

const EmulatorSettingsSection: React.FC = () => {
  const [settings, setSettings] = useState<EmulatorSettings>(DEFAULT_EMULATOR_SETTINGS);
  const [hwInfo, setHwInfo] = useState<{ totalRamMb: number; cpuCores: number; cpuModel: string; hypervisor: string; cpuVirtualization: boolean; hypervisorRunning: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [adapters, setAdapters] = useState<EmulatorGpuAdapter[]>([]);
  const [adaptersLoading, setAdaptersLoading] = useState(true);
  const [adapterError, setAdapterError] = useState<string | null>(null);
  const adapterRequest = useRef(0);
  const [graphicsPath, setGraphicsPath] = useState('');
  const [graphicsBusy, setGraphicsBusy] = useState(false);
  const [graphicsStatus, setGraphicsStatus] = useState('');

  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedSettings = useRef(settings);

  const readHardware = useCallback(async () => {
    try {
      const hw = await window.spalestudio.androidGetSystemHardwareInfo();
      if (!mounted.current) return;
      setHwInfo(hw as { totalRamMb: number; cpuCores: number; cpuModel: string; hypervisor: string; cpuVirtualization: boolean; hypervisorRunning: boolean } | null);
    } catch { }
  }, []);

  const readAdapters = useCallback(async () => {
    const request = ++adapterRequest.current;
    setAdaptersLoading(true);
    try {
      const result = readEmulatorGpuAdapters(await window.spalestudio.androidListEmulatorGpuAdapters());
      if (!mounted.current || request !== adapterRequest.current) return;
      if (!result.error) setAdapters(result.adapters);
      setAdapterError(result.error);
    } catch {
      if (mounted.current && request === adapterRequest.current) setAdapterError('Graphics adapters could not be detected. You can use Automatic or retry.');
    } finally {
      if (mounted.current && request === adapterRequest.current) setAdaptersLoading(false);
    }
  }, []);

  const windowsGraphics = useCallback(async (open: boolean) => {
    setGraphicsBusy(true);
    setGraphicsStatus('');
    try {
      const result = await window.spalestudio.androidEmulatorGraphicsSettings(open);
      if (!mounted.current) return;
      setGraphicsPath(typeof result?.rendererPath === 'string' ? result.rendererPath : '');
      setGraphicsStatus(result?.error || (open
        ? result?.opened ? 'Choose this emulator in Windows, save the GPU preference, then restart the emulator.' : 'Windows graphics settings could not be opened.'
        : result?.rendererPath ? '' : 'The emulator renderer path is unavailable. Check the selected Android SDK.'));
    } catch {
      if (mounted.current) setGraphicsStatus('Windows graphics settings are unavailable. Check the selected Android SDK and try again.');
    } finally {
      if (mounted.current) setGraphicsBusy(false);
    }
  }, []);

  const copyGraphicsPath = async () => {
    if (!graphicsPath) return;
    try {
      await window.spalestudio.clipboardWriteText(graphicsPath);
      if (mounted.current) setGraphicsStatus('Emulator path copied.');
    } catch {
      if (mounted.current) setGraphicsStatus('The path could not be copied. Select and copy the path shown here.');
    }
  };

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setSettingsLoaded(false);
    setError(null);
    const [emulator, hardware] = await Promise.allSettled([
      Promise.resolve().then(() => window.spalestudio.androidGetEmulatorSettings()).then(loadEmulatorPreferences),
      Promise.resolve().then(() => window.spalestudio.androidGetSystemHardwareInfo()),
    ]);
    if (!mounted.current) return;
    if (emulator.status === 'fulfilled') {
      const loaded = normalizeEmulatorSettings(emulator.value);
      setSettings(loaded);
      setSettingsLoaded(true);
      savedSettings.current = loaded;
      setDirty(false);
    } else {
      setError('The saved emulator settings could not be loaded. Retry before changing them.');
    }
    if (hardware.status === 'fulfilled') {
      setHwInfo(hardware.value as typeof hwInfo);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    mounted.current = true;
    void loadSettings();
    void readAdapters();
    void windowsGraphics(false);
    return () => {
      mounted.current = false;
      ++adapterRequest.current;
      if (savedTimer.current) clearTimeout(savedTimer.current);
    };
  }, [loadSettings, readAdapters, windowsGraphics]);

  useEffect(() => {
    const onFocus = () => { void readHardware(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [readHardware]);

  const openWindowsFeatures = useCallback(() => {
    void window.spalestudio.androidOpenWindowsFeatures?.();
  }, []);

  const handleCancel = () => {
    setSettings(savedSettings.current);
    setDirty(false);
    setSaved(false);
    setError(null);
  };

  const updateField = (field: keyof EmulatorSettings, value: number | string) => {
    setSettings(prev => ({ ...prev, [field]: value, profile: 'custom' }));
    setDirty(true);
    setSaved(false);
  };

  const applyProfile = (profileId: string) => {
    const p = EMU_PROFILES[profileId as keyof typeof EMU_PROFILES];
    if (!p) return;
    const limits = emulatorHardwareLimits(hwInfo);
    setSettings(prev => ({ ...prev, ramMb: Math.min(p.ramMb, limits.ramMb), cpuCores: Math.min(p.cpuCores, limits.cpuCores), gpuMode: p.gpuMode, profile: profileId }));
    setDirty(true);
    setSaved(false);
  };

  const handleSave = async () => {
    if (saving || !settingsLoaded) return;
    if (settings.gpuMode === 'host' && settings.gpuAdapter !== 'auto' && (adaptersLoading || adapterError || !adapters.some(a => a.id.toLowerCase() === settings.gpuAdapter.toLowerCase()))) {
      setError('The selected graphics adapter is unavailable. Refresh the list or choose Automatic before saving.');
      return;
    }
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const persisted = await saveEmulatorPreferences(settings,
        value => window.spalestudio.androidSaveEmulatorSettings(value));
      if (!mounted.current) return;
      setSettings(persisted);
      savedSettings.current = persisted;
      setDirty(false);
      setSaved(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => {
        if (mounted.current) setSaved(false);
      }, 4000);
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'The emulator settings could not be saved. Try again.');
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="emu-settings">
        <div className="emu-settings-header">
          <div className="emu-settings-title-row">
            <Smartphone size={20} />
            <h3>Android Emulator</h3>
          </div>
        </div>
        <div className="emu-card emu-skeleton-card">
          <div className="emu-skeleton-bar" style={{ width: '60%' }} />
          <div className="emu-skeleton-bar" style={{ width: '40%' }} />
          <div className="emu-skeleton-bar" style={{ width: '80%' }} />
        </div>
      </div>
    );
  }

  const controlsDisabled = saving || !settingsLoaded;
  const selectedAdapterMissing = settings.gpuAdapter !== 'auto' && !adapters.some(a => a.id.toLowerCase() === settings.gpuAdapter.toLowerCase());
  const limits = emulatorHardwareLimits(hwInfo);
  const minRam = Math.min(1024, settings.ramMb);
  const maxRam = Math.max(limits.ramMb, settings.ramMb);
  const maxCores = Math.max(limits.cpuCores, settings.cpuCores);
  const ramPercent = emulatorSettingPercent(settings.ramMb, minRam, maxRam);
  const cpuPercent = emulatorSettingPercent(settings.cpuCores, 1, maxCores);

  return (
    <div className="emu-settings">
      <div className="emu-settings-header">
        <div className="emu-settings-title-row">
          <Smartphone size={20} />
          <h3>Android Emulator</h3>
        </div>
        <p className="emu-settings-subtitle">Choose the RAM, CPU and graphics used the next time you start an emulator.</p>
      </div>

      {error && <div className="emu-alert" role="alert">
        <AlertTriangle size={14} />
        <div><strong>{error}</strong>
          {!dirty && <button className="emu-alert-btn" onClick={() => void loadSettings()} disabled={saving}>Retry loading</button>}
        </div>
      </div>}

      {hwInfo && (
        <div className="emu-system-banner">
          <div className="emu-system-chip">
            <Cpu size={13} />
            <span>{hwInfo.cpuModel.split(' ').slice(0, 4).join(' ')}</span>
          </div>
          <div className="emu-system-chip">
            <MemoryStick size={13} />
            <span>{Math.round(hwInfo.totalRamMb / 1024)} GB</span>
          </div>
          <div className={`emu-system-chip ${hwInfo.hypervisor !== 'none' ? 'emu-chip-ok' : 'emu-chip-warn'}`}>
            <Zap size={13} />
            <span>{hwInfo.hypervisor !== 'none' ? hwInfo.hypervisor : 'No Hypervisor'}</span>
          </div>
        </div>
      )}

      <div className="emu-card">
        <div className="emu-card-label"><Zap size={14} /> Performance Profile</div>
        <div className="emu-profiles">
          {Object.entries(EMU_PROFILES).map(([id, p]) => (
            <button
              key={id}
              className="emu-profile-pill"
              data-active={settings.profile === id}
              onClick={() => applyProfile(id)}
              disabled={controlsDisabled}
            >
              <span className="emu-profile-icon"><p.icon size={16} /></span>
              <span className="emu-profile-text">
                <span className="emu-profile-label">{p.label}</span>
                <span className="emu-profile-desc">{p.desc}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="emu-card">
        <div className="emu-card-label"><MemoryStick size={14} /> Performance</div>

        <div className="emu-slider-row">
          <div className="emu-slider-header">
            <span className="emu-slider-name">RAM Allocation</span>
            <span className="emu-slider-value">{settings.ramMb >= 1024 ? `${(settings.ramMb / 1024).toFixed(1)} GB` : `${settings.ramMb} MB`}</span>
          </div>
          <div className="emu-slider-track-wrap">
            <input
              type="range" min={minRam} max={maxRam} step={512}
              aria-label="RAM allocation" disabled={controlsDisabled}
              value={settings.ramMb}
              onChange={(e) => updateField('ramMb', parseInt(e.target.value))}
              className="emu-range"
            />
            <div className="emu-slider-fill" style={{ width: `${ramPercent}%` }} />
          </div>
          <div className="emu-slider-ticks">
            <span>{minRam / 1024} GB</span>
            <span>{Math.round(maxRam / 2048)} GB</span>
            <span>{Math.round(maxRam / 1024)} GB</span>
          </div>
        </div>

        <div className="emu-slider-row">
          <div className="emu-slider-header">
            <span className="emu-slider-name">CPU Cores</span>
            <span className="emu-slider-value">{settings.cpuCores} {settings.cpuCores === 1 ? 'core' : 'cores'}</span>
          </div>
          <div className="emu-slider-track-wrap">
            <input
              type="range" min={1} max={maxCores} step={1}
              aria-label="CPU cores" disabled={controlsDisabled}
              value={settings.cpuCores}
              onChange={(e) => updateField('cpuCores', parseInt(e.target.value))}
              className="emu-range"
            />
            <div className="emu-slider-fill" style={{ width: `${cpuPercent}%` }} />
          </div>
          <div className="emu-slider-ticks">
            <span>1</span>
            <span>{Math.round(maxCores / 2)}</span>
            <span>{maxCores}</span>
          </div>
        </div>
      </div>

      <div className="emu-card">
        <div className="emu-card-label"><Monitor size={14} /> Graphics</div>
        <div className="emu-gpu-options">
          {GPU_OPTIONS.map(opt => (
            <button
              key={opt.value}
              className="emu-gpu-option"
              data-active={opt.value === 'software' ? isSoftwareEmulatorMode(settings.gpuMode) : settings.gpuMode === opt.value}
              onClick={() => updateField('gpuMode', opt.value)}
              disabled={controlsDisabled}
            >
              <span className="emu-gpu-icon"><opt.icon size={16} /></span>
              <div className="emu-gpu-text">
                <span className="emu-gpu-label">{opt.label}</span>
                <span className="emu-gpu-desc">{opt.desc}</span>
              </div>
              {(opt.value === 'software' ? isSoftwareEmulatorMode(settings.gpuMode) : settings.gpuMode === opt.value) && <Check size={14} className="emu-gpu-check" />}
            </button>
          ))}
        </div>
        {isSoftwareEmulatorMode(settings.gpuMode) && <div className="emu-renderer-choice">
          <label htmlFor="emu-software-renderer">Software renderer</label>
          <select id="emu-software-renderer" value={settings.gpuMode} onChange={e => updateField('gpuMode', e.target.value)} disabled={controlsDisabled}>
            <option value="software">Automatic software renderer</option>
            <option value="lavapipe">Lavapipe</option>
            <option value="swiftshader">SwiftShader</option>
            <option value="swangle">ANGLE with SwiftShader</option>
            {settings.gpuMode === 'swiftshader_indirect' && <option value="swiftshader_indirect">SwiftShader (legacy setting)</option>}
            {settings.gpuMode === 'angle_indirect' && <option value="angle_indirect">ANGLE (legacy setting)</option>}
          </select>
          <p>Uses the CPU for graphics. Start with Automatic, then compare another renderer if needed.</p>
        </div>}
        {settings.gpuMode === 'off' && <p className="emu-settings-subtitle">Graphics are disabled in your saved settings. Choose a renderer above to enable them.</p>}
        {settings.gpuMode === 'host' && <div className="emu-renderer-choice">
          <div className="emu-renderer-label"><label htmlFor="emu-graphics-adapter">Vulkan adapter</label>
            <button type="button" onClick={() => void readAdapters()} disabled={controlsDisabled || adaptersLoading} aria-label="Refresh Vulkan adapters"><RefreshCw size={13} />{adaptersLoading ? 'Detecting...' : 'Refresh'}</button>
          </div>
          <select id="emu-graphics-adapter" title={settings.gpuAdapter} value={adapters.find(a => a.id.toLowerCase() === settings.gpuAdapter.toLowerCase())?.id || settings.gpuAdapter} onChange={e => updateField('gpuAdapter', e.target.value)} disabled={controlsDisabled || adaptersLoading}>
            <option value="auto">Automatic</option>
            {selectedAdapterMissing && <option value={settings.gpuAdapter} disabled>{settings.gpuAdapter} (unavailable)</option>}
            {adapters.map(a => <option key={a.id} value={a.id}>{a.name}{a.deviceType === 'other' ? '' : ` (${a.deviceType})`}</option>)}
          </select>
          {adapterError ? <p role="status">{adapterError}</p> : selectedAdapterMissing && !adaptersLoading ? <p role="status">The saved adapter is not available. Choose another adapter or Automatic.</p> : <p>Selects the Vulkan device at the next start. OpenGL may use the system default adapter.</p>}
          <div className="emu-windows-graphics">
            <div className="emu-renderer-label">
              <span>OpenGL GPU preference</span>
              <button type="button" disabled={graphicsBusy} onClick={() => void windowsGraphics(true)}>Windows graphics settings</button>
            </div>
            <p>In Windows, add this emulator and choose Power saving or High performance. The GPU name is shown there. Restart the emulator after saving.</p>
            {graphicsPath && <div className="emu-graphics-path">
              <code aria-label="Emulator renderer path">{graphicsPath}</code>
              <button type="button" onClick={() => void copyGraphicsPath()} aria-label="Copy emulator renderer path">Copy path</button>
            </div>}
            {graphicsStatus && <p role="status">{graphicsStatus}</p>}
          </div>
        </div>}
      </div>

      {hwInfo && (
        <div className="emu-card">
          <div className="emu-card-label"><Shield size={14} /> Virtualization</div>
          <div className="emu-virt-row">
            <div className="emu-virt-info">
              <span className="emu-virt-name">Hypervisor</span>
              <span className="emu-virt-desc">Hardware-assisted CPU virtualization</span>
            </div>
            <div className={`emu-status-badge ${hwInfo.hypervisor === 'WHPX' ? 'emu-status-ok' : hwInfo.cpuVirtualization ? 'emu-status-warn' : 'emu-status-error'}`}>
              {hwInfo.hypervisor === 'WHPX'
                ? <Check size={13} className="emu-status-tick" />
                : <span className="emu-status-dot" />}
              {hwInfo.hypervisor === 'WHPX'
                ? 'WHPX Active'
                : hwInfo.hypervisor === 'Hyper-V' ? 'Hyper-V only — no WHPX'
                : hwInfo.cpuVirtualization ? 'Not enabled' : 'Unavailable'}
            </div>
          </div>
          {!hwInfo.cpuVirtualization && (
            <div className="emu-alert">
              <Info size={14} />
              <div>
                <strong>Virtualization is off in the BIOS</strong>
                <p>Turn on SVM Mode (AMD) or Intel VT-x in your firmware settings. Windows cannot enable it for you.</p>
              </div>
            </div>
          )}
          {hwInfo.cpuVirtualization && hwInfo.hypervisor === 'none' && (
            <div className="emu-alert">
              <Info size={14} />
              <div>
                <strong>Your CPU supports it, Windows is not using it</strong>
                <p>
                  Tick <strong className="emu-alert-inline">Windows Hypervisor Platform</strong> —
                  near the bottom of that list, not the Hyper-V entry — for significantly better
                  emulator performance.
                </p>
                <button className="emu-alert-btn" onClick={openWindowsFeatures}>
                  Open Windows Features
                </button>
              </div>
            </div>
          )}
          {hwInfo.hypervisor === 'Hyper-V' && (
            <div className="emu-alert">
              <Info size={14} />
              <div>
                <strong>Hyper-V is on, but the emulator wants WHPX</strong>
                <p>
                  <strong className="emu-alert-inline">Windows Hypervisor Platform</strong> is a
                  separate box from Hyper-V, near the bottom of that list — Hyper-V being ticked
                  is not the same thing, and it is the one the Android emulator accelerates
                  through. Tick it, let Windows restart, and the emulator is faster from the next
                  boot.
                </p>
                <button className="emu-alert-btn" onClick={openWindowsFeatures}>
                  Open Windows Features
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <p className="emu-settings-subtitle">Running emulators keep their current settings. Android API 37 and newer phone images use at least 4 GB of RAM.</p>
      {(settings.ramMb > limits.ramMb || settings.cpuCores > limits.cpuCores) &&
        <p className="emu-dirty-msg">These saved values exceed the suggested limits for this computer. Choose a profile or adjust them before the next start.</p>}

      <div className={`emu-action-bar ${dirty || saved || error ? 'emu-action-bar--dirty' : ''}`}>
        <div className="emu-action-status">
          {saved && <span className="emu-saved-msg"><Check size={14} /> Saved for next start</span>}
          {dirty && !saved && <span className="emu-dirty-msg">Applies at the next start</span>}
        </div>
        <div className="emu-action-buttons">
          {dirty && (
            <button className="emu-btn-cancel" onClick={handleCancel} disabled={controlsDisabled}>
              Cancel
            </button>
          )}
          <button className={`emu-btn-apply ${dirty ? '' : 'emu-btn-applied'}`} onClick={handleSave} disabled={!dirty || controlsDisabled}>
            {saving ? <><Loader size={13} className="android-spin" /> Saving...</> : dirty ? 'Save changes' : 'Up to date'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const SettingsModal: React.FC = () => {
  const { isOpen, activeSection, settings, closeSettings, setSection, updateSettings } =
    useSettingsStore();
  const { mode, setMode } = useThemeStore();
  const [showLogViewer, setShowLogViewer] = useState(false);

  const installedExtensions = useExtensionsStore((s) => s.installed);
  const builtInIds = new Set([...SECTIONS, ...CONDITIONAL_SECTIONS].map((s) => s.id));
  const extensionSections = getAllExtensionManifests()
    .filter((m) => m.settingsSection && installedExtensions[m.id] && installedExtensions[m.id].enabled !== false)
    .map((m) => ({ id: m.settingsSection!.id, label: m.settingsSection!.label, icon: m.settingsSection!.icon }))
    .filter((s) => {
      if (!builtInIds.has(s.id)) return true;
      console.error(
        `[Settings] Extension section id "${s.id}" collides with a built-in tab and was hidden. `
        + 'Extension section ids must not match a built-in id.',
      );
      return false;
    });

  const androidToolchain = useAndroidStore((s) => s.toolchain);
  const detectToolchain = useAndroidStore((s) => s.detectToolchain);
  const toolchainAsked = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      toolchainAsked.current = false;
      return;
    }
    if (toolchainAsked.current || androidToolchain) return;
    toolchainAsked.current = true;
    void detectToolchain();
  }, [isOpen, androidToolchain, detectToolchain]);

  const [navQuery, setNavQuery] = React.useState('');

  const visibleSections = [
    ...SECTIONS,
    ...CONDITIONAL_SECTIONS.filter(
      (s) => androidToolchain?.emulator.installed || activeSection === s.id,
    ),
    ...extensionSections,
  ];

  const navGroups = React.useMemo(() => {
    const q = navQuery.trim().toLowerCase();
    const match = (s: { id: string; label: string }) =>
      !q || textMatches(s.label, q) || s.id === activeSection;

    const placed = new Set(NAV_GROUPS.flatMap((g) => g.ids));
    const groups = NAV_GROUPS.map((g) => ({
      label: g.label,
      items: g.ids
        .map((id) => visibleSections.find((s) => s.id === id))
        .filter((s): s is (typeof visibleSections)[number] => Boolean(s))
        .filter(match),
    }));

    const rest = visibleSections.filter((s) => !placed.has(s.id)).filter(match);
    if (rest.length) groups.push({ label: 'More', items: rest });

    return groups.filter((g) => g.items.length > 0);
  }, [visibleSections, navQuery, activeSection]);


  const hooks = useClaudeHooks();

  useSuppressNativeOverlay(isOpen);
  if (!isOpen) return null;

  const renderSection = () => {
    switch (activeSection) {
      case 'performance': return <PerformanceSection />;
      case 'language': return <LanguageSection />;
      case 'mcp':
        return <div className="settings-section"><MemoryClaudeSection /><McpServersSection /></div>;
      case 'automation':
        return <AutomationSection />;

      case 'hooks':
        return <div className="settings-section"><AgentHooksSection /></div>;

      case 'general':
        return (
          <div className="settings-section">
            <UpdateSettings />

            <div className="settings-group-label">Startup</div>


            <div className="settings-row">
              <div>
                <div className="settings-row-label">When a project opens</div>
                <div className="settings-row-desc">Reopen its terminals, files and layout, or start on a clean board</div>
              </div>
              <select
                className="select"
                value={settings.startupBehavior}
                onChange={(e) => updateSettings({ startupBehavior: e.target.value as StartupBehavior })}
              >
                <option value="restore-session">Restore session</option>
                <option value="empty">Start empty</option>
              </select>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Where links open</div>
                <div className="settings-row-desc">An address an agent prints — a dev server, a sign-in page — and links you press. SpaleStudio's own browser, or the one on this PC</div>
              </div>
              <select
                className="select"
                value={settings.browserTarget ?? 'app'}
                onChange={(e) => updateSettings({ browserTarget: e.target.value as 'app' | 'system' })}
              >
                <option value="app">SpaleStudio's browser</option>
                <option value="system">The PC's browser</option>
              </select>
            </div>


            <div className="settings-group-label">Autosave</div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Autosave</div>
                <div className="settings-row-desc">Saves the file you are editing without asking. Crash recovery for terminals and layout is always kept.</div>
              </div>
              <button
                className={`toggle ${settings.autosaveEnabled ? 'active' : ''}`}
                onClick={() => updateSettings({ autosaveEnabled: !settings.autosaveEnabled })}
                role="switch"
                aria-checked={settings.autosaveEnabled}
                aria-label="Toggle autosave"
              />
            </div>

            {settings.autosaveEnabled && (
              <div className="settings-row">
                <div>
                  <div className="settings-row-label">Autosave interval</div>
                  <div className="settings-row-desc">How often the project is written while it has unsaved changes — from 3 seconds to 60 minutes.</div>
                </div>
                <AutosaveInterval ms={settings.autosaveIntervalMs} onChange={(ms) => updateSettings({ autosaveIntervalMs: ms })} />
              </div>
            )}

            <SystemSection />

            <div className="settings-row"><div><div className="settings-row-label">Performance <span className="settings-badge">In development</span></div><div className="settings-row-desc">Automatic resource management is turned off while it is being built; agents and messages are never held for resources.</div></div><button type="button" onClick={() => setSection('performance')}>Open Performance</button></div>

            <div className="settings-group-label">Game mode</div>
            <div className="settings-row" aria-disabled="true">
              <div>
                <div className="settings-row-label">Keep out of the way during a game <span className="settings-badge">In development</span></div>
                <div className="settings-row-desc">
                  Holding notifications back and telling agents you are away while a game is
                  in front. This feature is still being built and is turned off.
                </div>
              </div>
              <button className="toggle" disabled role="switch" aria-checked={false} aria-label="Game mode (in development)" />
            </div>
          </div>
        );

      case 'appearance':
        return (
          <div className="settings-section">
            <div className="settings-group-label">Theme</div>

            <ThemeGrid mode={mode} setMode={setMode} />

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Editor theme</div>
                <div className="settings-row-desc">Syntax colours in the code editor</div>
              </div>
              <select
                className="select"
                value={settings.editor.theme}
                onChange={(e) =>
                  updateSettings({
                    editor: { ...settings.editor, theme: e.target.value as EditorSettings['theme'] },
                  })
                }
              >
                <option value="auto">Auto (follow app theme)</option>
                <option value="oneDark">One Dark</option>
                <option value="zenithLight">Zenith Light</option>
              </select>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Terminal theme</div>
                <div className="settings-row-desc">Palette for terminal and agent panes on the dark theme</div>
              </div>
              <select
                className="select"
                value={settings.terminal.terminalTheme}
                onChange={(e) =>
                  updateSettings({
                    terminal: { ...settings.terminal, terminalTheme: e.target.value },
                  })
                }
              >
                {Object.keys(TERMINAL_THEMES).map((name) => (
                  <option key={name} value={name}>
                    {name.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                  </option>
                ))}
              </select>
            </div>

          </div>
        );

      case 'ssh':
        return (
          <div className="settings-section">
            <SshSettingsPage />
          </div>
        );

      case 'terminal':
        return (
          <div className="settings-section">
            <div className="settings-group-label">Text</div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Font size</div>
                <div className="settings-row-desc">Applies to every terminal and agent pane</div>
              </div>
              <input
                type="number"
                className="input settings-input-num"
                aria-label="Terminal font size"
                value={settings.terminal.fontSize}
                min={8}
                max={32}
                onChange={(e) =>
                  updateSettings({
                    terminal: { ...settings.terminal, fontSize: parseInt(e.target.value) || 14 },
                  })
                }
              />
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Line height</div>
                <div className="settings-row-desc">1.2 suits box-drawing characters; 1.5 is prose spacing and stretches them</div>
              </div>
              <input
                type="number"
                className="input settings-input-num"
                aria-label="Terminal line height"
                value={settings.terminal.lineHeight}
                min={1}
                max={3}
                step={0.1}
                onChange={(e) =>
                  updateSettings({
                    terminal: { ...settings.terminal, lineHeight: parseFloat(e.target.value) || DEFAULT_SETTINGS.terminal.lineHeight },
                  })
                }
              />
            </div>

            <div className="settings-group-label">Cursor</div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Cursor style</div>
                <div className="settings-row-desc">Shape of the caret when a terminal has focus</div>
              </div>
              <select
                className="select"
                value={settings.terminal.cursorStyle}
                onChange={(e) =>
                  updateSettings({
                    terminal: { ...settings.terminal, cursorStyle: e.target.value as CursorStyle },
                  })
                }
              >
                <option value="block">Block</option>
                <option value="underline">Underline</option>
                <option value="bar">Bar</option>
              </select>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Cursor blink</div>
                <div className="settings-row-desc">A blinking caret is easier to find; a steady one is quieter</div>
              </div>
              <button
                className={`toggle ${settings.terminal.cursorBlink ? 'active' : ''}`}
                onClick={() =>
                  updateSettings({
                    terminal: { ...settings.terminal, cursorBlink: !settings.terminal.cursorBlink },
                  })
                }
                role="switch"
                aria-checked={settings.terminal.cursorBlink}
                aria-label="Toggle cursor blink"
              />
            </div>

            <div className="settings-group-label">Shell &amp; history</div>

            <div className="settings-row is-stacked">
              <div>
                <div className="settings-row-label">Default shell</div>
                <div className="settings-row-desc">Leave empty to use the system default</div>
              </div>
              <input
                className="input settings-input-mono"
                value={settings.terminal.defaultShell}
                onChange={(e) =>
                  updateSettings({ terminal: { ...settings.terminal, defaultShell: e.target.value } })
                }
                placeholder="System default"
              />
            </div>

            <div className="settings-row is-stacked">
              <div>
                <div className="settings-row-label">Terminal font</div>
                <div className="settings-row-desc">Monospace only — a proportional font breaks box drawing</div>
              </div>
              <input
                className="input settings-input-mono"
                value={settings.terminal.fontFamily}
                onChange={(e) =>
                  updateSettings({ terminal: { ...settings.terminal, fontFamily: e.target.value } })
                }
              />
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Scrollback lines</div>
                <div className="settings-row-desc">How much history each terminal keeps in memory</div>
              </div>
              <input
                type="number"
                className="input settings-input-num"
                aria-label="Scrollback lines"
                value={settings.terminal.scrollback}
                min={100}
                max={100000}
                step={1000}
                onChange={(e) =>
                  updateSettings({
                    terminal: {
                      ...settings.terminal,
                      scrollback: parseInt(e.target.value) || 10000,
                    },
                  })
                }
              />
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Default working directory</div>
                <div className="settings-row-desc">Where a new terminal opens when the project does not decide it</div>
              </div>
              <input
                className="input settings-input-mono"
                value={settings.terminal.defaultCwd}
                onChange={(e) =>
                  updateSettings({
                    terminal: { ...settings.terminal, defaultCwd: e.target.value },
                  })
                }
                placeholder="System default"
              />
            </div>
          </div>
        );

      case 'keyboard':
        return (
          <div className="settings-section">
            <GlobalShortcutsSection />
            <InAppShortcutsSection />
          </div>
        );

      case 'security':
        return (
          <div className="settings-section settings-section--readable">
            <DataHandlingNote />
          </div>
        );

      case 'ai-agents': {
        const logging = settings.agentLog?.enabled !== false;
        const includeAssist = settings.agentLog?.includeAssist !== false;
        return (
          <div className="settings-section">
            <SpaleProvidersSection />

            <CustomApisSection />

            <CodeAssistSection />

            <SwarmPermissionsSection />
            <div className="settings-group-label">Agent logs</div>
            <p className="settings-page-note">
              A private, on-device record of everything you send to your agents, written to a
              gitignored <code>agent-logs</code> folder. Nothing is ever uploaded.
            </p>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Log agent input</div>
                <div className="settings-row-desc">
                  Record each prompt or command you type or paste into an agent terminal.
                </div>
              </div>
              <button
                className={`toggle ${logging ? 'active' : ''}`}
                onClick={() => updateSettings({ agentLog: { enabled: !logging, includeAssist } })}
                role="switch"
                aria-checked={logging}
                aria-label="Toggle agent input logging"
              />
            </div>

            <div className={`settings-row${logging ? '' : ' settings-row--muted'}`}>
              <div>
                <div className="settings-row-label">Include SpaleAssist</div>
                <div className="settings-row-desc">
                  Record what you type into the assistant as well. Your side only — never
                  the files it was shown, and never its replies.
                </div>
              </div>
              <button
                className={`toggle ${logging && includeAssist ? 'active' : ''}`}
                onClick={() => updateSettings({ agentLog: { enabled: logging, includeAssist: !includeAssist } })}
                disabled={!logging}
                role="switch"
                aria-checked={includeAssist}
                aria-label="Toggle SpaleAssist prompt logging"
              />
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-label">Saved logs</div>
                <div className="settings-row-desc">
                  Browse everything that has been recorded, per agent session.
                </div>
              </div>
              <div className="settings-row-control">
                <button className="btn btn-secondary" onClick={() => void window.spalestudio.agentLogReveal()}>
                  In Explorer
                </button>
                <button className="btn btn-primary" onClick={() => setShowLogViewer(true)}>
                  Browse
                </button>
              </div>
            </div>
          </div>
        );
      }

      case 'notifications':
        return (
          <div className="settings-section">
            <ClaudeReportsSection st={hooks.st} read={hooks.read} />
            <NotificationsSection settings={settings} updateSettings={updateSettings} hooks={hooks.st} />
          </div>
        );

      case 'editor':
        return (
          <div className="settings-section">
            <EditorSettingsSection settings={settings} updateSettings={updateSettings} />
          </div>
        );

      case 'integrations':
        return (
          <div className="settings-section">
            <GitSettingsSection />
          </div>
        );

      case 'emulator':
        return <EmulatorSettingsSection />;

      default: {
        const ext = getAllExtensionManifests().find(
          (m) =>
            m.settingsSection?.id === activeSection &&
            installedExtensions[m.id] &&
            installedExtensions[m.id].enabled !== false,
        );
        if (ext?.settingsSection) return ext.settingsSection.render();
        return null;
      }
    }
  };

  return (
    <div className="settings-page" role="dialog" aria-label="Settings">
      <div className="settings-page-inner">
        <div className="modal-header settings-page-header">
          <h3 className="modal-title">Settings</h3>
          <button className="btn-icon" onClick={closeSettings} aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="settings-layout">
          <nav className="settings-nav">
            <div className="settings-search">
              <Search size={13} />
              <input
                value={navQuery}
                onChange={(e) => setNavQuery(e.target.value)}
                placeholder="Search settings…"
                aria-label="Search settings"
              />
            </div>

            {navGroups.map((group) => (
              <React.Fragment key={group.label}>
                <div className="settings-nav-group">{group.label}</div>
                {group.items.map((section) => (
                  <button
                    key={section.id}
                    className={`settings-nav-item rail ${activeSection === section.id ? 'active is-active' : ''}`}
                    onClick={() => setSection(section.id)}
                  >
                    <section.icon size={16} />
                    {IN_DEVELOPMENT_SECTIONS.has(section.id)
                      ? <span className="settings-nav-label-dev">{section.label}<small>In development</small></span>
                      : <span>{section.label}</span>}
                  </button>
                ))}
              </React.Fragment>
            ))}

            {navGroups.length === 0 && (
              <div className="settings-nav-empty">Nothing matches “{navQuery}”</div>
            )}
          </nav>

          <div className="settings-content">{renderSection()}</div>
        </div>
      </div>
      <AgentLogViewer open={showLogViewer} onClose={() => setShowLogViewer(false)} />
    </div>
  );
};


const GamePicker: React.FC = () => {
  const [chosen, setChosen] = useState<string[]>([]);
  const [open, setOpen] = useState<OpenWindow[] | null>(null);
  const [exes, setExes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    void window.spalestudio.gameModeGet?.()
      .then((s) => {
        if (s?.watchlist) setChosen(s.watchlist);
        if (s?.exes) setExes(s.exes);
      })
      .catch(() => { });
  }, []);

  const save = async (next: string[]) => {
    setChosen(next);
    await window.spalestudio.gameModeSetWatchlist?.(next);
  };

  const saveExes = async (next: string[]) => {
    setExes(next);
    await window.spalestudio.gameModeSetExes?.(next);
  };

  const look = async () => {
    setBusy(true);
    setQuery('');
    const found = await window.spalestudio.gameModeOpenWindows?.().catch(() => []) ?? [];
    setBusy(false);
    setOpen(found.filter((w) => !chosen.some((c) => w.title.toLowerCase().includes(c))));
  };

  const addWindow = (w: OpenWindow) => {
    void save([...chosen, w.title]);
    setOpen((list) => (list ? list.filter((o) => o.title !== w.title) : list));
  };

  const fileName = (p: string) => p.split(/[/\\]/).pop() || p;

  const prettyTitle = (t: string) => (
    t === t.toLowerCase() ? t.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : t
  );

  const [icons, setIcons] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    const wanted = [...chosen, ...exes].filter((k) => !(k in icons));
    if (!wanted.length) return;
    void Promise.all(wanted.map(async (key) => {
      const url = await window.spalestudio.gameModeIconFor?.(key).catch(() => null);
      return [key, url] as const;
    })).then((pairs) => {
      if (cancelled) return;
      const found = Object.fromEntries(pairs.filter(([, url]) => !!url) as [string, string][]);
      if (Object.keys(found).length) setIcons((prev) => ({ ...prev, ...found }));
    });
    return () => { cancelled = true; };
  }, [chosen, exes, icons]);

  const gameRow = (key: string, name: string, meta: string | null, remove: () => void) => (
    <div key={key} className="gp-chosen">
      <span className="gp-chosen-icon">
        {icons[key]
          ? <img src={icons[key]} alt="" width={20} height={20} />
          : <Gamepad2 size={16} />}
      </span>
      <div className="gp-chosen-text">
        <span className="gp-chosen-name">{name}</span>
        {meta && <span className="gp-chosen-kind" title={meta}>{meta}</span>}
      </div>
      <button className="btn btn-secondary btn-sm gp-remove" onClick={remove}>Remove</button>
    </div>
  );

  const shown = (open ?? []).filter((w) => {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return w.name.toLowerCase().includes(needle) || w.title.toLowerCase().includes(needle);
  });

  return (
    <div className="settings-row" style={{ display: 'block' }}>
      <div className="settings-row-label">Your games</div>
      <div className="settings-row-desc" style={{ marginBottom: 10 }}>
        {chosen.length === 0 && exes.length === 0
          ? 'None yet — so game mode never turns on. Start a game and add it from the list, or point at the game’s file.'
          : 'A game added by name is matched loosely, so a title that gains a level or a server still counts. One added as a file is matched on the file itself.'}
      </div>

      {chosen.map((title) => gameRow(
        title, prettyTitle(title), null,
        () => void save(chosen.filter((c) => c !== title)),
      ))}

      {exes.map((exe) => gameRow(
        exe, fileName(exe), exe,
        () => void saveExes(exes.filter((e) => e !== exe)),
      ))}

      <div className="gp-actions">
        <button className="btn btn-secondary" disabled={busy} onClick={() => void look()}>
          {busy ? 'Looking…' : open === null ? 'Add a game that is open now' : 'Look again'}
        </button>
        <button className="btn btn-secondary" onClick={() => setPicking(true)}>
          Choose the game’s file…
        </button>
      </div>

      {open !== null && (
        <div className="gp-found">
          {open.length === 0 ? (
            <div className="settings-row-desc">
              Nothing else is open. Start the game, leave it running, and look again.
            </div>
          ) : (
            <>
              <div className="gp-search">
                <Search size={13} />
                <input
                  className="gp-search-input"
                  value={query}
                  placeholder={`Filter ${open.length} open programs`}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Filter open programs"
                />
              </div>

              <div className="gp-list">
                {shown.length === 0 && (
                  <div className="settings-row-desc" style={{ padding: '10px 2px' }}>
                    Nothing open matches that.
                  </div>
                )}
                {shown.map((w) => (
                  <div key={w.title} className="gp-row">
                    <span className="gp-row-icon">
                      {w.icon
                        ? <img src={w.icon} alt="" width={20} height={20} />
                        : <Gamepad2 size={16} />}
                    </span>
                    <div className="gp-row-text">
                      <span className="gp-row-name">{w.name}</span>
                      <span className="gp-row-title">{w.title}</span>
                    </div>
                    <button className="btn btn-secondary btn-sm" onClick={() => addWindow(w)}>Add</button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {picking && (
        <FilePickerDialog
          title="Choose the game"
          hint="Point at the game’s .exe. Matched on the file, so the title can change all it likes."
          confirmLabel="Add game"
          accept={['.exe']}
          onPick={(p) => { setPicking(false); void saveExes([...exes, p]); }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
};
