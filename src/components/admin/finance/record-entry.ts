import { formatDate } from "../../../lib/finance.ts";
import { ApiError } from "../api-error.ts";
import { centavosToPesos } from "../money.ts";
import type { Api } from "../shared";
import type { Counts, Step } from "./context";
import {
  incomeKinds,
  parseAmount,
  recordedBalance,
  type Account,
  type Entry,
  type Overview,
  type Term,
} from "./finance-data.ts";

export type RecordType = "expense" | "income" | "correction";
const maxReceipt = 10 * 1024 * 1024;

function countedDifference({
  accounts,
  openTerm,
  counts,
  entries,
}: {
  accounts: Account[];
  openTerm: Term | undefined;
  counts: Counts;
  entries: Entry[];
}) {
  const amounts = accounts.map((a) => parseAmount(counts.amounts[a.id] ?? "", { zero: true }));
  if (!openTerm || !amounts.length || amounts.some((a) => a === null)) return 0;
  const counted = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  return counted - recordedBalance(openTerm, entries, counts.date);
}

export function startRecord({
  type,
  overview,
  openTerm,
  counts,
  from,
  project,
  today,
}: {
  type: RecordType;
  overview: Pick<Overview, "accounts" | "entries" | "projects">;
  openTerm: Term | undefined;
  counts: Counts;
  from: string | undefined;
  project: string | undefined;
  today: string;
}) {
  const accounts = overview.accounts.filter((a) => a.active);
  const copied = overview.entries.find((e) => e.id === from);
  const difference = countedDifference({ accounts, openTerm, counts, entries: overview.entries });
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
    date: copied?.entry_date ?? (correcting && difference ? counts.date : today),
    category: copied?.category ?? "",
    direction: difference < 0 ? "out" : "in",
    reason: "",
  };

  return { accounts, blank };
}

export type RecordFields = ReturnType<typeof startRecord>["blank"];
export type RecordErrors = Partial<Record<keyof RecordFields | "file", string>>;
type RecordInput = { type: RecordType; form: RecordFields; file: File | undefined };

export function validateRecord({
  type,
  form,
  file,
  startsOn,
  today,
}: RecordInput & { startsOn: string; today: string }) {
  const correcting = type === "correction";
  const amount = parseAmount(form.amount);
  const found: RecordErrors = {};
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
  else if (form.date < startsOn || form.date > today)
    found.date = `Choose a date from ${formatDate(startsOn)}, the first day of this term, up to today.`;
  if (file && file.size > maxReceipt) found.file = "Choose a file of at most 10 MB.";

  return { amount, errors: found };
}

type SaveRecord = RecordInput & {
  api: Api;
  termId: string;
  amount: number;
  idempotencyKey: string;
  solo: boolean;
  onProjectAdded: (fields: Pick<RecordFields, "project" | "newProject">) => void;
  onSaved: (id: string) => void;
};

export function recordSteps(input: SaveRecord): Step[] {
  const { type, form, file, api, termId, amount, idempotencyKey, solo, onProjectAdded, onSaved } =
    input;
  const correcting = type === "correction";
  let projectId = form.project || null;
  let entry: Entry | undefined;
  const steps: Step[] = [];
  if (projectId === "new")
    steps.push({
      do: async () => {
        const added = await api<{ id: string }>("/api/admin/finance/project", {
          termId,
          title: form.newProject.trim(),
          eventContentId: null,
          publicAttribution: null,
        });
        projectId = added.id;
        onProjectAdded({ project: added.id, newProject: "" });
      },
    });
  const description = correcting ? "Balance correction" : form.description.trim();
  steps.push({
    failed: `The project was added, but the ${type} was not saved.`,
    do: async () => {
      const answer = await api<Entry>("/api/admin/finance/entry", {
        idempotencyKey,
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
      onSaved(answer.id);
    },
  });
  if (file)
    steps.push({
      failed: `The ${type} was saved, but the receipt was not added. You can add it below.`,
      do: () => {
        const data = new FormData();
        data.set("file", file);
        data.set("entryId", entry!.id);
        return api("/api/admin/finance/receipt", data);
      },
    });
  if (solo)
    steps.push({
      failed: `The ${type} was saved, but it does not count in the balance yet. Confirm it below.`,
      do: () =>
        api("/api/admin/finance/entry/review", {
          entryId: entry!.id,
          decision: "verified",
          reason: null,
        }),
    });

  return steps;
}
