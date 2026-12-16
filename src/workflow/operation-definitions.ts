import type { PropertySchema, WorkflowOperation } from './types';
import { operationFromRaw } from './adapter';
import { withEditableMaterialFields } from './material-fields';

// A catalog describes individual controls. It contains no workflow, station
// layout, execution order, selected values, or customer-specific option IDs.
const field = (
  key: string,
  name: string,
  category: string,
  required = true,
  meta?: PropertySchema['meta_data'],
): PropertySchema => ({ key, name, category, required, ...(meta && { meta_data: meta }) });
const numeric = (key: string, name: string, unit: string, required = true, quantityFor?: string) =>
  field(key, name, 'FLOAT', required, { unit, ...(quantityFor && { quantity_for: quantityFor }) });
const flag = (key: string, name: string, required = true) => field(key, name, 'BOOLEAN', required);
const material = (key: string, name: string) =>
  field(key, name, 'OBJECT', true, {
    model: 'material.MaterialInfo',
    schema: [field('name', '物料名称', 'STRING'), field('code', '物料代码', 'STRING')],
  });
const when = (property: string, ...children: PropertySchema[]): PropertySchema[] =>
  children.map((child) => ({
    ...child,
    meta_data: { ...child.meta_data, display_condition: { property, value: true } },
  }));

function define(platformId: number, code: string, name: string, schema: PropertySchema[]): WorkflowOperation {
  // Preserve the editable amount/unit controls of older manual nodes. Clear
  // their values too, so reimporting sourceData yields the same blank form.
  const { fields } = withEditableMaterialFields(code, schema, {});
  const properties = fields.map((item) => ({ ...item, value: null }));
  return operationFromRaw({ data: { code, name, module_node_id: platformId, preset: { properties } } });
}

