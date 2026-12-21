import type { SeatRef } from './council-types';
export const publicModel = (name: unknown): name is string =>
  typeof name === 'string' &&
  !name.includes('://') &&
  (/^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(name) || name === 'Qwen3 1.7B');
/** Only public metadata crosses the project/checkpoint boundary. */
export function seatList(raw: unknown): SeatRef[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 4) throw Error('请绑定 2 到 4 个成员模型。');
  const unique = new Set<string>();
  return raw.map((seat, i) => {
    if (
      !seat ||
      (seat.poolId !== undefined && !(typeof seat.poolId === 'string' && /^P[1-8]$/.test(seat.poolId))) ||
      seat.slot !== 'R' + (i + 1) ||
      !['compatible', 'local'].includes(seat.provider) ||
      !publicModel(seat.model) ||
      (seat.provider === 'local') !== (seat.model === 'Qwen3 1.7B') ||
      typeof seat.binding !== 'string' ||
      !/^[a-f0-9]{32}$/.test(seat.binding) ||
      unique.has(seat.binding)
    )
      throw Error('成员模型缺失或连接版本无效，请重新连接。');
    unique.add(seat.binding);
    return {
      ...(seat.poolId ? { poolId: seat.poolId } : {}),
      slot: seat.slot,
      provider: seat.provider,
      model: seat.model,
      binding: seat.binding,
    };
  });
}
export const containsCredential = (input: string) =>
  /(?:sk-[A-Za-z0-9_-]{10,}|(?:api[ _-]?key|authorization)\s*[:=：]\s*\S+|bearer\s+[A-Za-z0-9._-]{8,})/i.test(
    input,
  );
const key = 'synapse.council.assignments.v1';
export function loadAssignments(): SeatRef[] {
  try {
    const value = sessionStorage.getItem(key);
    return value ? seatList(JSON.parse(value)) : [];
  } catch {
    return [];
  }
}
export function rememberAssignments(seats: SeatRef[]) {
  try {
    if (seats.length) sessionStorage.setItem(key, JSON.stringify(seatList(seats)));
    else sessionStorage.removeItem(key);
  } catch {
    /* no persistence available */
  }
}
