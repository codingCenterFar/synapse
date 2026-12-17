import { intranetRouteEnabled } from '../services/network';
import type { AssistantStatus, ModelProvider } from './client';
import type { InferenceResult } from '../types';

// An intranet installation can use either a bundled engine or a separately
// configured service. The two providers are independent of the chat model.
export type ResearchSource = 'intranet' | 'local' | 'demo';
export const bundledLocation = () =>
  typeof location !== 'undefined' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    ? '内置'
    : '本机';

export function researchSource(goal: {
  target: { id: string };
  real?: boolean;
  routeSource?: ResearchSource;
}): ResearchSource {
  if (goal.routeSource) return goal.routeSource;
  if (intranetRouteEnabled()) return 'intranet';
  return goal.real || goal.target.id === 'custom' ? 'local' : 'demo';
}

export function routeLabel(source: ResearchSource) {
  if (source === 'intranet') return '内网模型';
  if (source === 'demo') return '内置演示';
  return bundledLocation() + '模型';
}

// Historical records retain their transport. An unlabelled legacy result
// must not inherit the provider currently selected in the editor.
export function predictionSource(
  channel?: InferenceResult['routeProvider'],
  model?: InferenceResult['model'],
) {
  const label =
    channel === 'intranet' ? '内网路线服务' : channel === 'local' ? routeLabel('local') : '模型接口';
  return model ? label + ' · ' + model.name + ' ' + model.version : label;
}

export function sourcePreference(q: string): ResearchSource | undefined {
  if (/(?:内网|企业)(?:路线|逆合成|推理|服务|模型)/.test(q)) return 'intranet';
  if (/(?:本机|本地|内置)(?:模型|逆合成|推理)|AiZynthFinder/i.test(q)) return 'local';
  if (/仅演示|使用演示|内置演示|改用演示/.test(q)) return 'demo';
}

export function modelLabel(status?: AssistantStatus) {
  if (!status || status.provider === 'unavailable') return '';
  if (status.provider === 'deepseek-cloud') return status.model + ' · 官方公网';
  return status.model + ' · ' + (status.provider === 'local' ? bundledLocation() : '内网');
}

// Historical answers use their own response header, never today's model.
export function replyLabel(provider?: ModelProvider, routed = false) {
  const labels: Record<ModelProvider, string> = {
    'deepseek-cloud': 'DeepSeek · 官方公网',
    compatible: '兼容模型 · 内网',
    deepseek: 'DeepSeek · 内网',
    local: 'Qwen3 · ' + bundledLocation(),
  };
  const name = provider ? labels[provider] : '';
  return routed ? (name ? name + ' · 调用工具' : '模型调用工具') : name ? name + '生成' : '模型生成';
}
