import { branchStatus, coverage, samePath, finished } from './metrics';
import type { ParallelBranch } from './types';
import type { SynthesisNode, SynthesisRoute } from '../types';

const stageNames = {
  structure: '结构识别',
  search: '路线推理',
  rank: '候选筛选',
  evidence: '依据检索',
  lab: '草稿编排',
  check: '流程核对',
  report: '汇总结果',
} as const;
const policy = {
  score: '优先比较路线综合评分',
  shortest: '优先比较反应步数',
  available: '优先比较原料可得性',
};
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max));

const metric = (n: number) => Math.round(n * 10) / 10;
export function cardValues(branch: ParallelBranch, branches: ParallelBranch[]) {
  const { run } = branch;
  const route = run.ranking?.chosen;
  const status =
    branch.disposition === 'merged'
      ? '并入 ' + branch.mergedInto
      : branch.disposition === 'retired'
        ? '已淘汰'
        : branchStatus(branch);
  const done = finished(branch);
  const current = run.plan.indexOf(run.stage);
  const total = run.plan.length;
  const completed = done ? total : Math.max(0, current);
  const running = !branch.disposition && !!branch.startedAt && run.status === 'running' && !branch.queued;
  const coverageNow = coverage(run);
  const names = route
    ? branches
        .filter(
          (other) =>
            other.id !== branch.id && other.run.ranking?.chosen && samePath(route, other.run.ranking.chosen),
        )
        .map((other) => other.id)
    : [];
  const eq = names.length ? '与 ' + names.join('、') + ' 同路线' : '';
  const label =
    run.stage === 'rank' && branch.strategy === 'evidence'
      ? '文献比选'
      : run.stage === 'rank' && branch.strategy === 'diverse'
        ? '结构比选'
        : stageNames[run.stage];
  const override = run.agentPick
    ? '自主选择第 ' + run.agentPick + ' 条 · '
    : run.preferred
      ? `手选第 ${run.preferred} 条 · `
      : run.exploration
        ? `并列时选第 ${run.exploration} 条 · `
        : '';
  const reason = !branch.startedAt
    ? branch.strategy === 'evidence'
      ? '优先核对有出处的反应'
      : branch.strategy === 'diverse'
        ? '优先探索不同结构'
        : policy[run.goal.preference]
    : done
      ? override + (route?.name ?? '已汇总')
      : run.error ||
        (run.status === 'blocked' ? '没有通过筛选的路线' : label + ' · ' + (completed + 1) + ' / ' + total);
  const availability = run.result?.model?.stock ? '库命中' : '可得性';
  const sourced = ({ run: b }: ParallelBranch) =>
    b.bundle &&
    b.result?.source === 'api' &&
    b.bundle.routeId === b.ranking?.chosen?.id &&
    b.bundle.resultId === b.result.id;
  const proof = sourced(branch) && coverageNow.total ? coverageNow.covered + '/' + coverageNow.total : '—';
  const active = branches.filter((b) => !b.disposition);
  const peers = active.filter(finished);
  const leader = (key: 'score' | 'availability' | 'steps') => {
    if (!route || !done || branch.disposition || peers.length !== active.length) return false;
    if (
      key === 'score' &&
      peers.some(
        (p) =>
          p.run.result?.model?.name !== run.result?.model?.name ||
          p.run.result?.model?.version !== run.result?.model?.version,
      )
    )
      return false;
    const values = peers.map((p) => metric(p.run.ranking!.chosen![key]));
    if (key === 'availability' && peers.some((p) => p.run.result?.model?.stock !== run.result?.model?.stock))
      return false;
    return (
      new Set(values).size > 1 &&
      metric(route[key]) === (key === 'steps' ? Math.min(...values) : Math.max(...values))
    );
  };
  const ratios =
    peers.length === active.length && peers.every((p) => sourced(p) && !coverage(p.run).offline)
      ? peers.map((p) => {
          const { covered, total } = coverage(p.run);
          return total ? covered / total : 0;
        })
      : [];
  const moreEvidence =
    !branch.disposition &&
    coverageNow.total > 0 &&
    new Set(ratios).size > 1 &&
    coverageNow.covered / coverageNow.total === Math.max(...ratios);
  const stats = route
    ? [
        { name: '步数', value: String(route.steps), best: leader('steps') },
        { name: '评分', value: String(metric(route.score)), raw: String(route.score), best: leader('score') },
        {
          name: availability,
          value: metric(route.availability) + '%',
          raw: route.availability + '%',
          best: leader('availability'),
        },
        { name: run.result?.source === 'demo' ? '未检索' : '有出处', value: proof, best: moreEvidence },
      ]
    : [];
  return { status, done, completed, total, running, reason, eq, stats, label };
}

