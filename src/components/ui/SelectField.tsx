import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { useId } from 'react';

export interface SelectFieldProps {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  id?: string;
  placeholder?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

export function SelectField({
  value,
  onChange,
  options,
  label,
  ariaLabel,
  disabled,
  id,
  placeholder = '请选择',
  'aria-invalid': invalid,
  'aria-describedby': describedBy,
}: SelectFieldProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const emptyValue = `empty-${generated}`;
  const hasEmpty = options.some((item) => item.value === '');

  return (
    <div className="ui-select-field">
      {label && <label htmlFor={fieldId}>{label}</label>}
      <Select.Root
        value={value === '' && hasEmpty ? emptyValue : value}
        onValueChange={(next) => onChange(next === emptyValue ? '' : next)}
        disabled={disabled}
      >
        <Select.Trigger
          id={fieldId}
          className="ui-select-trigger"
          data-empty={value === ''}
          title={options.find((option) => option.value === value)?.label}
          aria-label={ariaLabel ?? label}
          aria-invalid={invalid}
          aria-describedby={describedBy}
        >
          <Select.Value placeholder={placeholder} />
          <Select.Icon>
            <ChevronDown size={16} />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content
            className="ui-select-content"
            position="popper"
            sideOffset={7}
            collisionPadding={12}
          >
            <Select.ScrollUpButton className="ui-select-scroll">
              <ChevronUp size={16} />
            </Select.ScrollUpButton>
            <Select.Viewport className="ui-select-viewport">
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value === '' ? emptyValue : option.value}
                  disabled={option.disabled}
                  className="ui-select-item"
                >
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator>
                    <Check size={15} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
            <Select.ScrollDownButton className="ui-select-scroll">
              <ChevronDown size={16} />
            </Select.ScrollDownButton>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

export default SelectField;
