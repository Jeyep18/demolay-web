import assert from "node:assert/strict";
import { test } from "node:test";
import {
  events,
  articles,
  leaders,
  terms,
  income,
  projects,
  expenses,
  reportAsOf,
} from "../src/data/public-content.ts";
import {
  balanceTimeline,
  budgetVariance,
  closingLabel,
  entryGroups,
  eventStatus,
  formatDate,
  formatMoney,
  periodLabel,
  projectFunds,
  termSummary,
  eventFinanceSummary,
} from "../src/lib/finance.ts";
import { upgradeContent, upgradeSnapshot } from "./legacy-fixtures.ts";
import { readPublicSnapshot, snapshotSchema } from "../src/lib/public-snapshot.ts";
import { reportPayloadSchema } from "../src/lib/cms-schema.ts";
import { reportSlug, selectedReport } from "../src/lib/report-period.ts";

// The sample fixtures use the older half-year term format; the visitor reads them after conversion.
const record = (kind, slug, title, payload) => ({
  id: crypto.randomUUID(),
  kind,
  slug,
  title,
  payload,
  media_ids: [],
});
const legacy = {
  revision: null,
  media: [],
  content: [
    ...events.map(({ slug, title, photoIndices: _p, sections, ...payload }) =>
      record("event", slug, title, {
        ...payload,
        sections: sections.map(({ photoIndex: _i, ...section }) => section),
      }),
    ),
    ...leaders.map(({ photoIndices: _p, ...payload }, i) =>
      record("officer", `officer-${i}`, payload.name, payload),
    ),
  ],
  finance: terms.map((term) => ({
    term,
    projects: projects.filter((p) => p.termId === term.id),
    income: income.filter((i) => i.termId === term.id),
    expenses: expenses.filter((e) =>
      projects.some((p) => p.id === e.projectId && p.termId === term.id),
    ),
  })),
};
const site = readPublicSnapshot(snapshotSchema.parse(upgradeSnapshot(legacy)));
const { reports } = site;

test("activity summaries include fundraising once and preserve unknown and zero budgets", () => {
  for (const report of reports) {
    const activities = site.events
      .filter((e) => report.term.starts_on <= e.iso && e.iso <= report.term.ends_on)
      .map((event) => eventFinanceSummary(event.slug, reports))
      .filter(Boolean);
    const summary = termSummary(report);
    assert.equal(
      activities.reduce((sum, a) => sum + a.spent, 0),
      summary.spent,
    );
    assert.equal(
      activities.reduce((sum, a) => sum + a.budget, 0),
      summary.knownBudget,
    );
    for (const activity of activities)
      assert.equal(
        activity.categories.reduce((sum, [, amount]) => sum + amount, 0),
        activity.spent,
      );
  }
  assert.equal(eventFinanceSummary("community-reading-day", reports), null);
  assert.equal(eventFinanceSummary("unknown", reports), null);
  assert.equal(termSummary({ ...reports[0], projects: [] }).budgetComplete, false);
  const report = reports[0];
  const project = report.projects[0];
  const only = (budget) => [
    { ...report, projects: [{ ...project, approved_budget_centavos: budget }] },
  ];
  assert.equal(eventFinanceSummary(project.event.slug, only(null)).budget, null);
  assert.equal(eventFinanceSummary(project.event.slug, only(null)).over, null);
  const zero = eventFinanceSummary(project.event.slug, only(0));
  assert.equal(zero.percent, null);
  assert.equal(zero.label, "Over budget");
});

