import { useRef, useState } from 'react';
import { ArrowDownRight, CircleAlert, Minus, Plus, Search } from 'lucide-react';
import { isEmptyParameter, isIntegerField, isNumericField } from '../workflow/material-fields';
import { normalizeMaterialUnit } from '../workflow/materials';
import {
  parameterId,
  integerArray,
  materialField,
  numericBounds,
  optionIndex,
  visibleFields,
} from '../workflow/parameter-schema';
import type { PropertySchema } from '../workflow/types';
import { SelectField } from './ui/SelectField';
import './workflow-parameters.css';

export { parameterId } from '../workflow/parameter-schema';

type GroupProps = {
  nodeId: string;
  fields: PropertySchema[];
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  issues: ReadonlyMap<string, string[]>;
  prefix?: string;
  suggestions?: ReadonlyMap<string, string>;
  onPoint?: (nodeId: string, path: string) => void;
};

export function WorkflowParameters({
  nodeId,
  fields,
  values,
  onChange,
  issues,
  suggestions,
  onPoint,
  prefix = '',
}: GroupProps) {
  const active = visibleFields(fields, values);
  function renderField(field: PropertySchema, pairedUnit = false) {
    const path = prefix + field.key;
    return (
      <ParameterField
        key={path}
        field={field}
        suggestions={suggestions}
        onPoint={onPoint}
        nodeId={nodeId}
        path={path}
        pairedUnit={pairedUnit}
        material={materialField(field, fields, path)}
        issues={issues}
        value={values[field.key]}
        onChange={(value) => onChange(field.key, value)}
      />
    );
  }

  // Pair explicit neighbouring quantities and units only. Hidden controls
  // and standalone unit fields must keep the schema's own ordering.
  const rows = [];
  for (let i = 0; i < active.length; i++) {
    const field = active[i],
      unit = active[i + 1];
    if (
      isNumericField(field) &&
      unit &&
      field.meta_data?.unit_field === unit.key &&
      ['STRING', 'TEXT', 'ENUM'].includes(unit.category)
    ) {
      rows.push(
        <div className="wf-quantity-pair" key={prefix + field.key}>
          {renderField(field)}
          {renderField(unit, true)}
        </div>,
      );
      i++;
    } else {
      rows.push(renderField(field));
    }
  }
  return (
    <div className="wf-parameter-group">
      {!prefix && (
        <ParameterFinder key={nodeId} nodeId={nodeId} fields={active} values={values} issues={issues} />
      )}
      {rows}
    </div>
  );
}

type Target = { path: string; label: string };

// The index follows the same sibling conditions as the editor. Searching
// never unmounts the fields a validator or material link may need to focus.
function indexFields(
  active: PropertySchema[],
  values: GroupProps['values'],
  prefix = '',
  parent = '',
): Target[] {
  return active.flatMap((field) => {
    const path = prefix + field.key;
    const label = parent + (field.name || field.key);
    const schema = field.meta_data?.schema;
    if (field.category !== 'OBJECT' || !schema?.length) return [{ path, label }];
    const nested = objectValue(values[field.key]);
    return indexFields(visibleFields(schema, nested), nested, path + '.', label + ' / ');
  });
}

function objectValue(value: unknown): GroupProps['values'] {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as GroupProps['values']) : {};
}

