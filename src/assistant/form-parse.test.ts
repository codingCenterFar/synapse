import { describe, expect, it } from 'vitest';
import { looksLikeAssignment, parseAssignments } from './form-parse';
import type { FormInput } from './form-types';

const basic: FormInput[] = [
  { id: 'name', label: '实验名称', value: '旧实验' },
  { id: 'owner', label: '负责人', value: '李工', aliases: ['实验负责人'] },
  { id: 'project', label: '所属项目', value: '研发部' },
  { id: 'purpose', label: '实验目的', value: '' },
  { id: 'notes', label: '补充备注', value: '' },
];
const parameters: FormInput[] = [
  { id: 'outcome.time', label: '产物参数 / 旋蒸时间', value: '30', aliases: ['旋蒸时间'], unit: 'min' },
  { id: 'outcome.temp', label: '产物参数 / 油浴温度', value: '10', aliases: ['油浴温度'], unit: '℃' },
  { id: 'flag', label: '是否阶梯升温', value: '是', options: ['是', '否'] },
  { id: 'sampling', label: '取样时间', value: '', hint: '整数列表，用逗号分隔' },
  { id: 'rate', label: '进样流速', value: '', aliases: ['进样速度'], unit: 'ml/min' },
];
const materials: FormInput[] = [
  { id: 'stock:available:1', label: '乙醇可用量', value: '', aliases: ['M-01可用量', '乙醇库存'] },
  { id: 'stock:note:1', label: '乙醇核对备注', value: '', aliases: ['乙醇库存备注'] },
  { id: 'stock:available:2', label: '可用量', value: '', path: '纯水' },
];