// Route arrays are not guaranteed to be in reaction order. Read the
// precursors of the reaction producing the target, in the supplied order.
export function directPrecursors(route?: SynthesisRoute) {
  const target = route?.nodes.find((n) => n.kind === 'target');
  if (!route || !target) return [];
  const reaction = route.reactions.find((r) => r.output === target.id);
  return (
    reaction?.inputs
      .map((id) => route.nodes.find((n) => n.id === id && n.kind !== 'target'))
      .filter((n): n is SynthesisNode => !!n) ?? []
  );
}

type Point = { x: number; y: number };
export type Sample = Point & { size: number; index: number; compact?: boolean; trace?: string };
type Panel = Point & { w: number; h: number; path: string; side: number };
export type Wire = {
  id: string;
  points: [Point, Point, Point, Point];
  junction?: string;
  disposition?: ParallelBranch['disposition'];
};
export type Layout = {
  width: number;
  height: number;
  compact: boolean;
  dense: boolean;
  diameter: number;
  center: Point;
  deck: Point;
  cards: Panel[];
  samples: Sample[];
  wires: Wire[];
};
type Link = Pick<ParallelBranch, 'id' | 'parentId' | 'mergedInto' | 'disposition'> & { sample?: boolean };
const legacy: Link[] = ['A', 'B', 'C'].map((id) => ({ id }));
function pointOn(points: Wire['points'], t: number) {
  const s = 1 - t;
  const component = (k: keyof Point) =>
    s * s * s * points[0][k] +
    3 * s * s * t * points[1][k] +
    3 * s * t * t * points[2][k] +
    t * t * t * points[3][k];
  return { x: component('x'), y: component('y') };
}
// The WebGL strand, selectable SVG path and stage markers share a single
// projection. A child originates on its parent's actual strand. Merges run in
// reverse toward the surviving branch, without asserting a chemical reaction.
function connect(
  rows: Link[],
  cards: Panel[],
  deck: Point,
  diameter: number,
  compact: boolean,
  samples: Sample[],
  paired = compact && cards.length > 4,
): Wire[] {
  const links: Wire[] = [];
  rows.forEach(({ id, parentId, disposition }, i) => {
    const card = cards[i];
    const dir = card.side;
    const target =
      dir === 0
        ? { x: card.x + card.w / 2, y: card.y }
        : { x: dir < 0 ? card.x + card.w : card.x, y: card.y + card.h * 0.5 };
    const sample = samples.find((s) => s.index === i);
    if (
      sample?.compact &&
      !compact &&
      rows[i].sample !== false &&
      Math.abs(card.y + card.h / 2 - sample.y) < 22 &&
      Math.abs(target.x - sample.x) < sample.size * 0.9
    ) {
      const tx = sample.x + dir * sample.size * 0.53;
      // The branch reaches the molecular orbit. A short dashed leader joins
      // its opposite edge to the readout, keeping atoms clear of progress dots.
      sample.trace = 'M' + tx + ',' + sample.y + ' H' + target.x;
      target.x = sample.x - dir * sample.size * 0.53;
      target.y = sample.y;
    }
    const root = { x: deck.x + dir * diameter * 0.46, y: deck.y + diameter * ((i % 4) - 1.5) * 0.021 };
    const parent = links.find((w) => w.id === parentId);
    const link: Wire = { id, disposition, points: [root, root, target, target] };
    if (compact) {
      const offset = paired ? 10 + Math.floor(i / 2) * 4 : 12 + i * 5;
      if (!paired) target.x = card.x;
      const x = paired ? target.x - dir * offset : target.x - offset;
      root.x = paired ? deck.x : deck.x - diameter * 0.4;
      link.points = [root, { x, y: root.y + 10 }, { x, y: target.y - 8 }, target];
    } else if (!dir) {
      const bend = diameter * 0.59;
      link.points = [
        root,
        { x: root.x + bend, y: root.y + 20 },
        { x: target.x + bend, y: target.y - 18 },
        target,
      ];
    } else {
      const span = target.x - root.x;
      link.points = [
        root,
        { x: root.x + span * 0.48, y: root.y + (i % 2 ? 1 : -1) * 7 },
        { x: target.x - span * 0.44, y: target.y },
        target,
      ];
    }
    if (parent) attach(link, parent, i);
    links.push(link);
  });
  function attach(link: Wire, source: Wire, index: number) {
    const target = link.points[3];
    const anchor = pointOn(source.points, 0.46);
    const otherSide = (target.x - deck.x) * (anchor.x - deck.x) < 0;
    const dy = target.y - anchor.y;
    const dir = cards[index].side;
    const span = Math.max(23, Math.abs(target.x - anchor.x) * 0.42);
    if (compact) {
      // A central channel separates the two narrow-screen columns.
      const x = paired ? deck.x : 8;
      link.points = [anchor, { x, y: anchor.y + dy * 0.28 }, { x, y: target.y }, target];
    } else if (otherSide) {
      const y = deck.y + diameter * (0.24 + 0.04 * (index % 3));
      link.points = [anchor, { x: anchor.x, y }, { x: target.x - dir * span * 0.45, y }, target];
    } else {
      link.points = [
        anchor,
        { x: anchor.x - dir * 18, y: anchor.y + dy * 0.52 },
        { x: target.x - dir * span * 0.62, y: target.y },
        target,
      ];
    }
    link.junction = source.id;
  }
  rows.forEach(({ mergedInto, disposition }, i) => {
    const peer = links.find((w) => w.id === mergedInto);
    if (disposition === 'merged' && peer && peer !== links[i]) attach(links[i], peer, i);
  });
  links.forEach(({ points }, i) => {
    const [a, b, c, d] = points;
    cards[i].path =
      'M' + a.x + ',' + a.y + ' C' + b.x + ',' + b.y + ' ' + c.x + ',' + c.y + ' ' + d.x + ',' + d.y;
  });
  return links;
}

