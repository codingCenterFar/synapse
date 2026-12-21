/** Values and options use the same labels a person sees in the form. */
export interface FormInput {
  id: string;
  label: string;
  value: string;
  unit?: string;
  aliases?: string[];
  options?: string[];
  required?: boolean;
  hint?: string;
  path?: string;
}
