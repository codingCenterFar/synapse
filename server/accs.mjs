// Fixed ACCS read paths and one graph check. No general proxy, save, execution
// or arbitrary query forwarding. Authentication remains in the server process.
import { allowRequest } from './access.mjs';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = '/__synapse/accs';
const endpoints = new Map([
  [root + '/modules', ['GET', '/base-api/experiment/module_node/']],
  [root + '/categories', ['GET', '/base-api/experiment/experiment_template_category/']],
  [root + '/tags', ['GET', '/base-api/misc/tag/?namespace=experiment']],
  [root + '/validate', ['POST', '/base-api/experiment/experiment_template/validation/']],
]);
const maxInput = 2 * 1024 * 1024;
const maxOutput = 8 * 1024 * 1024;
const jsonType = /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function settings(env) {
  const raw = env.SYNAPSE_ACCS_ORIGIN?.trim();
  if (!raw || !/^https?:\/\/[^\\/?#@\s]+\/?$/i.test(raw)) return;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return;
  }
  if (!url.hostname || url.pathname !== '/' || url.username || url.password || url.search || url.hash) return;
  const token = env.SYNAPSE_ACCS_TOKEN?.trim() || '';
  const scheme = env.SYNAPSE_ACCS_AUTH_SCHEME?.trim() || 'Bearer';
  const timeout = Number(env.SYNAPSE_ACCS_TIMEOUT_MS?.trim() || '15000');
  if (
    !['Bearer', 'Token'].includes(scheme) ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 60000
  )
    return;
  if (!token && env.SYNAPSE_ACCS_ALLOW_ANONYMOUS !== '1') return;
  if (token && !/^[\x21-\x7e]{1,8192}$/.test(token)) return;
  return { origin: url.origin, authorization: token ? scheme + ' ' + token : undefined, token, timeout };
}

export function accsConfigured(env = process.env) {
  return Boolean(settings(env));
}

export function monitorConfigured(env = process.env) {
  return accsConfigured(env) && !!monitorPolicy(env, '1').route;
}
class Invalid extends Error {}
class TooLarge extends Error {}
class UpstreamError extends Error {
  constructor(status) {
    super('ACCS unavailable');
    this.status = status;
  }
}

async function readJson(stream, limit) {
  const chunks = [];
  let length = 0;
  for await (const part of stream) {
    const bytes = Buffer.from(part);
    length += bytes.length;
    if (length > limit) throw new TooLarge();
    chunks.push(bytes);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

function targetFor(path, raw) {
  if (path === root + '/experiments') {
    const query = new URLSearchParams(raw);
    if (
      [...query.keys()].some(
        (key) => !['current', 'pageSize'].includes(key) || query.getAll(key).length !== 1,
      )
    )
      throw new Invalid();
    const current = query.get('current') ?? '1',
      pageSize = query.get('pageSize') ?? '10';
    if (!/^[1-9]\d{0,6}$/.test(current) || !/^[1-9]\d{0,2}$/.test(pageSize) || Number(pageSize) > 100)
      throw new Invalid();
    return [
      'GET',
      '/base-api/experiment/experiment/?o=-id&current=' + current + '&pageSize=' + pageSize,
      'experiments',
    ];
  }
  if (raw) throw new Invalid();
  const fixed = endpoints.get(path);
  if (fixed) return [...fixed, path.slice(root.length + 1)];
  const match = /^\/__synapse\/accs\/experiments\/([1-9]\d{0,15})(?:\/(steps|files|status|monitor))?$/.exec(
    path,
  );
  if (!match || !Number.isSafeInteger(Number(match[1]))) return;
  const [, id, resource = 'detail'] = match;
  const routes = {
    detail: 'experiment/' + id + '/',
    monitor: 'experiment/' + id + '/',
    steps: 'experiment/step_traverse/?experiment_id=' + id,
    files: 'experiment_file/?experiment_id=' + id,
    status: 'latest_step_status/?experiment_id=' + id,
  };
  return ['GET', '/base-api/experiment/' + routes[resource], resource, id];
}

function validationPayload(body) {
  if (
    !record(body) ||
    !Array.isArray(body.nodes) ||
    !Array.isArray(body.edges) ||
    body.nodes.length > 500 ||
    body.edges.length > 1500 ||
    !body.nodes.every(record) ||
    !body.edges.every(record)
  )
    throw new Invalid();
  const byId = new Map(body.nodes.map((node) => [node.id, node]));
  if (byId.size !== body.nodes.length) throw new Invalid();
  // ACCS may carry duplicate snapshots on an edge. Only the current node
  // list can supply them. Never forward a stale embedded copy.
  const edges = body.edges.map((edge) => {
    if (!Object.hasOwn(edge, 'sourceNode') && !Object.hasOwn(edge, 'targetNode')) return edge;
    const sourceNode = byId.get(edge.source),
      targetNode = byId.get(edge.target);
    if (!sourceNode || !targetNode) throw new Invalid();
    return { ...edge, sourceNode, targetNode };
  });
  // Check expansion before duplicating node data across a large number of edges.
  let bytes = Buffer.byteLength(JSON.stringify(body.nodes));
  for (const edge of edges) {
    bytes += Buffer.byteLength(JSON.stringify(edge));
    if (bytes > maxInput) throw new TooLarge();
  }
  const data = JSON.stringify({ nodes: body.nodes, edges }, (key, value) =>
    sensitiveKey.test(key) ? undefined : value,
  );
  if (Buffer.byteLength(data) > maxInput) throw new TooLarge();
  return data;
}

const sensitiveKey =
  /^(?:__proto__|prototype|constructor)$|(?:^|_)(?:users?|accounts?|owners?|roles?|permissions?|password|passwd|secrets?|credentials?|headers?|authorization|auth|token|cookie|session|e?mail|phone|mobile|avatar|url|uri|href|created_by|updated_by|executed_by)(?:_|$)|(?:accessToken|refreshToken|apiKey|createdBy|updatedBy|executedBy|userId|realName|userName|phoneNumber)/i;
const sensitiveText =
  /(?:https?|javascript|file|ftp|data):|www\.|(?:^|\s)\/\/[\w.-]+\/|authorization\s*:|(?:bearer|token)\s+\S|(?:set-)?cookie\s*:|(?:token|secret|password|api[_-]?key)\s*[:=]|[^\s@]+@[^\s@]+\.[^\s@]+|(?:^|\D)1[3-9]\d{9}(?:\D|$)/i;

function rows(value, limit = 2000) {
  if (!Array.isArray(value) || value.length > limit || !value.every(record)) throw new Invalid();
  return value;
}

function projected(data, resource, config, requestedId) {
  if (!record(data) || data.success === false) throw new Invalid();
  function scalar(value) {
    if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return value;
    if (typeof value !== 'string' || value.length > 65536) throw new Invalid();
    if (
      sensitiveText.test(value) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ||
      (config.token && value.includes(config.token))
    )
      return '';
    return value;
  }
  const field = (value, limit = 256) => {
    if (typeof value !== 'string' || !value.trim() || value.length > limit || !scalar(value))
      throw new Invalid();
    return value;
  };
  function pick(item, keys) {
    if (!record(item)) throw new Invalid();
    const result = {};
    for (const key of keys) if (Object.hasOwn(item, key)) result[key] = scalar(item[key]);
    return result;
  }
  const id = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : field(value, 128));
  const module = (item) => ({
    id: id(item.id),
    name: field(item.name),
    code: field(item.code, 128),
    ...pick(item, ['color']),
  });
  const category = (item) => ({ id: id(item.id), name: field(item.name), ...pick(item, ['code']) });
  const tag = (item) => ({ id: id(item.id), ...pick(item, ['namespace', 'key', 'label', 'color']) });

  // Only keys declared on the corresponding OBJECT schema are data fields.
  // Unknown siblings (including account or permission records) do not cross.
  function valueFor(value, schema, depth) {
    if (depth > 12) throw new Invalid();
    if (Array.isArray(value)) {
      if (value.length > 500) throw new Invalid();
      return value.map((v) => valueFor(v, schema, depth + 1));
    }
    if (!record(value)) return scalar(value);
    const out = {};
    for (const child of schema ?? [{ key: 'code' }, { key: 'name' }]) {
      if (child.key && Object.hasOwn(value, child.key) && !sensitiveKey.test(child.key))
        out[child.key] = valueFor(value[child.key], child.meta_data?.schema, depth + 1);
    }
    return out;
  }
  function properties(values, depth = 0) {
    if (depth > 8) throw new Invalid();
    return rows(values, 200).flatMap((item) => {
      if (item.key !== undefined && sensitiveKey.test(field(item.key))) return [];
      const result = pick(item, ['id', 'key', 'name', 'category', 'required', 'description', 'preset_id']);
      if (item.properties != null) result.properties = properties(item.properties, depth + 1);
      if (item.meta_data != null) {
        const meta = item.meta_data;
        const safe = pick(meta, [
          'model',
          'state_id',
          'tag_id',
          'max_length',
          'min',
          'max',
          'unit',
          'unit_field',
          'quantity_for',
          'child_type',
        ]);
        if (meta.schema != null) safe.schema = properties(meta.schema, depth + 1);
        if (meta.options != null)
          safe.options = rows(meta.options, 500).map((o) => pick(o, ['label', 'value']));
        if (meta.display_condition != null)
          safe.display_condition = pick(meta.display_condition, ['property', 'value']);
        for (const key of ['default', 'value'])
          if (Object.hasOwn(meta, key)) safe[key] = valueFor(meta[key], safe.schema, depth);
        result.meta_data = safe;
      }
      if (Object.hasOwn(item, 'value')) result.value = valueFor(item.value, result.meta_data?.schema, depth);
      return [result];
    });
  }
  function node(item) {
    const out = {
      id: id(item.id),
      ...pick(item, ['type', 'label', 'parentNode', 'moduleNodeId', 'isParent', 'expandParent']),
    };
    for (const key of ['position', 'computedPosition'])
      if (item[key] != null) out[key] = pick(item[key], ['x', 'y']);
    if (item.dimensions != null) out.dimensions = pick(item.dimensions, ['width', 'height']);
    const d = item.data;
    out.data = pick(d, [
      'id',
      'code',
      'name',
      'type',
      'label',
      'category',
      'hasChildren',
      'expandParent',
      'moduleNodeId',
      'module_node_id',
      'parentNode',
    ]);
    if (d.module_node != null) out.data.module_node = module(d.module_node);
    if (d.preset != null)
      out.data.preset = {
        ...pick(d.preset, [
          'id',
          'name',
          'platform',
          'object_id',
          'content_type_id',
          'operation_code',
          'operation_type',
        ]),
        properties: properties(d.preset.properties),
      };
    return out;
  }
  function edge(item) {
    const out = {
      id: id(item.id),
      source: id(item.source),
      target: id(item.target),
      ...pick(item, ['label', 'type']),
    };
    if (item.data != null) out.data = pick(item.data, ['sourceType', 'targetType']);
    return out;
  }
  function experiment(item) {
    const out = {
      id: id(item.id),
      name: field(item.name, 512),
      ...pick(item, [
        'code',
        'description',
        'status',
        'priority',
        'template_version',
        'current_version',
        'created_at',
        'updated_at',
        'executed_at',
        'completed_at',
        'batch_id',
        'category_id',
        'template_id',
      ]),
    };
    if (item.category !== undefined) out.category = item.category === null ? null : category(item.category);
    if (item.tags != null) out.tags = rows(item.tags).map(tag);
    if (item.module_nodes != null) out.module_nodes = rows(item.module_nodes).map(module);
    return out;
  }
  if (resource === 'validate') {
    if (typeof data.valid !== 'boolean') throw new Invalid();
    return { valid: data.valid, message: field(data.message, 2048) };
  }
  if (resource === 'detail') {
    const item = experiment(data);
    if (String(item.id) !== requestedId) throw new Invalid();
    return { ...item, nodes: rows(data.nodes, 500).map(node), edges: rows(data.edges, 1500).map(edge) };
  }
  if (resource === 'steps') return { data: rows(data.data, 500).map(node) };
  if (!Number.isSafeInteger(data.total) || data.total < 0) throw new Invalid();
  if (resource === 'files' || resource === 'status') return { total: data.total };
  const mapper = { modules: module, categories: category, tags: tag, experiments: experiment }[resource];
  if (data.success !== true || !mapper) throw new Invalid();
  const items = rows(data.data);
  if (data.total < items.length) throw new Invalid();
  return { success: true, total: data.total, data: items.map(mapper) };
}

// The supplied ACCS catalogue documents status fields, not a measurement
// endpoint. This opt-in adapter never infers observations from workflow inputs,
// material quantities, scheduling, attachments or the number of steps.
const resultFields = {
  rows: 'data',
  experimentId: 'experiment_id',
  code: 'experiment_code',
  version: 'current_version',
  batchId: 'batch_id',
  recordId: 'id',
  updateId: 'update_id',
  metric: 'metric',
  unit: 'unit',
  value: 'value',
  observedAt: 'observed_at',
  updatedAt: 'updated_at',
  forecastValue: 'forecast_value',
  forecastAt: 'forecast_at',
  tolerance: 'tolerance',
  source: 'forecast_source',
};
const forecastFields = {
  rows: 'forecasts',
  metric: 'metric',
  unit: 'unit',
  value: 'value',
  forecastAt: 'forecast_at',
  tolerance: 'tolerance',
  source: 'source',
};
const metricUnits = { yield: '%', purity: '%', duration: 'min', cost: 'CNY' };
const pendingStates = new Set([
  'DRAFT',
  'AVAILABLE',
  'PENDING',
  'CREATED',
  'QUEUED',
  'SCHEDULING',
  'SCHEDULED',
  'READY',
  'RUNNING',
  'EXECUTING',
  'PAUSED',
  'WAITING',
  'IN_PROGRESS',
]);
const rejectedStates = new Set([
  'UNKNOWN',
  'FAILED',
  'ERROR',
  'ABORTED',
  'CANCELLED',
  'CANCELED',
  'STOPPED',
  'DELETED',
  'REJECTED',
  'INVALID',
  'SKIPPED',
  'TIMEOUT',
]);
const finalStates = new Set([
  'COMPLETED',
  'COMPLETE',
  'DONE',
  'FINISHED',
  'SUCCESS',
  'SUCCEEDED',
  'CONFIRMED',
  'VERIFIED',
]);
function statusLabel(value, terminals) {
  if (typeof value !== 'string') return 'UNKNOWN';
  const code = value.trim().toUpperCase();
  return [pendingStates, rejectedStates, finalStates, terminals].some((s) => s.has(code)) ? code : 'UNKNOWN';
}
function fieldPaths(raw, defaults) {
  if (!raw) return defaults;
  if (raw.length > 4096) throw new Invalid();
  const parsed = JSON.parse(raw);
  if (!record(parsed)) throw new Invalid();
  for (const [key, path] of Object.entries(parsed)) {
    if (
      !Object.hasOwn(defaults, key) ||
      typeof path !== 'string' ||
      path.length > 160 ||
      !/^[a-zA-Z_][a-zA-Z_0-9]*(?:\.[a-zA-Z_][a-zA-Z_0-9]*){0,5}$/.test(path) ||
      path.split('.').some((segment) => sensitiveKey.test(segment))
    )
      throw new Invalid();
  }
  const fields = { ...defaults, ...parsed };
  if (new Set(Object.values(fields)).size !== Object.keys(fields).length) throw new Invalid();
  return fields;
}
function readField(item, path) {
  for (const k of path.split('.')) {
    if (!record(item) || !Object.hasOwn(item, k)) return;
    item = item[k];
  }
  return item;
}
function resultPath(template, id) {
  if (!template) return;
  // One integer substitution, as a path segment or as the whole query value.
  // Accept no URL, escape sequences, extra queries or traversal segments.
  const [path, query, ...extra] = template.split('?');
  if (
    extra.length ||
    template.length > 512 ||
    template.split('{id}').length !== 2 ||
    !/^\/base-api\/(?:[A-Za-z0-9_-]+|\{id\})(?:\/(?:[A-Za-z0-9_-]+|\{id\}))*\/?$/.test(path) ||
    /\/(?:run|execute|start|dispatch|save|delete|create|update|cancel|approve|stop|submit)(?:\/|$)/i.test(
      path,
    ) ||
    (query !== undefined &&
      (!/^[A-Za-z_][A-Za-z0-9_]{0,50}=\{id\}$/.test(query) || sensitiveKey.test(query.split('=')[0])))
  )
    throw new Invalid();
  return template.replace('{id}', id);
}
const zone = /^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/;
function monitorPolicy(env, id) {
  const offset = env.SYNAPSE_ACCS_UTC_OFFSET?.trim() || '+08:00';
  const terminals = new Set(
    (env.SYNAPSE_ACCS_COMPLETED_STATUSES?.trim() || 'COMPLETED')
      .split(',')
      .map((v) => v.trim().toUpperCase()),
  );
  try {
    if (
      !zone.test(offset) ||
      terminals.size > 16 ||
      [...terminals].some(
        (k) => !/^[A-Z][A-Z0-9_]{0,39}$/.test(k) || pendingStates.has(k) || rejectedStates.has(k),
      )
    )
      throw new Invalid();
    const route = resultPath(env.SYNAPSE_ACCS_RESULT_PATH?.trim(), id);
    const fields = fieldPaths(env.SYNAPSE_ACCS_RESULT_FIELDS?.trim(), resultFields);
    const plan = env.SYNAPSE_ACCS_FORECAST_FIELDS?.trim();
    return { offset, terminals, route, fields, plans: plan ? fieldPaths(plan, forecastFields) : undefined };
  } catch {
    return { invalid: true, offset: zone.test(offset) ? offset : '', terminals: new Set() };
  }
}
// Accept only epoch milliseconds or explicit calendar timestamps. Never let
// the developer machine's local timezone change an ACCS observation time.
function timestamp(raw, offset) {
  if (Number.isSafeInteger(raw)) return raw >= 1e11 && raw <= Date.now() ? raw : null;
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4}-\d\d-\d\d)[ T]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?)(Z|[+-]\d\d:\d\d)?$/.exec(
    raw,
  );
  if (!m) return null;
  const [, day, time, tz = offset] = m;
  const date = Date.parse(day + 'T00:00:00Z');
  if (
    (tz !== 'Z' && !zone.test(tz)) ||
    !Number.isFinite(date) ||
    new Date(date).toISOString().slice(0, 10) !== day
  )
    return null;
  const at = Date.parse(day + 'T' + time + tz);
  return at > 0 && at <= Date.now() ? at : null;
}
function positiveId(value) {
  if (typeof value === 'string' && !/^[1-9]\d{0,15}$/.test(value)) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  return Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
}
function identifier(value, config, limit = 96, display = false) {
  const text = Number.isSafeInteger(value) && value > 0 ? String(value) : value;
  if (
    typeof text !== 'string' ||
    text.length > limit ||
    !text ||
    text !== text.trim() ||
    sensitiveText.test(text) ||
    /(?:^|[^a-z])(?:sk-[\w-]{10,}|bearer |token |password|api[_-]?key)/i.test(text) ||
    (config.token && text.includes(config.token))
  )
    return null;
  const allowed = display ? /^[\p{L}\p{N}][\p{L}\p{N} ._()（）·#-]*$/u : /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
  return allowed.test(text) ? text : null;
}
function numeric(value, unit) {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= (unit === '%' ? 100 : Number.MAX_SAFE_INTEGER)
  );
}
function evidenceRows(value, path, limit) {
  if (
    !record(value) ||
    (value.success !== undefined && value.success !== true) ||
    value.error ||
    value.is_deleted
  )
    throw new Invalid();
  const data = rows(readField(value, path), limit);
  if (value.total !== undefined && value.total !== data.length) throw new Invalid();
  return data;
}
function matchesExperiment(row, snapshot, get, required) {
  const pairs = [
    ['experimentId', snapshot.experimentId, positiveId],
    ['version', snapshot.version, positiveId],
    ['code', snapshot.code, (v) => v],
    [
      'batchId',
      snapshot.batchId,
      (v) => (typeof v === 'string' || Number.isSafeInteger(v) ? String(v) : null),
    ],
  ];
  return pairs.every(([k, expected, parse]) => {
    const v = get(row, k);
    return (!required && v === undefined) || parse(v) === expected;
  });
}
function stepStatuses(data, snapshot, config, policy) {
  if (
    !record(data) ||
    (data.success !== undefined && data.success !== true) ||
    data.error ||
    !Number.isSafeInteger(data.total) ||
    data.total < 0
  )
    throw new Invalid();
  const items = rows(data.data, 500);
  if (items.length > data.total) throw new Invalid();
  const steps = [];
  let contradictory = false;
  for (const item of items) {
    if (!matchesExperiment(item, snapshot, (r, k) => r[resultFields[k]], false)) throw new Invalid();
    const status = statusLabel(item.status ?? item.step_status, policy.terminals);
    if (
      snapshot.terminal &&
      (pendingStates.has(status) || (rejectedStates.has(status) && !['SKIPPED', 'UNKNOWN'].includes(status)))
    )
      contradictory = true;
    const id = identifier(item.step_id ?? item.node_id ?? item.id, config, 128);
    const name = identifier(item.step_name ?? item.name ?? item.node?.name, config, 80, true);
    const code = identifier(item.step_code ?? item.code ?? item.node?.code, config, 80);
    if (id && name && code && status !== 'UNKNOWN') steps.push({ id, name, code, status });
  }
  if (new Set(steps.map((s) => s.id)).size !== steps.length) throw new Invalid();
  snapshot.steps = steps;
  snapshot.stepTotal = data.total;
  return contradictory;
}
function readForecast(item, fields, config, offset, attached = false) {
  const get = (k) => readField(item, fields[k]);
  const metric = get('metric'),
    unit = get('unit'),
    value = get(attached ? 'forecastValue' : 'value'),
    tolerance = get('tolerance');
  const forecastAt = timestamp(get('forecastAt'), offset),
    source = identifier(get('source'), config, 80, true);
  if (
    typeof metric !== 'string' ||
    !Object.hasOwn(metricUnits, metric) ||
    metricUnits[metric] !== unit ||
    !numeric(value, unit) ||
    !numeric(tolerance, unit) ||
    !forecastAt ||
    !source ||
    item.is_deleted
  )
    return;
  return { metric, unit, value, tolerance, forecastAt, source };
}
function acceptedForecasts(candidates, snapshot) {
  const forecasts = [];
  for (const metric of Object.keys(metricUnits)) {
    const list = candidates.filter((x) => x?.metric === metric);
    const first = list[0];
    if (!first || list.some((v) => JSON.stringify(v) !== JSON.stringify(first))) continue;
    if (snapshot.completedAt !== null && first.forecastAt >= snapshot.completedAt) continue;
    if (snapshot.results.some((v) => v.metric === metric && first.forecastAt >= v.observedAt)) continue;
    forecasts.push(first);
  }
  return forecasts;
}
function confirmedReadings(data, snapshot, policy, config, candidates, executedAt) {
  const { fields, offset } = policy;
  const items = evidenceRows(data, fields.rows, 256);
  const ids = new Map(),
    updates = new Set(),
    times = new Set(),
    results = [],
    forecasts = [];
  for (const item of items) {
    const get = (row, key) => readField(row, fields[key]);
    const field = (k) => get(item, k);
    const recordId = identifier(field('recordId'), config),
      updateId = identifier(field('updateId'), config);
    const metric = field('metric'),
      unit = field('unit'),
      value = field('value');
    const observedAt = timestamp(field('observedAt'), offset),
      updatedAt = timestamp(field('updatedAt'), offset);
    if (
      !matchesExperiment(item, snapshot, get, true) ||
      item.is_deleted ||
      item.is_prediction ||
      item.predicted === true ||
      (item.status !== undefined && !policy.terminals.has(statusLabel(item.status, policy.terminals))) ||
      !recordId ||
      !updateId ||
      typeof metric !== 'string' ||
      !Object.hasOwn(metricUnits, metric) ||
      metricUnits[metric] !== unit ||
      !numeric(value, unit) ||
      !observedAt ||
      !updatedAt ||
      updatedAt < observedAt ||
      (executedAt && observedAt < executedAt) ||
      (ids.has(recordId) && ids.get(recordId) !== metric) ||
      updates.has(recordId + '|' + updateId) ||
      times.has(recordId + '|' + updatedAt)
    )
      throw new Invalid();
    ids.set(recordId, metric);
    updates.add(recordId + '|' + updateId);
    times.add(recordId + '|' + updatedAt);
    results.push({ recordId, updateId, metric, unit, value, observedAt, updatedAt });
    forecasts.push(readForecast(item, fields, config, offset, true));
  }
  candidates.push(...forecasts);
  return results.sort((a, b) => b.updatedAt - a.updatedAt);
}
async function monitor(id, detail, request, config, env) {
  if (
    !record(detail) ||
    (detail.success !== undefined && detail.success !== true) ||
    detail.error ||
    positiveId(detail.id) !== Number(id) ||
    detail.is_deleted
  )
    throw new Invalid();
  const policy = monitorPolicy(env, id),
    { offset, terminals } = policy;
  const status = statusLabel(detail.status, terminals);
  const snapshot = {
    experimentId: Number(id),
    code: identifier(detail.code, config),
    version: positiveId(detail.current_version),
    batchId: identifier(detail.batch_id, config),
    status,
    terminal: terminals.has(status),
    completedAt: timestamp(detail.completed_at, offset),
    updatedAt: timestamp(detail.updated_at, offset),
    stepTotal: null,
    steps: [],
    forecasts: [],
    results: [],
    resultState: 'unavailable',
  };
  const candidates = [];
  if (policy.plans) {
    try {
      const plans = rows(readField(detail, policy.plans.rows), 64);
      for (const plan of plans) {
        if (matchesExperiment(plan, snapshot, (r, k) => r[resultFields[k]], false))
          candidates.push(readForecast(plan, policy.plans, config, offset));
      }
    } catch {
      /* Absent or invalid forecasts must not stand in for predictions. */
    }
  }
  let stepFailure;
  try {
    const states = await request('/base-api/experiment/latest_step_status/?experiment_id=' + id);
    if (stepStatuses(states, snapshot, config, policy)) stepFailure = 'mismatch';
  } catch (error) {
    stepFailure = error instanceof Invalid ? 'mismatch' : 'unavailable';
  }
  if (policy.invalid) snapshot.resultState = 'invalid-config';
  else if (!policy.route) snapshot.resultState = 'unconfigured';
  else if (stepFailure) snapshot.resultState = stepFailure;
  else if (!snapshot.terminal)
    snapshot.resultState = pendingStates.has(status) && !detail.completed_at ? 'pending' : 'mismatch';
  else if (!snapshot.code || !snapshot.version || !snapshot.batchId || !snapshot.completedAt)
    snapshot.resultState = 'mismatch';
  else {
    const executedAt = timestamp(detail.executed_at, offset);
    if (detail.executed_at != null && (!executedAt || executedAt > snapshot.completedAt))
      snapshot.resultState = 'mismatch';
    else
      try {
        const response = await request(policy.route);
        snapshot.results = confirmedReadings(response, snapshot, policy, config, candidates, executedAt);
        snapshot.resultState = snapshot.results.length ? 'ready' : 'empty';
      } catch (error) {
        snapshot.resultState = error instanceof Invalid ? 'mismatch' : 'unavailable';
      }
  }
  snapshot.forecasts = acceptedForecasts(candidates, snapshot);
  return snapshot;
}

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?$/i;