// The model may start with no branches, make a single focused plan, or
// extend a running project. Never allocate phantom branches or placeholders.
export function stationLayout(
  width: number,
  height: number,
  appearance = 0,
  rows: Link[] = legacy,
  selected = 0,
): Layout {
  const count = rows.length;
  const compact = width < 570;
  const dense = compact && count > 4;
  const cards: Panel[] = [],
    samples: Sample[] = [];
  const append = (x: number, y: number, w: number, h: number, side: number) =>
    cards.push({ x, y, w, h, side, path: '' });
  const show = appearance === 1;
  let x = width / 2;
  let y: number, diameter: number;
  if (!count) {
    y = height * 0.4;
    diameter = Math.min(height * 0.51, width * 0.62, 330);
  } else if (compact) {
    const margin = 8,
      gap = 7;
    const slots = dense ? Math.ceil(count / 2) : count;
    const h = clamp((height - 202 - (slots - 1) * gap) / slots, 54, dense ? 76 : 86);
    const cardTop = height - margin - h * slots - gap * (slots - 1);
    const preview = show && cardTop >= 157 && rows[selected]?.sample !== false;
    if (preview) x = width * 0.32;
    diameter = Math.min(width * (preview ? 0.5 : 0.62), (cardTop - 49) * 0.88, 210);
    y = (cardTop + 42) / 2;
    if (preview) {
      const size = Math.min(width * 0.27, (cardTop - 80) * 0.74, 126);
      samples.push({ index: selected, x: width * 0.768, y: y - 11, size, compact: width < 430 });
    }
    const w = dense ? (width - 2 * margin - 32) * 0.5 : width - 47;
    for (let i = 0; i < count; i++) {
      const side = dense && i % 2 ? 1 : -1;
      const left = dense ? (side < 0 ? margin : width - margin - w) : 39;
      append(left, cardTop + Math.floor(i / (dense ? 2 : 1)) * (h + gap), w, h, side);
    }
  } else {
    const margin = clamp(width * 0.021, 12, 32);
    const sparse = count <= 2,
      triangle = count === 3;
    const rowsPerSide = Math.ceil(count / 2);
    const inline = !sparse && !triangle && width >= 870 && height >= 440;
    const top = 55,
      bottom = height - 15;
    const h = Math.min(clamp(height * 0.219, 110, 138), Math.floor((bottom - top) / rowsPerSide) - 10);
    const w = clamp(width * (sparse ? 0.264 : triangle ? 0.247 : 0.236), 166, 248);
    const available = width - 2 * (margin + w);
    if (count === 1) x = width * 0.33;
    const central = triangle || (!inline && !sparse);
    const radiusLimit = inline
      ? Math.min(available * 0.51, available - 2 * (Math.min(h * 0.674, width * 0.084, 100) * 1.24 + 34))
      : available * 0.735;
    diameter = Math.min(
      central ? height * (0.44 - 0.084 * appearance) : height * 0.44,
      count === 1 ? width * 0.41 : radiusLimit,
      295,
    );
    const floor = central ? height * (0.53 - 0.102 * appearance) : height * 0.56;
    y = Math.max(48 + diameter * 0.5, floor - 0.39 * diameter);
    if (sparse || triangle) {
      for (let i = 0; i < Math.min(count, 2); i++) {
        const side = count === 1 || i % 2 ? 1 : -1;
        const left = side < 0 ? margin : width - margin - w;
        const start = clamp(height * (0.23 - 0.08 * appearance), top, 145);
        const cardH = clamp(height * 0.24, 114, 142);
        append(left, start, w, cardH, side);
        if (show && height >= 440) {
          const size = Math.min(height * 0.235, w * 0.67, 152);
          const mid = left + w * 0.5;
          const sy = height * 0.693;
          samples.push({
            index: i,
            x: mid,
            y: sy,
            size,
            trace: 'M' + mid + ',' + (start + cardH) + ' V' + (sy - size * 0.56),
          });
        }
      }
      if (triangle) {
        const cw = Math.min(width * 0.32, 274);
        const end = height - 13 - h;
        append(x - cw * 0.5, end, cw, h, 0);
        if (show && height >= 440) {
          const start = y + diameter * 0.51;
          const size = Math.min(end - start - 32, 138);
          samples.push({ index: 2, x, y: (start + end) * 0.5 - 13, size });
        }
      }
    } else {
      for (let i = 0; i < count; i++) {
        const side = i % 2 ? 1 : -1;
        const left = side < 0 ? margin : width - margin - w;
        const total = side < 0 ? rowsPerSide : Math.floor(count / 2);
        const stride = Math.min((bottom - top) / total, h + clamp(height * 0.097, 22, 66));
        const cy = (bottom + top) * 0.5 + (Math.floor(i / 2) - (total - 1) * 0.5) * stride;
        append(left, cy - h * 0.5, w, h, side);
        if (inline && show) {
          const size = Math.min(h * 0.674, width * 0.084, 100);
          const sx = side < 0 ? left + w + size * 0.64 : left - size * 0.64;
          samples.push({ index: i, x: sx, y: cy - 11, size, compact: true });
        }
      }
      if (show && !inline) {
        const size = Math.min(available * 0.64, height * 0.25, 154);
        samples.push({ index: selected, x, y: height * 0.713, size });
      }
    }
  }
  const deck = { x, y: y + diameter * 0.39 };
  const wires = connect(rows, cards, deck, diameter, compact, samples);
  return { width, height, compact, dense, diameter, center: { x, y }, deck, cards, samples, wires };
}

