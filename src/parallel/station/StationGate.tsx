import { ArrowRight, GitBranch, LockKeyhole, Server } from 'lucide-react';
import type { StationInfo } from '../station-types';

export interface StationGateProps {
  info?: StationInfo;
  disabled: boolean;
  login: (token: string, keep: boolean) => void;
  onBranches: () => void;
}

export function StationGate({ info, disabled, login, onBranches }: StationGateProps) {
  return (
    <div className="sv-gate">
      <div className="sv-symbol">
        <Server size={28} />
      </div>
      <small> SYNAPSE　/　24 H </small>
      <h2>{!info ? '连接值守服务' : info.enabled ? '进入团队值守台' : '值守服务尚未启用'}</h2>
      <p>
        让服务器持续核对 ACCS 进度和实测。发生偏差时，常驻模型复盘并准备下一轮草稿。意见不一致时由你裁决。
      </p>
      {info?.enabled ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            login(String(data.get('token')), !!data.get('keep'));
            e.currentTarget.reset();
          }}
        >
          <label>
            值守口令
            <input
              aria-label="值守口令"
              name="token"
              type="password"
              required
              maxLength={256}
              autoComplete="current-password"
              placeholder="输入值守口令或专属审核口令"
            />
          </label>
          <label>
            <input aria-label="在此设备保持登录" name="keep" type="checkbox" />
            在此设备保持登录<small>7 天</small>
          </label>
          <button className="ps-button ps-primary" disabled={disabled}>
            进入值守台 <ArrowRight size={14} />
          </button>
          <p>
            <LockKeyhole size={12} /> 仅在可信设备勾选。此服务器的授权成员可查看和管理同一组实验。
          </p>
        </form>
      ) : (
        info && (
          <>
            <div className="sv-step">
              <b>01</b>
              <p>在内网服务器配置专用数据目录、值守口令与 ACCS 只读接口。</p>
            </div>
            <div className="sv-step">
              <b>02</b>
              <p>按安装包内的 server/STATION.md 启动常驻服务，从该服务器地址登录。</p>
            </div>
            <div className="sv-step">
              <b>03</b>
              <p>用「一句话研究」从目标和预算发起新项目，也可跟踪已有企业实验。</p>
            </div>
            <button className="ps-button" onClick={onBranches}>
              <GitBranch size={15} />
              准备研究分支
            </button>
          </>
        )
      )}
    </div>
  );
}
