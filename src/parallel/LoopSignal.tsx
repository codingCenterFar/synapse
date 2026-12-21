import './loop-signal.css';
import { stationInfo } from './station-client';
import { openLens } from '../research-lens/launch';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Activity } from 'lucide-react';
import { openStudy } from './entry';
export const useLoopSignal = create<{ id?: string; label: string; attention: boolean }>(() => ({
  label: '',
  attention: false,
}));
export function LoopSignal({ visible }: { visible: boolean }) {
  const { id, label, attention } = useLoopSignal();
  useEffect(() => {
    try {
      if (sessionStorage.getItem('synapse.accs.watches.v1')) void import('./loop-store');
    } catch {
      /* optional progress restoration */
    }
  }, []);
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!visible || import.meta.env.DEV) return;
    let gone = false,
      timer: number;
    async function sync() {
      try {
        const info = await stationInfo();
        if (!gone) {
          setUnread(info.unread ?? 0);
          if (!info.enabled) return;
        }
      } catch {
        if (!gone) setUnread(0);
      }
      if (!gone) timer = window.setTimeout(sync, 20000);
    }
    void sync();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [visible]);
  if (!visible) return null;
  if (unread)
    return (
      <button
        type="button"
        className="cl-global"
        data-attention="true"
        onClick={() => openLens({ station: true })}
      >
        <Activity size={15} />
        服务器值守 · {unread} 条未读
      </button>
    );
  if (!label) return null;
  return (
    <button
      type="button"
      className="cl-global"
      onClick={async () => {
        if (id) (await import('./loop-store')).useLoops.getState().choose(id);
        openStudy({ command: '查看实验闭环' });
      }}
      data-attention={attention}
      aria-live="polite"
      title="查看实验闭环"
    >
      <Activity size={15} />
      {label}
    </button>
  );
}
