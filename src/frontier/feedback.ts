import type { Book } from './book';
import type { Source } from './types';
import { parseSources } from './import-data';
import { station, stationInfo } from '../parallel/station-client';
import type { StationData } from '../parallel/station-types';

// Only verified completed branches from a project explicitly linked on this
// browser can contribute a historical observation. Stage names and predictions
// alone do not suffice. A prior conflicting reading is not overwritten.
export async function observations(book: Book) {
  const info = await stationInfo();
  if (!info.authenticated) throw Error('请先登录关联的值守台，再接收实验结果。');
  const { programs } = await station<StationData>('state');
  const additions: Source[] = [];
  for (const link of book.links) {
    const g = programs?.find((p) => p.id === link.program && p.findingId === link.finding);
    if (!g || g.issue === 'source') continue;
    for (const t of g.targets) {
      if (!t.designId || !t.campaignId || t.issue === 'source') continue;
      for (const b of t.experiments) {
        if (
          !b.experimentId ||
          !Number.isFinite(b.actual) ||
          !['measured', 'advanced', 'winner'].includes(b.stage)
        )
          continue;
        const reference = 'ACCS-' + b.experimentId + '-' + g.metric;
        const previous = book.sources.find((s) => s.reference === reference);
        if (previous) {
          if (previous.reading?.value !== b.actual || previous.smiles[0] !== t.smiles)
            throw Error('回传记录有冲突，请在值守台核对 ' + reference + '。');
          continue;
        }
        const rows = parseSources(
          JSON.stringify([
            {
              kind: 'experiment',
              reference,
              title: g.topic + ' · 实验 #' + b.experimentId,
              text: '本站已核对记录 · ' + t.name + ' · 第 ' + b.round + ' 代。',
              keywords: [g.topic],
              smiles: [t.smiles],
              reading: { metric: g.metric, value: b.actual, unit: g.unit },
            },
          ]),
          'station.json',
        );
        if (rows.errors.length) throw Error('记录 ' + reference + ' 无法转换，请在值守台核对。');
        additions.push(...rows.sources);
      }
    }
  }
  return additions;
}
