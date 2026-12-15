import React, { useEffect } from 'react';
import { useSpaleSettingsStore } from '../../stores/spale-settings-store';
import { useSettingsStore } from '../../stores/settings-store';
import { chatFolder, chooseChatFolder } from '../../lib/chat-folder';
import { useChatPreferencesStore } from '../../lib/chat-preferences';
import { keepsRunningAsServer, serverSwitch } from '../../lib/server-switch';


const ToggleRow: React.FC<{
  label: string;
  desc: string;
  on: boolean;
  onToggle: () => void;
}> = ({ label, desc, on, onToggle }) => (
  <div className="settings-row">
    <div>
      <div className="settings-row-label">{label}</div>
      <div className="settings-row-desc">{desc}</div>
    </div>
    <button
      className={`toggle ${on ? 'active' : ''}`}
      onClick={onToggle}
      role="switch"
      aria-checked={on}
      aria-label={label}
    />
  </div>
);

export const SystemSection: React.FC = () => {
  const tray = useSpaleSettingsStore((s) => s.tray);
  const loaded = useSpaleSettingsStore((s) => s.loaded);
  const load = useSpaleSettingsStore((s) => s.load);
  const setTray = useSpaleSettingsStore((s) => s.setTray);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  const ownBrowser = useSettingsStore((s) => s.settings.agentsOwnBrowser !== false);
  useSettingsStore(s => s.settings.chat?.folder);
  useChatPreferencesStore(s => s.preferences);
  const chatsFolder = chatFolder();

  return (
    <>
      <div className="settings-group-label">System</div>

      <ToggleRow
        label="System tray"
        desc="Show a tray icon with quick actions"
        on={tray.enabled}
        onToggle={() => void setTray({ enabled: !tray.enabled })}
      />
      <ToggleRow
        label="Minimize to tray on close"
        desc="Keep running in the background when the window is closed"
        on={tray.minimizeToTrayOnClose}
        onToggle={() => void setTray({ minimizeToTrayOnClose: !tray.minimizeToTrayOnClose })}
      />
      <ToggleRow
        label="Start on system startup"
        desc="Launch SpaleStudio when you log in. Takes effect immediately."
        on={tray.startOnStartup}
        onToggle={() => void setTray({ startOnStartup: !tray.startOnStartup })}
      />
      <ToggleRow
        label="Start minimized"
        desc="Open straight to the tray on startup. Needs the tray enabled."
        on={tray.startMinimized}
        onToggle={() => void setTray({ startMinimized: !tray.startMinimized })}
      />
      <ToggleRow
        label="Keep running as a server"
        desc="Start when you sign in, with no window, and keep running when the window is closed, so your other computers can reach it. The same as turning on the tray and the three switches above."
        on={keepsRunningAsServer(tray)}
        onToggle={() => void setTray(serverSwitch(!keepsRunningAsServer(tray)))}
      />

      <div className="settings-group-label">Agents</div>
      <ToggleRow
        label="Agents use the browser on their own computer"
        desc="The Claude extension shows the browsers of all your computers as if they were here. An agent started on this computer goes to the one that is on it. Turn this off to choose a browser on another computer yourself."
        on={ownBrowser}
        onToggle={() => void useSettingsStore.getState().updateSettings({ agentsOwnBrowser: !ownBrowser })}
      />

      <div className="settings-group-label">Chats</div>
      <div className="settings-row">
        <div>
          <div className="settings-row-label">Where chats live</div>
          <div className="settings-row-desc" title={chatsFolder || undefined}>
            {chatsFolder || 'Not chosen yet. The first new chat asks, and the answer is kept here.'}
          </div>
        </div>
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => { void chooseChatFolder(); }}
        >
          {chatsFolder ? 'Change…' : 'Choose…'}
        </button>
      </div>
    </>
  );
};
