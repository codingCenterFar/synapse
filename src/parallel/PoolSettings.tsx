import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  Boxes,
  BrainCircuit,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Cpu,
  FlaskConical,
  KeyRound,
  Layers3,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Network,
  PackageCheck,
  PlugZap,
  Plus,
  Route,
  Radar,
  Search,
  Square,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UnlockKeyhole,
  Waypoints,
  X,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { poolSkills, type PoolEntry, type PoolSkill } from './pool-types';
import { LOCAL_SEAT_MODEL, type SeatInput } from './seat-connections';
import { canSavePool, changePool, readPool, unlockPool, type PoolInfo } from './pool-connections';
import { discoverPool } from './pool-probe';
import { benchmarkModel, BENCHMARK_COUNT } from './pool-benchmark';
import { useProfiles, profileFor, resetProfile, topSkills, useLearningStatus } from './pool-learning';
import { ModelPortrait } from './ModelPortrait';
import './model-fleet.css';
import './pool-settings.css';

type Config = { entries: PoolEntry[]; active: boolean };
type Props = Config & {
  open: boolean;
  onClose: () => void;
  onApply: (entries: PoolEntry[]) => void;
  inStudy?: boolean;
};
type Preferences = Pick<PoolEntry, 'enabled' | 'skills'>;
type Row = Preferences & { id: string; info?: PoolInfo; error?: string };
type Draft = {
  provider: PoolEntry['provider'];
  address: string;
  model: string;
  save: boolean;
  anonymous: boolean;
};
type Action = SeatInput['action'] | 'unlock' | 'bind' | 'read' | 'benchmark';
type Notice = { error?: boolean; text: string };
const ids = Array.from({ length: 8 }, (_, i) => 'P' + (i + 1));
const skills = Object.keys(poolSkills) as PoolSkill[];
const icons = {
  planning: BrainCircuit,
  reasoning: Route,
  literature: BookOpenCheck,
  materials: PackageCheck,
  process: FlaskConical,
  review: ShieldCheck,
};
const message = (err: unknown) => (err instanceof Error ? err.message : '连接失败，请重试。');

