import { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Cloud,
  Cpu,
  Cuboid,
  Gauge,
  KeyRound,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Network,
  PlugZap,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import {
  changeSettings,
  readSettings,
  type ModelSettingsInfo,
  type ModelSettingsInput,
} from './model-session';
import './model-settings.css';

type Option = 'default' | NonNullable<ModelSettingsInfo['active']>['provider'];
type Action = ModelSettingsInput['action'];
type Props = { onClose: () => void; onChanged: () => void };
const cloudEndpoint = 'https://api.deepseek.com';
const cloudModels = ['deepseek-flash', 'deepseek-v4-pro'];
const options = [
  { value: 'default', name: '系统默认', icon: Cpu },
  { value: 'compatible', name: '内网兼容', icon: Network },
  { value: 'deepseek-cloud', name: 'DeepSeek 官方', icon: Cloud },
] as const;

function failure(error: unknown) {
  return error instanceof Error ? error.message : '无法连接模型服务，请稍后重试。';
}

export function ModelSettings({ onClose, onChanged }: Props) {
  const [info, setInfo] = useState<ModelSettingsInfo>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState<number>();
  const [busy, setBusy] = useState<Action>();
  const [provider, setProvider] = useState<Option>('default');
  const [address, setAddress] = useState('');
  const [model, setModel] = useState('');
  const [hasInput, setHasInput] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [consent, setConsent] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>();
  const id = useId();
  const cloud = provider === 'deepseek-cloud';
  const active = info?.active;
  const allowed = info?.allowedUrls;
  const canReset = info?.expired || (info?.editable && !!active);
  const sameKey = !!active?.hasKey && provider === active.provider && address === active.baseUrl;
  const reuse = sameKey && !hasInput && !anonymous;
  const blocked = cloud ? !info?.cloudAllowed : allowed != null && !allowed.includes(address);
  const ready =
    !!info?.editable &&
    !busy &&
    !blocked &&
    !!address.trim() &&
    !!model.trim() &&
    (!cloud || (consent && (hasInput || reuse)));

  useEffect(() => {
    const job = new AbortController();
    request.current = job;
    setError('');
    readSettings(job.signal)
      .then((result) => {
        if (job.signal.aborted) return;
        setInfo(result);
        if (result.active) {
          setProvider(result.active.provider);
          setAddress(result.active.baseUrl);
          setModel(result.active.model);
        }
      })
      .catch((e) => {
        if (!job.signal.aborted) setError(failure(e));
      });
    return () => request.current?.abort();
  }, [retry]);

  function clearFeedback() {
    setError('');
    setElapsed(undefined);
  }

  // The password never enters React state, a URL, or browser storage.
  function clearPassword() {
    if (keyInput.current) keyInput.current.value = '';
    setHasInput(false);
    clearFeedback();
  }

  function select(next: Option) {
    if (next === provider || busy) return;
    clearPassword();
    setProvider(next);
    setAnonymous(false);
    setConsent(false);
    const saved = active?.provider === next ? active : null;
    const firstUrl = allowed?.[0] ?? '';
    setAddress(next === 'deepseek-cloud' ? cloudEndpoint : (saved?.baseUrl ?? firstUrl));
    setModel(saved?.model ?? (next === 'deepseek-cloud' ? cloudModels[0] : ''));
  }

  function close() {
    request.current?.abort();
    if (keyInput.current) keyInput.current.value = '';
    onClose();
  }

  async function run(action: Action) {
    if (busy || !(action === 'reset' ? canReset : info?.editable)) return;
    let input: ModelSettingsInput;
    if (action === 'reset') input = { action };
    else {
      if (provider === 'default' || !ready) return;
      const key = anonymous ? '' : keyInput.current?.value.trim();
      if (cloud && (!consent || (!key && !reuse))) return;
      input = {
        action,
        provider,
        baseUrl: address.trim(),
        model: model.trim(),
        ...(key ? { apiKey: key } : reuse ? { reuseKey: true } : {}),
        ...(cloud ? { allowCloud: true } : {}),
      };
    }
    clearFeedback();
    const job = new AbortController();
    request.current = job;
    setBusy(action);
    try {
      const result = await changeSettings(input, job.signal);
      if (job.signal.aborted) return;
      if (action === 'test') {
        setElapsed(result.elapsedMs);
      } else {
        onChanged();
        close();
      }
    } catch (e) {
      if (!job.signal.aborted) setError(failure(e));
    } finally {
      if (!job.signal.aborted) setBusy(undefined);
    }
  }

  const spinner = <LoaderCircle size={16} className="model-spin" aria-hidden />;
  const current = options.find(({ value }) => value === active?.provider) ?? options[0];
  const CurrentIcon = info?.expired ? CircleAlert : current.icon;
  const keyStatus = anonymous
    ? '本次不用'
    : reuse
      ? '沿用已存密钥'
      : hasInput
        ? (sameKey ? '将替换密钥' : '已填写')
        : (cloud ? '必填' : '选填');

  return (
    <Modal
      open
      onClose={close}
      title="模型设置"
      className="model-settings"
      description="研究助理与自主研究共用 · 仅当前标签页生效"
    >
      {!info ? (
        error ? (
          <div className="model-loading">
            <span role="alert">{error}</span>
            <button type="button" className="button secondary" onClick={() => setRetry((n) => n + 1)}>
              重新读取
            </button>
          </div>
        ) : (
          <div className="model-loading" role="status">
            {spinner}正在读取模型设置…
          </div>
        )
      ) : (
        <>
          <div className="model-body">
            <div className="model-current" data-expired={info.expired}>
              <CurrentIcon className="model-current-icon" aria-hidden />
              <div>
                <span>
                  当前使用
                  <small>
                    {info.expired
                      ? '未连接'
                      : active
                        ? active.provider === 'compatible'
                          ? '内网'
                          : '官方公网'
                        : '系统默认'}
                  </small>
                </span>
                <strong>{info.expired ? '仅本地工具' : active?.model || info.defaultLabel}</strong>
              </div>
              <svg className="model-network" aria-hidden viewBox="0 0 148 70" fill="none">
                <path
                  d="M0 55 28 23 62 37 91 12 120 26 147 7M3 7 28 23 35 56 62 37 72 70M35 56 91 52 120 26 148 44M62 37 91 52 118 70M91 12V52"
                  stroke="currentColor"
                  opacity=".45"
                />
                <path d="M28 23 62 37 91 12 120 26" stroke="currentColor" strokeWidth="1.5" />
                <g fill="currentColor">
                  <circle cx="28" cy="23" r="2.5" />
                  <circle cx="35" cy="56" r="2" />
                  <circle cx="91" cy="12" r="3" />
                  <circle cx="91" cy="52" r="2.5" />
                  <circle cx="120" cy="26" r="3.5" />
                </g>
                <circle cx="62" cy="37" r="9" stroke="var(--online)" opacity=".5" />
                <circle cx="62" cy="37" r="4" fill="var(--online)" />
              </svg>
            </div>
            {info.expired && (
              <p className="model-note model-warn" role="status">
                <CircleAlert />
                连接已过期，请重新连接或恢复默认。
              </p>
            )}
            {!info.editable ? (
              <p className="model-note">
                <LockKeyhole />
                模型由管理员统一配置，如需更换请联系管理员。
              </p>
            ) : (
              <>
                <div className="model-options" role="group" aria-label="模型服务">
                  {options.map(({ value, name, icon: Icon }) => {
                    const locked =
                      (value === 'deepseek-cloud' && !info.cloudAllowed) ||
                      (value === 'compatible' && allowed?.length === 0);
                    return (
                      <button
                        type="button"
                        key={value}
                        aria-label={name}
                        aria-pressed={provider === value}
                        disabled={!!busy || locked}
                        title={
                          locked
                            ? value === 'compatible'
                              ? '管理员未开放内网地址'
                              : '管理员未开放公网服务'
                            : name
                        }
                        onClick={() => select(value)}
                      >
                        {locked ? <LockKeyhole aria-hidden /> : <Icon aria-hidden />}
                        {name}
                      </button>
                    );
                  })}
                </div>
                {provider === 'default' ? (
                  <div className="model-default">
                    <ShieldCheck aria-hidden />
                    <div>
                      {canReset ? (
                        <>
                          <strong>{info.defaultLabel}</strong>
                          <p>恢复默认会清除当前标签页的临时设置和密钥。</p>
                        </>
                      ) : (
                        <p>沿用工作台配置，无需填写服务地址或密钥。</p>
                      )}
                      {!info.cloudAllowed && <p>管理员未开放公网服务。</p>}
                      {allowed?.length === 0 && <p>管理员未开放内网地址。</p>}
                    </div>
                  </div>
                ) : (
                  <fieldset className="model-fields" disabled={!!busy} key={provider} aria-label="连接参数">
                    <div className="model-field">
                      <label htmlFor={id + '-url'}>
                        服务地址
                        <small>{cloud ? '官方固定地址' : allowed ? '管理员白名单' : 'OpenAI 兼容接口'}</small>
                      </label>
                      <div className="model-control">
                        <Link2 aria-hidden />
                        {!cloud && allowed ? (
                          <>
                            <select
                              id={id + '-url'}
                              aria-label="服务地址"
                              value={address}
                              disabled={!allowed.length}
                              onChange={(e) => {
                                clearPassword();
                                setAddress(e.target.value);
                              }}
                            >
                              {!allowed.includes(address) && (
                                <option value={address} disabled>
                                  请选择允许的服务地址
                                </option>
                              )}
                              {allowed.map((url) => (
                                <option key={url} value={url}>
                                  {url}
                                </option>
                              ))}
                            </select>
                            <ChevronDown aria-hidden />
                          </>
                        ) : (
                          <input
                            type="url"
                            autoComplete="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            id={id + '-url'}
                            aria-label="服务地址"
                            value={address}
                            placeholder="https://llm.intra/v1"
                            aria-describedby={!cloud ? id + '-endpoint' : undefined}
                            readOnly={cloud}
                            required
                            onChange={(e) => {
                              clearPassword();
                              setAddress(e.target.value);
                            }}
                          />
                        )}
                        {cloud && <LockKeyhole aria-hidden />}
                      </div>
                      {!cloud && !allowed && (
                        <p id={id + '-endpoint'} className="model-endpoint">
                          可填基础地址或完整的 /chat/completions 地址
                        </p>
                      )}
                      {blocked && (
                        <p className="model-note model-warn">
                          <LockKeyhole />
                          {cloud ? '管理员未开放公网服务。' : '请使用管理员允许的内网服务地址。'}
                        </p>
                      )}
                      {!cloud && /^http:\/\//i.test(address.trim()) && (
                        <p className="model-note model-warn">
                          <CircleAlert />
                          HTTP 会明文传输请求和密钥，建议改用 HTTPS。
                        </p>
                      )}
                    </div>
                    <div className="model-field">
                      <label htmlFor={id + '-name'}>
                        模型名称
                        {cloud && <small>可选预设或手动填写</small>}
                      </label>
                      <div className="model-control">
                        <Cuboid aria-hidden />
                        <input
                          id={id + '-name'}
                          aria-label="模型名称"
                          autoComplete="off"
                          spellCheck={false}
                          autoCapitalize="off"
                          value={model}
                          required
                          placeholder={cloud ? cloudModels[0] : '填写服务端的模型部署名'}
                          onChange={(e) => {
                            clearFeedback();
                            setModel(e.target.value);
                          }}
                        />
                      </div>
                      {cloud && (
                        <div className="model-presets" role="group" aria-label="模型预设">
                          {cloudModels.map((name) => (
                            <button
                              key={name}
                              type="button"
                              aria-pressed={name === model}
                              onClick={() => {
                                clearFeedback();
                                setModel(name);
                              }}
                            >
                              {name === model && <Check size={14} aria-hidden />}
                              {name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="model-field">
                      <div className="model-field-head">
                        <label htmlFor={id + '-key'}>API Key</label>
                        <small
                          className="model-key-state"
                          id={id + '-key-state'}
                          data-mode={reuse ? 'reuse' : hasInput ? 'input' : 'empty'}
                          aria-live="polite"
                        >
                          {reuse ? <ShieldCheck size={13} aria-hidden /> : hasInput && <Check size={13} aria-hidden />}
                          {keyStatus}
                        </small>
                        {!cloud && (
                          <label className="model-check">
                            <input
                              type="checkbox"
                              checked={anonymous}
                              onChange={(e) => {
                                clearPassword();
                                setAnonymous(e.target.checked);
                              }}
                            />
                            不用密钥
                          </label>
                        )}
                      </div>
                      <div className="model-control model-secret">
                        <KeyRound aria-hidden />
                        <input
                          key={provider + address}
                          ref={keyInput}
                          type="password"
                          autoComplete="new-password"
                          autoCapitalize="off"
                          spellCheck={false}
                          id={id + '-key'}
                          aria-label="API Key"
                          aria-describedby={id + '-key-state ' + id + '-scope'}
                          required={cloud && !sameKey}
                          disabled={anonymous}
                          placeholder={
                            anonymous
                              ? '本次连接不使用密钥'
                              : sameKey
                                ? '留空沿用已保存的密钥'
                                : cloud
                                  ? '请输入 API Key'
                                  : '无需鉴权时可留空'
                          }
                          onChange={(e) => {
                            clearFeedback();
                            setHasInput(!!e.target.value.trim());
                          }}
                        />
                        {hasInput && (
                          <button
                            className="model-clear"
                            type="button"
                            aria-label="清空本次输入的密钥"
                            title={sameKey ? '清空输入并沿用已保存的密钥' : '清空输入'}
                            onClick={() => {
                              clearPassword();
                              keyInput.current?.focus();
                            }}
                          >
                            <X size={16} aria-hidden />
                          </button>
                        )}
                      </div>
                      <p id={id + '-scope'} className="model-note model-scope">
                        <ShieldCheck aria-hidden />
                        密钥仅存于服务端内存，刷新可沿用，闲置 8 小时后失效。
                      </p>
                    </div>
                    {cloud && (
                      <div className="model-consent">
                        <label className="model-check">
                          <input
                            type="checkbox"
                            checked={consent}
                            aria-describedby={id + '-notice'}
                            onChange={(e) => {
                              clearFeedback();
                              setConsent(e.target.checked);
                            }}
                          />
                          允许发送至 DeepSeek 官方公网服务
                        </label>
                        <p id={id + '-notice'}>
                          请确认问题、研究上下文和对话摘要均可外发。
                        </p>
                      </div>
                    )}
                  </fieldset>
                )}
              </>
            )}
          </div>
          <footer className="model-footer">
            {error ? (
              <p className="model-feedback" role="alert">
                <CircleAlert aria-hidden />
                {error}
              </p>
            ) : elapsed !== undefined ? (
              <p className="model-feedback" role="status">
                <CircleCheck aria-hidden />
                <span>
                  连接成功 · <b>{Math.round(elapsed)} ms</b> · 未修改设置，启用时将重新测试并开启新对话。
                </span>
              </p>
            ) : busy ? (
              <p className="model-feedback is-busy" role="status">
                {spinner}
                {busy === 'reset' ? '正在恢复默认…' : busy === 'apply' ? '正在测试，通过后将启用…' : '正在测试连接…'}
              </p>
            ) : info.editable && provider !== 'default' ? (
              <p className="model-note model-probe">
                <Gauge aria-hidden />
                每次测试只发一条固定短消息。切换连接将开启新对话。
              </p>
            ) : null}
            <div className="model-actions">
              {canReset && (
                <button
                  className="model-reset"
                  type="button"
                  aria-label="恢复默认"
                  title="清除当前标签页的临时设置和密钥"
                  disabled={!!busy}
                  onClick={() => void run('reset')}
                >
                  <RotateCcw size={15} aria-hidden />
                  恢复默认
                </button>
              )}
              <button type="button" className="model-cancel" onClick={close}>
                {info.editable ? '取消' : '关闭'}
              </button>
              {info.editable && provider !== 'default' && (
                <>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={!ready}
                    onClick={() => void run('test')}
                  >
                    <Gauge size={16} aria-hidden />
                    测试连接
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={!ready}
                    onClick={() => void run('apply')}
                  >
                    <PlugZap size={16} aria-hidden />
                    测试并启用
                  </button>
                </>
              )}
            </div>
          </footer>
        </>
      )}
    </Modal>
  );
}
