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
// The last day a report covers: its "as of" date while the term is open, otherwise the end of the term.
export const reportEnd = (report: FinanceReport) => report.as_of ?? report.term.ends_on!;
export const periodLabel = (report: FinanceReport) =>
  `${formatDate(report.term.starts_on)} – ${formatDate(reportEnd(report))}`;
export const closingLabel = (report: FinanceReport) =>
  report.as_of ? `Left as of ${formatDate(report.as_of)}` : "Left at the end of the term";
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
const corrections = ["refund", "reversal"];
// What a project cost and what it raised. Refunds and reversals reduce the side they correct.
export function projectFunds(report: FinanceReport, project: ReportProject) {
  const own = (lines: readonly ReportLine[]) => lines.filter((l) => l.project_id === project.id);
  const negative = (line: ReportLine) => ({ ...line, amount_centavos: -line.amount_centavos });
  const returned = (line: ReportLine) => [...corrections, "adjustment"].includes(line.kind);
  const income = own(report.income);
  const expenses = own(report.expenses);
  const byDate = (a: ReportLine, b: ReportLine) => a.date.localeCompare(b.date);
  const costLines = [
    ...expenses.filter((l) => !corrections.includes(l.kind)),
    ...income.filter(returned).map(negative),
  ].sort(byDate);
  const raisedLines = [
    ...income.filter((l) => !returned(l)),
    ...expenses.filter((l) => corrections.includes(l.kind)).map(negative),
  ].sort(byDate);
  const raised = raisedLines.reduce((sum, line) => sum + line.amount_centavos, 0);
  return { costLines, raisedLines, raised, cost: project.net_spent_centavos + raised };
}
export function termSummary(report: FinanceReport) {
  const budgets = report.projects.map((p) => p.approved_budget_centavos);
  return {
    ...report.totals,
    spent: report.projects.reduce((sum, p) => sum + projectFunds(report, p).cost, 0),
    knownBudget: budgets.reduce<number>((sum, b) => sum + (b ?? 0), 0),
    budgetComplete: budgets.length > 0 && budgets.every((b) => b !== null),
  };
}
type ReportLine = FinanceReport["income"][number];
// Lines grouped under a label, largest total first.
export function entryGroups(lines: readonly ReportLine[], label: (line: ReportLine) => string) {
  const groups = new Map<string, ReportLine[]>();
  for (const line of lines) groups.set(label(line), [...(groups.get(label(line)) ?? []), line]);
  return [...groups]
    .map(([name, items]) => ({
      label: name,
      lines: items,
      amount: items.reduce((sum, line) => sum + line.amount_centavos, 0),
    }))
    .sort((a, b) => b.amount - a.amount);
}
// One point per day with entries; the last balance equals the closing balance.
export function balanceTimeline(report: FinanceReport) {
  const titles = new Map(report.projects.map((p) => [p.id, p.title]));
  const lines = [
    ...report.income.map((line) => ({ ...line, change: line.amount_centavos })),
    ...report.expenses.map((line) => ({ ...line, change: -line.amount_centavos })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  let balance = report.totals.opening;
  const days: {
    date: string;
    change: number;
    balance: number;
    entries: ((typeof lines)[number] & { balance: number; project: string | undefined })[];
  }[] = [];
  for (const line of lines) {
    balance += line.change;
    if (days.at(-1)?.date !== line.date)
      days.push({ date: line.date, change: 0, balance, entries: [] });
    const day = days.at(-1)!;
    day.change += line.change;
    day.balance = balance;
    day.entries.push({ ...line, balance, project: titles.get(line.project_id ?? "") });
  }
  return days;
}
export function eventFinanceSummary(slug: string, reports: readonly FinanceReport[]) {
  const records = reports.flatMap((report) =>
    report.projects
      .filter((project) => project.event?.slug === slug)
      .map((project) => ({ report, project, ...projectFunds(report, project) })),
  );
  if (!records.length) return null;
  const spent = records.reduce((sum, record) => sum + record.cost, 0);
  const budget = records.every((r) => r.project.approved_budget_centavos !== null)
    ? records.reduce((sum, r) => sum + r.project.approved_budget_centavos!, 0)
    : null;
  const categories = new Map<string, number>();
  for (const record of records)
    for (const item of record.costLines)
      if (item.kind === "expense")
        categories.set(
          item.category ?? "Uncategorized",
          (categories.get(item.category ?? "Uncategorized") ?? 0) + item.amount_centavos,
        );
  return {
    records,
    report: records[0]!.report,
    spent,
    raised: records.reduce((sum, record) => sum + record.raised, 0),
    budget,
    categories: [...categories].sort((a, b) => b[1] - a[1]),
    ...budgetVariance(budget, spent),
  };
}
// The published report whose term contains the date, if any.
export const reportForDate = (iso: string, reports: readonly FinanceReport[]) =>
  reports.find((r) => r.term.starts_on <= iso && iso <= reportEnd(r));
export function eventStatus(
  event: { state: "planned" | "completed"; iso: string },
  today = manilaDate(),
) {
  if (event.state === "completed") return "Completed";
  return event.iso >= today ? "Upcoming" : "Date passed · report pending";
}
