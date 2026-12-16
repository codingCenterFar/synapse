import * as Dialog from '@radix-ui/react-dialog';
import { BookOpen, Database, HardDrive, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { canUseService } from '../services/network';

interface CatalogStatus {
  model: string;
  records: number;
  papers: number;
  topics: number;
  updated: string;
  available: boolean;
  library: boolean;
}
export default function Library() {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [status, setStatus] = useState<CatalogStatus | null>();
  useEffect(() => {
    if (!open) return;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 4000);
    setStatus(undefined);
    async function read() {
      if (!canUseService()) throw Error();
      const res = await fetch('/__synapse/evidence', {
        cache: 'no-store',
        signal: stop.signal,
        credentials: 'omit',
        redirect: 'error',
      });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!data.local || !Number.isSafeInteger(data.records) || !Number.isSafeInteger(data.papers)) throw Error();
      setStatus(data);
    }
    read()
      .catch(() => setStatus(null))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [open, refresh]);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button className="ev-library-button">
          <Database />
          离线资料库
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="ev-overlay" />
        <Dialog.Content className="ev-sheet ev-library">
          <header>
            <span>
              <HardDrive />
            </span>
            <div>
              <Dialog.Title>离线资料库</Dialog.Title>
              <small>仅查询本地文件，更新包由维护人员手动导入</small>
            </div>
            <Dialog.Close aria-label="关闭资料库">
              <X />
            </Dialog.Close>
          </header>
          <div className="ev-scroll">
            {status === undefined ? (
              <p role="status">正在读取版本…</p>
            ) : !status ? (
              <p role="alert">未连接本地检索服务。请检查离线包是否完整。</p>
            ) : (
              <div className="ev-stats">
                <div>
                  <Database />
                  <strong>{status.available ? status.records.toLocaleString('en-US') : '未就绪'}</strong>
                  <span>专利反应记录</span>
                  <small>{status.model}</small>
                </div>
                <div>
                  <BookOpen />
                  <strong>{status.library ? status.papers : '未就绪'}</strong>
                  <span>论文题录 · {status.topics} 个主题</span>
                  <small>{status.updated ? '快照日期 ' + status.updated.slice(0, 10) : '等待导入'}</small>
                </div>
              </div>
            )}
            <Dialog.Description>
              专利记录用于检索结构邻例和预测分项条件。论文只提供题名、期刊与
              DOI，未收录全文。已保存的草稿继续保留原检索快照。
            </Dialog.Description>
            <h3>在 Windows 更新资料</h3>
            <ol>
              <li>停用工作台，核对更新包来源和校验清单。</li>
              <li>
                将解压后的数据目录拖到 <code>update.cmd</code>。
              </li>
              <li>
                运行 <code>verify.cmd</code>，通过后用 <code>start.cmd</code> 启动。
              </li>
            </ol>
            <button className="ev-reset" onClick={() => setRefresh((n) => n + 1)}>
              <RefreshCw />
              重新检测
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
