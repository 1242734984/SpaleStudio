import React, { useMemo } from 'react';
import { Settings, Moon, Sun, Monitor } from 'lucide-react';
import { useSettingsStore } from '../../stores/settings-store';
import { offeredVersion, useAppUpdateStore } from '../../stores/app-update-store';
import { useThemeStore, themeKind, type ThemeKind } from '../../stores/theme-store';
import { osName, type OsName, type UaData } from './os-name';

function readOsName(): OsName | null {
  try {
    const nav = navigator as Navigator & { userAgentData?: UaData | null };
    return osName(nav.platform, nav.userAgentData ?? null);
  } catch {
    return null;
  }
}

const THEME_KINDS: ReadonlyArray<{
  id: ThemeKind;
  label: string;
  hint: string;
  Icon: typeof Moon;
}> = [
  { id: 'dark', label: 'Dark', hint: 'Dark', Icon: Moon },
  { id: 'light', label: 'Light', hint: 'Light', Icon: Sun },
];

const ThemeSwitch: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const mode = useThemeStore((s) => s.mode);
  const setKind = useThemeStore((s) => s.setKind);
  const current = themeKind(mode);
  return (
    <div
      className={`sb-theme${collapsed ? ' sb-theme--rail' : ''}`}
      role="group"
      aria-label="Theme"
    >
      {THEME_KINDS.map(({ id, label, hint, Icon }) => {
        const on = current === id;
        return (
          <button
            key={id}
            type="button"
            className={`sb-theme-btn${on ? ' is-on' : ''}`}
            title={hint}
            aria-label={label}
            aria-pressed={on}
            onClick={() => setKind(id)}
          >
            <Icon size={12} />
          </button>
        );
      })}
    </div>
  );
};

export const SidebarFooter: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const os = useMemo(readOsName, []);
  const update = useAppUpdateStore((s) => offeredVersion(s.state));
  const settingsTitle = update ? `Settings: SpaleStudio ${update} is out` : 'Settings';
  const openSettings = () => useSettingsStore.getState().openSettings();

  const gear = (
    <button
      type="button"
      className={`sb-head-btn sb-foot-gear${update ? ' has-update' : ''}`}
      title={settingsTitle}
      aria-label={settingsTitle}
      onClick={openSettings}
    >
      <Settings size={14} />
    </button>
  );

  if (collapsed) {
    return (
      <>
        <div className="sb-rule" role="presentation" />
        <div className="sb-foot sb-foot--rail">
          <ThemeSwitch collapsed />
          {gear}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="sb-rule" role="presentation" />
      <div className="sb-foot">
        <div className="sb-foot-id">
          {os && <span className="sb-foot-system" title={`Operating system: ${os}`} aria-label={`Operating system: ${os}`}>
            <Monitor size={12} aria-hidden="true" />
            <span>{os}</span>
          </span>}
          <span className="sb-foot-ctl">
            <ThemeSwitch collapsed={false} />
            {gear}
          </span>
        </div>
      </div>
    </>
  );
};
