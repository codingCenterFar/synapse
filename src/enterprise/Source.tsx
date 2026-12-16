import { useEffect, useRef, useState } from 'react';
import { Database, Download, ShieldCheck } from 'lucide-react';
import { accsGraph } from '../workflow/accs-graph';
import type { WorkflowDocument } from '../workflow/types';
import { configured, validateRemote } from './experiments';

export function EnterpriseSource({ doc }: { doc: WorkflowDocument }) {
  const [online, setOnline] = useState<boolean>();
  const [feedback, setFeedback] = useState<{ owner: WorkflowDocument; message: string; valid?: boolean }>();
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController();
    configured(controller.signal)
      .then((ok) => {
        if (!controller.signal.aborted) setOnline(ok);
      })
      .catch(() => {
        if (!controller.signal.aborted) setOnline(false);
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    setBusy(false);
    setFeedback(undefined);
    return () => job.current?.abort();
  }, [doc]);
  async function inspect(download: boolean) {
    const controller = new AbortController();
    job.current?.abort();
    job.current = controller;
    setBusy(true);
    setFeedback(undefined);
    try {
      const graph = accsGraph(doc);
      const json = JSON.stringify(graph);
      if (new Blob([json]).size > 2 * 1024 * 1024)
        throw Error('原生流程超过 2 MB，无法发送校验，请改用工作台的完整草稿导出。');
      if (download) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        a.download = 'ACCS-' + (doc.accs?.id ?? 'graph') + '-validation.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        setFeedback({
          owner: doc,
          message: '已导出节点和连线。完整路线、反应映射和物料记录请使用实验草稿导出。',
        });
        return;
      }
      const reply = await validateRemote(graph, controller.signal);
      if (!controller.signal.aborted) setFeedback({ owner: doc, ...reply });
    } catch (e) {
      if (!controller.signal.aborted)
        setFeedback({
          owner: doc,
          message: e instanceof Error ? e.message : '校验失败，请重试。',
          valid: false,
        });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const source = doc.accs;
  return (
    <section className="ac-source" aria-label="ACCS 实验来源">
      <Database size={15} />
      <strong>
        {source ? 'ACCS #' + source.id + ' · ' + source.code + '  /  V' + source.version : 'ACCS · 流程图'} ·
        本地副本
      </strong>
      {source?.tags.map((tag, i) => (
        <span key={i}>{tag}</span>
      ))}
      {online === false && <span>离线 · 未连接校验服务</span>}
      <button type="button" disabled={busy} onClick={() => void inspect(true)}>
        <Download size={14} />
        导出校验 JSON
      </button>
      {online && (
        <button
          type="button"
          title="仅向已配置的 ACCS 发送当前节点、参数和连线，不写回实验"
          disabled={busy}
          onClick={() => void inspect(false)}
        >
          <ShieldCheck size={15} />
          {busy ? '正在校验…' : '发送至 ACCS 校验'}
        </button>
      )}
      {feedback?.owner === doc && (
        <span role={feedback.valid === false ? 'alert' : 'status'} data-pass={feedback.valid}>
          {feedback.valid === true ? 'ACCS 流程校验通过 · ' : feedback.valid === false ? '未通过校验 · ' : ''}
          {feedback.message}
        </span>
      )}
    </section>
  );
}
