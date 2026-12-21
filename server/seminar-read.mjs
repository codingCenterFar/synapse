import { usableSeminarText } from './seminar-model.mjs';

// Each item is a slice of a real source. No model-generated paraphrase can
// take a passage's place. Offsets use the imported UTF-16 text, not PDF pages.
export function segments(documents) {
  const passages = [];
  for (const [i, s] of documents.entries()) {
    if (s.kind === 'experiment') continue;
    const text = s.text;
    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + 900);
      if (end < text.length) {
        const cuts = [...text.slice(start + 480, end).matchAll(/[。！？\n]|\.\s/g)];
        if (cuts.length) end = start + 480 + cuts.at(-1).index + 1;
        if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      }
      const section = text.slice(start, end);
      const add = (raw, at) => {
        const body = raw.trim();
        if (body.length < 8 || !usableSeminarText(body) || !/\p{L}/u.test(body)) return;
        const offset = at + raw.indexOf(body);
        passages.push({
          id: (s.kind === 'patent' ? 'T' : 'P') + (i + 1) + '-' + offset,
          sourceId: s.id,
          text: body,
          offset,
        });
      };
      if (usableSeminarText(section)) add(section, start);
      else
        for (const sentence of section.matchAll(/[^\n。！？]+[。！？]?/gu))
          add(sentence[0], start + sentence.index);
      start = end;
    }
  }
  return passages;
}

function tokens(s) {
  const words = s.toLowerCase().match(/[\p{Script=Han}]+|[a-z]{3,}/gu) ?? [];
  return [
    ...new Set(
      words.flatMap((w) =>
        /^\p{Script=Han}/u.test(w) ? Array.from({ length: w.length - 1 }, (_, i) => w.slice(i, i + 2)) : [w],
      ),
    ),
  ].slice(0, 64);
}
export function retrieve(docs, head) {
  const terms = tokens(
    [head.instruction, head.goal, ...head.previous.slice(-1).map((p) => p.hypothesis)]
      .filter(Boolean)
      .join(' '),
  );
  const prior = new Set(head.recent);
  const groups = new Map();
  const n = head.number;
  for (const item of docs.fragments) {
    const text = item.text.toLowerCase();
    const score = terms.reduce((v, t) => v + Number(text.includes(t)), 0) - (prior.has(item.id) ? 100 : 0);
    const list = groups.get(item.sourceId) ?? [];
    list.push({ item, score });
    groups.set(item.sourceId, list);
  }
  // Alternate documents before consuming the remaining context window.
  const lists = [...groups.values()].map((g) => g.sort((a, b) => b.score - a.score));
  const position = lists.length ? (n * 8) % lists.length : 0;
  const order = lists
    .slice(position)
    .concat(lists.slice(0, position))
    .sort((a, b) => b[0].score - a[0].score);
  const selected = [];
  for (let i = 0; selected.length < 8; i++) {
    const layer = order.filter((g) => g[i]).map((g) => g[i].item);
    if (!layer.length) break;
    selected.push(...layer.slice(0, 8 - selected.length));
  }
  return selected;
}