function ParameterFinder({ nodeId, fields, values, issues }: Omit<GroupProps, 'onChange' | 'prefix'>) {
  const [query, setQuery] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const lastIssue = useRef('');
  const targets = indexFields(fields, values);
  if (targets.length < 6) return null;
  const term = query.trim().toLowerCase();
  const matches = term
    ? targets.filter(({ path, label }) => (label + ' ' + path).toLowerCase().includes(term))
    : [];
  const warnings = Array.from(issues.keys());
  function jump(path: string) {
    const group = panel.current?.parentElement;
    const field = group?.querySelector<HTMLElement>('#' + CSS.escape(parameterId(nodeId, path)));
    if (!field) return;
    setQuery('');
    const control = field.querySelector<HTMLElement>('input, button') ?? field;
    control.focus({ preventScroll: true });
    requestAnimationFrame(() => control.scrollIntoView({ block: 'nearest' }));
  }
  return (
    <div className="wf-parameter-finder" ref={panel} role="search" aria-label="参数定位">
      <div className="wf-find-box">
        <Search size={15} aria-hidden />
        <input
          type="search"
          aria-label="查找参数"
          placeholder="查找参数名或字段"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' && matches.length) {
              event.preventDefault();
              jump(matches[0].path);
            } else if (event.key === 'Escape' && query) {
              event.preventDefault();
              event.stopPropagation();
              setQuery('');
            }
          }}
        />
        {term ? (
          <span role="status">{matches.length ? matches.length + ' 项' : '无匹配'}</span>
        ) : (
          warnings.length > 0 && (
            <button
              type="button"
              aria-label="定位下一项参数提示"
              onClick={() => {
                lastIssue.current = warnings[(warnings.indexOf(lastIssue.current) + 1) % warnings.length];
                jump(lastIssue.current);
              }}
            >
              <CircleAlert size={13} aria-hidden />
              {warnings.length} 项提示
            </button>
          )
        )}
      </div>
      {matches.length > 0 && (
        <div className="wf-find-results">
          {matches.map(({ label, path }) => (
            <button type="button" key={path} onClick={() => jump(path)}>
              <span>{label}</span>
              <ArrowDownRight size={14} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type FieldProps = Pick<GroupProps, 'nodeId' | 'issues' | 'suggestions' | 'onPoint'> & {
  field: PropertySchema;
  value: unknown;
  path: string;
  material: boolean;
  pairedUnit: boolean;
  onChange: (value: unknown) => void;
};

function ParameterField({
  nodeId,
  field,
  value,
  path,
  material,
  pairedUnit,
  onChange,
  issues,
  suggestions,
  onPoint,
}: FieldProps) {
  const id = parameterId(nodeId, path);
  const label = field.name || field.key;
  const meta = field.meta_data;
  const fixedUnit =
    !meta?.unit_field && typeof meta?.unit === 'string' ? normalizeMaterialUnit(meta.unit) : '';
  const inlineUnit = isNumericField(field) && !meta?.options?.length && fixedUnit;
  const messages = issues.get(path) ?? [];
  const errorId = id + '-error',
    helpId = id + '-help',
    unitId = id + '-unit';
  const feedback = messages.length ? (
    <small id={errorId} className="wf-field-error">
      <CircleAlert size={14} aria-hidden />
      <span>{messages.join(' ')}</span>
    </small>
  ) : null;
  const describedBy =
    [inlineUnit && unitId, messages.length && errorId, field.description && helpId]
      .filter(Boolean)
      .join(' ') || undefined;
  const fieldA11y = { 'aria-invalid': messages.length > 0 || undefined, 'aria-describedby': describedBy };
  const required = field.required && <i aria-hidden="true">*</i>;
  const help = field.description && (
    <small id={helpId} className="wf-field-help">
      {field.description}
    </small>
  );
  const raw = (
    <pre id={id} tabIndex={-1} className="wf-unknown-field">
      {JSON.stringify(value, null, 2)}
      <small>保留原值 · 暂不支持编辑此类型</small>
    </pre>
  );
  if (field.category === 'OBJECT') {
    const object = objectValue(value);
    return (
      <fieldset
        id={id}
        tabIndex={-1}
        {...fieldA11y}
        className={'wf-object' + (messages.length ? ' has-error' : '')}
      >
        <legend>
          {label}
          {required}
          <span>{material ? '物料对象' : '参数组'}</span>
        </legend>
        {meta?.schema?.length ? (
          <WorkflowParameters
            nodeId={nodeId}
            fields={meta.schema}
            prefix={path + '.'}
            suggestions={suggestions}
            onPoint={onPoint}
            values={object}
            issues={issues}
            onChange={(key, next) => onChange({ ...object, [key]: next })}
          />
        ) : (
          <pre>{JSON.stringify(value, null, 2)}</pre>
        )}
        {help}
        {feedback}
      </fieldset>
    );
  }
  if (integerArray(field)) {
    const list = Array.isArray(value) ? value : [];
    const resize = (group: HTMLFieldSetElement, next: unknown[], index: number) => {
      onChange(next);
      requestAnimationFrame(() => {
        const entries = group.querySelectorAll('input');
        const target = entries[Math.min(index, entries.length - 1)] ?? group.querySelector('button');
        target?.focus();
      });
    };
    return (
      <fieldset
        id={id}
        tabIndex={-1}
        {...fieldA11y}
        className={'wf-object wf-number-list' + (messages.length ? ' has-error' : '')}
      >
        <legend>
          {label}
          {required}
          {fixedUnit && <span>{fixedUnit}</span>}
        </legend>
        {list.map((entry, index) => (
          <div className="wf-field wf-number-row" key={index}>
            <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            <input
              aria-label={label + ' 第 ' + (index + 1) + ' 项'}
              {...fieldA11y}
              type="number"
              step={1}
              inputMode="numeric"
              value={typeof entry === 'number' || typeof entry === 'string' ? entry : ''}
              onChange={(e) =>
                onChange(
                  list.map((n, i) =>
                    i === index ? (e.target.value === '' ? null : Number(e.target.value)) : n,
                  ),
                )
              }
            />
            <button
              type="button"
              className="wf-icon-button"
              aria-label={'移除' + label + '第 ' + (index + 1) + ' 项'}
              onClick={(event) =>
                resize(
                  event.currentTarget.closest('fieldset')!,
                  list.filter((_, i) => i !== index),
                  index,
                )
              }
            >
              <Minus size={14} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="wf-button"
          aria-label={'添加' + label}
          onClick={(event) => resize(event.currentTarget.closest('fieldset')!, [...list, null], list.length)}
        >
          <Plus size={14} />
          添加一项
        </button>
        {help}
        {feedback}
      </fieldset>
    );
  }

  const suggestion = suggestions?.get(path);
  const options = meta?.options ?? [];
  const index = optionIndex(field, value);
  const blank = field.value === null || value === null || value === undefined ? null : '';
  const unrecognized = index < 0 && !isEmptyParameter(value);
  const numeric = isNumericField(field) && (
    <input
      id={id}
      type="number"
      aria-label={label}
      inputMode={isIntegerField(field) ? 'numeric' : 'decimal'}
      step={isIntegerField(field) ? '1' : 'any'}
      {...numericBounds(field)}
      {...fieldA11y}
      value={typeof value === 'number' || typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value === '' ? blank : Number(e.target.value))}
      placeholder="输入数值"
    />
  );
  return (
    <div
      className={'wf-field' + (messages.length ? ' has-error' : '')}
      onFocus={() => onPoint?.(nodeId, path)}
    >
      {suggestion !== undefined && (
        <button
          type="button"
          className="wf-proposed-value"
          onClick={() => {
            onPoint?.(nodeId, path);
            document.getElementById(id)?.focus({ preventScroll: true });
          }}
        >
          <ArrowDownRight size={13} />
          <span>拟改为</span>
          <strong>{suggestion || '空'}</strong>
        </button>
      )}
      <label htmlFor={id}>
        {label}
        {required}
        {fixedUnit && !inlineUnit && <span>{fixedUnit}</span>}
      </label>
      {field.category === 'ENUM' || options.length > 0 ? (
        <SelectField
          id={id}
          ariaLabel={label}
          {...fieldA11y}
          value={index >= 0 ? String(index) : unrecognized ? 'unknown' : ''}
          onChange={(next) => onChange(next === '' ? blank : options[Number(next)].value)}
          options={[
            { value: '', label: '请选择' + label },
            ...(unrecognized
              ? [
                  {
                    value: 'unknown',
                    label: '未识别的原值 · ' + (typeof value === 'object' ? '请重新选择' : String(value)),
                    disabled: true,
                  },
                ]
              : []),
            ...options.map((option, i) => ({ value: String(i), label: option.label })),
          ]}
        />
      ) : field.category === 'BOOLEAN' ? (
        <SelectField
          id={id}
          ariaLabel={label}
          {...fieldA11y}
          value={typeof value === 'boolean' ? String(value) : ''}
          onChange={(next) => onChange(next === '' ? blank : next === 'true')}
          options={[
            { value: '', label: '请选择' },
            { value: 'true', label: '是' },
            { value: 'false', label: '否' },
          ]}
        />
      ) : inlineUnit ? (
        <div className="wf-measure">
          {numeric}
          <span id={unitId}>{fixedUnit}</span>
        </div>
      ) : numeric ? (
        numeric
      ) : ['STRING', 'TEXT'].includes(field.category) ? (
        <input
          id={id}
          value={typeof value === 'string' ? value : ''}
          maxLength={meta?.max_length}
          onChange={(e) => onChange(e.target.value === '' ? blank : e.target.value)}
          placeholder={pairedUnit ? '输入单位' : '输入' + label}
          {...fieldA11y}
        />
      ) : (
        raw
      )}
      {help}
      {feedback}
    </div>
  );
}
