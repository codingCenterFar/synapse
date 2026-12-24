import { Modal } from '../../components/ui/Modal';
import { policy } from '../loop-research';
import type { StationActionRequest } from './StationJobPanel';

const commandTitle = {
  archive: '结束值守并归档',
  direct: '裁决下一轮方向',
  review: '重新组队复盘',
  plan: '打开评审草稿',
};

export interface StationConfirmModalProps {
  request?: StationActionRequest;
  disabled: boolean;
  onClose: () => void;
  onConfirm: (request: StationActionRequest) => void;
}

export function StationConfirmModal({ request, disabled, onClose, onConfirm }: StationConfirmModalProps) {
  return (
    <Modal
      open={!!request}
      title={request ? commandTitle[request.action] : ''}
      onClose={onClose}
      className="ps-dialog sv-confirm"
    >
      {request && (
        <>
          <h3>
            #{request.j.experimentId} · {request.j.name}
          </h3>
          <p>
            {request.action === 'archive'
              ? '停止后台跟踪，保留记录用于回放。归档后若需继续，请重新绑定。'
              : request.action === 'plan'
                ? '将重新核对实测，并把独立草稿保存到本机实验编排。草稿尚未实验验证，不会提交至 ACCS。'
                : (request.j.autonomy && request.j.autonomy.state !== 'revoked'
                    ? '本次介入仍按授权核对限额、方向、证据与评审人数。' +
                      (request.direction ? '你的裁决将解决本轮意见分歧。' : '') +
                      '通过检查将自动提交草稿。'
                    : '') +
                  (request.direction ? policy[request.direction] : '由常驻模型重新独立评审。') +
                  '将终止当前推演并替换本轮服务器草稿。'}
          </p>
          <div className="sv-row">
            <button className="ps-button" onClick={onClose}>
              取消
            </button>
            <button
              className="ps-button ps-primary"
              disabled={disabled}
              onClick={() => onConfirm(request)}
            >
              {request.action === 'plan' ? '确认打开' : '确认' + commandTitle[request.action]}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