describe('offline form assignments', () => {
  it('recognizes multiple explicit fields and shorthand without mutating the form', () => {
    const text = '实验名称改成小试复核，负责人王工，项目为研发一组，备注：先核对数据';
    const before = structuredClone(basic);
    expect(parseAssignments('备注：低温保存，实验名称改为长期保存', basic)).toEqual({
      notes: '低温保存',
      name: '长期保存',
    });
    expect(looksLikeAssignment(text, basic)).toBe(true);
    expect(parseAssignments(text, basic)).toEqual({
      name: '小试复核',
      owner: '王工',
      project: '研发一组',
      notes: '先核对数据',
    });
    expect(basic).toEqual(before);
  });

  it('keeps the original value, not trailing navigation or save commands', () => {
    expect(parseAssignments('把负责人改成林悦，所属项目改为 P-03，保存并下一步', basic)).toEqual({
      owner: '林悦',
      project: 'P-03',
    });
    for (const end of [
      '，保存',
      ' 并保存草稿',
      '并提交',
      '，提交表单，然后进入下一步。',
      '再下一步',
      '，保存后进入下一步',
    ]) {
      expect(parseAssignments('请帮我将实验负责人设置为 林悦' + end, basic)).toEqual({ owner: '林悦' });
    }
  });

  it('handles newlines, full-width punctuation, conjunctions and literal quoted notes', () => {
    expect(parseAssignments('实验名称 = Alpha 03\n实验负责人：王工；项目=R&D-02、目的为复核', basic)).toEqual(
      { name: 'Alpha 03', owner: '王工', project: 'R&D-02', purpose: '复核' },
    );
    expect(parseAssignments('负责人 林悦 项目 P-03 和备注 “不要改温度，保存并下一步”', basic)).toEqual({
      owner: '林悦',
      project: 'P-03',
      notes: '不要改温度，保存并下一步',
    });
    expect(parseAssignments('备注：“签字了吗？\n检查项目编号；然后保存。”', basic)).toEqual({
      notes: '签字了吗？\n检查项目编号；然后保存。',
    });
    expect(parseAssignments('请把“负责人”改为“王建和”，项目填上 P-01，备注为「保存」', basic)).toEqual({
      owner: '王建和',
      project: 'P-01',
      notes: '保存',
    });
    expect(parseAssignments('实验名称改成 项目复核 A，备注：12:30 核对数据', basic)).toEqual({
      name: '项目复核 A',
      notes: '12:30 核对数据',
    });
  });

  it('preserves unconverted quantities and matching option labels for the adapter', () => {
    expect(parseAssignments('将旋蒸时间设为40 min，油浴温度 30 ℃', parameters)).toEqual({
      'outcome.time': '40 min',
      'outcome.temp': '30 ℃',
    });
    expect(
      parseAssignments(
        '产物参数 / 油浴温度设为 -3.5 °C；是否阶梯升温设为否，进样速度=2e-2 mL/min',
        parameters,
      ),
    ).toEqual({ 'outcome.temp': '-3.5 °C', flag: '否', rate: '2e-2 mL/min' });
    expect(parseAssignments('是否阶梯升温 是，旋蒸时间: 40 秒', parameters)).toEqual({
      flag: '是',
      'outcome.time': '40 秒',
    });
  });

  it('keeps explicit integer lists together only for the designated field', () => {
    expect(parseAssignments('取样时间设为 1, 3, 5，旋蒸时间 6 min', parameters)).toEqual({
      sampling: '1, 3, 5',
      'outcome.time': '6 min',
    });
    expect(parseAssignments('取样时间：[2，5、7]', parameters)).toEqual({ sampling: '[2，5、7]' });
    expect(() => parseAssignments('旋蒸时间：5, 7', parameters)).toThrow();
  });

  it('matches stock by full name, identifier or path, preferring the longest exact label', () => {
    expect(parseAssignments('把乙醇可用量改成 25 mL', materials)).toEqual({ 'stock:available:1': '25 mL' });
    expect(parseAssignments('m-01可用量：.5 L，乙醇库存备注：复核，纯水的可用量 0 mL', materials)).toEqual({
      'stock:available:1': '.5 L',
      'stock:note:1': '复核',
      'stock:available:2': '0 mL',
    });
    expect(
      parseAssignments('将1,2-丙二醇可用量改成 12 mL，乙醇库存 25 mL', [
        ...materials,
        { id: 'pg', label: '1,2-丙二醇可用量', value: '' },
      ]),
    ).toEqual({ pg: '12 mL', 'stock:available:1': '25 mL' });
  });

  it('resolves duplicate names only if the group is explicit', () => {
    const fields = [
      { label: '用量', path: '清洗剂', id: 'a', value: '' },
      { label: '用量', path: '萃取剂', id: 'b', value: '' },
    ];
    expect(() => parseAssignments('用量 20 ml', fields)).toThrow(/多个/);
    expect(parseAssignments('清洗剂用量 20 ml', fields)).toEqual({ a: '20 ml' });
    expect(() => parseAssignments('用量 20 ml', [fields[0], { ...fields[0], label: '时间' }])).toThrow();
  });

  it('never returns a partial update if any part is unknown, missing, contradictory or unclear', () => {
    for (const text of [
      '负责人王工，项目改成',
      '负责人改成林悦，联系人王工',
      '实验标题改为复核',
      '负责人王工，实验负责人林悦',
      '负责人王工或林悦',
      '负责人王工，项目不要改',
      '实验名称改成“小试',
      '备注：“签字”其他内容',
      '项目改成空白，负责人',
      '负责人王工，项目名称改成一组',
      '负责人改一下',
      '项目随便',
      '实验名称设为“”',
      '负责人改成王工项目改成二组',
      '负责人王工，项目怎么填？',
      '负责人王工和林悦',
      '负责人林悦项目P-03',
      '负责人改成王工/林悦',
      '负责人改成合适的人',
      '负责人你来定',
    ])
      expect(() => parseAssignments(text, basic), text).toThrow();
    expect(parseAssignments('负责人王工，实验负责人改成王工', basic)).toEqual({ owner: '王工' });
  });

  it('never writes inherited keys or unsafe nested field paths', () => {
    for (const id of [
      '__proto__',
      'constructor',
      'prototype',
      'toString',
      'group.__proto__.x',
      'x[constructor]',
    ]) {
      expect(() => parseAssignments('负责人王工', [{ ...basic[1], id }])).toThrow();
    }
    expect(() => parseAssignments('负责人王工，__proto__：污染', basic)).toThrow();
    expect(Object.hasOwn(Object.prototype, 'x')).toBe(false);
  });

  it.each([
    '',
    '下一步',
    '保存草稿',
    '保存并提交',
    '帮我保存并下一步',
    '打开企业实验 1101',
    '新建实验',
    '校验流程',
    '当前项目是什么？',
    '负责人是谁',
    '负责人怎么填',
    '负责人在哪',
    '查看实验名称',
    '实验名称改成小试会怎样',
    '请问能把负责人改成王工吗',
    '如果把负责人改成林悦呢？',
    '不要把负责人改成林悦',
    '先别改项目',
    '负责人保持不变',
    '不要修改',
    '负责人不需要改',
    '请解释表单用途',
    '推荐实验名称',
    '帮我填表',
    '哪些参数还没有填写？',
    '切换到下一步',
    '负责人不是林悦',
    '负责人别改',
    '把路线改成最短',
    '把镜头换成俯视',
  ])('keeps navigation, questions and refusals out of assignment handling (%s)', (text) => {
    expect(looksLikeAssignment(text, basic)).toBe(false);
    expect(parseAssignments(text, basic)).toEqual({});
  });
});
