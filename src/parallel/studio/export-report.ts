import { progress } from '../../assistant/mission/engine';
import { report } from '../../assistant/mission/insights';
import { ballotText } from '../Arbitration';
import { discussionText } from '../CouncilDesk';
import { phaseName, providerName } from '../guidance';
import { compareText, finished } from '../metrics';
import { poolReport } from '../PoolTeam';
import type { ParallelProject } from '../types';

export function formatParallelReport(p: ParallelProject): string {
  return [
    '# ' + p.goal.target.name + ' · 多分支研究',
    ...(p.director
      ? [
          '## 模型决策 · ' + providerName(p),
          p.director.recommendation
            ? '建议优先评审 ' +
              p.director.recommendation.id +
              '。' +
              p.director.recommendation.reason +
              ' ' +
              p.director.recommendation.caveat
            : phaseName[p.director.phase],
          ...p.director.history.map(
            (h) =>
              h.at +
              ' · ' +
              (h.actor === 'model' ? '模型' : h.actor === 'user' ? '人工' : '系统') +
              ' · ' +
              h.title +
              ' · ' +
              h.reason.replace(/[\\`*_{}\[\]()<>!|#]/g, '\\$&'),
          ),
        ]
      : []),
    ...(p.council ? discussionText(p.council) : []),
    ...(p.council?.pool ? ['## 模型池组队与独立复核', poolReport(p.council)] : []),
    ...(p.council?.ballot
      ? ['## 成员表决', ballotText(p.council).replace(/[\\`*_{}\[\]()<>!|]/g, '\\$&')]
      : []),
    compareText(p).replace(/[\\`*_{}\[\]()<>!|]/g, '\\$&'),
    ...p.branches
      .filter(finished)
      .map(
        ({ id, name, run }) =>
          '## 分支 ' +
          id +
          ' · ' +
          name +
          ' · R' +
          run.revision +
          '\n\n' +
          report({ ...run, progress: progress(run) }),
      ),
  ].join('\n\n');
}

export function downloadParallelReport(p: ParallelProject) {
  const content = formatParallelReport(p);
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = p.goal.target.name + '-多分支研究.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
