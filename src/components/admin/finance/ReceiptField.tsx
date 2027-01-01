import { Input } from "@/components/ui/input";
import { Field } from "../shared";

export function ReceiptField({
  file,
  onChange,
  error,
}: {
  file: File | undefined;
  onChange: (file: File | undefined) => void;
  error?: string | undefined;
}) {
  return (
    <Field
      label="Photo of the receipt"
      hint="Optional, and you can add it later. JPEG, PNG, WebP or PDF, up to 10 MB. Receipts stay private."
      error={error}
    >
      {(id, state) => (
        <>
          <Input
            id={id}
            {...state}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => onChange(e.target.files?.[0])}
          />
          {file && <span className="sr-only">Chosen: {file.name}</span>}
        </>
      )}
    </Field>
  );
}
