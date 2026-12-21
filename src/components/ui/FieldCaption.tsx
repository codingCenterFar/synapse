interface FieldCaptionProps {
  id: string;
  label: string;
  value?: string;
  limit?: number;
  required?: boolean;
}

export function FieldCaption({ id, label, value = '', limit, required = false }: FieldCaptionProps) {
  return (
    <div className="form-caption">
      <label htmlFor={id}>{label}</label>
      {required && <span aria-hidden="true">必填</span>}
      {limit !== undefined && (
        <small data-limit={value.length >= limit} aria-hidden="true">
          {value.length} / {limit}
        </small>
      )}
    </div>
  );
}
