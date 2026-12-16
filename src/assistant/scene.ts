import { atomName, separation } from '../spatial/model';
import type { Scope } from './bridge';
import type { Answer } from './logic';

const names: Record<string, string> = {
  氢: 'H',
  硼: 'B',
  碳: 'C',
  氮: 'N',
  氧: 'O',
  氟: 'F',
  硅: 'Si',
  磷: 'P',
  硫: 'S',
  氯: 'Cl',
  溴: 'Br',
  碘: 'I',
  钠: 'Na',
  钾: 'K',
  铁: 'Fe',
  铜: 'Cu',
  锌: 'Zn',
};
const conformation = {
  name: 'IUPAC Gold Book · Conformation',
  url: 'https://goldbook.iupac.org/terms/view/C01258',
};
const definition =
  '构象指分子内部的空间排布。比如绕单键转动时，原子的连接关系仍然相同，各部分的相对朝向却可以改变。';

export function concept(q: string): Answer | null {
  if (
    !/构象/.test(q) ||
    /能量|多少|计算方法|构型|求解/.test(q) ||
    !/什么是|是指|什么叫|是什么意思|定义|解释.*构象|构象是什么|解读.*三维构象/.test(q)
  )
    return null;
  return {
    title: '构象与观察角度',
    text: definition + '拖动整个三维模型只改变观察角度，各原子间的距离不变。本工作台展示一个计算构象。',
    reference: conformation,
  };
}

export function sceneAnswer(scope: Scope, q: string): Answer | null {
  if (
    !/高亮|突出显示|标出|标记.*原子|测量|测距|原子.*距离|两点距离|所选原子|球棍|填充示意|填充模型|元素组成|几个原子|多少.*原子|哪些元素/.test(
      q,
    )
  )
    return null;
  const scene = scope.scene;
  if (!scene)
    return {
      title: '等待三维构象',
      text: '请打开分子设计中的 3D 预览，等待当前结构完成计算。若只能预览二维结构，可先核对分子式。',
    };
  const { model, highlight } = scene;
  const { atoms } = model;
  const counts = new Map<string, number>();
  for (const atom of atoms) counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1);
  const meta = model.ambiguous ? '未完整指定立体构型，当前只展示一种可能。' : '当前构象由 OpenChemLib 在本地计算。';
  const follow = counts.has('O') ? ['高亮氧原子', '测量 1 号和 2 号原子的距离'] : ['查看元素组成'];
  if (/高亮|突出显示|标出|标记.*原子/.test(q)) {
    if (/清除|取消|关闭|去掉/.test(q))
      return {
        title: '恢复全部元素',
        text: '将清除当前元素高亮和原子选择。',
        actions: [{ kind: 'scene', label: '清除高亮', change: { type: 'highlight', element: null } }],
      };
    const matches = Object.keys(names)
      .filter((name) => q.includes(name))
      .map((name) => names[name]);
    const symbol = q.replace(/3D/gi, '').match(/[A-Z][a-z]?(?![a-z])/g);
    const requested = [...new Set([...matches, ...(symbol ?? [])])];
    const element = requested[0];
    if (requested.length !== 1 || !counts.has(element))
      return {
        title: '请选择当前模型中的一种元素',
        text: '可以使用元素符号，每次高亮一种元素。',
        rows: Array.from(counts, ([e, n]) => [e, n + ' 个原子']),
        follow,
      };
    const numbers = atoms.flatMap((a, i) => (a.element === element ? [i + 1] : []));
    return {
      title: element + ' · ' + numbers.length + ' 个原子',
      text: meta + '编号与三维观察器的原子选择框一致。',
      rows: [['原子编号', numbers.slice(0, 22).join('、') + (numbers.length > 22 ? '…' : '')]],
      actions: [{ kind: 'scene', change: { type: 'highlight', element }, label: '高亮全部 ' + element + ' 原子' }],
      follow:
        numbers.length >= 2
          ? ['测量 ' + numbers[0] + ' 和 ' + numbers[1] + ' 号原子的距离', '查看元素组成']
          : ['查看元素组成'],
    };
  }
  if (/球棍|填充示意|填充模型/.test(q)) {
    const fill = !/球棍/.test(q);
    return {
      title: '三维显示模式',
      text: '球棍模式突出原子连接，填充模式示意空间占据范围。两种模式使用相同的原子坐标。',
      actions: [
        { kind: 'scene', label: fill ? '切换到填充示意' : '切换到球棍模型', change: { type: 'style', fill } },
      ],
    };
  }
  if (/测量|测距|距离|所选原子/.test(q)) {
    const nums = [...q.replace(/3D/gi, '').matchAll(/\d+/g)].map((m) => Number(m[0]) - 1);
    if (nums.length) {
      const [a, b] = nums;
      if (nums.length !== 2 || a === b || !atoms[a] || !atoms[b])
        return { title: '请指定两个不同的原子', text: '当前三维模型的编号范围是 1 到 ' + atoms.length + '。' };
      const distance = separation(atoms[a].xyz, atoms[b].xyz).toFixed(2) + ' Å';
      return {
        title: '原子间距 · ' + distance,
        text: meta + '这是两个原子中心在当前构象中的直线距离，不能据此判断是否成键。',
        rows: [
          ['起点', atomName(atoms[a], a)],
          ['终点', atomName(atoms[b], b)],
        ],
        actions: [{ kind: 'scene', label: '标出这段距离', change: { type: 'measure', indices: [a, b] } }],
        follow: ['什么是构象？', '查看元素组成'],
      };
    }
    return {
      title: scope.measurement || '在三维模型中测距',
      text:
        (scope.measurement?.includes('Å')
          ? '这是当前计算构象中两个原子中心的直线距离。旋转视角不会改变读数。'
          : '依次点选两个原子，也可以直接输入两个编号让我测量。') + meta,
      follow,
    };
  }
  return {
    title: '三维模型 · ' + atoms.length + ' 个原子',
    text: meta + '按模型内的全部原子计数，包括计算补全的氢。',
    rows: Array.from(counts, ([e, n]) => [e, n + ' 个' + (highlight === e ? ' · 正在高亮' : '')]),
    follow,
  };
}
