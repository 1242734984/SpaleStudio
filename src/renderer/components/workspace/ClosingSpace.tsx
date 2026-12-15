import React from 'react';
import { useClosingWorkspacesStore } from '../../stores/closing-workspaces-store';
import { useOpenWorkspacesStore } from '../../stores/open-workspaces-store';

/** The name of the workspace in front when it is being closed: the work area then shows nothing of it. */
export function useClosingSpaceInFront(): string | null {
  const front = useOpenWorkspacesStore((s) => s.activeKey);
  return useClosingWorkspacesStore((s) => (front !== null && front in s.names ? s.names[front] : null));
}

/** Said only when ending the programs takes long enough to wonder about. */
export const ClosingSpace: React.FC<{ name: string | null }> = ({ name }) => name === null ? null
  : <div className="closing-space" role="status"><span>Closing {name}…</span></div>;
