import type { BranchLaunch, StudyCommand } from '../parallel/entry';
import { create } from 'zustand';
import type { EvidenceBundle } from '../evidence/types';
import type { Answer } from '../assistant/logic';

export type Side = 'base' | 'candidate';
export type LensMode = 'overlay' | 'lab' | 'evidence';
export type Picked = { side: Side; id: string };
export interface Launch {
  station?: boolean;
  frontier?: boolean;
  seminar?: boolean;
  seminarId?: string;
  selection?: import('../frontier/types').Handoff;
  campaignText?: string;
  programText?: string;
  parallel?: BranchLaunch;
  batchId?: string;
  draftId?: string;
  baseId?: string;
  candidateId?: string;
  nodeId?: string;
  mode?: LensMode;
  timeline?: boolean;
  evidence?: EvidenceBundle;
}
export type LensCommand =
  | StudyCommand
  | { type: 'compare'; base: string; candidate: string }
  | { type: 'mode'; mode: LensMode }
  | { type: 'select'; pick: Picked }
  | { type: 'visit'; id: string }
  | { type: 'tree' | 'timeline' | 'snapshot' | 'fork' | 'retrieve' | 'clear' | 'back' }
  | { type: 'draft'; id: string; node?: string };
export interface LensTools {
  key: string;
  title: string;
  hint: string;
  context: string;
  suggestions: string[];
  campaignCommand?: (text: string) => boolean;
  submit?: (q: string) => Answer | null;
  answer: (q: string) => Answer | null;
  execute: (action: LensCommand) => string;
}

interface LensState {
  request?: Launch;
  ticket: number;
  show: (request?: Launch) => void;
  release: () => void;
}
export function lensHash() {
  if (typeof window === 'undefined') return;
  if (location.hash === '#space/seminar') return 'seminar';
  if (location.hash === '#space/frontier') return 'frontier';
  if (location.hash === '#space/station') return 'station';
  if (location.hash === '#space/branches') return 'branches';
  if (location.hash === '#space/compare') return 'compare';
  if (location.hash === '#space/timeline') return 'timeline';
}

const initial = lensHash();
export const useLens = create<LensState>((set) => ({
  request:
    initial === 'seminar'
      ? { seminar: true }
      : initial === 'frontier'
        ? { frontier: true }
        : initial === 'station'
          ? { station: true }
          : initial === 'branches'
            ? { parallel: {} }
            : initial
              ? { timeline: initial === 'timeline' }
              : undefined,
  ticket: 0,
  show: (request = {}) => {
    const path = request.seminar
      ? '#space/seminar'
      : request.frontier
        ? '#space/frontier'
        : request.station
          ? '#space/station'
          : request.parallel
            ? '#space/branches'
            : request.timeline
              ? '#space/timeline'
              : '#space/compare';
    if (!lensHash()) window.history.pushState(null, '', path);
    else window.history.replaceState(null, '', path);
    set((s) => ({ request, ticket: s.ticket + 1 }));
  },
  release: () => set({ request: undefined }),
}));
export function openLens(request?: Launch) {
  useLens.getState().show(request);
}