// A separate projection for live conversations leaves the standalone branch
// workspace unchanged. The lower arc contains only the members the model
// actually created and the footer reserves an independent user entry point.
export function conferenceLayout(
  width: number,
  height: number,
  rows: Link[],
  members: number,
  selected: number,
  multi = false,
  pool = false,
): import('./spatial-council').ConferenceLayout {
  const compact = width < 570;
  const count = rows.length;
  const footer = compact ? 42 : 50;
  const margin = compact ? 7 : clamp(width * 0.017, 11, 28);
  const w = compact ? (width - 2 * margin - 18) / 2 : clamp(width * 0.219, 162, 240);
  const content = width - 2 * (margin + w);
  const cards: Panel[] = [];
  const samples: Sample[] = [];
  const levels = Math.ceil(count / 2);
  const tight = height < 500;
  const top = compact ? (pool ? 77 : 42) : 52;
  const gap = compact ? (pool && height < 465 ? 4 : 6) : 12;
  const slotHeight = compact
    ? clamp((height - (pool ? 284 : 265)) / Math.max(1, levels) - gap, 44, 68)
    : clamp((height - footer - top - gap * levels) / Math.max(1, levels), 68, 124);
  const inline = !compact && width >= 870;
  const bubbleCap = levels > 2 ? clamp((content - 330) / 2.65, 50, 95) : 98;
  const seatWidth = compact
    ? width - 8
    : Math.min(members * 171, levels > 2 ? content - (inline ? bubbleCap * 2.55 + 16 : 8) : width * 0.8);
  const step = seatWidth / members;
  const orb = compact
    ? pool
      ? clamp((height - 372) * 0.37, 21, 50)
      : clamp((height - 372) * 0.4, 32, 53)
    : Math.min(clamp(height * 0.126, 48, 88), step * 0.76);
  const bend = members > 2 ? (compact ? 5 : Math.min(height * 0.045, 26)) : 0;
  const topOfCards = height - footer - levels * (slotHeight + gap);
  // Model identifiers have their own row. It must not borrow the space
  // used by the first branch card (phones) or the dialogue controls.
  const seatEnd = (compact ? topOfCards : height - footer) - (compact ? 29 : 36) - (multi ? 17 : 0);
  const seats = Array.from({ length: members }, (_, i) => {
    const f = ((i - (members - 1) / 2) * 2) / Math.max(1, members - 1);
    const size = orb * (1 - 0.08 * Math.abs(f));
    return {
      x: width / 2 + (i - (members - 1) / 2) * step,
      y: seatEnd - orb * 0.58 - bend * f * f,
      size,
      width: step - 4,
    };
  });
  const seatStart = seatEnd - orb * 1.22 - bend;
  // Anchor the user strand at the Join button, which drops its icon at 420px.
  const table = {
    seats,
    footer,
    join: { x: width - (width <= 420 ? 34 : compact ? 43 : 58), y: height - footer / 2 },
  };
  const space = seatStart - top;
  const preview = rows[selected]?.sample === true;
  let x = width / 2,
    y = top + space * 0.491;
  let diameter = Math.min(space * 0.81, 310, Math.max(110, content * 0.75));
  if (compact) {
    diameter = Math.min(space * 0.87, width * (preview ? 0.5 : 0.62), 222);
    if (preview) {
      x = width * 0.317;
      const size = Math.min(space * 0.69, width * 0.27, 120);
      samples.push({ index: selected, x: width * 0.77, y: y - 9, size, compact: true });
    }
  } else {
    const sampleSize = Math.min(slotHeight * 0.69, width * 0.087, 102);
    if (inline) {
      diameter = Math.min(diameter, content - 2 * (sampleSize * 1.2 + 20));
    } else if (preview) {
      // In the narrow middle column show only the selected precursor at the
      // upper edge of the model. Never squeeze extra previews over a card.
      const size = clamp(space * 0.27, 48, 83);
      const sx = x + content * 0.5 - size * 0.58 - 4;
      const sy = top + size * 0.51;
      samples.push({ index: selected, x: sx, y: sy, size, compact: true });
      diameter = Math.min(diameter, content - size * 0.85 - 12);
      x -= size * 0.18;
      const cap = (seatStart - top - size - 42) / 1.09;
      diameter = Math.min(diameter, Math.max(80, cap));
      y = seatStart - diameter * 0.55 - 7;
    }
  }
  for (let i = 0; i < count; i++) {
    const side = i % 2 ? 1 : -1;
    const left = side < 0 ? margin : width - margin - w;
    const idx = Math.floor(i / 2);
    const end = levels > 2 ? height - footer : seatStart;
    const heightCell = (end - top) / (side === 1 ? Math.floor(count / 2) : levels);
    const h = compact ? slotHeight : Math.min(slotHeight, heightCell - gap, tight ? 104 : 134);
    const cy = compact ? topOfCards + idx * (slotHeight + gap) + h * 0.5 : top + (idx + 0.5) * heightCell;
    cards.push({ x: left, y: cy - h * 0.5, w, h, side, path: '' });
    if (inline && rows[i].sample) {
      const size = Math.min(h * 0.65, width * 0.087, bubbleCap);
      const sx = side < 0 ? left + w + size * 0.637 : left - size * 0.637;
      samples.push({ index: i, x: sx, y: cy - 9, size, compact: true });
    }
  }
  const deck = { x, y: y + diameter * 0.39 };
  return {
    width,
    height,
    compact,
    dense: compact,
    center: { x, y },
    diameter,
    deck,
    cards,
    samples,
    wires: connect(rows, cards, deck, diameter, compact, samples, compact),
    table,
  };
}
