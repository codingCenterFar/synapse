import type { Design, Discovery, Expansion, Finding, Focus, Handoff, Marks, Source } from './types';
export type Review = {
  id: string;
  smiles: string;
  routes: number;
  solved: number;
  model: string;
  at: number;
};
export interface Frame extends Discovery {
  id: string;
  at: number;
  reason: string;
  marks: Marks;
  expansions: Expansion[];
  count: number;
  fresh: string[];
  reviews: Review[];
}
export interface Book {
  revision: number;
  sources: Source[];
  frames: Frame[];
  paused: boolean;
  links: { program: string; finding: string }[];
}
export const empty = (): Book => ({ revision: 0, sources: [], frames: [], paused: false, links: [] });
export function arrange(data: Discovery, marks: Marks) {
  const priority = (a: { id: string }, b: { id: string }) =>
    Number(marks[b.id] === 'pin') - Number(marks[a.id] === 'pin');
  return data.findings
    .filter((x) => marks[x.id] !== 'exclude')
    .sort(priority)
    .map((x) => ({ ...x, designs: x.designs.filter((d) => marks[d.id] !== 'exclude').sort(priority) }));
}
export function locate(items: Finding[], selected?: Focus) {
  const finding = items.find((x) => x.id === selected?.id || x.designs.some((y) => y.id === selected?.id));
  return { finding, design: finding?.designs.find((y) => y.id === selected?.id) };
}
export function snapshot(
  book: Book,
  reason: string,
  marks: Marks,
  data: Discovery,
  expansions: Expansion[],
  reviews?: Review[],
): Book {
  const previous = book.frames.at(-1);
  const ids = (items: Finding[]) => items.flatMap((f) => [f.id, ...f.designs.map((x) => x.id)]);
  const past = new Set(ids(previous ? arrange(previous, previous.marks) : []));
  const visible = arrange(data, marks);
  const fresh = [
    ...book.sources.slice(previous?.count ?? 0).map((s) => s.id),
    ...ids(visible).filter((id) => !past.has(id)),
  ];
  const frame: Frame = {
    findings: data.findings,
    warnings: data.warnings,
    expansions,
    marks,
    id: crypto.randomUUID(),
    reason,
    at: Date.now(),
    count: book.sources.length,
    fresh,
    reviews: reviews ?? previous?.reviews ?? [],
  };
  return { ...book, frames: [...book.frames.slice(-59), frame] };
}
export function packageSelection(
  sources: Source[],
  marks: Marks,
  expansions: Expansion[],
  finding: Finding,
  design?: Design,
): Handoff {
  const use = design ? [design] : finding.designs.slice(0, 6);
  const flags: Marks = {};
  for (const row of sources) if (marks[row.id]) flags[row.id] = marks[row.id];
  return {
    seed: {
      sources,
      expansions: expansions.filter((e) => marks[e.parent] !== 'exclude'),
      marks: flags,
      findingId: finding.id,
      designIds: use.map((d) => d.id),
    },
    title: finding.title,
    suggestion: finding.suggestion,
    names: use.map((d) => d.name),
  };
}
function open(): Promise<IDBDatabase> {
  return new Promise((ok, bad) => {
    const req = indexedDB.open('synapse-frontier', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('library');
    req.onsuccess = () => ok(req.result);
    req.onerror = () => bad(req.error);
  });
}
// One read/compare/write transaction prevents two tabs from silently
// overwriting each other's imports, reviews, or intervention history.
async function transact<T>(run: (store: IDBObjectStore, book: Book) => T): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((ok, bad) => {
      const tx = db.transaction('library', 'readwrite');
      const store = tx.objectStore('library');
      const req = store.get('main');
      let answer: T;
      req.onsuccess = () => {
        try {
          answer = run(store, req.result ?? empty());
        } catch (e) {
          tx.abort();
          bad(e);
        }
      };
      tx.oncomplete = () => ok(answer);
      tx.onabort = () => bad(Error('保存未完成，请检查本机存储空间或浏览器权限。'));
    });
  } finally {
    db.close();
  }
}
export const loadBook = () => transact((_, book) => book);
export const saveBook = (book: Book) =>
  transact((store, current) => {
    if (current.revision !== book.revision) throw Error('另一窗口或值守台更新了资料。请重新读取后再操作。');
    const next = { ...book, revision: book.revision + 1 };
    store.put(next, 'main');
    return next;
  });
export const connectBook = (program: string, finding: string) =>
  transact((store, book) => {
    if (!book.links.some((l) => l.program === program))
      store.put(
        { ...book, revision: book.revision + 1, links: [...book.links, { program, finding }] },
        'main',
      );
  });
