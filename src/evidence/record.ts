import { REVIEW_OPERATION_CODE, REVIEW_PLATFORM_CODE, REVIEW_PLATFORM_ID } from '../workflow/adapter';
import { assertExperimentCapacity, emptyExperiment } from '../workflow/experiment';
import type { WorkflowDocument } from '../workflow/types';
import type { Condition, ConditionRole, EvidenceBundle, Paper, Patent, StepEvidence } from './types';

type RecordValue = Record<string, unknown>;
const roles: ConditionRole[] = ['solvent', 'catalyst', 'reagent'];
const patentNumber = /^US[0-9]{6,12}([AB][0-9])?$/;
const doiPattern = /^10\.\d{4,9}\/[A-Z0-9._;()/:-]{1,180}$/i;

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error('实验依据无效，' + message + '。');
}

function object(value: unknown): RecordValue {
  check(value && typeof value === 'object' && !Array.isArray(value), '记录格式不完整');
  const proto = Object.getPrototypeOf(value);
  check(
    (proto === Object.prototype || proto === null) &&
      !Object.keys(value).some((k) => ['__proto__', 'prototype', 'constructor'].includes(k)),
    '记录中含有无效字段',
  );
  return value as RecordValue;
}

function text(value: unknown, max = 512) {
  check(
    typeof value === 'string' &&
      value.length <= max &&
      value.trim() &&
      !/[\p{Cc}\p{Cf}\u2028\u2029]|(?:https?|javascript|data|file):|www\./iu.test(value),
    '文字字段缺失、过长或包含控制字符',
  );
  return value;
}

function list(value: unknown, max: number): unknown[] {
  check(Array.isArray(value) && value.length <= max, '列表缺失或长度超限');
  return Array.from(value);
}
function unique(ids: string[]) {
  check(new Set(ids).size === ids.length, '存在重复的步骤或来源编号');
}

function patent(value: unknown): Patent {
  const { id, row, match, similarity, conditions } = object(value);
  check(typeof id === 'string' && patentNumber.test(id), '专利号格式不符');
  check(typeof row === 'number' && Number.isSafeInteger(row) && row > 0, '专利数据行号必须从 1 开始');
  check(match === 'exact' || match === 'analog', '专利匹配类别不明确');
  check(typeof similarity === 'number' && similarity >= 0 && similarity <= 1, '相似度不在 0 到 1 之间');
  const values: Patent['conditions'] = {};
  for (const [key, v] of Object.entries(object(conditions))) {
    check(roles.includes(key as ConditionRole), '专利条件角色不在允许范围内');
    values[key as ConditionRole] = text(v, 1024);
  }
  return { id, row, match, similarity, conditions: values };
}

function paper(value: unknown): Paper {
  const record = object(value);
  const doi = text(record.doi, 200);
  check(
    doiPattern.test(doi) && doi.split('/').every((segment) => segment && segment !== '.' && segment !== '..'),
    '论文 DOI 格式不符',
  );
  // Imported links are identifiers for manual lookup. No request or redirect is made.
  const url = 'https://doi.org/' + doi;
  check(record.url === url, '论文链接与 DOI 不匹配');
  const year = text(record.year, 4);
  check(
    /^\d{4}$/.test(year) && Number(year) >= 1600 && Number(year) <= new Date().getUTCFullYear() + 1,
    '论文年份格式不符',
  );
  const title = text(record.title, 320),
    journal = text(record.journal, 200),
    provider = text(record.provider, 64);
  check(!/[<>]/.test(title + journal + provider), '论文题录含有无效标记');
  return { doi, url, year, title, journal, provider };
}

function prediction(value: unknown, patents: Patent[]): Condition {
  const item = object(value);
  const { role, support } = item;
  check(role === 'solvent' || role === 'catalyst' || role === 'reagent', '预测角色不明确');
  const sources = list(item.sources, 8).map((id) => text(id, 18));
  unique(sources);
  check(sources.length > 0 && support === sources.length, '预测支持数与独立专利数不符');
  const label = text(item.value, 1024);
  check(
    sources.every((id) => patents.some((p) => p.id === id && p.conditions[role] === label)),
    '预测与当前步骤中的专利条件不匹配',
  );
  return { role, value: label, support, sources };
}

function validateStep(raw: unknown): StepEvidence {
  const item = object(raw);
  const { state, literature, neighbors } = item;
  const reactionId = text(item.reactionId);
  const topic = text(item.topic);
  const model = text(item.model);
  const retrievedAt = text(item.retrievedAt, 50);
  check(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|\+00:00)$/.test(retrievedAt) &&
      Number.isFinite(Date.parse(retrievedAt)) &&
      new Date(retrievedAt).toISOString().slice(0, 19) === retrievedAt.slice(0, 19),
    '检索时间应为有效的 UTC 时间',
  );
  const patents = list(item.patents, 8).map(patent);
  unique(patents.map((p) => p.id));
  unique(patents.map((p) => String(p.row)));
  check(neighbors === patents.length, '邻域数量与专利记录不匹配');
  const papers = list(item.papers, 2).map(paper);
  unique(papers.map((p) => p.doi.toLowerCase()));
  check(literature === 'ok' || literature === 'offline' || literature === 'empty', '论文检索状态不明');
  check((literature === 'ok') === papers.length > 0, '论文数量与检索状态不符');
  const predictions = list(item.predictions, roles.length).map((p) => prediction(p, patents));
  unique(predictions.map((p) => p.role));
  check(state === 'ok' || state === 'weak' || state === 'empty' || state === 'unavailable', '条件模型状态不明');
  if (state === 'empty' || state === 'unavailable') {
    check(!neighbors && !predictions.length, '无结果时不得包含专利或预测');
  } else {
    check(neighbors > 0 && (state === 'weak' || predictions.length > 0), '专利或预测与模型状态不符');
  }
  return { reactionId, topic, retrievedAt, patents, papers, literature, model, neighbors, predictions, state };
}

