import { create } from 'zustand';

export type ImportMode = 'faculty' | 'subjects' | 'classrooms' | 'semesters';

interface UiState {
  importOpen: boolean;
  importMode: ImportMode;
  openImport: (mode?: ImportMode) => void;
  closeImport: () => void;
}

/** Small UI-only store (not persisted): lets any page open the Excel import dialog on the right tab. */
export const useUiStore = create<UiState>((set) => ({
  importOpen: false,
  importMode: 'faculty',
  openImport: (mode) => set((s) => ({ importOpen: true, importMode: mode ?? s.importMode })),
  closeImport: () => set({ importOpen: false }),
}));