test("fixture references, dates and money stay coherent", () => {
  assert.equal(events.length, 4);
  assert.equal(events.filter((event) => event.state === "completed").length, 2);
  assert.equal(new Set(events.map((event) => event.slug)).size, 4);
  for (const collection of [terms, income, projects, expenses])
    assert.equal(new Set(collection.map((row) => row.id)).size, collection.length);
  for (const event of events) {
    assert.ok(terms.some((term) => term.id === event.termId));
    assert.equal(
      event.termId,
      `${event.iso.slice(0, 4)}-${Number(event.iso.slice(5, 7)) <= 6 ? "A" : "B"}`,
    );
  }
  for (const project of projects)
    assert.ok(
      events.some((event) => event.slug === project.eventSlug && event.termId === project.termId),
    );
  for (const entry of expenses) {
    assert.ok(projects.some((project) => project.id === entry.projectId));
    assert.ok(Number.isSafeInteger(entry.amount) && entry.amount >= 0);
    assert.ok(entry.date <= reportAsOf);
  }
  for (const entry of income) {
    assert.ok(terms.some((term) => term.id === entry.termId));
    assert.ok(Number.isSafeInteger(entry.amount) && entry.amount >= 0);
    assert.ok(entry.date <= reportAsOf);
  }
  for (const leader of leaders)
    assert.ok(
      events.some(
        (event) =>
          event.slug === leader.eventSlug &&
          event.termId === leader.termId &&
          event.state === "completed",
      ),
    );
  assert.deepEqual(
    articles.map((article) => article.slug),
    ["constitution-day", "seven-cardinal-virtues", "inside-the-lodge-room", "on-service"],
  );
});
test("cash reconciles and carryovers are not counted as income", () => {
  assert.deepEqual(
    reports.map((r) => r.totals.closing),
    [1850000, 2570000, 3360000],
  );
  reports.forEach((report, index) => {
    const t = report.totals;
    assert.equal(t.closing, t.opening + t.income - t.expenses);
    if (index > 0) assert.equal(t.opening, reports[index - 1].totals.closing);
  });
  assert.equal(reports[2].totals.income, 1100000);
  assert.equal(termSummary(reports[2]).spent, 310000);
});
test("the balance chart ends at the closing balance and groups add up to the totals", () => {
  for (const report of reports) {
    const days = balanceTimeline(report);
    assert.equal(days.at(-1).balance, report.totals.closing);
    assert.equal(
      days.flatMap((d) => d.entries).length,
      report.income.length + report.expenses.length,
    );
    assert.deepEqual(
      days.map((d) => d.date),
      [...new Set(days.map((d) => d.date))].sort(),
    );
    const groups = entryGroups(report.expenses, (line) => line.category);
    assert.equal(
      groups.reduce((sum, g) => sum + g.amount, 0),
      report.totals.expenses,
    );
    assert.ok(groups.every((g, i) => i === 0 || groups[i - 1].amount >= g.amount));
  }
});
test("money an event raises never reduces what it spent, and refunds do", () => {
  const line = (kind, amount_centavos) => ({
    ...reports[0].expenses[0],
    kind,
    amount_centavos,
    project_id: "p",
  });
  const project = {
    ...reports[0].projects[0],
    id: "p",
    net_spent_centavos: 1000 - 100 - 1500 + 200,
  };
  const report = {
    ...reports[0],
    projects: [project],
    expenses: [line("expense", 1000), line("reversal", 200)],
    income: [line("refund", 100), line("fundraising", 1500)],
  };
  const funds = projectFunds(report, project);
  assert.equal(funds.cost, 900);
  assert.equal(funds.raised, 1300);
  const total = (lines) => lines.reduce((sum, l) => sum + l.amount_centavos, 0);
  assert.equal(total(funds.costLines), funds.cost);
  assert.equal(total(funds.raisedLines), funds.raised);
  assert.equal(eventFinanceSummary(project.event.slug, [report]).spent, 900);
});
test("overspending, zero allocations and absent budgets remain distinct", () => {
  const workshop = reports.flatMap((r) => r.projects).find((p) => p.id === "leadership-workshop");
  const variance = budgetVariance(workshop.approved_budget_centavos, workshop.net_spent_centavos);
  assert.equal(variance.over, 200000);
  assert.equal(variance.percent, 20);
  assert.equal(budgetVariance(100, 100).label, "On budget");
  assert.equal(budgetVariance(0, 0).label, "On budget");
  assert.deepEqual(budgetVariance(null, 500), {
    label: "Budget not provided",
    over: null,
    percent: null,
  });
  assert.equal(budgetVariance(0, 500).label, "Over budget");
  assert.equal(budgetVariance(0, 500).percent, null);
  assert.equal(
    reports.flatMap((r) => r.projects).filter((p) => p.event?.slug === "community-reading-day")
      .length,
    0,
  );
  assert.equal(
    reports.find((r) => r.slug === "2025-term-a"),
    undefined,
  );
});
test("date passing does not manufacture completion and PHP uses centavos", () => {
  const planned = events.find((event) => event.slug === "brotherhood-benefit-night");
  assert.equal(eventStatus(planned, "2026-10-15"), "Upcoming");
  assert.equal(eventStatus(planned, "2026-11-16"), "Date passed · report pending");
  assert.equal(eventStatus(events[0], "2026-10-15"), "Completed");
  assert.equal(formatDate("2026-11-15"), "November 15, 2026");
  assert.equal(formatMoney(12345), "₱123.45");
});

