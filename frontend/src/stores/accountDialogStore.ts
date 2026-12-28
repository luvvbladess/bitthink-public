import { create } from 'zustand';

export type AccountDialogTab =
  | 'profile'
  | 'appearance'
  | 'memory'
  | 'skills'
  | 'google'
  | 'instructions'
  | 'billing';

interface AccountDialogState {
  tab: AccountDialogTab | null;
  open: (tab?: AccountDialogTab) => void;
  setTab: (tab: AccountDialogTab) => void;
  close: () => void;
}

export const useAccountDialogStore = create<AccountDialogState>((set) => ({
  tab: null,
  open: (tab = 'profile') => set({ tab }),
  setTab: (tab) => set({ tab }),
  close: () => set({ tab: null }),
}));