export const manualOperations: WorkflowOperation[] = [
  define(2, 'ACT-CPP-Parameters', '过柱', [
    numeric('speed', '进样流速', 'ml/min', false),
    numeric('dosage', '进样量', 'ml', false),
    // Method choices are deployment-specific and belong to imported records.
    { ...field('method', '过柱方法', 'ENUM', false), description: '手动新建未绑定方法目录，可留空。' },
  ]),
  define(3, 'ACT-SLP-Filter', '过滤', [
    numeric('timespan', '时长', 'min'),
    material('filter_material', '滤膜'),
    material('clean_material', '清洗剂'),
  ]),
  define(3, 'ACT-SLP-Drying', '干燥实验', [
    material('desiccant', '干燥剂'),
    numeric('desiccant_qty', '干燥剂用量', 'g', true, 'desiccant'),
    numeric('timespan', '震荡时间', 'min'),
    numeric('speed', '震荡速度', 'rpm'),
  ]),
  define(5, 'ACT-FRP-LiquidInput', '液体加料', [
    material('material', '物料名称'),
    numeric('dosage', '加量数量', 'ml', false, 'material'),
    numeric('pumping_rate', '泵液速度', 'ml/min', false),
    numeric('temperature', '温度', '℃', false),
  ]),
  define(5, 'ACT-FRP-SolidInput', '固体加料', [
    material('material', '物料'),
    numeric('dosage', '用量', 'mg', true, 'material'),
    flag('is_washing', '是否清洗'),
    ...when(
      'is_washing',
      numeric('wash_condense_dosages', '清洗体积', 'ml'),
      material('wash_condense_material', '清洗剂'),
      numeric('wash_condense_speed', '泵液速度', 'ml/min'),
      numeric('wash_stirring_speed', '搅拌速度', 'rpm', false),
      numeric('wash_temperature', '温度', '℃', false),
      numeric('wash_cleaning_time', '清洗时间', 'min', false),
      numeric('wash_drying_time', '干燥时间', 'min', false),
    ),
  ]),
  define(5, 'ACT-FRP-GeneralReact', '反应', [
    numeric('temperature', '反应温度', '℃', false),
    numeric('timespan', '反应时间', 'min', false),
    flag('is_introduce_gas', '是否加气', false),
    ...when('is_introduce_gas', numeric('gas_flow_rate', '流速', 'ml/min', false)),
    numeric('stir_speed', '搅拌速度', 'rpm', false),
    ...when(
      'is_introduce_gas',
      numeric('start_time', '加气开始时间', 'min', false),
      numeric('end_time', '加气结束时间', 'min', false),
    ),
    flag('is_sampling', '是否过程取样'),
    ...when(
      'is_sampling',
      field('process_sampling', '过程取样', 'OBJECT', false, {
        schema: [
          numeric('sampling_dosage', '取样量', 'ml'),
          field('sampling_timestamp', '取样时间', 'ARRAY', true, { unit: 'min', child_type: 'INTEGER' }),
          field('inspection_scheme', '检测方案', 'INTEGER'),
          flag('realtime_required', '实时性要求', false),
        ],
      }),
    ),
    flag('is_reflux_condensation', '是否冷凝回流', false),
  ]),
  define(3, 'ACT-SLP-Quenching', '淬灭实验', [
    material('quencher', '淬灭剂'),
    numeric('quencher_qty', '淬灭剂用量', 'ml', true, 'quencher'),
    flag('intput_liquid_order', '加液顺序'),
    numeric('quencher_timespan', '淬灭时间', 'min'),
    numeric('quencher_before_temp', '淬灭初始温度', '℃'),
    numeric('quencher_limit_temp', '淬灭期间温度限制', '℃'),
    numeric('bottle_cap', '淬灭分瓶容量', 'ml'),
    field('bottle_count', '淬灭分瓶数量', 'INTEGER'),
    material('clean_material', '清洗剂'),
  ]),
  define(3, 'ACT-SLP-Extract', '萃取实验', [
    material('extract_material', '萃取剂'),
    numeric('extract_material_dosage', '萃取剂用量', 'ml', true, 'extract_material'),
    numeric('standing_time_span', '静置时间', 'min'),
    numeric('stir_speed', '搅拌速度', 'rpm'),
    numeric('stir_timespan', '搅拌时间', 'min'),
    numeric('intput_liquid_speed', '加液速度', 'ml/s'),
    field('take_layer', '取液层', 'ENUM', true, {
      options: [
        { label: '上层', value: '1' },
        { label: '下层', value: '2' },
        { label: '都需要', value: '3' },
      ],
    }),
    material('clean_material', '清洗剂'),
  ]),
  define(4, 'ACT-REP-TASK', '旋蒸任务', [
    field('container_type', '旋蒸瓶尺寸', 'ENUM', true, {
      options: [
        { label: '500ml', value: '500' },
        { label: '1000ml', value: '1000' },
      ],
    }),
    field('outcome_params', '产物参数', 'OBJECT', true, {
      schema: [
        numeric('tcu_temperature', '油浴温度', '℃'),
        flag('is_step_rise', '是否阶梯升温'),
        ...when(
          'is_step_rise',
          numeric('step_temperature', '阶梯温度', '℃'),
          numeric('step_stable_timespan', '阶梯稳定时间', 'min'),
        ),
        flag('intelligence_determine', '是否智能判断'),
        numeric('evaporator_time', '旋蒸时间', 'min'),
        numeric('condensation_temperature', '冷凝温度', '℃'),
        numeric('vacuum', '真空度', 'kPa'),
        flag('condensation_collection', '冷凝液是否收集'),
        flag('is_condensation_sampling', '是否冷凝液取样'),
        ...when(
          'is_condensation_sampling',
          numeric('condensation_sampling_dosage', '冷凝液取样量', 'ml'),
          field('condensation_sampling_inspection_scheme', '冷凝液检测方案', 'INTEGER'),
        ),
      ],
    }),
    flag('residual_collection', '是否收集'),
    flag('is_residual_sampling', '残液是否取样'),
    ...when(
      'is_residual_sampling',
      field('residual_sampling', '残液取样', 'OBJECT', false, {
        schema: [
          numeric('sampling_dosage', '取样量', 'ml'),
          field('inspection_scheme', '检测方案', 'INTEGER'),
        ],
      }),
    ),
    flag('is_rotary_wash', '是否旋蒸管路清洗', false),
    ...when(
      'is_rotary_wash',
      numeric('wash_dosages_rotary', '清洗体积', 'ml'),
      material('wash_rotary_material', '清洗剂'),
      numeric('wash_rotary_speed', '清洗速度', 'ml/min'),
    ),
    flag('is_condense_wash', '是否清洗冷凝管路'),
    // These two groups have independent switches. A quantity link between
    // them cannot be assumed without an explicit catalog association.
    ...when(
      'is_condense_wash',
      numeric('wash_condense_dosages', '清洗体积', 'ml'),
      material('wash_condense_material', '清洗剂'),
      numeric('wash_condense_speed', '清洗速度', 'ml/min'),
    ),
  ]),
];
