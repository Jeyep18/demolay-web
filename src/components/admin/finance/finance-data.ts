// Types and arithmetic for the finance screens. The server decides every permission and total that
// is saved; these figures only help a person see where they stand before saving.
import { pesosToCentavos } from "../../../lib/cms-schema.ts";
import { centavosToPesos } from "../money.ts";

export type Totals = { opening: number; income: number; expenses: number; closing: number };
export type Term = {
  id: string;
  label: string;
  starts_on: string;
  ends_on: string | null;
  status: "open" | "closed";
  opening_centavos: number;
  opening_basis: string;
  totals: Totals;
};
export type Account = { id: string; name: string; kind: string; active: boolean };
export type Project = {
  id: string;
  title: string;
  event_content_id: string | null;
  public_attribution: string | null;
  attribution_approved: boolean;
  mine: boolean;
  proposed_centavos: number | null;
  approved_centavos: number | null;
  proposal_pending: boolean | null;
  proposed_by_me: boolean | null;
};
export type Entry = {
  id: string;
  account_id: string;
  project_id: string | null;
  entry_date: string;
  direction: "in" | "out";
  kind: string;
  amount_centavos: number;
  description: string;
  category: string | null;
  related_entry_id: string | null;
  reason: string | null;
  state: "pending" | "verified" | "rejected";
  mine: boolean;
  receipts: { id: string; content_type: string; bytes: number }[];
};
export type Check = {
  id: string;
  as_of: string;
  statement_centavos: number;
  ledger_centavos: number;
  difference_centavos: number;
  note: string | null;
  mine: boolean;
  reviewed: boolean;
};
type Line = {
  date: string;
  kind: string;
  description: string;
  category: string | null;
  amount_centavos: number;
};
export type Report = {
  id: string;
  label: string;
  version: number;
  correction_reason: string | null;
  mine: boolean;
  approved: boolean;
  publication: "pending" | "published" | "failed" | "withdrawn" | null;
  payload: {
    // Set while the term was open: a progress report, with the date of its figures.
    as_of?: string;
    totals: Totals;
    projects: { id: string; title: string; net_spent_centavos: number }[];
    income: Line[];
    expenses: Line[];
  };
};
export type Overview = {
  independent_review: boolean;
  accounts: Account[];
  terms: Term[];
  term_id: string | null;
  projects: Project[];
  entries: Entry[];
  events: { id: string; slug: string; title: string; date: string }[];
  reconciliations: Check[];
  reports: Report[];
};

export function overviewPath(termId: string | undefined, newestFirst: Pick<Term, "id">[]) {
  const isNewest = !termId || termId === newestFirst[0]?.id;
  return isNewest ? "/api/admin/finance" : `/api/admin/finance?term=${termId}`;
}

export const incomeKinds: Record<string, string> = {
  dues: "Dues",
  donation: "Donation",
  sponsor: "Sponsorship",
  fundraising: "Fundraising",
  other_income: "Something else",
};
export const kindLabels: Record<string, string> = {
  ...incomeKinds,
  other_income: "Other income",
  expense: "Expense",
  refund: "Money returned",
  reversal: "Cancelled entry",
  adjustment: "Balance correction",
};

export const peso = (centavos: number | null | undefined) =>
  centavos == null
    ? "—"
    : `${centavos < 0 ? "−" : ""}₱${Number(centavosToPesos(Math.abs(centavos))).toLocaleString(
        "en-PH",
        { minimumFractionDigits: 2 },
      )}`;

// Accepts what people copy from a receipt or an app, such as "₱1,250.50".
export function parseAmount(input: string, { zero = false } = {}): number | null {
  const text = input.replace(/[₱\s]/g, "");
  if (text.includes(",") && !/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(text)) return null;
  try {
    const amount = pesosToCentavos(text.replaceAll(",", ""));
    return amount > 0 || zero ? amount : null;
  } catch {
    return null;
  }
}

const signed = (entry: Pick<Entry, "direction" | "amount_centavos">) =>
  entry.direction === "in" ? entry.amount_centavos : -entry.amount_centavos;

// The balance the records show at the end of a day. Matches the figure the server saves.
export const recordedBalance = (term: Term, entries: Entry[], asOf: string) =>
  entries
    .filter((e) => e.state === "verified" && e.entry_date <= asOf)
    .reduce((sum, e) => sum + signed(e), term.opening_centavos);

// Same rule as the published term report: money out minus money in, counted entries only.
export function projectMoney(project: Project, entries: Entry[]) {
  const own = entries.filter((e) => e.project_id === project.id && e.state === "verified");
  const spent = -own.reduce((sum, e) => sum + signed(e), 0);
  const budget = project.approved_centavos;
  return {
    spent,
    received: own.filter((e) => e.kind in incomeKinds).reduce((s, e) => s + e.amount_centavos, 0),
    budget,
    left: budget === null ? null : budget - spent,
  };
}

// A counted cancellation takes the whole original back out of the balance.
export const isCancelled = (entry: Entry, entries: Entry[]) =>
  entries.some(
    (e) => e.related_entry_id === entry.id && e.kind === "reversal" && e.state === "verified",
  );

// How much of a counted entry has not been cancelled or returned yet.
export const uncorrected = (entry: Entry, entries: Entry[]) =>
  entries
    .filter((e) => e.related_entry_id === entry.id && e.state !== "rejected")
    .reduce((left, e) => left - e.amount_centavos, entry.amount_centavos);

// A checked balance that still equals the term's closing balance, so the term can close on its date.
export const closingChecks = (term: Term, checks: Check[]) =>
  checks.filter((c) => c.reviewed && c.statement_centavos === term.totals.closing);

// A later report takes the place of an earlier one on the website. A progress report also stays off
// after a later one was withdrawn; an earlier final report comes back.
export const isReplaced = (report: Report, reports: Report[]) =>
  reports.some(
    (later) =>
      later.version > report.version &&
      (later.publication === "published" ||
        later.publication === "pending" ||
        (!!report.payload.as_of && later.publication === "withdrawn")),
  );

// Why no progress report can be made today. The database refuses the same cases without saying why.
export const progressBlocked = (term: Term, entries: Entry[], today: string) =>
  term.starts_on > today
    ? `${term.label} has not started yet.`
    : entries.some((e) => e.state === "verified" && e.entry_date > today)
      ? "A confirmed record has a date in the future. Wait for that date, or fix the record."
      : undefined;
