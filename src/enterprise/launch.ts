import { create } from 'zustand';

type Origin = 'workflow' | 'routes';
interface OpenLibrary {
  view: Origin;
  experimentId?: number;
}
export const useLibrary = create<{ active?: OpenLibrary; previewTheme?: 'dark'|'light' }>(() => ({}));
export function showLibrary(view: Origin, experimentId?: number) {
  useLibrary.setState({ active: { view, experimentId } });
}
export function hideLibrary() {
  useLibrary.setState({ active: undefined });
}
