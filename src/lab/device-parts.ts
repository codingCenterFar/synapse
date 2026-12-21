// The lab and the research space share semantic links, not model coordinates.
// These keys are UI navigation targets. They never determine a station's
// geometry, a liquid level or a device command. Unknown keys stay at operation level.
const links = new Map<string, Record<string, string[]>>([
  ['ACT-CPP-Parameters', { 玻璃柱: ['dosage', 'method'], 上部接头: ['speed'] }],
  [
    'ACT-SLP-Filter',
    {
      滤杯: [
        'filter_material_qty',
        'filter_material_qty_unit',
        'filter_material.name',
        'filter_material.code',
      ],
      上盖: ['clean_material_qty', 'clean_material_qty_unit', 'clean_material.name', 'clean_material.code'],
    },
  ],
  [
    'ACT-SLP-Drying',
    {
      样品托架: ['desiccant_qty', 'desiccant_qty_unit', 'desiccant.name', 'desiccant.code'],
      观察窗: ['timespan', 'speed'],
    },
  ],
  [
    'ACT-FRP-LiquidInput',
    {
      计量腔: ['dosage', 'material.name', 'material.code', 'temperature'],
      分配头: ['pumping_rate'],
    },
  ],
  [
    'ACT-FRP-SolidInput',
    {
      料仓: ['dosage', 'material.name', 'material.code'],
      接收座: [
        'is_washing',
        'wash_condense_dosages',
        'wash_condense_material.name',
        'wash_condense_material.code',
        'wash_condense_speed',
        'wash_stirring_speed',
        'wash_temperature',
        'wash_cleaning_time',
        'wash_drying_time',
      ],
    },
  ],
  [
    'ACT-FRP-GeneralReact',
    {
      玻璃腔体: [
        'temperature',
        'is_introduce_gas',
        'gas_flow_rate',
        'start_time',
        'end_time',
        'is_reflux_condensation',
      ],
      驱动单元: ['stir_speed'],
      控制面板: [
        'timespan',
        'is_sampling',
        'process_sampling.sampling_dosage',
        'process_sampling.sampling_timestamp',
        'process_sampling.inspection_scheme',
        'process_sampling.realtime_required',
      ],
    },
  ],
  [
    'ACT-SLP-Quenching',
    {
      外层夹套: ['quencher_before_temp', 'quencher_limit_temp', 'quencher_timespan'],
      上盖: ['quencher_qty', 'quencher.name', 'quencher.code', 'intput_liquid_order'],
    },
  ],
  [
    'ACT-SLP-Extract',
    {
      分液腔: [
        'extract_material_dosage',
        'extract_material.name',
        'extract_material.code',
        'standing_time_span',
        'stir_speed',
        'stir_timespan',
        'intput_liquid_speed',
      ],
      旋塞: ['take_layer'],
    },
  ],
  [
    'ACT-REP-TASK',
    {
      旋转瓶: [
        'container_type',
        'outcome_params.evaporator_time',
        'residual_collection',
        'is_residual_sampling',
        'residual_sampling.sampling_dosage',
        'residual_sampling.inspection_scheme',
        'is_rotary_wash',
        'wash_dosages_rotary',
        'wash_rotary_material.name',
        'wash_rotary_material.code',
        'wash_rotary_speed',
      ],
      冷凝管: [
        'outcome_params.condensation_temperature',
        'outcome_params.condensation_collection',
        'outcome_params.is_condensation_sampling',
        'outcome_params.condensation_sampling_dosage',
        'outcome_params.condensation_sampling_inspection_scheme',
        'is_condense_wash',
        'wash_condense_dosages',
        'wash_condense_material.name',
        'wash_condense_material.code',
        'wash_condense_speed',
      ],
      承托座: [
        'outcome_params.tcu_temperature',
        'outcome_params.is_step_rise',
        'outcome_params.step_temperature',
        'outcome_params.step_stable_timespan',
      ],
    },
  ],
]);

export function partFor(code: string, path: string): string | undefined {
  return Object.entries(links.get(code) ?? {}).find(([, keys]) => keys.includes(path))?.[0];
}

export function pathsForPart(code: string, part: string): string[] {
  const mapping = links.get(code);
  return mapping && Object.hasOwn(mapping, part) ? [...mapping[part]] : [];
}