test("legacy conversion: half-year dates, officer labels, events without termId", () => {
  assert.deepEqual(
    reports.map((r) => [r.slug, r.term.starts_on, r.term.ends_on, r.basis]),
    [
      ["2025-term-b", "2025-07-01", "2025-12-31", "imported_historical"],
      ["2026-term-a", "2026-01-01", "2026-06-30", "imported_historical"],
      ["2026-term-b", "2026-07-01", "2026-12-31", "imported_historical"],
    ],
  );
  assert.equal(site.leaders[0].term, "2025 Term B");
  assert.ok(site.events.every((e) => !("termId" in e)));
  const article = record("article", "a", "A", { termId: "kept" });
  assert.equal(upgradeContent(article), article, "only events and officers change");
  const converted = upgradeSnapshot(legacy);
  assert.deepEqual(upgradeSnapshot(converted), converted, "conversion runs once");
  assert.equal(reportSlug("2026–2027 Term"), "2026-2027-term");
});
test("a term in progress is dated, and only then has no end", () => {
  const base = {
    slug: "now",
    label: "Now",
    basis: "verified_ledger",
    totals: { opening: 100, income: 0, expenses: 0, closing: 100 },
    projects: [],
    income: [],
    expenses: [],
  };
  const open = {
    ...base,
    as_of: "2026-12-23",
    term: { label: "Now", starts_on: "2026-07-01", ends_on: null },
  };
  assert.equal(periodLabel(open), "July 1, 2026 – December 23, 2026");
  assert.equal(closingLabel(open), "Left as of December 23, 2026");
  const { slug, label, basis, ...payload } = open;
  assert.ok(reportPayloadSchema.safeParse(payload).success);
  const { as_of, ...undated } = payload;
  assert.ok(!reportPayloadSchema.safeParse(undated).success);
  const ended = { ...payload.term, ends_on: "2026-12-31" };
  assert.ok(!reportPayloadSchema.safeParse({ ...payload, term: ended }).success);
  assert.ok(reportPayloadSchema.safeParse({ ...undated, term: ended }).success);
});
test("report links resolve only published reports, including older half-year links", () => {
  const slugs = ["2025-term-b", "2026-term-a", "2026-2027-term"];
  assert.equal(selectedReport([]), undefined);
  assert.equal(selectedReport(slugs), "2026-2027-term");
  assert.equal(selectedReport(slugs, "2026-term-a"), "2026-term-a");
  assert.equal(selectedReport(slugs, "A", 2026), "2026-term-a");
  assert.equal(selectedReport(slugs, "B", "2025"), "2025-term-b");
  assert.equal(selectedReport(slugs, "B", 2028), undefined);
  assert.equal(selectedReport(slugs, undefined, 2026), undefined);
  assert.equal(selectedReport(slugs, "unavailable"), undefined);
});