/** Return a detached, allow-listed snapshot ordered by the actual route reaction ids. */
export function validateBundle(payload: unknown, resultId: string, routeId: string, ids: string[]): EvidenceBundle {
  const raw = object(payload);
  check(raw.version === 1, '不支持此版本');
  check(raw.resultId === text(resultId) && raw.routeId === text(routeId), '模型结果或路线编号不匹配');
  check(Array.isArray(ids) && ids.length > 0 && ids.length <= 500, '路线反应列表无效');
  unique(ids);
  const steps = list(raw.steps, ids.length).map(validateStep);
  check(steps.length === ids.length, '缺少反应步骤');
  const byId = new Map(steps.map((step) => [step.reactionId, step]));
  const ordered = Array.from(ids, (id) => {
    const step = byId.get(text(id));
    check(step, '反应编号重复或不属于当前路线');
    return step;
  });
  return { version: 1, resultId, routeId, steps: ordered };
}

function links(doc: WorkflowDocument) {
  const route = doc.route;
  check(route, '草稿尚未关联模型路线');
  const ids = route.reactions.map((r) => text(r.id));
  unique(ids);
  const rows = doc.nodes.filter((node) => node.data.operationCode === REVIEW_OPERATION_CODE);
  check(rows.length > 0 && rows.length === ids.length, '评审节点与路线反应数量不符');
  const groups = new Set(
    doc.nodes
      .filter(
        (n) =>
          n.data.kind === 'platform' &&
          n.data.platformId === REVIEW_PLATFORM_ID &&
          n.data.operationCode === REVIEW_PLATFORM_CODE,
      )
      .map((n) => n.id),
  );
  const resultId = text(rows[0].data.sourceData?.resultId);
  const routeId = text(route.routeId);
  if (route.provenance)
    check(route.provenance.source === 'api' && route.provenance.resultId === resultId, '已保留批次与原始模型来源不符');
  const nodes = rows.map((node) => {
    const { data } = node;
    const raw = data.sourceData;
    check(
      data.kind === 'operation' && data.platformId === REVIEW_PLATFORM_ID && node.parentId && groups.has(node.parentId),
      '评审节点归属错误',
    );
    check(
      raw?.source === 'api' && raw.resultId === resultId && raw.routeId === routeId,
      '评审节点的来源不属于当前模型路线',
    );
    const reactionId = text(data.reactionId);
    check(raw.reactionId === reactionId && ids.includes(reactionId), '节点已改绑或缺少对应的反应编号');
    return { node, raw, reactionId };
  });
  unique(nodes.map((row) => row.reactionId));
  return { resultId, routeId, ids, nodes };
}

/** Only replace the evidence field on the mapped review operations. */
export function attachEvidence(doc: WorkflowDocument, bundle: EvidenceBundle): WorkflowDocument {
  const { resultId, routeId, ids, nodes } = links(doc);
  const snapshot = validateBundle(bundle, resultId, routeId, ids);
  const steps = new Map(snapshot.steps.map((step) => [step.reactionId, step]));
  const evidenceByNode = new Map(
    nodes.map(({ node, raw, reactionId }) => [
      node,
      {
        ...node,
        data: {
          ...node.data,
          sourceData: { ...raw, evidence: { version: 1, resultId, routeId, ...steps.get(reactionId)! } },
        },
      },
    ]),
  );
  const next = { ...doc, nodes: doc.nodes.map((node) => evidenceByNode.get(node) ?? node) };
  assertExperimentCapacity(emptyExperiment(next));
  return next;
}

/** Imported drafts can have missing or stale fragments. Expose no partial evidence. */
export function readEvidence(doc: WorkflowDocument): EvidenceBundle | undefined {
  try {
    if (!doc.nodes.some((node) => node.data.operationCode === REVIEW_OPERATION_CODE)) return;
    const { resultId, routeId, ids, nodes } = links(doc);
    const steps = nodes.map(({ raw, reactionId }) => {
      const record = object(raw.evidence);
      check(
        record.version === 1 &&
          record.routeId === routeId &&
          record.resultId === resultId &&
          record.reactionId === reactionId,
        '保存的依据未与当前步骤配对',
      );
      return record;
    });
    return validateBundle({ version: 1, resultId, routeId, steps }, resultId, routeId, ids);
  } catch {
    return;
  }
}