// Only public preferences live here. The connection layer owns both the
// encrypted records and the credentials for this tab.
const prefKey = (id: string) => 'synapse.pool.preferences.v1.' + id;
function preferences(id: string, info: PoolInfo, old?: PoolEntry): Preferences {
  const defaults = { enabled: true, skills };
  if (!info.ref && !info.saved) return defaults;
  try {
    // Deployment fingerprints rotate on gateway restart. Only the pool index
    // of an encrypted record is stable across browser and gateway sessions.
    const store = info.saved ? localStorage : sessionStorage;
    const value = JSON.parse(store.getItem(prefKey(id)) ?? 'null');
    const tags: PoolSkill[] = Array.isArray(value?.skills)
      ? value.skills.filter(
          (key: PoolSkill, i: number, list: PoolSkill[]) => skills.includes(key) && list.indexOf(key) === i,
        )
      : [];
    if (tags.length && typeof value.enabled === 'boolean') return { enabled: value.enabled, skills: tags };
  } catch {
    /* Private browsing may limit persistent storage. */
  }
  return old && old.deployment === info.ref?.deployment
    ? { enabled: old.enabled, skills: old.skills }
    : defaults;
}
function remember(row: Row) {
  try {
    if (!row.info || locked(row)) return;
    const key = prefKey(row.id);
    const store = row.info.saved ? localStorage : sessionStorage;
    if (row.info.ref) store.setItem(key, JSON.stringify({ skills: row.skills, enabled: row.enabled }));
    else store.removeItem(key);
    (row.info.saved ? sessionStorage : localStorage).removeItem(key);
  } catch {
    /* The applied session still has the confirmed settings. */
  }
}
const connected = (row: Row) => !!row.info?.ref && !row.info.expired;
const locked = (row: Row) => !!row.info?.saved && !connected(row);
const empty = (row: Row) => !row.error && !row.info?.ref && !row.info?.saved && !row.info?.expired;
function defaults(info: PoolInfo): Draft {
  return {
    provider: info.ref?.provider ?? (!info.editable && info.localAvailable ? 'local' : 'compatible'),
    address: info.baseUrl ?? info.allowedUrls?.[0] ?? '',
    model: info.ref?.provider === 'compatible' ? info.ref.model : '',
    save: info.saved,
    anonymous: false,
  };
}
function problem(d: Draft, info: PoolInfo, discovering = false) {
  if (d.provider === 'local') return info.localAvailable ? '' : '当前工作台没有安装本机模型。';
  if (!info.editable) return '管理员未开放内网模型地址。';
  const address = d.address.trim();
  if (!address) return '请填写服务地址。';
  if (info.allowedUrls && !info.allowedUrls.includes(address)) return '请选择管理员允许的内网地址。';
  try {
    const parsed = new URL(address);
    if (
      !/^https?:\/\//i.test(address) ||
      parsed.port === '0' ||
      parsed.hostname.endsWith('.') ||
      parsed.username ||
      parsed.password ||
      /[\s?#\\\x00-\x1f\x7f]/.test(address) ||
      address.length > 1024
    )
      throw Error();
  } catch {
    return '请输入完整的 HTTP 或 HTTPS 地址，不含用户信息、查询参数或片段。';
  }
  if (
    !discovering &&
    (!/^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(d.model.trim()) || d.model.includes('://'))
  )
    return '请填写部署名，以字母或数字开头，不能含空格。';
  return '';
}

export function PoolEntryButton({ entries, open, active }: Config & { open: () => void }) {
  const count = entries.filter((e) => e.enabled).length;
  return (
    <button type="button" className="mp-entry" onClick={open} aria-label="模型池" data-active={active}>
      <span>
        <Boxes size={19} />
      </span>
      <span>
        <strong>模型池</strong>
        <b>{active ? (count ? count + ' 个已启用' : '需重连') : '自动组队'}</b>
        <small>
          {active
            ? count
              ? '按目标匹配能力与复核成员'
              : '解锁或重新连接已保存的模型'
            : '添加 2–8 个模型，按目标组队'}
        </small>
      </span>
      <SlidersHorizontal size={15} />
    </button>
  );
}

export function PoolSettings({ open, ...props }: Props) {
  return open ? <PoolDialog {...props} /> : null;
}

function Coverage({ rows }: { rows: Row[] }) {
  const totals = skills.map((key) => rows.filter((r) => r.skills.includes(key)).length);
  const covered = totals.filter(Boolean).length;
  const points = [
    [127, 18],
    [208, 58],
    [208, 128],
    [127, 166],
    [46, 128],
    [46, 58],
  ];
  return (
    <svg viewBox="0 0 254 185" className="mp-map" role="img" aria-label={'能力覆盖 ' + covered + ' / 6'}>
      <circle r={61} cx={127} cy={92} fill="none" stroke="var(--ps-line)" strokeDasharray="2 6" />
      <circle r={42} cx={127} cy={92} fill="none" stroke="var(--ps-line)" strokeDasharray="46 20" />
      {points.map(([x, y], i) => (
        <g key={i} data-active={!!totals[i]}>
          <line
            x1={127}
            y1={92}
            x2={x}
            y2={y}
            stroke="currentColor"
            opacity=".56"
            strokeDasharray={totals[i] ? 'none' : '3 4'}
          />
          <rect
            x={x - 41}
            y={y - 12}
            width="82"
            height="24"
            rx="12"
            fill="var(--ps-plate)"
            stroke="currentColor"
            strokeOpacity=".5"
          />
          <text x={x - 7} y={y + 4}>
            {poolSkills[skills[i]]}
          </text>
          <text fontWeight="700" x={x + 27} y={y + 4}>
            {totals[i]}
          </text>
        </g>
      ))}
      <circle r={31} cx={127} cy={92} stroke="var(--pa)" fill="var(--ps-plate)" />
      <text x={127} y={91} fontSize={16} fontWeight={660}>
        {covered} / 6
      </text>
      <text x={127} y={107} fontSize={10}>
        能力覆盖
      </text>
    </svg>
  );
}

type Picker = { models: string[]; selected: string[]; existing: string[] };
type Progress = {
  step: 'discover' | 'connect' | 'measure';
  model: string;
  slot: string;
  done: number;
  index: number;
  total: number;
  complete: number;
};

function DiscoveryPicker({
  options,
  slots,
  update,
  run,
  cancel,
}: {
  options: Picker;
  slots: string[];
  update: (next: Picker) => void;
  run: () => void;
  cancel: () => void;
}) {
  const { models, selected, existing } = options;
  const [query, setQuery] = useState('');
  const available = models.filter((m) => !existing.includes(m));
  const filtered = models.filter((m) => m.toLowerCase().includes(query.trim().toLowerCase()));
  const limit = Math.min(slots.length, available.length);
  function toggle(model: string) {
    update({
      ...options,
      selected: selected.includes(model) ? selected.filter((m) => m !== model) : [...selected, model],
    });
  }
  return (
    <div className="mp-choose">
      <div className="mp-caption">
        <strong>选择评测模型</strong>
        <span>
          {selected.length} / {slots.length} 个空位
        </span>
      </div>
      <p>发现 {models.length} 个模型。所选模型共用本次地址和密钥，依次填入空位，已连接的模型保持不变。</p>
      <div className="mp-caption">
        {models.length > 5 ? (
          <div className="mf-control">
            <Search size={14} />
            <input
              aria-label="搜索模型"
              type="search"
              placeholder="搜索模型"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        ) : (
          <span>分配顺序</span>
        )}
        <button
          type="button"
          className="mf-clear"
          onClick={() => update({ ...options, selected: selected.length ? [] : available.slice(0, limit) })}
        >
          {selected.length ? '清空选择' : '自动填满空位'}
        </button>
      </div>
      <div className="mp-models">
        {filtered.map((name) => {
          const index = selected.indexOf(name),
            known = existing.includes(name);
          return (
            <label key={name} data-checked={index >= 0}>
              <input
                type="checkbox"
                checked={index >= 0}
                aria-label={name}
                disabled={known || (index < 0 && selected.length === limit)}
                onChange={() => toggle(name)}
              />
              <span>{name}</span>
              <b>{known ? '已连接' : index >= 0 ? slots[index] : ''}</b>
            </label>
          );
        })}
        {!filtered.length && <p>没有匹配的模型。</p>}
      </div>
      <p>
        将发起 {selected.length} 次连接测试和 {selected.length * BENCHMARK_COUNT}{' '}
        次评测请求。遇到限流可能重试。可随时停止。
      </p>
      <div className="mf-test">
        <button type="button" className="mf-clear" onClick={cancel}>
          返回配置
        </button>
        <button type="button" className="ps-button ps-primary" disabled={!selected.length} onClick={run}>
          <Radar size={15} />
          {selected.length === available.length ? '一次评测全部' : '评测所选模型'}
        </button>
      </div>
    </div>
  );
}

function EvaluationProgress({ progress, stop }: { progress: Progress; stop: () => void }) {
  const { step, done, slot, model, index, total, complete } = progress;
  const discovery = step === 'discover';
  return (
    <div className="mp-meter">
      <div className="mp-scanner" aria-hidden="true">
        <Radar size={39} />
        <i />
        <i />
      </div>
      <strong>
        {discovery ? '正在发现可用模型' : step === 'connect' ? '正在测试连接' : '正在评测模型能力'}
      </strong>
      <p>{discovery ? '仅查询当前输入的内网服务。' : slot + ' · ' + model}</p>
      {!discovery && (
        <>
          <div className="mp-caption">
            <span>
              模型 {index + 1} / {total}
            </span>
            <b>
              {done} / {BENCHMARK_COUNT} 题
            </b>
          </div>
          <progress aria-label="本次评测进度" max={BENCHMARK_COUNT} value={done} />
          <p>已完成 {complete} 份画像。仅完整评测会更新画像。</p>
        </>
      )}
      <button type="button" className="ps-button" onClick={stop}>
        <Square size={13} />
        {discovery ? '停止发现' : '停止评测'}
      </button>
    </div>
  );
}

function endpoint(address: string | undefined) {
  if (!address) return '';
  try {
    const url = new URL(address);
    let path = url.pathname.replace(/\/+$/, '') || '/v1';
    if (!path.endsWith('/chat/completions')) path += '/chat/completions';
    return url.origin + path;
  } catch {
    return '';
  }
}

function PoolDialog({ entries, active, onClose, onApply, inStudy }: Omit<Props, 'open'>) {
  const [rows, setRows] = useState<Row[]>([]);
  const [visible, setVisible] = useState<string[]>([]);
  const [id, select] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [entered, setEntered] = useState(false);
  const [action, setAction] = useState<Action>();
  const [confirm, setConfirm] = useState<'reset' | 'close' | 'exit' | 'profile'>();
  const [portrait, setPortrait] = useState(false);
  const [picker, setPicker] = useState<Picker>();
  const [progress, setProgress] = useState<Progress>();
  const profiles = useProfiles();
  const warning = useLearningStatus((s) => s.warning);
  const [notice, setNotice] = useState<Notice>();
  const [modified, setModified] = useState(false);
  const secret = useRef<HTMLInputElement>(null);
  const passphrase = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>();
  const scroll = useRef<HTMLDivElement>(null);
  const busy = !!action;
  const current = rows.find((r) => r.id === id);
  const info = current?.info;
  const profile = info?.ref ? profileFor(info.ref, profiles) : undefined;
  const initial = info && defaults(info);
  const form = draft ?? initial;
  const vault = canSavePool();
  const sameAddress = !!(
    info?.hasKey &&
    info.ref?.provider === 'compatible' &&
    form?.address.trim() === info.baseUrl
  );
  const reuse = sameAddress && !entered && !form?.anonymous;
  const dirty = !!(
    form &&
    initial &&
    (entered ||
      form.anonymous ||
      form.save !== initial.save ||
      form.provider !== initial.provider ||
      (form.provider === 'compatible' && (form.model !== initial.model || form.address !== initial.address)))
  );
  const rekey = !!(form?.provider === 'compatible' && form.save && reuse && dirty);
  const selected = rows.filter((r) => connected(r) && r.enabled);
  const unique = selected.filter(
    (row, i) => selected.findIndex((r) => r.info!.ref!.deployment === row.info!.ref!.deployment) === i,
  );
  const lockedRows = rows.filter(locked);
  const duplicate = selected.find((r, i) =>
    selected.slice(0, i).some((other) => other.info!.ref!.deployment === r.info!.ref!.deployment),
  );
  const next = ids.find((s) => !visible.includes(s));
  const count = unique.length;
  const canApply = count >= 2 && !duplicate && !dirty && !picker;
  const canDiscover = !info?.ref && form?.provider === 'compatible' && !form.model.trim();
  const slots = [
    id,
    ...rows.filter((r) => r.id !== id && empty(r) && !entries.some((e) => e.id === r.id)).map((r) => r.id),
  ];
  function summarySkills(row: Row) {
    const measured = row.info?.ref ? profileFor(row.info.ref, profiles) : undefined;
    // Generic fallback does not establish that all six skills are covered.
    return measured ? topSkills(measured) : row.skills.length === skills.length ? [] : row.skills;
  }
  const displayed = progress?.slot ?? id;
  const shown = visible.includes(displayed) ? visible : [...visible, displayed];
  const pending = rows.find((r) => r.id !== id && visible.includes(r.id) && (empty(r) || locked(r)));
  const all = current?.skills.length === skills.length;
  const spinner = <LoaderCircle size={15} className="mf-spin" />;

  function wipe() {
    if (secret.current) secret.current.value = '';
    if (passphrase.current) passphrase.current.value = '';
    setEntered(false);
  }
  function clear() {
    wipe();
    setPortrait(false);
    setPicker(undefined);
    setDraft(undefined);
    setNotice(undefined);
    setConfirm(undefined);
  }
  function move(target: string) {
    if (busy || id === target) return;
    clear();
    select(target);
    setVisible((old) => (old.includes(target) ? old : [...old, target]));
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  function edit(values: Partial<Draft>) {
    if (!form || busy) return;
    if ('provider' in values || 'address' in values || 'anonymous' in values) wipe();
    setDraft({ ...form, ...values });
    setConfirm(undefined);
    setNotice(undefined);
  }
  function configure(values: Partial<Preferences>) {
    if (!current || busy || locked(current)) return;
    const nextRow = { ...current, ...values };
    setRows((old) => old.map((r) => (r.id === id ? nextRow : r)));
    setConfirm(undefined);
    setNotice(undefined);
    if (connected(nextRow)) {
      remember(nextRow);
      setModified(true);
    }
  }
  function tag(skill: PoolSkill) {
    if (!current) return;
    const values = all
      ? [skill]
      : current.skills.includes(skill)
        ? current.skills.filter((s) => s !== skill)
        : [...current.skills, skill];
    configure({ skills: values.length ? values : skills });
  }
  function leave() {
    request.current?.abort();
    wipe();
    onClose();
  }
  function close() {
    if (action === 'benchmark') {
      request.current?.abort();
      return;
    }
    if (action && action !== 'read' && action !== 'test') return;
    if (picker) {
      setPicker(undefined);
      return;
    }
    if ((dirty || modified) && confirm !== 'close') {
      setConfirm('close');
      return;
    }
    leave();
  }
  function say(text: string, error = false) {
    setNotice({ text, error });
    requestAnimationFrame(() =>
      scroll.current?.querySelector('.mp-notice')?.scrollIntoView({ block: 'nearest' }),
    );
  }
  function start(kind: Action) {
    const ctrl = new AbortController();
    request.current = ctrl;
    setAction(kind);
    setNotice(undefined);
    setConfirm(undefined);
    return ctrl;
  }
  function done(ctrl: AbortController) {
    if (request.current === ctrl) {
      request.current = undefined;
      setAction(undefined);
    }
  }
  async function read(signal: AbortSignal) {
    return Promise.all(
      ids.map(async (key) => {
        try {
          const data = await readPool(key, signal);
          return {
            id: key,
            info: data,
            ...preferences(
              key,
              data,
              entries.find((e) => e.id === key),
            ),
          } as Row;
        } catch (e) {
          return { id: key, error: message(e), enabled: false, skills } as Row;
        }
      }),
    );
  }
  async function load() {
    const ctrl = start('read');
    const values = await read(ctrl.signal);
    if (ctrl.signal.aborted) return;
    const used = values.filter((r) => !empty(r) || entries.some((s) => s.id === r.id)).map((r) => r.id);
    for (const key of ids) if (used.length < 2 && !used.includes(key)) used.push(key);
    clear();
    setRows(values);
    setVisible(used);
    select(values.find(locked)?.id ?? used[0]);
    done(ctrl);
  }
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, []);
  async function unlock() {
    if (busy) return;
    const pass = passphrase.current?.value ?? '';
    if (pass.trim().length < 8 || pass.length > 256) return say('请输入 8 至 256 个字符的保险箱口令。', true);
    const ctrl = start('unlock');
    try {
      const { unlocked, failed } = await unlockPool(pass, ctrl.signal);
      const values = await read(ctrl.signal);
      if (ctrl.signal.aborted) return;
      clear();
      setRows(values);
      setModified(true);
      select(failed[0] ?? unlocked[0] ?? id);
      say(
        '已解锁 ' +
          unlocked.length +
          ' 个模型。' +
          (failed.length ? failed.join('、') + ' 连接失败，密文仍保留。请核对网络和权限。' : ''),
        !!failed.length,
      );
    } catch (e) {
      if (!ctrl.signal.aborted) say(message(e), true);
    } finally {
      done(ctrl);
    }
  }
  async function run(kind: SeatInput['action']) {
    if (busy || !form || !current || !info) return;
    const local = form.provider === 'local';
    const address = form.address.trim();
    const model = form.model.trim();
    const pass = kind === 'apply' && form.save ? passphrase.current?.value : undefined;
    let input: SeatInput;
    if (kind === 'reset') input = { action: 'reset' };
    else {
      const issue = problem(form, info);
      if (issue) return say(issue, true);
      const key = local || form.anonymous ? '' : (secret.current?.value ?? '');
      if (!local && (key === model || !/^[!-~]{0,2048}$/.test(key)))
        return say('请核对 API Key。密钥不能与模型名相同，也不能包含空格或换行。', true);
      if (kind === 'apply' && form.save) {
        if (!vault) return say('本机加密不可用。请使用 HTTPS 或本机地址，并允许浏览器存储。', true);
        if (rekey) return say('加密保存需重新填写此模型的 API Key。', true);
        if (!pass || pass.trim().length < 8 || pass.length > 256)
          return say('请设置统一的保险箱口令，长度为 8 至 256 个字符。', true);
      }
      input = local
        ? { action: kind, provider: 'local' }
        : {
            action: kind,
            provider: 'compatible',
            baseUrl: address,
            model,
            ...(key ? { apiKey: key } : reuse ? { reuseKey: true } : {}),
          };
    }
    const ctrl = start(kind);
    try {
      const result = await changePool(id, input, ctrl.signal, pass);
      if (ctrl.signal.aborted) return;
      if (kind === 'test') {
        say(local ? '已检测到本机模型。' : '连接测试通过 · ' + result.elapsedMs + ' ms');
        return;
      }
      const ref = result.ref;
      if (kind === 'apply' && (!ref || ref.id !== id)) throw Error('无法核对模型绑定，请重新测试。');
      const hasKey =
        input.action !== 'reset' && input.provider === 'compatible' && !!(input.apiKey || input.reuseKey);
      const nextRow: Row = {
        ...current,
        ...(kind === 'reset' ? { enabled: true, skills } : {}),
        info: {
          ...info,
          ref,
          expired: false,
          baseUrl: ref && !local ? address : undefined,
          hasKey,
          saved: !!pass,
        },
      };
      remember(nextRow);
      clear();
      setModified(true);
      setRows((old) => old.map((row) => (row.id === id ? nextRow : row)));
      if (kind === 'reset' && visible.length > 2) {
        const remaining = visible.filter((key) => key !== id);
        setVisible(remaining);
        select(remaining[0]);
      }
      say(
        kind === 'reset'
          ? id + ' 已删除。'
          : id +
              ' 已连接' +
              (local ? '' : ' · ' + result.elapsedMs + ' ms') +
              (pass ? ' · 已加密保存' : ' · 仅此标签页'),
      );
    } catch (e) {
      if (ctrl.signal.aborted) return;
      // Credentials can expire mid-edit or be replaced just before a vault
      // storage error. Don't keep offering a stale binding or key reuse.
      const updated = await readPool(id, ctrl.signal).catch(() => undefined);
      if (ctrl.signal.aborted) return;
      if (updated && updated.ref?.binding !== info.ref?.binding) {
        clear();
        setModified(true);
        setRows((old) => old.map((r) => (r.id === id ? { ...r, info: updated } : r)));
      }
      say(message(e), true);
    } finally {
      done(ctrl);
    }
  }
  async function evaluate(mode: 'discover' | 'batch' | 'again' | 'manual') {
    if (busy || request.current || !form || !current || !info) return;
    const again = mode === 'again';
    const local = form.provider === 'local';
    const address = form.address.trim();
    const key = local || again || form.anonymous ? '' : (secret.current?.value ?? '');
    const password = !again && form.save ? passphrase.current?.value : undefined;
    if (again) {
      if (!info.ref || dirty) return;
    } else {
      // Automatic discovery never replaces an existing deployment, even if
      // another tab just added an encrypted entry to a formerly empty slot.
      if (info.ref || info.saved) return;
      const issue = problem(form, info, mode !== 'manual');
      if (issue) return say(issue, true);
      if (!/^[!-~]{0,2048}$/.test(key) || (key && key === form.model.trim()))
        return say('请核对 API Key 和模型名。密钥不能包含空格或换行。', true);
      if (form.save && (!vault || !password || password.trim().length < 8 || password.length > 256))
        return say('请填写 8 至 256 个字符的统一保险箱口令。', true);
    }
    const ctrl = start('benchmark');
    const { signal } = ctrl;
    let saved = '',
      completed = '',
      count = 0;
    const failures: string[] = [];
    const frame = (step: Progress['step'], model: string, index: number, total: number, done = 0) => {
      if (!signal.aborted)
        setProgress({ step, model, slot: slots[index], index, total, done, complete: count });
    };
    try {
      let batch: string[];
      if (mode === 'discover') {
        frame('discover', '', 0, 0);
        const models = await discoverPool(id, address, key, signal);
        signal.throwIfAborted();
        if (!models.length) return say('服务未返回模型名。请手动填写部署名，再保存或评测。', true);
        const existing = rows
          .filter((r) => r.info?.ref && endpoint(r.info.baseUrl) === endpoint(address))
          .map((r) => r.info!.ref!.model);
        const selected = models.filter((name) => !existing.includes(name)).slice(0, slots.length);
        if (!selected.length) return say('此地址返回的模型都已连接。选择对应模型即可重新评测。');
        if (models.length > 1) {
          setPicker({ models, existing, selected });
          return;
        }
        batch = selected;
      } else if (mode === 'batch') batch = picker?.selected ?? [];
      else batch = [again ? info.ref!.model : local ? LOCAL_SEAT_MODEL : form.model.trim()];
      setPicker(undefined);
      for (const [i, model] of batch.entries()) {
        signal.throwIfAborted();
        const target = rows.find((row) => row.id === slots[i])!;
        let row = target;
        try {
          if (!again) {
            frame('connect', model, i, batch.length);
            const check = await readPool(target.id, signal);
            if (check.ref || check.saved) throw Error('该位置已有连接，请刷新后再试。');
            if (key && key === model) throw Error('请核对模型名和密钥。');
            const input: SeatInput = local
              ? { action: 'apply', provider: 'local' }
              : {
                  action: 'apply',
                  provider: 'compatible',
                  baseUrl: address,
                  model,
                  ...(key ? { apiKey: key } : {}),
                };
            const { ref } = await changePool(target.id, input, signal, password);
            if (!ref || ref.id !== target.id || ref.model !== model) throw Error('未取得对应模型连接。');
            row = {
              ...target,
              info: {
                ...check,
                ref,
                expired: false,
                baseUrl: local ? undefined : address,
                hasKey: !!key,
                saved: !!password,
              },
            };
            remember(row);
            saved ||= target.id;
            setModified(true);
            setVisible((old) => (old.includes(target.id) ? old : [...old, target.id]));
            const bound = row;
            setRows((old) => old.map((item) => (item.id === bound.id ? bound : item)));
          }
          const ref = row.info!.ref!;
          if (!ref.profileId) throw Error('服务未返回画像标识，请升级工作台后重连。');
          signal.throwIfAborted();
          frame('measure', model, i, batch.length);
          // Keep the user's manual tags as the fallback. Scores are read
          // live, so clearing a profile never promotes old scores to tags.
          await benchmarkModel(ref, signal, (done) => frame('measure', model, i, batch.length, done));
          signal.throwIfAborted();
          completed ||= row.id;
          count++;
        } catch (e) {
          if (signal.aborted) break;
          failures.push(target.id + ' · ' + message(e));
        }
      }
    } catch (e) {
      if (!signal.aborted) failures.push(message(e));
    } finally {
      setProgress(undefined);
      done(ctrl);
      if (saved || completed) {
        clear();
        select(completed || saved);
        setPortrait(!!completed);
      }
      const details = failures.length ? ' ' + failures.join(' ') : '';
      if (signal.aborted || failures.length || count) {
        const label = signal.aborted ? '已停止。' : '';
        const result = count
          ? '已完成 ' + count + ' 份能力画像。'
          : saved || again
            ? '已保留连接，未完成的画像不会更新。'
            : '';
        say(label + result + details, !!failures.length);
      }
    }
  }

  function forget() {
    if (!info?.ref) return;
    setConfirm(undefined);
    try {
      resetProfile(info.ref);
      setPortrait(false);
      say(
        useLearningStatus.getState().warning ||
          '已清除该部署的能力画像和学习记录。可手动选择专长或重新评测。',
      );
    } catch (e) {
      say(message(e), true);
    }
  }

  async function apply() {
    if (busy || !canApply) return;
    const ctrl = start('bind');
    try {
      const checked = await read(ctrl.signal);
      if (ctrl.signal.aborted) return;
      const stale = checked.find(
        (row, i) => connected(rows[i]) && row.info?.ref?.binding !== rows[i].info!.ref!.binding,
      );
      if (stale) {
        clear();
        setRows(checked);
        select(stale.id);
        say(stale.id + ' 的连接已变化，请重新确认。', true);
        return;
      }
      const result = rows
        .filter(connected)
        .map((r) => ({ ...r.info!.ref!, enabled: r.enabled, skills: r.skills }));
      onApply(result);
      leave();
    } catch (e) {
      if (!ctrl.signal.aborted) say(message(e), true);
    } finally {
      done(ctrl);
    }
  }
  function exit() {
    try {
      onApply([]);
      leave();
    } catch (e) {
      setConfirm(undefined);
      say(message(e), true);
    }
  }
  const lock = current && locked(current);
  const passInput = (
    <div className="mf-control">
      <LockKeyhole size={15} />
      <input
        type="password"
        aria-label="保险箱口令"
        autoComplete="new-password"
        spellCheck={false}
        placeholder="统一保险箱口令，至少 8 个字符"
        ref={passphrase}
        disabled={busy}
        onKeyDown={(e) => {
          if (lock && e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void unlock();
          }
        }}
      />
    </div>
  );
  const status = notice && (
    <p className="mf-note mp-notice" role={notice.error ? 'alert' : 'status'}>
      {notice.error ? <CircleAlert size={15} /> : <CircleCheck size={15} />}
      {notice.text}
    </p>
  );
  return (
    <Modal
      open
      onClose={close}
      title="模型池"
      className="ps-dialog mf-dialog mp-dialog"
      description={
        inStudy
          ? '保留原分工。更换主研模型后，继续研究时重新评估相关分支。'
          : '按目标和能力组队，至少启用两个不同的模型部署。'
      }
    >
      <div ref={scroll} className="mf-scroll">
        <div className="mp-summary">
          <div>
            <Waypoints size={16} />
            <strong>{count} 个可用</strong>
            <span className="mp-count" aria-hidden="true">
              {ids.map((item, i) => (
                <i key={item} data-filled={i < count} />
              ))}
            </span>
          </div>
          {lockedRows.length ? (
            <button type="button" onClick={() => move(lockedRows[0].id)} disabled={busy}>
              <LockKeyhole size={14} />
              {lockedRows.length} 个待解锁
              <ArrowRight size={13} />
            </button>
          ) : (
            <span>
              <ShieldCheck size={15} />
              {rows.filter((r) => r.info?.saved).length} 个已加密
            </span>
          )}
        </div>
        {current ? (
          <div className="mf-configuration">
            <section className="mf-roster" aria-label="模型列表">
              <header>
                <strong>我的模型</strong>
                <button
                  type="button"
                  onClick={() => next && move(next)}
                  disabled={busy || !next}
                  aria-label="添加模型"
                >
                  <Plus size={14} />
                  {next ? '添加模型' : '已满 8 个'}
                </button>
              </header>
              <div className="mf-seats">
                {shown.map((key) => {
                  const row = rows.find((r) => r.id === key)!;
                  const ok = connected(row),
                    saved = locked(row);
                  const bad = !!(row.error || row.info?.expired);
                  const Status = saved
                    ? LockKeyhole
                    : bad
                      ? CircleAlert
                      : ok && row.enabled
                        ? CircleCheck
                        : CircleDashed;
                  const measuring = progress?.slot === key && progress.step !== 'discover';
                  const name = measuring
                    ? progress.model
                    : (row.info?.ref?.model ?? (saved ? '待解锁' : bad ? '需重连' : '待配置'));
                  const specialized = summarySkills(row);
                  const summary = measuring
                    ? progress.step === 'connect'
                      ? '验证连接'
                      : '评测中 · ' + progress.done + ' / ' + BENCHMARK_COUNT
                    : saved
                      ? '本机保险箱'
                      : ok
                        ? row.enabled
                          ? !specialized.length
                            ? '通用 · 未评测'
                            : specialized.length === skills.length
                              ? '已评测 · 六项均衡'
                              : specialized.map((k) => poolSkills[k]).join(' · ')
                          : '已停用'
                        : '尚未连接';
                  return (
                    <button
                      type="button"
                      key={key}
                      aria-label={'配置 ' + key}
                      title={name + ' · ' + summary}
                      data-slot={key}
                      aria-pressed={key === displayed}
                      data-connected={ok && row.enabled}
                      data-error={bad}
                      disabled={busy}
                      onClick={() => move(key)}
                    >
                      <b>{key}</b>
                      <span>
                        <strong>{name}</strong>
                        <small>{summary}</small>
                      </span>
                      {measuring ? spinner : <Status size={15} />}
                    </button>
                  );
                })}
              </div>
              {shown.length <= 4 &&
                (profile && info?.ref && !portrait && !progress && !picker ? (
                  <div className="mp-mini">
                    <ModelPortrait entry={info.ref} compact />
                  </div>
                ) : (
                  <Coverage rows={unique.map((row) => ({ ...row, skills: summarySkills(row) }))} />
                ))}
              <p>
                <ShieldCheck size={15} />
                有画像时优先按评测和研究记录组队。未评测的模型使用手动标签。
              </p>
            </section>
            <section
              className="mf-editor"
              data-slot={displayed}
              aria-label={displayed + ' 模型配置'}
              key={id}
            >
              <header>
                <b>{displayed}</b>
                <strong>{progress?.model || (lock ? '加密模型' : (info?.ref?.model ?? '模型配置'))}</strong>
                {!progress && !picker && info && !lock && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={current.enabled}
                    aria-label="参与组队"
                    className="mp-enable"
                    disabled={busy}
                    onClick={() => configure({ enabled: !current.enabled })}
                  >
                    <i />
                    {current.enabled ? '参与组队' : '已停用'}
                  </button>
                )}
                {!progress && !picker && info && (!empty(current) || visible.length > 2) && (
                  <button
                    className="mf-clear"
                    type="button"
                    aria-label="删除模型"
                    title="删除模型"
                    disabled={busy}
                    onClick={() => setConfirm('reset')}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </header>
              {current.error ? (
                <div className="mf-load-error">
                  <p role="alert">{current.error}</p>
                  <button type="button" className="ps-button" disabled={busy} onClick={load}>
                    重新读取
                  </button>
                </div>
              ) : lock ? (
                <div className="mp-unlock">
                  <div>
                    <LockKeyhole size={26} />
                  </div>
                  <strong>解锁本机保险箱</strong>
                  <p>使用保存时的统一口令，解锁并重新测试 {lockedRows.length} 个模型。口令仅用于本机解密。</p>
                  {passInput}
                  {status}
                  <button
                    type="button"
                    className="ps-button ps-primary"
                    disabled={busy || !vault}
                    onClick={unlock}
                  >
                    {action === 'unlock' ? spinner : <UnlockKeyhole size={15} />}解锁保险箱
                  </button>
                  {!vault && <p role="alert">请在 HTTPS 或本机地址打开，并允许浏览器存储。</p>}
                </div>
              ) : (
                info &&
                form && (
                  <>
                    {info.ref && !progress && !picker && (
                      <div className="mf-provider mp-view" role="group" aria-label="模型详情">
                        <button
                          type="button"
                          aria-pressed={!portrait}
                          disabled={busy}
                          onClick={() => setPortrait(false)}
                        >
                          <SlidersHorizontal size={15} />
                          连接配置
                        </button>
                        <button
                          type="button"
                          aria-pressed={portrait}
                          disabled={busy || dirty}
                          onClick={() => setPortrait(true)}
                        >
                          <Radar size={15} />
                          能力画像
                        </button>
                      </div>
                    )}
                    {progress ? (
                      <EvaluationProgress progress={progress} stop={() => request.current?.abort()} />
                    ) : picker ? (
                      <DiscoveryPicker
                        options={picker}
                        slots={slots}
                        update={setPicker}
                        cancel={() => setPicker(undefined)}
                        run={() => evaluate('batch')}
                      />
                    ) : portrait && info.ref ? (
                      <div className="mp-portrait">
                        {status}
                        {profile ? (
                          <ModelPortrait entry={info.ref} />
                        ) : (
                          <div className="mp-empty-profile">
                            <Radar size={32} />
                            <strong>尚未评测</strong>
                            <p>用六个维度的固定任务评测当前模型。生成画像前，根据你选择的能力标签组队。</p>
                          </div>
                        )}
                        <p className="mf-note">
                          <ShieldCheck size={14} />
                          {BENCHMARK_COUNT} 道评测题，每题 1 次请求。限流时可能重试，中断不覆盖旧画像。
                        </p>
                        <div className="mf-test">
                          {profile && (
                            <button
                              className="mf-clear"
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirm('profile')}
                            >
                              <Trash2 size={14} />
                              重置画像
                            </button>
                          )}
                          <button
                            type="button"
                            className="ps-button ps-primary"
                            disabled={busy || dirty}
                            onClick={() => evaluate('again')}
                          >
                            <Radar size={15} />
                            {profile ? '重新评测' : '开始评测'}
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <div className="mp-fields" hidden={!!progress || !!picker || !!(portrait && info.ref)}>
                      {info.expired && (
                        <p className="mf-note mf-caution">
                          <CircleAlert size={15} />
                          本次连接已过期，请重新连接。
                        </p>
                      )}
                      <div className="mf-provider" role="group" aria-label="模型来源">
                        <button
                          type="button"
                          disabled={busy || !info.editable}
                          aria-pressed={form.provider === 'compatible'}
                          onClick={() =>
                            form.provider !== 'compatible' &&
                            edit({ provider: 'compatible', anonymous: false })
                          }
                        >
                          <Network size={15} />
                          内网兼容
                        </button>
                        <button
                          type="button"
                          disabled={busy || !info.localAvailable}
                          aria-pressed={form.provider === 'local'}
                          onClick={() =>
                            form.provider !== 'local' && edit({ provider: 'local', anonymous: false })
                          }
                        >
                          <Cpu size={15} />
                          本机 Qwen
                        </button>
                      </div>
                      {form.provider === 'local' ? (
                        <div className="mf-local">
                          <Cpu size={22} />
                          <strong>{LOCAL_SEAT_MODEL}</strong>
                          <p>本机部署，无需输入地址或密钥。</p>
                        </div>
                      ) : !info.editable ? (
                        <p className="mf-note">
                          <LockKeyhole size={15} />
                          管理员未开放内网模型地址。
                        </p>
                      ) : (
                        <fieldset disabled={busy}>
                          <label>
                            <span>
                              服务地址 <small>{info.allowedUrls ? '管理员白名单' : 'OpenAI 兼容 URL'}</small>
                            </span>
                            <div className="mf-control">
                              <Link2 size={15} />
                              {info.allowedUrls ? (
                                <select
                                  aria-label="服务地址"
                                  value={form.address}
                                  onChange={(e) => edit({ address: e.target.value, anonymous: false })}
                                >
                                  {info.allowedUrls.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  aria-label="服务地址"
                                  type="url"
                                  spellCheck={false}
                                  autoComplete="off"
                                  placeholder="https://llm.intra/v1"
                                  value={form.address}
                                  autoCapitalize="off"
                                  onChange={(e) => edit({ address: e.target.value, anonymous: false })}
                                />
                              )}
                            </div>
                          </label>
                          {/^http:\/\//i.test(form.address.trim()) && (
                            <p className="mf-note mf-caution">HTTP 明文传输密钥，建议改用 HTTPS。</p>
                          )}
                          <div className="mf-key-head">
                            <strong>API Key</strong>
                            {sameAddress && (
                              <label>
                                <input
                                  type="checkbox"
                                  checked={form.anonymous}
                                  onChange={(e) => edit({ anonymous: e.target.checked })}
                                />
                                不用密钥
                              </label>
                            )}
                            <small>
                              {rekey
                                ? '加密需重新填写'
                                : reuse
                                  ? '沿用当前密钥'
                                  : entered
                                    ? '已填写'
                                    : '无需鉴权可留空'}
                            </small>
                          </div>
                          <div className="mf-control">
                            <KeyRound size={15} />
                            <input
                              type="password"
                              aria-label="API Key"
                              key={form.address}
                              ref={secret}
                              disabled={form.anonymous}
                              autoComplete="new-password"
                              spellCheck={false}
                              placeholder={
                                form.anonymous
                                  ? '当前不用密钥'
                                  : reuse && !rekey
                                    ? '留空沿用该连接的密钥'
                                    : '输入此模型的密钥'
                              }
                              onChange={(e) => {
                                setEntered(!!e.target.value);
                                setNotice(undefined);
                              }}
                            />
                            {entered && (
                              <button
                                aria-label="清空密钥输入"
                                type="button"
                                onClick={() => {
                                  wipe();
                                  setNotice(undefined);
                                }}
                              >
                                <X size={14} />
                              </button>
                            )}
                          </div>
                          <label>
                            <span>
                              模型名称 <small>{info.ref ? '服务端部署名' : '选填 · 留空自动发现'}</small>
                            </span>
                            <div className="mf-control">
                              <Layers3 size={15} />
                              <input
                                aria-label="模型名称"
                                value={form.model}
                                placeholder="可手动指定，如 deepseek-v3"
                                autoCapitalize="off"
                                autoComplete="off"
                                spellCheck={false}
                                onChange={(e) => edit({ model: e.target.value })}
                              />
                            </div>
                          </label>
                        </fieldset>
                      )}
                      {!canDiscover && (!profile || dirty) && (
                        <div className="mp-tags">
                          <div>
                            <strong>能力标签</strong>
                            <button
                              type="button"
                              disabled={busy}
                              aria-pressed={all}
                              onClick={() => configure({ skills })}
                            >
                              通用
                            </button>
                            <small>{all ? '可选多项专长' : '已选 ' + current.skills.length + ' 项'}</small>
                          </div>
                          <div>
                            {skills.map((key) => {
                              const Icon = icons[key];
                              return (
                                <button
                                  type="button"
                                  key={key}
                                  disabled={busy}
                                  aria-pressed={!all && current.skills.includes(key)}
                                  onClick={() => tag(key)}
                                >
                                  <Icon size={14} />
                                  {poolSkills[key]}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      <div className="mp-storage">
                        <label>
                          <input
                            type="checkbox"
                            checked={form.save}
                            disabled={busy || (!vault && !form.save)}
                            onChange={(e) => edit({ save: e.target.checked })}
                          />
                          <LockKeyhole size={14} />
                          加密保存到此设备
                        </label>
                        <small>
                          {!vault ? '需 HTTPS 或本机访问' : form.save ? '下次可用口令解锁' : '仅此标签页'}
                        </small>
                        {form.save && (!info.saved || dirty) && passInput}
                        {info.saved && !form.save && (
                          <p className="mf-note mf-caution">再次保存会移除原加密记录。</p>
                        )}
                      </div>

                      {!info.ref && (form.provider === 'local' || info.editable) && (
                        <div className="mp-auto">
                          <p>
                            {canDiscover ? '发现最多 2 次请求，多模型将请你选择。' : ''}每个模型测试连接 1
                            次、评测 {BENCHMARK_COUNT} 题，限流时可能重试。可随时停止。
                          </p>
                          <button
                            type="button"
                            className="ps-button ps-primary"
                            disabled={busy}
                            onClick={() => evaluate(canDiscover ? 'discover' : 'manual')}
                          >
                            <Radar size={15} />
                            {canDiscover ? '发现并评测' : '保存并评测'}
                          </button>
                        </div>
                      )}
                      {info.ref && !profile && !dirty && (
                        <div className="mp-auto">
                          <p>
                            当前按手动标签组队。评测将请求 {BENCHMARK_COUNT}{' '}
                            道题，生成六维能力画像。限流时可能重试。
                          </p>
                          <button
                            className="ps-button mf-activate"
                            type="button"
                            disabled={busy}
                            onClick={() => evaluate('again')}
                          >
                            <Radar size={15} />
                            开始评测
                          </button>
                        </div>
                      )}
                      {!canDiscover && (
                        <div className="mf-test">
                          {dirty && (
                            <button type="button" disabled={busy} className="mf-clear" onClick={clear}>
                              撤回编辑
                            </button>
                          )}
                          <button
                            type="button"
                            className="ps-button"
                            disabled={busy || (!info.editable && !info.localAvailable)}
                            onClick={() => run('test')}
                          >
                            {action === 'test' ? spinner : <PlugZap size={15} />}测试连接
                          </button>
                          <button
                            type="button"
                            className="ps-button mf-activate"
                            disabled={
                              busy || (!info.editable && !info.localAvailable) || (!!info.ref && !dirty)
                            }
                            onClick={() => run('apply')}
                          >
                            {action === 'apply' ? spinner : <Check size={15} />}测试并保存
                          </button>
                        </div>
                      )}
                    </div>
                    {!portrait && status}
                  </>
                )
              )}
            </section>
          </div>
        ) : (
          <p className="mf-note" role="status">
            {spinner}正在读取模型池…
          </p>
        )}
        {warning && <p className="mf-note mf-caution">{warning}</p>}
        {duplicate ? (
          <p className="mf-note mf-caution" role="alert">
            <CircleAlert size={15} />
            {
              selected.find((row) => row.info!.ref!.deployment === duplicate.info!.ref!.deployment)!.id
            } 和 {duplicate.id} 是同一部署，请停用其一。
          </p>
        ) : (
          <p className="mf-note">
            <ShieldCheck size={15} />
            切换模型会清空未保存的输入。加密记录仅保存在此浏览器，忘记口令需删除后重新配置。
          </p>
        )}
      </div>
      {confirm ? (
        <div className="mf-confirm" role="alert">
          <p>
            {confirm === 'profile'
              ? '重置此部署的全部评测、研究表现和裁决学习记录？组队将恢复手动标签或通用设置，清除后无法撤销。'
              : confirm === 'reset'
                ? '删除 ' + id + ' 的连接、密钥和本机加密记录？部署画像将保留，若要清除请先重置画像。'
                : confirm === 'exit'
                  ? '退出自动组队？已保存的连接和偏好会保留。'
                  : '已保存的连接和偏好会保留。尚未应用到组队的变更需要重新确认。'}
          </p>
          <div>
            <button type="button" className="ps-button" disabled={busy} onClick={() => setConfirm(undefined)}>
              继续编辑
            </button>
            <button
              type="button"
              className="ps-button"
              disabled={busy}
              onClick={() =>
                confirm === 'profile'
                  ? forget()
                  : confirm === 'reset'
                    ? run('reset')
                    : confirm === 'exit'
                      ? exit()
                      : leave()
              }
            >
              {confirm === 'profile'
                ? '确认重置'
                : confirm === 'reset'
                  ? '确认删除'
                  : confirm === 'exit'
                    ? '确认退出'
                    : '仍然关闭'}
            </button>
          </div>
        </div>
      ) : (
        <footer className="mf-footer">
          {active && !inStudy && !picker && !progress && (
            <button className="mf-clear" type="button" disabled={busy} onClick={() => setConfirm('exit')}>
              退出自动组队
            </button>
          )}
          <span>
            {progress
              ? '正在评测模型'
              : picker
                ? '请确认要添加的模型'
                : dirty
                  ? '请先保存或撤回编辑'
                  : duplicate
                    ? '请检查重复部署'
                    : count < 2
                      ? '至少启用 2 个模型'
                      : count + ' 个模型可参与组队'}
          </span>
          {pending &&
            !picker &&
            !progress &&
            count < 2 &&
            !dirty &&
            current &&
            !locked(current) &&
            connected(current) && (
              <button className="ps-button" type="button" disabled={busy} onClick={() => move(pending.id)}>
                配置下一项
                <ArrowRight size={14} />
              </button>
            )}
          <button type="button" className="ps-button ps-primary" disabled={busy || !canApply} onClick={apply}>
            {action === 'bind' ? spinner : <Waypoints size={15} />}
            {active ? '应用模型池' : '启用自动组队'}
          </button>
        </footer>
      )}
    </Modal>
  );
}
