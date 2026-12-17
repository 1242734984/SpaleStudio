import { create } from 'zustand';
import type { SshComputer } from '../lib/ssh-computers';
import type { OtherSpace } from '../../shared/types';
import { useDestinationStore } from './destination-store';

/** What is on the page of another computer: its terminals, one Swarm or chat there, a form for a new one, or that computer itself. */
export type RemotePick =
  | { kind: 'terminals'; id?: string }
  | { kind: 'swarm' | 'chat'; id?: string }
  | { kind: 'new'; what: 'swarm' | 'chat'; id?: undefined }
  | { kind: 'desk'; what: 'programs' | 'screen'; id?: undefined };

interface RemoteStudioState {
  computer: SshComputer | null;
  /** The SpaleSpace there that was pressed: the page has its terminals alone. */
  space: OtherSpace | null;
  pick: RemotePick;
  open: (computer: SshComputer, space?: OtherSpace | null, pick?: RemotePick) => void;
  go: (pick: RemotePick) => void;
  everySpace: () => void;
  close: () => void;
}

const startOf = (space: OtherSpace | null | undefined): RemotePick => (space?.swarm ? { kind: 'swarm', id: space.swarm } : { kind: 'terminals' });

/** The page another computer of this person has in the main area, in place of the SpaleSpace that is open here. */
export const useRemoteStudio = create<RemoteStudioState>((set) => ({
  computer: null,
  space: null,
  pick: { kind: 'terminals' },
  open: (computer, space = null, pick) => {
    useDestinationStore.getState().close();
    set({ computer, space, pick: pick ?? startOf(space) });
  },
  go: (pick) => set({ pick }),
  everySpace: () => set({ space: null, pick: { kind: 'terminals' } }),
  close: () => set((s) => (s.computer ? { computer: null, space: null, pick: { kind: 'terminals' } } : s)),
}));
