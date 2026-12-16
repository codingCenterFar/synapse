import { create } from 'zustand';
import type { Goal } from './intent';

type Launch = {
  ticket: number;
  visible: boolean;
  goal?: Goal;
  label: string;
  show: (goal?: Goal) => void;
  hide: (label?: string) => void;
};

// Only the launcher ships with the header. Load the workspace on first use.
export const useMission = create<Launch>((set) => ({
  ticket: 0,
  visible: false,
  label: '',
  show: (goal) => set((s) => ({ ticket: s.ticket + 1, goal, visible: true })),
  hide: (label = '') => set({ visible: false, goal: undefined, label }),
}));
