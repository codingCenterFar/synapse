import { useEffect, useId, useRef, useState } from 'react';
import {
  CircleAlert,
  CircleCheck,
  Cloud,
  Cpu,
  Gauge,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Network,
  RotateCcw,
  ShieldCheck,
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

  const spinner = <LoaderCircle size={15} className="model-spin" aria-hidden />;
  const options = [
    { value: 'default', name: '系统默认', icon: Cpu },
    { value: 'compatible', name: '内网兼容', icon: Network },
    { value: 'deepseek-cloud', name: 'DeepSeek 官方', icon: Cloud },
  ] as const;

  return (
    <Modal
      open
      onClose={close}
      title="模型设置"
      className="model-settings"
      description="配置当前标签页的研究助理与自主研究模型。"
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
          <div className="model-current">
            <span>当前使用</span>
            <strong>{info.expired ? '仅本地工具' : active?.model || info.defaultLabel}</strong>
            <small>
              {info.expired
                ? '未连接'
                : active
                  ? active.provider === 'compatible'
                    ? '内网'
                    : '公网'
                  : '系统默认'}
            </small>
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
              模型设置由管理员管理。如需更换服务，请联系管理员。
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
                      {locked ? <LockKeyhole /> : <Icon />}
                      {name}
                    </button>
                  );
                })}
              </div>
              {provider === 'default' ? (
                <div className="model-default">
                  <Cpu aria-hidden />
                  <div>
                    <strong>{info.defaultLabel}</strong>
                    <p>
                      {canReset
                        ? '恢复默认将清除当前标签页的临时设置和密钥。'
                        : '沿用工作台的模型配置。如果需要单独连接模型，可在上方选择服务。'}
                    </p>
                    {!info.cloudAllowed && <p>管理员未开放公网服务。</p>}
                    {allowed?.length === 0 && <p>管理员未开放内网地址。</p>}
                  </div>
                </div>
              ) : (
                <fieldset className="model-fields" disabled={!!busy}>
                  <div className="model-field">
                    <label htmlFor={id + '-url'}>
                      服务地址{' '}
                      <small>{cloud ? '官方固定地址' : allowed ? '管理员白名单' : 'OpenAI 兼容接口'}</small>
                    </label>
                    {!cloud && allowed ? (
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
                        readOnly={cloud}
                        required
                        onChange={(e) => {
                          clearPassword();
                          setAddress(e.target.value);
                        }}
                      />
                    )}
                    {!cloud && !blocked && (
                      <p className="model-endpoint">支持基础地址或以 /chat/completions 结尾的完整地址。</p>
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
                        HTTP 会明文传输请求和密钥，建议使用 HTTPS。
                      </p>
                    )}
                  </div>
                  <div className="model-field">
                    <label htmlFor={id + '-name'}>
                      模型名称 <small>{cloud ? '可选择下方预设或手动输入' : '请填写实际部署名'}</small>
                    </label>
                    <input
                      id={id + '-name'}
                      aria-label="模型名称"
                      autoComplete="off"
                      spellCheck={false}
                      autoCapitalize="off"
                      value={model}
                      required
                      placeholder={cloud ? cloudModels[0] : '模型部署名'}
                      onChange={(e) => {
                        clearFeedback();
                        setModel(e.target.value);
                      }}
                    />
                    {cloud && (
                      <div className="model-presets">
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
                            {name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="model-field">
                    <div className="model-field-head">
                      <label htmlFor={id + '-key'}>
                        API Key{' '}
                        <small>{cloud ? (sameKey ? '已保存' : '必填') : sameKey ? '已保存' : '选填'}</small>
                      </label>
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
                    <div className="model-secret">
                      <KeyRound size={16} aria-hidden />
                      <input
                        key={provider + address}
                        ref={keyInput}
                        type="password"
                        autoComplete="new-password"
                        autoCapitalize="off"
                        spellCheck={false}
                        id={id + '-key'}
                        aria-label="API Key"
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
                    </div>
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
                        实际使用会发送问题、当前研究上下文和对话摘要。请确认内容允许外发。
                      </p>
                    </div>
                  )}
                  <p className="model-note">
                    <Gauge />
                    测试连接、测试并启用各发送一条固定的测试短消息。切换连接后将开启新对话。
                  </p>
                </fieldset>
              )}
              <p className="model-note model-scope">
                <ShieldCheck />
                仅当前标签页生效，刷新后仍可用。密钥仅在服务进程内存中临时保存，连续 8 小时未使用后失效。
              </p>
            </>
          )}
          {error ? (
            <p className="model-feedback" role="alert">
              <CircleAlert />
              {error}
            </p>
          ) : elapsed !== undefined ? (
            <p className="model-feedback" role="status">
              <CircleCheck />
              连接成功 · {Math.round(elapsed)} ms，本次测试未修改设置。
            </p>
          ) : busy ? (
            <p className="model-feedback" role="status">
              {spinner}
              {busy === 'reset' ? '正在恢复默认…' : '正在验证连接…'}
            </p>
          ) : null}
          <footer className="model-actions">
            {canReset && (
              <button
                className="model-reset"
                type="button"
                aria-label="恢复默认"
                title="清除当前标签页的临时设置和密钥"
                disabled={!!busy}
                onClick={() => void run('reset')}
              >
                <RotateCcw size={14} />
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
                  测试连接
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={!ready}
                  onClick={() => void run('apply')}
                >
                  测试并启用
                </button>
              </>
            )}
          </footer>
        </>
      )}
    </Modal>
  );
}
