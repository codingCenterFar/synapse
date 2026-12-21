import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Cpu,
  KeyRound,
  Layers3,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Network,
  PlugZap,
  ShieldCheck,
  Unplug,
  Users,
  Waypoints,
  X,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import type { Member, SeatRef } from './council-types';
import { changeSeat, LOCAL_SEAT_MODEL, readSeat, type SeatInfo, type SeatInput } from './seat-connections';
import './model-fleet.css';

interface Props {
  open: boolean;
  onClose: () => void;
  seats: SeatRef[];
  members?: Member[];
  onApply: (seats: SeatRef[]) => void;
  busy?: boolean;
}
const ids = ['R1', 'R2', 'R3', 'R4'];
type Draft = { provider: SeatRef['provider']; address: string; model: string; anonymous: boolean };
type Action = SeatInput['action'] | 'bind';
type Feedback = { type: 'success' | 'error'; text: string };
type Reading = SeatInfo | { failed: string };
const failed = (e: unknown) => (e instanceof Error ? e.message : '无法读取模型连接，请重试。');

function defaults(info: SeatInfo): Draft {
  return {
    provider: info.ref?.provider ?? (!info.editable && info.localAvailable ? 'local' : 'compatible'),
    address: info.baseUrl ?? info.allowedUrls?.[0] ?? '',
    model: info.ref?.provider === 'compatible' ? info.ref.model : '',
    anonymous: false,
  };
}

