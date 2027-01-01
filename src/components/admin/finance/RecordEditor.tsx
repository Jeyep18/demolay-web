import type { ChangeEvent, FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { AdminLocation } from "../admin-url.ts";
import { Field, TextField } from "../shared";
import { BackLink, useFinance } from "./context";
import { incomeKinds, type Account } from "./finance-data.ts";
import { ReceiptField } from "./ReceiptField";
import type { RecordErrors, RecordFields, RecordType } from "./record-entry.ts";

const saveLabels: Record<RecordType, string> = {
  expense: "Save expense",
  income: "Save income",
  correction: "Save correction",
};

type FieldState = {
  form: RecordFields;
  errors: RecordErrors;
  set: (field: keyof RecordFields) => (value: string) => void;
};

export function RecordEditor({
  type,
  title,
  back,
  accounts,
  fields,
  submit,
}: {
  type: RecordType;
  title: string;
  back: { to: AdminLocation; label: string };
  accounts: Account[];
  fields: FieldState & { file: File | undefined; setFile: (file: File | undefined) => void };
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const { busy, solo } = useFinance();
  const correcting = type === "correction";
  const { form, errors, set, file, setFile } = fields;
  return (
    <>
      <BackLink to={back.to}>{back.label}</BackLink>
      <h1 tabIndex={-1}>{title}</h1>
      {correcting && (
        <p>
          Use this only when you have looked for the missing record and cannot find it. It stays in
          the history with your reason.
        </p>
      )}
      <form className="admin-short-form" onSubmit={(e) => void submit(e)} noValidate>
        <fieldset disabled={busy}>
          <RecordDetails type={type} fields={fields} />
          <ProjectChoice fields={fields} />
          {accounts.length > 1 && <AccountChoice type={type} accounts={accounts} fields={fields} />}
          <TextField
            label="Date"
            type="date"
            required
            value={form.date}
            onChange={set("date")}
            error={errors.date}
          />
          {!correcting && (
            <>
              <ReceiptField file={file} onChange={setFile} error={errors.file} />
              <details className="admin-details">
                <summary>Add a category (optional)</summary>
                <TextField
                  label="Category"
                  value={form.category}
                  onChange={set("category")}
                  maxLength={100}
                  hint="Groups similar items in the public report, such as Supplies or Venue."
                />
              </details>
            </>
          )}
          {accounts.length === 0 && (
            <p className="admin-field-error">
              An owner needs to add where the chapter keeps its money first, under Settings.
            </p>
          )}
          <div className="admin-actions">
            <Button type="submit" disabled={busy || accounts.length === 0}>
              {busy ? "Saving…" : saveLabels[type]}
            </Button>
          </div>
          {!solo && <p className="admin-help">A second person confirms this before it counts.</p>}
        </fieldset>
      </form>
    </>
  );
}

function selectProps(
  { form, set }: FieldState,
  field: "direction" | "kind" | "project" | "account",
) {
  return {
    value: form[field],
    onChange: (e: ChangeEvent<HTMLSelectElement>) => set(field)(e.target.value),
  };
}

function RecordDetails({ type, fields }: { type: RecordType; fields: FieldState }) {
  const correcting = type === "correction";
  const { form, errors, set } = fields;
  return (
    <>
      {correcting && (
        <Field label="What is wrong?" required>
          {(id) => (
            <select id={id} {...selectProps(fields, "direction")}>
              <option value="in">We have more money than the records show</option>
              <option value="out">We have less money than the records show</option>
            </select>
          )}
        </Field>
      )}
      <TextField
        label={correcting ? "Difference (₱)" : "How much? (₱)"}
        required
        inputMode="decimal"
        value={form.amount}
        onChange={set("amount")}
        maxLength={18}
        error={errors.amount}
      />
      {type === "income" && (
        <Field label="Where did it come from?" required error={errors.kind}>
          {(id, state) => (
            <select id={id} {...state} {...selectProps(fields, "kind")}>
              <option value="">Choose one</option>
              {Object.entries(incomeKinds).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {correcting ? (
        <TextField
          label="Why is a correction needed?"
          required
          value={form.reason}
          onChange={set("reason")}
          maxLength={1000}
          error={errors.reason}
        />
      ) : (
        <TextField
          label={type === "expense" ? "What was it for?" : "Short description"}
          required
          value={form.description}
          onChange={set("description")}
          maxLength={300}
          hint={
            type === "expense"
              ? "For example: snacks for the clean-up. This can appear in the public report, so leave out personal details."
              : "For example: March dues. This can appear in the public report, so leave out personal details."
          }
          error={errors.description}
        />
      )}
    </>
  );
}

function ProjectChoice({ fields }: { fields: FieldState }) {
  const { overview } = useFinance();
  const { form, errors, set } = fields;
  return (
    <>
      <Field label="Is it for a project?">
        {(id) => (
          <select id={id} {...selectProps(fields, "project")}>
            <option value="">No, it is for the chapter in general</option>
            {overview.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
            <option value="new">Yes, a new project…</option>
          </select>
        )}
      </Field>
      {form.project === "new" && (
        <TextField
          label="New project name"
          required
          value={form.newProject}
          onChange={set("newProject")}
          maxLength={200}
          error={errors.newProject}
        />
      )}
    </>
  );
}

function AccountChoice({
  type,
  accounts,
  fields,
}: {
  type: RecordType;
  accounts: Account[];
  fields: FieldState;
}) {
  const label =
    type === "correction"
      ? "Where is the difference?"
      : type === "expense"
        ? "Paid from"
        : "Received in";
  return (
    <Field label={label} required error={fields.errors.account}>
      {(id, state) => (
        <select id={id} {...state} {...selectProps(fields, "account")}>
          <option value="">Choose one</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
