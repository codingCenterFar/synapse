import { Minus, Plus } from 'lucide-react';
import { isEmptyParameter, isIntegerField, isNumericField } from '../workflow/material-fields';
import { normalizeMaterialUnit } from '../workflow/materials';
import {
  integerArray,
  materialField,
  numericBounds,
  optionIndex,
  visibleFields,
} from '../workflow/parameter-schema';
import type { PropertySchema } from '../workflow/types';
import { SelectField } from './ui/SelectField';
import './workflow-parameters.css';

export const parameterId = (nodeId: string, path: string) =>
  'wf-param-' + encodeURIComponent(JSON.stringify([nodeId, path]));

type GroupProps = {
  nodeId: string;
  fields: PropertySchema[];
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  issues: ReadonlyMap<string, string[]>;
  prefix?: string;
};

export function WorkflowParameters({ nodeId, fields, values, onChange, issues, prefix = '' }: GroupProps) {
  return (
    <>
      {visibleFields(fields, values).map((field) => {
        const path = prefix + field.key;
        return (
          <ParameterField
            key={path}
            field={field}
            nodeId={nodeId}
            path={path}
            material={materialField(field, fields, path)}
            issues={issues}
            value={values[field.key]}
            onChange={(value) => onChange(field.key, value)}
          />
        );
      })}
    </>
  );
}

type FieldProps = Pick<GroupProps, 'nodeId' | 'issues'> & {
  field: PropertySchema;
  value: unknown;
  path: string;
  material: boolean;
  onChange: (value: unknown) => void;
};

function ParameterField({ nodeId, field, value, path, material, onChange, issues }: FieldProps) {
  const id = parameterId(nodeId, path);
  const label = field.name || field.key;
  const meta = field.meta_data;
  const fixedUnit =
    !meta?.unit_field && typeof meta?.unit === 'string' ? normalizeMaterialUnit(meta.unit) : '';
  const messages = issues.get(path) ?? [];
  const errorId = id + '-error',
    helpId = id + '-help';
  const feedback = messages.length ? (
    <small id={errorId} className="wf-field-error">
      {messages.join(' ')}
    </small>
  ) : null;
  const describedBy =
    [messages.length && errorId, field.description && helpId].filter(Boolean).join(' ') || undefined;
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
    const object =
      value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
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
          <span>{fixedUnit}</span>
        </legend>
        {list.map((entry, index) => (
          <div className="wf-field wf-number-row" key={index}>
            <input
              aria-label={label + ' 第 ' + (index + 1) + ' 项'}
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
              onClick={() => onChange(list.filter((_, i) => i !== index))}
            >
              <Minus size={14} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="wf-button"
          aria-label={'添加' + label}
          onClick={() => onChange([...list, null])}
        >
          <Plus size={14} />
          添加一项
        </button>
        {help}
        {feedback}
      </fieldset>
    );
  }

  const options = meta?.options ?? [];
  const index = optionIndex(field, value);
  const blank = field.value === null || value === null || value === undefined ? null : '';
  const unrecognized = index < 0 && !isEmptyParameter(value);
  return (
    <div className={'wf-field' + (messages.length ? ' has-error' : '')}>
      <label htmlFor={id}>
        {label}
        {required}
        {fixedUnit && <span>{fixedUnit}</span>}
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
      ) : isNumericField(field) ? (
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
      ) : ['STRING', 'TEXT'].includes(field.category) ? (
        <input
          id={id}
          value={typeof value === 'string' ? value : ''}
          maxLength={meta?.max_length}
          onChange={(e) => onChange(e.target.value === '' ? blank : e.target.value)}
          placeholder={'输入' + label}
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
