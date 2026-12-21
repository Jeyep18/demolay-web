import type { FinanceReport } from "./public-snapshot.ts";
import { manilaDate } from "./chapter-events.ts";

export const formatMoney = (centavos: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: centavos % 100 === 0 ? 0 : 2,
  }).format(centavos / 100);
export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-PH", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "Asia/Manila",
  }).format(new Date(`${iso}T00:00:00+08:00`));
export const periodLabel = (report: FinanceReport) =>
  `${formatDate(report.term.starts_on)} – ${formatDate(report.term.ends_on)}`;
export const entryKinds: Record<string, string> = {
  sponsor: "Sponsorship",
  fundraising: "Fundraising",
  dues: "Dues",
  donation: "Donation",
  other_income: "Other income",
  expense: "Expense",
  refund: "Refund",
  reversal: "Reversal",
  adjustment: "Adjustment",
};
export function budgetVariance(budget: number | null, spent: number) {
  if (budget === null) return { label: "Budget not provided", over: null, percent: null };
  const over = spent - budget;
  return {
    label: over > 0 ? "Over budget" : over === 0 ? "On budget" : "Within budget",
    over,
    percent: budget === 0 ? null : (over / budget) * 100,
  };
}
type ReportProject = FinanceReport["projects"][number];
// A project's lines: expenses, and money returned to it (refunds, reversals) as negative amounts.
export function projectLines(report: FinanceReport, project: ReportProject) {
  return [
    ...report.expenses.filter((line) => line.project_id === project.id),
    ...report.income
      .filter((line) => line.project_id === project.id)
      .map((line) => ({ ...line, amount_centavos: -line.amount_centavos })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}
export function termSummary(report: FinanceReport) {
  const budgets = report.projects.map((p) => p.approved_budget_centavos);
  const spent = report.projects.reduce((sum, p) => sum + p.net_spent_centavos, 0);
  const total = (
    lines: FinanceReport["income"],
    key: (line: FinanceReport["income"][number]) => string,
  ) => {
    const totals = new Map<string, number>();
    for (const line of lines)
      totals.set(key(line), (totals.get(key(line)) ?? 0) + line.amount_centavos);
    return [...totals];
  };
  return {
    ...report.totals,
    spent,
    knownBudget: budgets.reduce<number>((sum, b) => sum + (b ?? 0), 0),
    budgetComplete: budgets.length > 0 && budgets.every((b) => b !== null),
    expensesByCategory: total(report.expenses, (line) => line.category ?? "Uncategorized"),
  };
}
export function eventFinanceSummary(slug: string, reports: readonly FinanceReport[]) {
  const records = reports.flatMap((report) =>
    report.projects
      .filter((project) => project.event?.slug === slug)
      .map((project) => ({
        report,
        project,
        items: projectLines(report, project),
        spent: project.net_spent_centavos,
        ...budgetVariance(project.approved_budget_centavos, project.net_spent_centavos),
      })),
  );
  if (!records.length) return null;
  const spent = records.reduce((sum, record) => sum + record.spent, 0);
  const budget = records.every((r) => r.project.approved_budget_centavos !== null)
    ? records.reduce((sum, r) => sum + r.project.approved_budget_centavos!, 0)
    : null;
  const categories = new Map<string, number>();
  for (const record of records)
    for (const item of record.items)
      if (item.kind === "expense")
        categories.set(
          item.category ?? "Uncategorized",
          (categories.get(item.category ?? "Uncategorized") ?? 0) + item.amount_centavos,
        );
  return {
    records,
    report: records[0]!.report,
    spent,
    budget,
    categories: [...categories],
    ...budgetVariance(budget, spent),
  };
}
// The published report whose term contains the date, if any.
export const reportForDate = (iso: string, reports: readonly FinanceReport[]) =>
  reports.find((r) => r.term.starts_on <= iso && iso <= r.term.ends_on);
export function eventStatus(
  event: { state: "planned" | "completed"; iso: string },
  today = manilaDate(),
) {
  if (event.state === "completed") return "Completed";
  return event.iso >= today ? "Upcoming" : "Date passed · report pending";
}
