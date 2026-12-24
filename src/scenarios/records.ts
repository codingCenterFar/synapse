import {
  blankRules,
  objectives,
  scopes,
  MAX_TARGETS,
  type Atlas,
  type Result,
  type Rules,
  type Target,
} from './engine';
import { sourceNames, type Session } from './sources';
import { formatSensitivitySummary } from './sensitivity';

const prefix = 'synapse.scenarios.v1:';
export interface Snapshot extends Session {
  id: string;
  createdAt: string;
  title: string;
  note: string;
  fingerprint: string;
  targets: string[];
  rules: Rules;
  summary: string;
  report: string;
}

const versions = new WeakMap<Target['routes'], number>();
function revision(routes: Target['routes']) {
  // Change detection for immutable local batch results, not an authentication token.
  const existing = versions.get(routes);
  if (existing !== undefined) return existing;
  let h = 2166136261;
  for (const route of routes) {
    const text = JSON.stringify([
      route.id,
      route.name,
      route.steps,
      route.availability,
      route.nodes.map((n) => [n.id, n.kind, n.name, n.smiles]),
      route.edges.map((e) => [e.source, e.target]),
    ]);
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  versions.set(routes, h);
  return h;
}
export function signature(targets: Target[]) {
  // The same batch can later have a different adopted route. Adoption is deliberately
  // outside the model inputs, and does not invalidate a prior comparison.
  return JSON.stringify(targets.map((t) => [t.id, t.resultId, t.origin, t.smiles, revision(t.routes)]));
}

export function validateSession(atlas: Atlas, session: Session) {
  const rules = session.rules ?? blankRules();
  if (
    !Array.isArray(rules.conditions) ||
    !Array.isArray(rules.pins) ||
    typeof rules.objective !== 'string' ||
    !Object.hasOwn(objectives, rules.objective) ||
    (rules.limit !== null &&
      (!Number.isSafeInteger(rules.limit) || rules.limit < 1 || rules.limit > atlas.maxSteps)) ||
    rules.conditions.some(
      (r) =>
        !atlas.substances.some((s) => s.key === r.key) ||
        typeof r.mode !== 'string' ||
        !Object.hasOwn(scopes, r.mode),
    ) ||
    rules.pins.some(
      (p) => !atlas.groups.find((g) => g.target.id === p.target)?.options.some((o) => o.route.id === p.route),
    ) ||
    new Set(rules.conditions.map((c) => c.key)).size !== rules.conditions.length ||
    new Set(rules.pins.map((p) => p.target)).size !== rules.pins.length ||
    (rules.processFilters !== undefined &&
      (typeof rules.processFilters !== 'object' || rules.processFilters === null))
  )
    throw new Error('条件与当前批次不匹配，请重新选择目标。');
  return rules;
}

function escape(value: string) {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/([\\`*_[\]<>#|!])/g, '\\$1');
}

export function createSnapshot(
  atlas: Atlas,
  session: Session,
  rules: Rules,
  base: Result,
  result: Result,
  title: string,
  note: string,
): Snapshot {
  const data = atlas.groups.map((g) => g.target);
  const date = new Date();
  const createdAt = date.toISOString();
  const summary =
    '覆盖 ' +
    result.covered +
    '/' +
    data.length +
    ' 个目标 · ' +
    result.remaining +
    '/' +
    atlas.total +
    ' 条候选 · ' +
    result.combinations +
    ' 种组合';
  const label = title.trim() || '推演 ' + date.toLocaleString('zh-CN', { hour12: false });
  const origins = [...new Set(data.map((t) => sourceNames[t.origin]))].join(' + ');
  const lines = [
    '# ' + escape(label),
    '',
    origins + ' · ' + createdAt,
    '',
    '本次只对已有候选进行条件筛选与组合比较。推演没有核验库存、实验可行性或设备条件，也没有采用路线。',
    '',
    '## 结论',
    '',
    summary,
    '',
    '未加限制时共有 ' + base.combinations + ' 种组合。目标偏好为「' + objectives[rules.objective] + '」。',
  ];
  if (result.plan) {
    const p = result.plan;
    lines.push(
      '',
      '组合包含 ' +
        p.steps +
        ' 个转化、' +
        p.distinct +
        ' 种起始原料，跨目标原料共用计数为 ' +
        p.sharedPairs +
        '。来源可得性均值为 ' +
        p.availability.toFixed(1) +
        '%。',
      '',
      result.exact ? '已遍历全部符合条件的组合。' : '组合较多，本次使用近似搜索，未保证全局最优。',
    );
  } else lines.push('', '没有同时覆盖所有目标的组合。请查看各目标的排除原因。');
  lines.push('', '## 条件与判断', '', '- 步数上限为 ' + (rules.limit ?? '不限'));
  for (const c of rules.conditions) {
    const s = atlas.substances.find((s) => s.key === c.key)!;
    lines.push('- ' + escape(s.name) + '（' + escape(s.smiles) + '） · ' + scopes[c.mode]);
  }
  lines.push(
    '',
    '不能外购只限制起始原料。全程排除限制起始原料和中间体。共用计数是所有目标对共有起始结构数的总和，按结构去重。',
    '',
    escape(note.trim() || '未填写评审备注。'),
    ...formatSensitivitySummary(atlas, rules, result, escape),
  );
  for (const group of result.groups) {
    const t = group.target;
    const id = result.plan?.routes.find((c) => c.target === t.id)?.route.id;
    const pin = rules.pins.find((p) => p.target === t.id)?.route;
    lines.push(
      '',
      '## ' + escape(t.name),
      '',
      '目标结构 ' + escape(t.smiles),
      '',
      '来源 ' + escape(t.id) + ' · 结果 ' + escape(t.resultId) + (t.at ? ' · ' + t.at : ''),
      '',
      '剩余 ' + group.passing.length + ' / ' + group.options.length + ' 条候选。',
      '',
    );
    if (!group.options.length) lines.push('该批次未返回路线。');
    for (const { candidate: c, conflicts } of group.verdicts) {
      const flags = [
        id === c.route.id ? '组合选中' : '',
        pin === c.route.id ? '手动锁定' : '',
        t.adopted === c.route.id ? '记录时已采用' : '',
      ].filter(Boolean);
      lines.push(
        '- ' +
          escape(c.route.name) +
          '（' +
          escape(c.route.id) +
          '） · ' +
          c.route.steps +
          ' 步' +
          (flags.length ? ' · ' + flags.join(' / ') : '') +
          ' · ' +
          (conflicts.length ? '排除，' + conflicts.map((f) => escape(f.text)).join('，') : '条件匹配'),
      );
    }
  }
  return {
    ...session,
    id: crypto.randomUUID(),
    createdAt,
    title: label,
    note: note.trim(),
    fingerprint: signature(data),
    rules,
    targets: data.map((t) => t.name),
    summary,
    report: lines.join('\n') + '\n',
  };
}

export function saveSnapshot(entry: Snapshot) {
  localStorage.setItem(prefix + entry.id, JSON.stringify(entry));
}
export function deleteSnapshot(id: string) {
  localStorage.removeItem(prefix + id);
}

export async function persistScenarioSnapshot(entry: Snapshot): Promise<'sqlite' | 'local'> {
  saveSnapshot(entry);
  try {
    const res = await fetch('/__synapse/workbench/scenarios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
    if (res.ok) return 'sqlite';
  } catch {
    // Graceful localStorage fallback
  }
  return 'local';
}

export async function deletePersistedScenarioSnapshot(id: string): Promise<void> {
  deleteSnapshot(id);
  try {
    await fetch(`/__synapse/workbench/scenarios/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    // Graceful localStorage fallback
  }
}

export async function fetchPersistedSnapshots(): Promise<{
  storage: 'sqlite' | 'local';
  items: Snapshot[];
  warning: string;
}> {
  const local = listSnapshots();
  try {
    const res = await fetch('/__synapse/workbench/scenarios');
    if (res.ok) {
      const data = (await res.json()) as { storage?: string; snapshots?: Snapshot[] };
      if (data.storage === 'sqlite' && Array.isArray(data.snapshots)) {
        const merged = new Map<string, Snapshot>();
        for (const item of local.items) merged.set(item.id, item);
        for (const item of data.snapshots) {
          if (item?.id && typeof item.title === 'string') {
            merged.set(item.id, item);
          }
        }
        return {
          storage: 'sqlite',
          items: [...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          warning: local.warning,
        };
      }
    }
  } catch {
    // Fallback cleanly to local
  }
  return { storage: 'local', items: local.items, warning: local.warning };
}
export function listSnapshots() {
  const items: Snapshot[] = [];
  let warning = '';
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const r = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (
          !r ||
          prefix + r.id !== key ||
          !['id', 'title', 'createdAt', 'fingerprint', 'summary', 'report', 'note'].every(
            (name) => typeof r[name] === 'string',
          ) ||
          !Array.isArray(r.ids) ||
          r.ids.length > MAX_TARGETS ||
          !r.ids.length ||
          !r.ids.every((v: unknown) => typeof v === 'string') ||
          !r.rules ||
          !Array.isArray(r.targets) ||
          !r.targets.every((v: unknown) => typeof v === 'string') ||
          (r.focus != null && typeof r.focus !== 'string') ||
          (r.target != null && typeof r.target !== 'string') ||
          !Number.isFinite(Date.parse(r.createdAt))
        )
          throw new Error();
        items.push(r);
      } catch {
        warning = '部分记录损坏，已跳过。';
      }
    }
  } catch {
    warning = '当前浏览器无法读取本地记录，可直接导出评审。';
  }
  return { items: items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), warning };
}
export function exportReport(snapshot: Snapshot) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([snapshot.report], { type: 'text/markdown;charset=utf-8' }));
  link.download = 'Synapse-' + snapshot.title.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, '-').slice(0, 65) + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
