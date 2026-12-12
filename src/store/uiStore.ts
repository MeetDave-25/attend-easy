import { create } from 'zustand';

export type ImportMode = 'faculty' | 'subjects' | 'classrooms' | 'semesters';

interface UiState {
  importOpen: boolean;
  importMode: ImportMode;
  openImport: (mode?: ImportMode) => void;
  closeImport: () => void;
  /** Phone menu (the full navigation drawer), opened from the bottom bar's "More". */
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  /** Shared-data save status shown in the top bar. */
  syncStatus: SyncStatus;
  syncMessage?: string;
  setSyncStatus: (status: SyncStatus, message?: string) => void;
}

export type SyncStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'error' | 'demo';

/** Small UI-only store (not persisted): lets any page open the Excel import dialog on the right tab. */
export const useUiStore = create<UiState>((set) => ({
  importOpen: false,
  importMode: 'faculty',
  openImport: (mode) => set((s) => ({ importOpen: true, importMode: mode ?? s.importMode })),
  closeImport: () => set({ importOpen: false }),
  menuOpen: false,
  setMenuOpen: (open) => set({ menuOpen: open }),
  syncStatus: 'idle',
  syncMessage: undefined,
  setSyncStatus: (status, message) => set({ syncStatus: status, syncMessage: message }),
}));
