// Converts the Supabase public snapshot to the Neon format (Phase 6). The visitor reads only the Neon
// format; this keeps today's Supabase snapshot working until cutover, and the Phase 10 import uses the
// same conversion for imported historical reports.
import { z } from "zod";
import { financePayloadSchema } from "./cms-schema.ts";

type LegacyReport = z.infer<typeof financePayloadSchema>;
type Record_ = { id: string; kind: string; slug: string; title: string; payload: unknown };

// Owner decision: Term A runs 1 January–30 June and Term B 1 July–31 December.
export const legacyTermLabel = (termId: string) => `${termId.slice(0, 4)} Term ${termId.slice(-1)}`;

export function upgradeContent<T extends Record_>(record: T): T {
  const payload = record.payload as { termId?: unknown } | null;
  if (!payload || typeof payload !== "object" || !("termId" in payload)) return record;
  const { termId, ...rest } = payload;
  if (record.kind === "event") return { ...record, payload: rest };
  if (record.kind === "officer")
    return { ...record, payload: { ...rest, term: legacyTermLabel(String(termId)) } };
  return record;
}

export function convertLegacyReport(input: unknown, content: readonly Record_[]) {
  const report: LegacyReport = financePayloadSchema.parse(input);
  const { term } = report;
  const label = legacyTermLabel(term.id);
  const income = report.income.reduce((sum, line) => sum + line.amount, 0);
  const expenses = report.expenses.reduce((sum, line) => sum + line.amount, 0);
  const event = (slug: string) => {
    const record = content.find((r) => r.kind === "event" && r.slug === slug);
    const date = (record?.payload as { iso?: string } | undefined)?.iso;
    return record && date ? { id: record.id, slug, title: record.title, date } : null;
  };
  return {
    id: `legacy-${term.id}`,
    label,
    basis: "imported_historical" as const,
    version: 1,
    approved_at: null,
    payload: {
      term: {
        label,
        starts_on: `${term.year}-${term.half === "A" ? "01-01" : "07-01"}`,
        ends_on: `${term.year}-${term.half === "A" ? "06-30" : "12-31"}`,
      },
      totals: {
        opening: term.opening,
        income,
        expenses,
        closing: term.opening + income - expenses,
      },
      projects: report.projects.map((p) => ({
        id: p.id,
        title: p.title,
        attribution: null,
        approved_budget_centavos: p.proposed,
        net_spent_centavos: report.expenses
          .filter((line) => line.projectId === p.id)
          .reduce((sum, line) => sum + line.amount, 0),
        event: event(p.eventSlug),
      })),
      income: report.income.map((line) => ({
        date: line.date,
        kind: line.kind,
        description: line.description,
        category: null,
        amount_centavos: line.amount,
        project_id: null,
      })),
      expenses: report.expenses.map((line) => ({
        date: line.date,
        kind: "expense",
        description: line.description,
        category: line.category,
        amount_centavos: line.amount,
        project_id: line.projectId,
      })),
    },
  };
}

// Converts only what is still in the Supabase format, so a mixed or already converted snapshot passes.
export function upgradeSnapshot(input: unknown): unknown {
  const snapshot = input as { content?: Record_[]; finance?: unknown[] };
  if (!snapshot || !Array.isArray(snapshot.content) || !Array.isArray(snapshot.finance))
    return input;
  const content = snapshot.content.map(upgradeContent);
  return {
    ...snapshot,
    content,
    finance: snapshot.finance.map((item) =>
      item && typeof item === "object" && "term" in item
        ? convertLegacyReport(item, content)
        : item,
    ),
  };
}