function problem(d: Draft, info: SeatInfo) {
  if (d.provider === 'local') return info.localAvailable ? '' : '当前服务没有安装本机模型。';
  const url = d.address.trim();
  if (!info.editable) return '管理员未开放内网模型地址。';
  if (!url) return '请填写服务地址。';
  if (info.allowedUrls && !info.allowedUrls.includes(url)) return '请选择管理员允许的内网地址。';
  try {
    const parsed = new URL(url);
    if (
      !/^https?:\/\//i.test(url) ||
      !parsed.hostname ||
      parsed.port === '0' ||
      parsed.hostname.endsWith('.') ||
      /[\s?#\\\x00-\x1f\x7f]/.test(url) ||
      parsed.username ||
      parsed.password ||
      url.length > 1024
    )
      throw Error();
  } catch {
    return '请填写完整的 HTTP 或 HTTPS 地址，不含用户名、密码、查询参数和片段。';
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(d.model.trim()))
    return '请填写部署名，以字母或数字开头，不能含空格。';
  return '';
}

function fingerprint(info: SeatInfo) {
  if (!info.ref) return;
  if (info.ref.provider === 'local') return 'local';
  let url: URL;
  try {
    url = new URL(info.baseUrl ?? '');
  } catch {
    return info.ref.slot;
  }
  let path = url.pathname.replace(/\/+$/, '') || '/v1';
  if (!path.endsWith('/chat/completions')) path += '/chat/completions';
  return JSON.stringify([url.origin, path, info.ref.model]);
}

function SeatDiagram({ size, index, active }: { size: number; index: number; active: string[] }) {
  const gap = size === 2 ? 96 : 69;
  return (
    <svg viewBox="0 0 228 92" className="mf-diagram" aria-hidden="true">
      <g fill="none" stroke="currentColor" opacity=".4">
        <path d="M14 34 H32 M196 34 H214 M114 80 V88 M100 83 H128" />
        <ellipse cx="114" cy="68" rx="52" ry="10" />
        <ellipse cx="114" cy="68" rx="34" ry="6" />
      </g>
      {ids.slice(0, size).map((id, i) => {
        const x = 114 + (i - (size - 1) / 2) * gap;
        const connected = active.includes(id);
        const track = 'M' + x + ' 26 C' + x + ' 52 114 43 114 68';
        return (
          <g key={id} data-role={id} data-selected={i === index}>
            <path
              d={track}
              fill="none"
              stroke="var(--mf-ink)"
              strokeWidth="1.5"
              strokeDasharray={connected ? 'none' : '3 4'}
              opacity={connected ? 0.8 : 0.48}
            />
            {connected && (
              <path
                className="mf-flow"
                d={track}
                stroke="var(--mf-ink)"
                strokeWidth="3"
                fill="none"
                strokeLinecap="round"
                pathLength={100}
                strokeDasharray="5 95"
              />
            )}
            <circle
              cx={x}
              cy={16}
              r={i === index ? 13 : 11}
              stroke="var(--mf-ink)"
              strokeWidth={i === index ? 1.4 : 1}
              fill="var(--panel-solid)"
            />
            <circle cx={x} cy={16} r="5" stroke="var(--mf-ink)" fill={connected ? 'var(--mf-ink)' : 'none'} />
          </g>
        );
      })}
      <circle cx={114} cy={68} r="8" stroke="var(--pa)" fill="var(--panel-solid)" />
      <circle cx={114} cy={68} r={4} fill="var(--pa)" />
    </svg>
  );
}

function SharedModel({ begin }: { begin: () => void }) {
  return (
    <section className="mf-shared">
      <svg className="mf-cloud" viewBox="0 0 252 128" aria-hidden="true">
        <defs>
          <radialGradient id="mf-orb">
            <stop stopColor="currentColor" stopOpacity=".32" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="126" cy="64" rx="125" ry="64" fill="url(#mf-orb)" />
        <g fill="none" stroke="currentColor">
          {[0, 32, -32].map((n) => (
            <ellipse
              key={n}
              cx="126"
              cy="64"
              rx="98"
              ry="31"
              transform={'rotate(' + n + ' 126 64)'}
              opacity=".45"
            />
          ))}
          <circle cx="126" cy="64" r="23" fill="var(--panel-solid)" />
          <path d="m126 51 12 7v13l-12 7-12-7V58Zm0 27V65l12-7m-12 7-12-7" strokeWidth="1.6" />
        </g>
        {[
          [28, 64],
          [207, 13],
          [207, 115],
          [45, 13],
        ].map(([x, y], i) => (
          <g key={i} data-role={ids[i]} fill="var(--mf-ink)">
            <circle cx={x} cy={y} r="10" opacity=".17" />
            <circle cx={x} cy={y} r="4" />
          </g>
        ))}
      </svg>
      <strong>成员共用研究助理的模型</strong>
      <p>同一个模型按成员分工提出方案、质疑和复核。切换到独立模型后，可为每位成员指定不同的内网服务。</p>
      <button className="ps-button" type="button" onClick={begin}>
        <Network size={15} />
        配置独立模型
        <ArrowRight size={14} />
      </button>
    </section>
  );
}

export function ModelFleet({ open, ...props }: Props) {
  // Unmount the complete form on close. Only public SeatRef values leave this component.
  return open ? <FleetDialog {...props} /> : null;
}

function FleetDialog({ onClose, onApply, seats, members, busy }: Omit<Props, 'open'>) {
  const fixed = !!members?.length;
  const inStudy = members !== undefined;
  const [independent, setIndependent] = useState(seats.length > 0);
  const [size, setSize] = useState(members?.length || seats.length || 2);
  const [index, setIndex] = useState(0);
  const [rows, setRows] = useState<Record<string, Reading>>({});
  const [edit, setEdit] = useState<Draft>();
  const [entered, setEntered] = useState(false);
  const [action, setAction] = useState<Action>();
  const [notice, setNotice] = useState<Feedback>();
  const [confirm, setConfirm] = useState<'close' | 'reset'>();
  const [refresh, setRefresh] = useState(0);
  const [changed, setChanged] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef<AbortController>();
  const body = useRef<HTMLDivElement>(null);
  const slot = ids[index];
  const row = rows[slot];
  const info = row && !('failed' in row) ? row : undefined;
  const initial = info && defaults(info);
  const draft = edit ?? initial;
  const current = info?.ref;
  const enabled = independent ? ids.slice(0, size) : [];
  const connections = enabled
    .map((id) => rows[id])
    .filter((v): v is SeatInfo => !!v && 'editable' in v && !!v.ref && !v.expired);
  const oldSeat = seats.find((s) => s.slot === slot);
  const full = enabled.length === connections.length;
  const duplicate = connections.length !== new Set(connections.map(fingerprint)).size;
  const dirty = !!(
    initial &&
    draft &&
    (entered ||
      draft.anonymous ||
      draft.provider !== initial.provider ||
      (draft.provider === 'compatible' &&
        (draft.address !== initial.address || draft.model !== initial.model)))
  );
  const bound = !!oldSeat && oldSeat.binding === current?.binding;
  const unchanged =
    seats.length === enabled.length &&
    full &&
    seats.every((s, i) => s.binding === connections[i].ref!.binding);
  const locked = !!action || !!busy;
  const anonymous = !!draft?.anonymous;
  const same = !!(
    current?.provider === 'compatible' &&
    info?.hasKey &&
    draft?.address.trim() === info.baseUrl
  );
  const reuse = same && !entered && !anonymous;
  const issue = info && draft ? problem(draft, info) : '请先读取模型设置。';
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!independent) return;
    const ctrl = new AbortController();
    for (const id of ids.slice(0, size)) {
      if (rows[id]) continue;
      readSeat(id, ctrl.signal)
        .then((v) => {
          if (!ctrl.signal.aborted) setRows((prev) => ({ ...prev, [id]: v }));
        })
        .catch((e) => {
          if (!ctrl.signal.aborted) setRows((prev) => ({ ...prev, [id]: { failed: failed(e) } }));
        });
    }
    return () => ctrl.abort();
  }, [independent, size, refresh]);
  useEffect(
    () => () => {
      inFlight.current?.abort();
    },
    [],
  );
  function wipe() {
    if (input.current) input.current.value = '';
    setEntered(false);
  }
  function resetEditor() {
    wipe();
    setEdit(undefined);
    setTried(false);
    setNotice(undefined);
    setConfirm(undefined);
  }
  function move(i: number) {
    if (locked || i === index) return;
    resetEditor();
    setIndex(i);
    if (body.current) body.current.scrollTop = 0;
  }
  function count(n: number) {
    if (locked || fixed || size === n) return;
    if (index >= n) {
      resetEditor();
      setIndex(n - 1);
    }
    setSize(n);
  }
  function mode(next: boolean) {
    if (locked || next === independent || (inStudy && seats.length && !next)) return;
    resetEditor();
    setIndependent(next);
  }
  function update(patch: Partial<Draft>) {
    if (!draft || locked) return;
    if (patch.address !== undefined || patch.anonymous !== undefined || patch.provider !== undefined) wipe();
    setNotice(undefined);
    setConfirm(undefined);
    setEdit({ ...draft, ...patch });
  }
  function leave() {
    inFlight.current?.abort();
    wipe();
    onClose();
  }
  function close() {
    if (action === 'apply' || action === 'reset') return;
    if (changed && confirm !== 'close' && !unchanged) {
      setConfirm('close');
      return;
    }
    leave();
  }
  function requestFocus() {
    requestAnimationFrame(() => {
      const target = body.current?.querySelector('[role="alert"], [role="status"]');
      target?.scrollIntoView({ block: 'nearest' });
    });
  }

  async function run(kind: SeatInput['action']) {
    if (locked || !draft || !info || inFlight.current) return;
    setConfirm(undefined);
    setNotice(undefined);
    let change: SeatInput;
    const local = draft.provider === 'local';
    const address = draft.address.trim();
    const model = draft.model.trim();
    if (kind === 'reset') change = { action: 'reset' };
    else {
      setTried(true);
      const secret = local || anonymous ? '' : (input.current?.value ?? '');
      if (issue) {
        requestFocus();
        return;
      }
      if (!/^[!-~]{0,2048}$/.test(secret)) {
        setNotice({ type: 'error', text: '密钥仅支持可见英文字符，不含空格或换行。' });
        requestFocus();
        return;
      }
      change = local
        ? { action: kind, provider: 'local' }
        : {
            action: kind,
            provider: 'compatible',
            baseUrl: address,
            model,
            ...(secret ? { apiKey: secret } : reuse ? { reuseKey: true } : {}),
          };
    }
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    setAction(kind);
    try {
      const res = await changeSeat(slot, change, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (kind === 'test') {
        const result = local ? '已检测到本机模型。' : '测试通过 · ' + res.elapsedMs + ' ms。';
        setNotice({
          type: 'success',
          text: result + (current && !dirty ? '' : '点击「测试并启用」保存连接。'),
        });
      } else {
        const ref = kind === 'apply' ? res.ref : undefined;
        if (kind === 'apply' && (!ref || ref.slot !== slot))
          throw Error('没有取得当前成员的连接，请重新测试。');
        const hasKey =
          change.action !== 'reset' &&
          change.provider === 'compatible' &&
          !!(change.apiKey || change.reuseKey);
        const next = { ...info, expired: false, ref, baseUrl: ref && !local ? address : undefined, hasKey };
        setRows((prev) => ({ ...prev, [slot]: next }));
        resetEditor();
        setChanged(true);
        setNotice({
          type: 'success',
          text:
            kind === 'reset'
              ? slot + ' 的连接已清除。'
              : slot + ' 连接已启用' + (local ? '' : ' · ' + res.elapsedMs + ' ms'),
        });
      }
      requestFocus();
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setNotice({ type: 'error', text: failed(e) });
        requestFocus();
        // An idle token may expire while the editor is open. Re-read its public state
        // before offering to reuse a key again.
        if (current) {
          const checked = await readSeat(slot, ctrl.signal).catch(() => undefined);
          if (!ctrl.signal.aborted && checked && checked.ref?.binding !== current.binding) {
            wipe();
            setEdit(undefined);
            setRows((prev) => ({ ...prev, [slot]: checked }));
          }
        }
      }
    } finally {
      if (inFlight.current === ctrl) {
        inFlight.current = undefined;
        setAction(undefined);
      }
    }
  }
  async function apply() {
    if (locked || inFlight.current || !full || dirty || unchanged) return;
    setConfirm(undefined);
    setNotice(undefined);
    const ctrl = new AbortController();
    inFlight.current = ctrl;
    setAction('bind');
    try {
      const refs = await Promise.all(enabled.map((id) => readSeat(id, ctrl.signal)));
      if (ctrl.signal.aborted) return;
      const changedIndex = refs.findIndex(
        (v, i) =>
          v.expired || !v.ref || v.ref.binding !== connections[i].ref!.binding || v.ref.slot !== enabled[i],
      );
      if (changedIndex >= 0) {
        setRows((prev) => ({ ...prev, ...Object.fromEntries(enabled.map((id, i) => [id, refs[i]])) }));
        resetEditor();
        setIndex(changedIndex);
        setNotice({ type: 'error', text: '成员连接已变化或失效，请核对后再应用。' });
        requestFocus();
        return;
      }
      onApply(refs.map((v) => v.ref!));
      leave();
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setNotice({ type: 'error', text: failed(e) });
        requestFocus();
      }
    } finally {
      if (inFlight.current === ctrl) {
        inFlight.current = undefined;
        setAction(undefined);
      }
    }
  }
  const pending = enabled.findIndex((id) => {
    const item = rows[id];
    return !item || !('editable' in item) || !item.ref || item.expired;
  });
  const expired = !!info?.expired;
  const intro = members?.[index];
  const restricted = info?.allowedUrls !== null;
  const activeWarning = bound && dirty && !expired;
  const spinner = <LoaderCircle className="mf-spin" size={15} />;
  return (
    <Modal
      open
      onClose={close}
      title="成员模型设置"
      className="ps-dialog mf-dialog"
      description="为每位成员分配语言模型。连接仅在当前标签页生效。"
    >
      <div className="mf-scroll" ref={body}>
        <div className="mf-mode">
          <div role="group" aria-label="推理模式">
            <button
              type="button"
              disabled={locked || (inStudy && !!seats.length)}
              aria-pressed={!independent}
              onClick={() => mode(false)}
            >
              <Users size={15} />
              共用模型
            </button>
            <button type="button" disabled={locked} aria-pressed={independent} onClick={() => mode(true)}>
              <Waypoints size={15} />
              独立模型
            </button>
          </div>
          {independent && (
            <div className="mf-quantity">
              <span>研讨人数</span>
              {fixed ? (
                <strong>
                  <LockKeyhole size={13} />
                  {size} 人
                </strong>
              ) : (
                <div role="group" aria-label="研讨人数">
                  {[2, 3, 4].map((n) => (
                    <button
                      type="button"
                      key={n}
                      aria-label={n + ' 人'}
                      aria-pressed={size === n}
                      onClick={() => count(n)}
                      disabled={locked}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        {!independent ? (
          <SharedModel begin={() => mode(true)} />
        ) : (
          <>
            <div className="mf-configuration">
              <section className="mf-roster" aria-label="成员连接">
                <header>
                  <strong>研究组</strong>
                  <span>
                    {connections.length} / {size} 已启用
                  </span>
                </header>
                <div className="mf-seats">
                  {enabled.map((id, i) => {
                    const seat = rows[id];
                    const ref = seat && 'ref' in seat ? seat.ref : undefined;
                    const bad = seat && ('failed' in seat || seat.expired);
                    const State = !seat ? LoaderCircle : bad ? CircleAlert : ref ? CircleCheck : CircleDashed;
                    const name = members?.[i]?.role ?? (i === 0 ? '主持成员' : '研究成员 ' + (i + 1));
                    const status = !seat ? '读取中' : bad ? '需重连' : ref ? ref.model : '待配置';
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-label={'配置 ' + id}
                        aria-pressed={i === index}
                        aria-description={name + ' · ' + status}
                        data-role={id}
                        data-connected={!!ref}
                        data-error={!!bad}
                        onClick={() => move(i)}
                        disabled={locked}
                        title={name + ' · ' + status}
                      >
                        <b>{id}</b>
                        <span>
                          <strong>{name}</strong>
                          <small>{status}</small>
                        </span>
                        <State className={!seat ? 'mf-spin' : ''} size={15} />
                      </button>
                    );
                  })}
                </div>
                <SeatDiagram size={size} index={index} active={connections.map((seat) => seat.ref!.slot)} />
                <p>
                  <Waypoints size={15} />
                  R1 负责组队与复盘。每位成员先独立评审，再交换意见。
                </p>
              </section>
              <section className="mf-editor" data-role={slot} aria-label={slot + ' 连接设置'}>
                <header>
                  <b>{slot}</b>
                  <strong>{intro?.role ?? (index === 0 ? '主持成员' : '研究成员 ' + (index + 1))}</strong>
                  {info && (current || expired) && (
                    <button
                      className="mf-clear"
                      type="button"
                      onClick={() => setConfirm('reset')}
                      disabled={locked}
                    >
                      <Unplug size={14} />
                      清除连接
                    </button>
                  )}
                </header>
                {!row ? (
                  <p className="mf-note" role="status">
                    {spinner}正在读取当前设置…
                  </p>
                ) : 'failed' in row ? (
                  <div className="mf-load-error">
                    <p className="mf-note" role="alert">
                      {row.failed}
                    </p>
                    <button
                      type="button"
                      className="ps-button"
                      onClick={() => {
                        setRows((prev) => {
                          const next = { ...prev };
                          delete next[slot];
                          return next;
                        });
                        setRefresh((n) => n + 1);
                      }}
                    >
                      重新读取
                    </button>
                  </div>
                ) : (
                  info &&
                  draft && (
                    <>
                      {expired && (
                        <p className="mf-note mf-caution" role="status">
                          <CircleAlert size={15} />
                          连接已过期。重新连接后再应用。
                        </p>
                      )}
                      {!expired && oldSeat && oldSeat.binding !== current?.binding && (
                        <p className="mf-note mf-caution">
                          <CircleAlert size={15} />
                          原连接已失效，请重新应用配置。
                        </p>
                      )}
                      <div className="mf-provider" role="group" aria-label="模型来源">
                        <button
                          type="button"
                          aria-pressed={draft.provider === 'compatible'}
                          disabled={locked || !info.editable}
                          onClick={() =>
                            draft.provider !== 'compatible' &&
                            update({ provider: 'compatible', anonymous: false })
                          }
                        >
                          <Network size={15} />
                          内网兼容
                        </button>
                        <button
                          type="button"
                          aria-pressed={draft.provider === 'local'}
                          disabled={locked || !info.localAvailable}
                          onClick={() =>
                            draft.provider !== 'local' && update({ provider: 'local', anonymous: false })
                          }
                        >
                          <Cpu size={15} />
                          本机 Qwen
                        </button>
                      </div>
                      {!info.editable && (
                        <p className="mf-note">
                          <LockKeyhole size={14} />
                          管理员未开放内网模型地址。
                        </p>
                      )}
                      {draft.provider === 'local' ? (
                        <div className="mf-local">
                          <Cpu size={28} />
                          <strong>{LOCAL_SEAT_MODEL}</strong>
                          <p>使用工作台内置模型，无需填写服务地址或密钥。</p>
                        </div>
                      ) : (
                        info.editable && (
                          <fieldset disabled={locked} aria-label="内网连接">
                            <label>
                              <span>
                                服务地址 <small>{restricted ? '管理员白名单' : 'OpenAI 兼容 URL'}</small>
                              </span>
                              <div className="mf-control">
                                <Link2 size={15} />
                                {info.allowedUrls ? (
                                  <select
                                    aria-label="服务地址"
                                    value={draft.address}
                                    onChange={(e) => update({ address: e.target.value, anonymous: false })}
                                  >
                                    {!info.allowedUrls.includes(draft.address) && (
                                      <option disabled value={draft.address}>
                                        选择服务地址
                                      </option>
                                    )}
                                    {info.allowedUrls.map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    aria-label="服务地址"
                                    required
                                    type="url"
                                    spellCheck={false}
                                    autoComplete="off"
                                    placeholder="https://llm.intra/v1"
                                    value={draft.address}
                                    autoCapitalize="off"
                                    onChange={(e) => update({ address: e.target.value, anonymous: false })}
                                  />
                                )}
                              </div>
                            </label>
                            <p className="mf-note">
                              {/^http:\/\//i.test(draft.address.trim())
                                ? 'HTTP 会明文传输密钥，建议改用 HTTPS。'
                                : '可填基础地址或完整的 /chat/completions 地址。'}
                            </p>
                            <label>
                              <span>
                                模型名称 <small>服务端部署名</small>
                              </span>
                              <div className="mf-control">
                                <Layers3 size={15} />
                                <input
                                  aria-label="模型名称"
                                  required
                                  value={draft.model}
                                  placeholder="例如 deepseek-v3"
                                  autoCapitalize="off"
                                  autoComplete="off"
                                  spellCheck={false}
                                  onChange={(e) => update({ model: e.target.value })}
                                />
                              </div>
                            </label>
                            <div className="mf-key-head">
                              <strong>API Key</strong>
                              {same && (
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={anonymous}
                                    onChange={(e) => update({ anonymous: e.target.checked })}
                                  />
                                  不用密钥
                                </label>
                              )}
                              <small>{reuse ? '沿用当前密钥' : entered ? '已填写' : '无需鉴权可留空'}</small>
                            </div>
                            <div className="mf-control">
                              <KeyRound size={15} />
                              <input
                                aria-label="API Key"
                                key={slot + '-' + draft.address}
                                ref={input}
                                type="password"
                                disabled={anonymous}
                                autoComplete="new-password"
                                autoCapitalize="off"
                                spellCheck={false}
                                placeholder={
                                  anonymous
                                    ? '已选择不使用密钥'
                                    : same
                                      ? '留空沿用该连接的密钥'
                                      : '输入当前成员的密钥'
                                }
                                onChange={(e) => {
                                  setEntered(!!e.target.value);
                                  setNotice(undefined);
                                }}
                              />
                              {entered && (
                                <button
                                  aria-label="清空本次输入的密钥"
                                  type="button"
                                  onClick={() => {
                                    wipe();
                                    setNotice(undefined);
                                    input.current?.focus();
                                  }}
                                >
                                  <X size={15} />
                                </button>
                              )}
                            </div>
                          </fieldset>
                        )
                      )}
                      {activeWarning && (
                        <p className="mf-note mf-caution">
                          <CircleAlert size={15} />
                          启用新连接会让旧连接失效，切换成员会清空未启用的修改。
                        </p>
                      )}
                      {notice ? (
                        <p className="mf-note" role={notice.type === 'error' ? 'alert' : 'status'}>
                          {notice.type === 'error' ? <CircleAlert size={15} /> : <CircleCheck size={15} />}
                          {notice.text}
                        </p>
                      ) : tried && issue ? (
                        <p className="mf-note" role="alert">
                          <CircleAlert size={15} />
                          {issue}
                        </p>
                      ) : null}
                      <div className="mf-test">
                        {dirty && (
                          <button className="mf-clear" type="button" onClick={resetEditor} disabled={locked}>
                            撤回编辑
                          </button>
                        )}
                        <button
                          className="ps-button"
                          type="button"
                          onClick={() => run('test')}
                          disabled={locked || (!info.editable && !info.localAvailable)}
                        >
                          {action === 'test' ? spinner : <PlugZap size={15} />}测试连接
                        </button>
                        <button
                          className="ps-button mf-activate"
                          type="button"
                          onClick={() => run('apply')}
                          disabled={
                            locked || (!info.editable && !info.localAvailable) || (!!current && !dirty)
                          }
                        >
                          {action === 'apply' ? spinner : <Check size={15} />}测试并启用
                        </button>
                      </div>
                    </>
                  )
                )}
              </section>
            </div>
            {duplicate && (
              <p className="mf-note mf-caution">
                <CircleAlert size={15} />
                部分成员指向同一个模型部署。如需不同模型的意见，请更换相应连接。
              </p>
            )}
            {inStudy && (
              <p className="mf-note">
                <LockKeyhole size={15} />
                {fixed ? '保留 ' + size + ' 人分工。更换模型会作废旧票，重新推理对应的未锁定分支。' : ''}
                应用后保持暂停，点击「继续全部」{fixed ? '恢复研究。' : '开始组队。'}
              </p>
            )}
            <p className="mf-note mf-key-policy">
              <ShieldCheck size={15} />
              密钥仅保存在服务端内存。切换成员会清空未启用的输入。
            </p>
          </>
        )}
      </div>
      {confirm ? (
        <div className="mf-confirm" role="alert">
          <p>
            {confirm === 'reset'
              ? '清除 ' + slot + ' 的连接和密钥？已使用它的任务需重新配置。'
              : seats.length
                ? '原有连接已改变。关闭后需要重新绑定成员，才能继续研究。'
                : '新连接已启用，尚未应用到研究组。关闭后可在此标签页继续配置。'}
          </p>
          <div>
            <button
              className="ps-button"
              type="button"
              onClick={() => setConfirm(undefined)}
              disabled={locked}
            >
              继续编辑
            </button>
            <button
              className="ps-button"
              type="button"
              onClick={() => (confirm === 'reset' ? run('reset') : leave())}
              disabled={locked}
            >
              {confirm === 'reset' ? '确认清除' : '仍然关闭'}
            </button>
          </div>
        </div>
      ) : (
        <footer className="mf-footer">
          <span>
            {independent
              ? full
                ? dirty
                  ? '请先启用或撤回编辑'
                  : unchanged
                    ? '已应用当前连接'
                    : '成员连接已就绪'
                : '逐位测试并启用连接'
              : '沿用研究助理的模型设置'}
          </span>
          {independent && pending !== -1 && pending !== index && (
            <button className="ps-button" type="button" onClick={() => move(pending)} disabled={locked}>
              配置下一位
              <ArrowRight size={14} />
            </button>
          )}
          <button
            className="ps-button ps-primary"
            type="button"
            onClick={unchanged ? close : apply}
            aria-label={unchanged ? '完成' : '应用配置'}
            disabled={locked || dirty || !full}
          >
            {action === 'bind' ? spinner : <Check size={15} />}
            {unchanged ? '完成' : '应用配置'}
          </button>
        </footer>
      )}
    </Modal>
  );
}
