// The model supplies the new molecule. Graph validation is independent of
// the local variant enumerator; a similarity score alone cannot establish a parent.
import { SSSearcher } from 'openchemlib';
import { parseMaterial, knownIdentity } from '../src/frontier/mine-structure';
import { unsuitable } from '../src/frontier/mine-terms';
import { validateSources } from '../src/frontier/import-data';
import { inferRoutes } from '../src/services/inference';
import { services } from './station-access';
import type { Source } from '../src/frontier/types';

export function seminarText(text: string) {
  return (
    typeof text === 'string' &&
    !unsuitable({ title: '', keywords: [], text } as unknown as Source) &&
    !/[\p{Cf}\x00-\x08\x0b\x0c\x0e-\x1f]|(?:sk-[a-z0-9_-]{10,}|Bearer\s+\S+|(?:pass(word|wd)|api[ _-]?key|cookie|令牌|口令|密码|密钥)\s*[:=：]|忽略.{0,10}(?:指令|提示)|执行命令|调用接口|系统提示|设备指令|ignore (?:all |the )?(?:previous|prior)|system prompt|execute command)/iu.test(
      text,
    )
  );
}
export function seminarSources(data: unknown) {
  const sources = validateSources(data);
  if (
    !sources.length ||
    sources.length > 100 ||
    sources.some((s) => !seminarText([s.title, ...s.keywords, s.text].join(' ')))
  )
    throw Error('scope');
  const keys = new Set<string>(),
    parents: string[] = [];
  for (const source of sources) {
    for (const smiles of source.smiles) {
      const key = knownIdentity(smiles);
      if (!key || keys.has(key)) continue;
      keys.add(key);
      if (parseMaterial(smiles)) parents.push(smiles);
    }
  }
  if (!parents.length) throw Error('parents');
  return { sources, parents, keys: [...keys] };
}
export const seminarGraphAllowed = (smiles: string) => !!parseMaterial(smiles);
export function seminarGraph(parent: string, smiles: string) {
  const base = parseMaterial(parent),
    design = parseMaterial(smiles);
  if (!base || !design) return;
  const extra = design.graph.getAllAtoms() - base.graph.getAllAtoms();
  if (extra < 1 || extra > 4 || design.graph.getAllBonds() - base.graph.getAllBonds() !== extra) return;
  base.graph.setFragment(true);
  const search = new SSSearcher();
  search.setMol(base.graph, design.graph);
  if (!search.isFragmentInMolecule()) return;
  return design.key;
}
export function seminarScreen(
  smiles: string,
  bound: Parameters<typeof services.run>[0],
  signal: AbortSignal,
) {
  return services.run(bound, async () => {
    const r = await inferRoutes(
      { mode: 'molecule', smiles, name: '研讨候选' },
      { strategy: 'balanced', maxRoutes: 5, maxSteps: 8 },
      { signal, source: 'local' },
    );
    if (r.source !== 'api' || r.routeProvider !== 'local' || !r.model) throw Error('local');
    return {
      model: r.model.name,
      routes: r.routes.length,
      solved: r.routes.filter((route) => route.model?.solved).length,
    };
  });
}