async function previewFile(path, limit) {
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || before.size > limit) throw new Invalid();
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const after = await file.stat();
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino || after.size > limit)
      throw new Invalid();
    return await readJson(file.createReadStream({ autoClose: false }), limit);
  } finally {
    await file.close();
  }
}

// This local-only branch is intentionally independent of the ACCS transport.
// Only the administrator's integer ID participates in building the filename.
async function localPreview(server, req, reply, fail) {
  if (req.method !== 'GET') return fail(405, '请求方式无效。');
  const host = localHost.exec(req.headers.host ?? '');
  if (
    server.trustedOrigin ||
    !host ||
    req.headers['sec-fetch-site'] !== 'same-origin' ||
    req.headers['x-synapse-preview'] !== '1'
  )
    return fail(403, '仅限本机同源预览。');
  const port = Number(host[1] || (req.socket.encrypted ? 443 : 80));
  if (port > 65535) return fail(403, '仅限本机同源预览。');
  const query = req.url.slice((root + '/local-preview').length);
  if (query && !/^\?id=[1-9]\d{0,15}$/.test(query)) return fail(404, '未找到指定预览。');
  try {
    const folder = join(server.config?.root ?? projectRoot, 'offline');
    const dir = await lstat(folder);
    if (!dir.isDirectory() || dir.isSymbolicLink()) throw new Invalid();
    const config = await previewFile(join(folder, 'lab-preview.json'), 16384);
    if (!record(config)) throw new Invalid();
    const { experimentId, operation, split, theme, autoPorts } = config;
    if (
      !Number.isSafeInteger(experimentId) ||
      experimentId < 1 ||
      !Number.isSafeInteger(operation) ||
      operation < 1 ||
      operation > 500 ||
      typeof split !== 'boolean' ||
      !['dark', 'light'].includes(theme) ||
      !Array.isArray(autoPorts) ||
      !autoPorts.every((p) => Number.isInteger(p) && p >= 1 && p <= 65535)
    )
      throw new Invalid();
    if (query && query !== '?id=' + experimentId) return fail(404, '未找到指定预览。');
    const autoOpen = autoPorts.includes(port);
    if (!query && !autoOpen) return reply(204);
    const data = await previewFile(join(folder, 'ACCS-' + experimentId + '.json'), maxOutput);
    const detail = projected(data, 'detail', {}, String(experimentId));
    return reply(200, { detail, operation, split, theme, autoOpen });
  } catch (error) {
    if (error.code === 'ENOENT') return reply(204);
    return fail(404, '本机预览不可用。');
  }
}

