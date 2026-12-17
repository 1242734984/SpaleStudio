import { create } from 'zustand';

export interface SpaceStage {
  draftId?: string;
  name: string | null;
  step: string;
  mode: 'create' | 'edit';
  workspaceId: string | null;
  /** The other computer it is being made for, by the id it is saved under. */
  computer?: string;
}

export interface SpaceSetupStage extends SpaceStage { draftId: string; mode: 'create'; workspaceId: null }

interface SpaceStageStore {
  drafts: SpaceSetupStage[];
  setDrafts: (drafts: SpaceSetupStage[]) => void;
  stage: SpaceStage | null;
  setStage: (stage: SpaceStage | null) => void;
}

export const useSpaceStageStore = create<SpaceStageStore>((set) => ({
  drafts: [],
  setDrafts: (drafts) => set(s => JSON.stringify(s.drafts) === JSON.stringify(drafts) ? s : {drafts}),
  stage: null,
  setStage: (stage) => set((s) => {
    const a = s.stage;
    if (a === stage) return s;
    if (a && stage && a.draftId === stage.draftId && a.name === stage.name && a.step === stage.step && a.mode === stage.mode && a.workspaceId === stage.workspaceId && a.computer === stage.computer) return s;
    return { stage };
  }),
}));

export function spaceRowName(stage: SpaceStage): string {
  return stage.name?.trim() || (stage.step === 'Choosing workspace type' ? 'Create workspace' : 'SpaleSpace');
}

export const SPACE_WIZARD_ROW_KEY = 'space:building';

export const CANCEL_SPACE_SETUP_EVENT = 'spalestudio:cancel-space-setup';

export const PARK_SPACE_SETUP_EVENT = 'spalestudio:park-space-setup';

export const OPEN_SPACE_SETUP_EVENT = 'spalestudio:open-space-setup';
export const SPACE_SETUP_REMOVED_EVENT = 'spalestudio:space-setup-removed';
export function spaceWizardRowKey(draftId:string):string { return `space:building:${draftId}`; }

export const SPACE_SETUP_ROWS_RESTORED_EVENT = 'spalestudio:space-setup-rows-restored';
