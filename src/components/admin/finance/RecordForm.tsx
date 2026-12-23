import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { manilaDate } from "@/lib/chapter-events";
import type { AdminLocation } from "../admin-url.ts";
import { formatDate } from "@/lib/finance";
import { centavosToPesos } from "../money";
import { ApiError, Field, TextField, useUnsaved } from "../shared";
import { BackLink, financeAt, useFinance, type Step } from "./context";
import { incomeKinds, parseAmount, recordedBalance, type Entry } from "./finance-data.ts";

type RecordType = "expense" | "income" | "correction";
const words: Record<RecordType, { title: string; name: string; save: string }> = {
  expense: { title: "Record expense", name: "expense", save: "Save expense" },
  income: { title: "Record income", name: "income", save: "Save income" },
  correction: { title: "Correct the balance", name: "correction", save: "Save correction" },
};
const maxReceipt = 10 * 1024 * 1024;

export function focusFirstError(form: HTMLFormElement) {
  requestAnimationFrame(() => form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
}

// Adds up what was counted on the balance check, so a correction starts from its difference.
function useDifference() {
  const { overview, openTerm, counts } = useFinance();
  const accounts = overview.accounts.filter((a) => a.active);
  const amounts = accounts.map((a) => parseAmount(counts.amounts[a.id] ?? "", { zero: true }));
  if (!openTerm || !amounts.length || amounts.some((a) => a === null)) return 0;
  const counted = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  return counted - recordedBalance(openTerm, overview.entries, counts.date);
}

export function RecordForm({
  type,
  from,
  project,
}: {
  type: RecordType;
  from: string | undefined;
  project: string | undefined;
}) {
  const { api, overview, term, canRecord, solo, busy, run, finish, counts } = useFinance();
  const accounts = overview.accounts.filter((a) => a.active);
  const copied = overview.entries.find((e) => e.id === from);
  const difference = useDifference();
  const correcting = type === "correction";
  const blank = {
    amount: copied
      ? centavosToPesos(copied.amount_centavos)
      : correcting && difference
        ? centavosToPesos(Math.abs(difference))
        : "",
    description: copied?.description ?? "",
    kind: copied && copied.kind in incomeKinds ? copied.kind : "",
    project: copied?.project_id ?? overview.projects.find((p) => p.id === project)?.id ?? "",
    newProject: "",
    account: copied?.account_id ?? (accounts.length === 1 ? accounts[0]!.id : ""),
    date: copied?.entry_date ?? (correcting && difference ? counts.date : manilaDate()),
    category: copied?.category ?? "",
    direction: difference < 0 ? "out" : "in",
    reason: "",
  };
  const [first] = useState(blank);
  const [form, setForm] = useState(blank);
  const [file, setFile] = useState<File>();
  const [errors, setErrors] = useState<Partial<Record<keyof typeof blank | "file", string>>>({});
  // The same key on a retry means the server cannot save the record twice.
  const key = useRef(crypto.randomUUID());
  const saved = useRef(false);
  const dirty =
    !saved.current &&
    (!!file || (Object.keys(form) as (keyof typeof form)[]).some((k) => form[k] !== first[k]));
  useUnsaved(dirty);
  const set = (field: keyof typeof form) => (value: string) => {
    setForm((old) => ({ ...old, [field]: value }));
    setErrors(({ [field]: _, ...rest }) => rest);
  };
  const { title, name, save } = words[type];
  const back: AdminLocation = correcting
    ? financeAt({ view: "money", id: "check" })
    : project
      ? financeAt({ view: "projects", id: project })
      : financeAt({ view: "money" });

  if (!canRecord || term?.status !== "open")
    return (
      <>
        <BackLink to={financeAt({ view: "money" })}>Money in and out</BackLink>
        <h1 tabIndex={-1}>{title}</h1>
        <p>
          {!canRecord
            ? "Your account can check records but not add them. An owner can change this under Staff."
            : term
              ? `${term.label} is closed, so nothing can be added to it.`
              : "No term is open yet. An owner starts one under End of term."}
        </p>
      </>
    );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = parseAmount(form.amount);
    const found: typeof errors = {};
    if (amount === null) found.amount = "Enter an amount above zero, such as 1250.50.";
    if (type === "income" && !form.kind) found.kind = "Choose where the money came from.";
    if (correcting) {
      if (form.reason.trim().length < 5) found.reason = "Explain why in at least 5 characters.";
    } else if (!form.description.trim())
      found.description =
        type === "expense" ? "Say what the money was spent on." : "Say what this money is.";
    if (form.project === "new" && !form.newProject.trim())
      found.newProject = "Enter a name for the new project.";
    if (!form.account) found.account = "Choose one.";
    if (!form.date) found.date = "Choose the date.";
    else if (form.date < term!.starts_on || form.date > manilaDate())
      found.date = `Choose a date from ${formatDate(term!.starts_on)}, the first day of this term, up to today.`;
    if (file && file.size > maxReceipt) found.file = "Choose a file of at most 10 MB.";
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstError(event.currentTarget);
      return;
    }
    let projectId = form.project || null;
    let entry: Entry | undefined;
    const steps: Step[] = [];
    if (projectId === "new")
      steps.push({
        do: async () => {
          const added = await api<{ id: string }>("/api/admin/finance/project", {
            termId: term!.id,
            title: form.newProject.trim(),
            eventContentId: null,
            publicAttribution: null,
          });
          projectId = added.id;
          // A second try must not add the project again.
          setForm((old) => ({ ...old, project: added.id, newProject: "" }));
        },
      });
    const description = correcting ? "Balance correction" : form.description.trim();
    steps.push({
      failed: `The project was added, but the ${name} was not saved.`,
      do: async () => {
        const answer = await api<Entry>("/api/admin/finance/entry", {
          idempotencyKey: key.current,
          kind: type === "income" ? form.kind : correcting ? "adjustment" : "expense",
          entryDate: form.date,
          amountCentavos: amount,
          description,
          category: form.category.trim() || null,
          accountId: form.account,
          projectId,
          relatedEntryId: null,
          direction: correcting ? form.direction : null,
          reason: correcting ? form.reason.trim() : null,
        });
        // An earlier try can have been saved although its answer never arrived.
        if (
          answer.amount_centavos !== amount ||
          answer.description !== description ||
          answer.entry_date !== form.date
        )
          throw new ApiError(
            409,
            "An earlier try was already saved with different details. Open Money in and out to check it before recording again.",
          );
        entry = answer;
        saved.current = true;
      },
    });
    if (file)
      steps.push({
        failed: `The ${name} was saved, but the receipt was not added. You can add it below.`,
        do: () => {
          const data = new FormData();
          data.set("file", file);
          data.set("entryId", entry!.id);
          return api("/api/admin/finance/receipt", data);
        },
      });
    if (solo)
      steps.push({
        failed: `The ${name} was saved, but it does not count in the balance yet. Confirm it below.`,
        do: () =>
          api("/api/admin/finance/entry/review", {
            entryId: entry!.id,
            decision: "verified",
            reason: null,
          }),
      });
    const outcome = await run(steps, () => ({
      text: solo
        ? "Saved and counted in the balance."
        : "Saved. It counts in the balance once a second person confirms it.",
      next: correcting
        ? { label: "Check the balance again", to: back }
        : {
            label: `Record another ${name === "income" ? "income" : "expense"}`,
            to: financeAt({ view: "money", id: type, ...(project && { project }) }),
          },
    }));
    if (outcome === "done")
      finish(project ? financeAt({ view: "projects", id: project }) : financeAt({ view: "money" }));
    else if (entry) finish(financeAt({ view: "money", id: entry.id }));
  }

  return (
    <>
      <BackLink to={back}>
        {correcting ? "Check the balance" : project ? "Back to the project" : "Money in and out"}
      </BackLink>
      <h1 tabIndex={-1}>{title}</h1>
      {correcting && (
        <p>
          Use this only when you have looked for the missing record and cannot find it. It stays in
          the history with your reason.
        </p>
      )}
      <form className="admin-short-form" onSubmit={(e) => void submit(e)} noValidate>
        <fieldset disabled={busy}>
          {correcting && (
            <Field label="What is wrong?" required>
              {(id) => (
                <select
                  id={id}
                  value={form.direction}
                  onChange={(e) => set("direction")(e.target.value)}
                >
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
                <select
                  id={id}
                  {...state}
                  value={form.kind}
                  onChange={(e) => set("kind")(e.target.value)}
                >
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
          <Field label="Is it for a project?">
            {(id) => (
              <select id={id} value={form.project} onChange={(e) => set("project")(e.target.value)}>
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
          {accounts.length > 1 && (
            <Field
              label={
                correcting
                  ? "Where is the difference?"
                  : type === "expense"
                    ? "Paid from"
                    : "Received in"
              }
              required
              error={errors.account}
            >
              {(id, state) => (
                <select
                  id={id}
                  {...state}
                  value={form.account}
                  onChange={(e) => set("account")(e.target.value)}
                >
                  <option value="">Choose one</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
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
              {busy ? "Saving…" : save}
            </Button>
          </div>
          {!solo && <p className="admin-help">A second person confirms this before it counts.</p>}
        </fieldset>
      </form>
    </>
  );
}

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