export default function accs({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  function mount(server) {
    server.middlewares.use(async (req, res, next) => {
      const path = req.url?.split('?')[0];
      if (path !== root && !path?.startsWith(root + '/')) return next();
      const reply = (status, data) => {
        if (res.destroyed || res.writableEnded) return;
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end(JSON.stringify(data));
      };
      const fail = (status, error) => reply(status, { error });
      if (!allowRequest(req, server.trustedOrigin)) return fail(403, '仅限同源工作台调用。');
      if (path === root + '/local-preview') return localPreview(server, req, reply, fail);
      if (req.url !== path && path !== root + '/experiments') return fail(400, '此入口不接受查询参数。');
      const config = settings(env);
      if (path === root) {
        return req.method === 'GET' ? reply(200, { configured: !!config }) : fail(405, '请求方式无效。');
      }
      let target;
      try {
        target = targetFor(path, req.url.slice(path.length + 1));
      } catch {
        return fail(400, 'ACCS 分页参数无效。');
      }
      if (!target) return fail(404, '未提供该 ACCS 操作。');
      const [method, route, resource, id] = target;
      if (req.method !== method) return fail(405, '请求方式无效。');
      if (!config) return fail(503, 'ACCS 未配置或配置无效。');

      const headers = { Accept: 'application/json' };
      if (config.authorization) headers.Authorization = config.authorization;
      let body;
      if (method === 'POST') {
        if (!jsonType.test(req.headers['content-type'] ?? '')) return fail(415, '请提交 JSON 格式的流程。');
        if (Number(req.headers['content-length']) > maxInput) return fail(413, '流程数据超过 2 MiB 上限。');
        try {
          body = validationPayload(await readJson(req, maxInput));
        } catch (error) {
          return error instanceof TooLarge
            ? fail(413, '流程数据超过 2 MiB 上限。')
            : fail(400, '请检查流程节点和连线。');
        }
        headers['Content-Type'] = 'application/json';
      }
      if (res.destroyed) return;
      const controller = new AbortController();
      const stop = () => controller.abort();
      const timer = setTimeout(stop, config.timeout);
      res.once('close', stop);
      async function request(path) {
        controller.signal.throwIfAborted();
        const url = new URL(config.origin + path);
        if (url.origin !== config.origin || !url.pathname.startsWith('/base-api/')) throw new Invalid();
        const remote = await fetchImpl(url.href, {
          method,
          headers,
          body,
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
        });
        if (!remote.ok || remote.redirected) {
          await remote.body?.cancel();
          throw new UpstreamError(remote.status);
        }
        if (
          !remote.body ||
          !jsonType.test(remote.headers.get('content-type') ?? '') ||
          Number(remote.headers.get('content-length')) > maxOutput
        ) {
          await remote.body?.cancel();
          throw new UpstreamError(502);
        }
        const data = await readJson(remote.body, maxOutput);
        controller.signal.throwIfAborted();
        return data;
      }
      try {
        const value = await request(route);
        const data =
          resource === 'monitor'
            ? await monitor(id, value, request, config, env)
            : projected(value, resource, config, id);
        return reply(200, data);
      } catch (error) {
        const timeout = controller.signal.aborted;
        controller.abort();
        if (error instanceof UpstreamError) {
          if (error.status === 401 || error.status === 403)
            return fail(error.status, 'ACCS 拒绝访问，请联系管理员核对授权。');
          if (error.status === 429) return fail(429, 'ACCS 服务繁忙，请稍后重试。');
        }
        return timeout
          ? fail(504, 'ACCS 请求超时，请稍后重试。')
          : fail(502, 'ACCS 暂不可用或响应格式不符。');
      } finally {
        clearTimeout(timer);
        res.off('close', stop);
      }
    });
  }
  return { name: 'synapse-accs', configureServer: mount, configurePreviewServer: mount };
}
