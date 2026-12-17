import type { View } from '../components/StudioHeader';
import type { MoleculeInput } from '../types';

export interface SpaceEntry {
  from?: View;
  editor?: MoleculeInput;
  batchId?: string;
  routeId?: string;
  strategyId?: string;
}
