import { Textarea } from "@/components/ui/textarea";
import { Field } from "../shared";

export const blankLine = "Leave a blank line between paragraphs.";

export function ParagraphsField({
  id,
  error,
  label,
  value,
  onChange,
  rows,
  hint,
  required = true,
}: {
  id: string;
  error: string | undefined;
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows: number;
  hint?: string;
  required?: boolean;
}) {
  return (
    <Field label={label} required={required} id={id} error={error} {...(hint && { hint })}>
      {(controlId, state) => (
        <Textarea
          id={controlId}
          {...state}
          rows={rows}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}
