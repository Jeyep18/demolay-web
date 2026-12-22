import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { z } from "zod";
import { selectedReport } from "@/lib/report-period";
import { PublicPage, PageIntro } from "@/components/PublicPage";
import { reports, events, photos, reportAsOf } from "@/data/content";
import {
  formatMoney,
  formatDate,
  periodLabel,
  termSummary,
  eventFinanceSummary,
  eventStatus,
  entryKinds,
} from "@/lib/finance";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const slugs = reports.map((report) => report.slug);
// ?term=<report slug>; ?year=2026&term=A keeps older links working.
const searchSchema = z.object({
  term: z.string().max(100).optional(),
  year: z.coerce.number().int().min(1900).max(2200).optional(),
});
export const Route = createFileRoute("/transparency/")({
  validateSearch: (search) => {
    const result = searchSchema.safeParse(search);
    return result.success ? result.data : { term: "unavailable" };
  },
  head: () => ({
    meta: [
      { title: "Financial Transparency · Naga City Chapter No. 120" },
      ...(reports.length === 0 ? [{ name: "robots", content: "noindex, follow" }] : []),
      {
        name: "description",
        content: "Verified term reports: funds received, project budgets and activity expenses.",
      },
    ],
  }),
  component: TransparencyPage,
});
function TransparencyPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  if (reports.length === 0) {
    return (
      <PublicPage>
        <PageIntro eyebrow="Naga City Chapter No. 120" title="Financial transparency">
          Financial reports will be published here after chapter review.
        </PageIntro>
        <div className="public-section back-links">
          <Link to="/">Return to the chapter homepage</Link>
        </div>
      </PublicPage>
    );
  }
  const slug = selectedReport(slugs, search.term, search.year);
  const report = reports.find((item) => item.slug === slug);
  const summary = report ? termSummary(report) : null;
  const percent =
    summary && summary.budgetComplete && summary.knownBudget > 0
      ? (summary.spent / summary.knownBudget) * 100
      : null;
  // Activities: the report's projects, then other events of the term without a financial record.
  const linked = new Set(report?.projects.map((p) => p.event?.slug).filter(Boolean));
  const otherEvents = report
    ? events.filter(
        (e) =>
          !linked.has(e.slug) && report.term.starts_on <= e.iso && e.iso <= report.term.ends_on,
      )
    : [];
  return (
    <PublicPage>
      <div className="finance-page-heading">
        <PageIntro eyebrow="Financial transparency" title="Purpose, accounted for.">
          A clear view of our resources, from the term’s budget to every verified project expense.
        </PageIntro>
        <div className="term-selector finance-filter">
          <div>
            <label id="period-label">Reporting period</label>
            <Select
              value={report?.slug ?? ""}
              onValueChange={(value) => void navigate({ search: { term: value }, hash: "" })}
            >
              <SelectTrigger aria-labelledby="period-label">
                <SelectValue placeholder="Choose a reporting period">{report?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent className="term-options">
                {reports.map((item) => (
                  <SelectItem key={item.slug} value={item.slug}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {reportAsOf && <p>Updated {formatDate(reportAsOf)} · Philippine time</p>}
        </div>
      </div>
      <section className="public-section finance-workspace">
        <noscript>
          <nav className="back-links" aria-label="Available terms">
            {reports.map((item) => (
              <Link key={item.slug} to="/transparency" search={{ term: item.slug }}>
                {item.label}
              </Link>
            ))}
          </nav>
        </noscript>
        {!report || !summary ? (
          <div className="missing-report">
            <h2>Report unavailable.</h2>
            <p>There are no records for this term. Choose another reporting period.</p>
          </div>
        ) : (
          <>
            <div className="finance-period">
              <div>
                <p className="chapter-eyebrow">{periodLabel(report)}</p>
                <h2>{report.label}</h2>
              </div>
              <span className="status-chip">
                {report.basis === "imported_historical"
                  ? "Earlier published report"
                  : "Verified ledger"}{" "}
                · {report.projects.length} projects
              </span>
            </div>
            <div className="finance-dashboard-card">
              <dl className="finance-metrics">
                <div>
                  <dt>Total project budget</dt>
                  <dd>
                    {summary.budgetComplete ? formatMoney(summary.knownBudget) : "Incomplete"}
                  </dd>
                  <small>Approved allocations</small>
                </div>
                <div>
                  <dt>Total project spending</dt>
                  <dd>{formatMoney(summary.spent)}</dd>
                  <small>Net of refunds</small>
                </div>
                <div>
                  <dt>
                    {summary.spent > summary.knownBudget ? "Over allocation" : "Unspent allocation"}
                  </dt>
                  <dd className={summary.spent > summary.knownBudget ? "over-budget" : ""}>
                    {summary.budgetComplete
                      ? formatMoney(Math.abs(summary.knownBudget - summary.spent))
                      : "Unavailable"}
                  </dd>
                  <small>Budget less actual spending</small>
                </div>
              </dl>
              <div className="budget-utilization">
                <div>
                  <span>Budget used</span>
                  <strong>
                    {percent === null ? "Percentage unavailable" : `${percent.toFixed(1)}%`}
                  </strong>
                </div>
                <div
                  className="budget-track"
                  role="img"
                  aria-label={
                    percent === null
                      ? "Budget utilization unavailable"
                      : `${percent.toFixed(1)} percent of approved budget spent`
                  }
                >
                  <span
                    className={percent !== null && percent > 100 ? "over" : ""}
                    style={{ width: `${Math.min(percent ?? 0, 100)}%` }}
                  />
                </div>
              </div>
              <div className="cash-strip">
                <span>
                  Closing balance <strong>{formatMoney(summary.closing)}</strong>
                </span>
                <p>
                  Opening {formatMoney(summary.opening)} + income {formatMoney(summary.income)} −
                  expenses {formatMoney(summary.expenses)}
                </p>
              </div>
            </div>
            <section className="finance-activities" aria-labelledby="activities-heading">
              <div className="finance-list-heading">
                <div>
                  <p className="chapter-eyebrow">Follow the spending</p>
                  <h2 id="activities-heading">Activities & projects</h2>
                </div>
                <p>Choose an activity for its expense breakdown.</p>
              </div>
              <div className="activity-column-labels" aria-hidden="true">
                <span>Activity</span>
                <span>Budget</span>
                <span>Spent</span>
                <span />
              </div>
              {report.projects.map((project) => {
                const event = events.find((e) => e.slug === project.event?.slug);
                const eventReport = event ? eventFinanceSummary(event.slug, reports) : null;
                const photo = event ? photos[event.photoIndices[0]!] : undefined;
                const contents = (
                  <>
                    <div className="activity-identity">
                      {photo && (
                        <img src={photo.src} width="80" height="80" alt="" loading="lazy" />
                      )}
                      <div>
                        {event && (
                          <span className="chapter-eyebrow">
                            {eventStatus(event)} · {formatDate(event.iso)}
                          </span>
                        )}
                        <h3>{event?.title ?? project.title}</h3>
                        {project.attribution && (
                          <span className="muted">{project.attribution}</span>
                        )}
                      </div>
                    </div>
                    <div className="activity-number">
                      <small>Budget</small>
                      <strong>
                        {project.approved_budget_centavos === null
                          ? "Not reported"
                          : formatMoney(project.approved_budget_centavos)}
                      </strong>
                    </div>
                    <div className="activity-number">
                      <small>Spent</small>
                      <strong>{formatMoney(project.net_spent_centavos)}</strong>
                    </div>
                    {event && <ArrowUpRight aria-hidden="true" />}
                  </>
                );
                return event && eventReport ? (
                  <Link
                    className="activity-row"
                    key={project.id}
                    to="/transparency/$slug"
                    params={{ slug: event.slug }}
                  >
                    {contents}
                  </Link>
                ) : (
                  <div className="activity-row" key={project.id}>
                    {contents}
                  </div>
                );
              })}
              {otherEvents.map((event) => (
                <Link
                  className="activity-row"
                  key={event.slug}
                  to="/events/$slug"
                  params={{ slug: event.slug }}
                >
                  <div className="activity-identity">
                    <div>
                      <span className="chapter-eyebrow">
                        {eventStatus(event)} · {formatDate(event.iso)}
                      </span>
                      <h3>{event.title}</h3>
                      <span className="muted">No financial record · View activity</span>
                    </div>
                  </div>
                  <div className="activity-number" />
                  <div className="activity-number" />
                  <ArrowUpRight aria-hidden="true" />
                </Link>
              ))}
            </section>
            <details className="funding-details">
              <summary>
                Income & expenses <span>View the supporting ledger</span>
              </summary>
              <div className="funding-grid">
                <div>
                  <h3>Received income</h3>
                  {report.income.map((item, index) => (
                    <div className="income-entry" key={index}>
                      <div>
                        <strong>{item.description}</strong>
                        <p>
                          {formatDate(item.date)} · {entryKinds[item.kind] ?? item.kind}
                        </p>
                      </div>
                      <span>{formatMoney(item.amount_centavos)}</span>
                    </div>
                  ))}
                  <p className="muted">
                    Opening cash is the previous term’s closing balance, not new income. Fundraising
                    receipts are gross.
                  </p>
                </div>
                <div>
                  <h3>Expenses by category</h3>
                  <dl className="ledger-list">
                    {summary.expensesByCategory.map(([category, amount]) => (
                      <div key={category}>
                        <dt>{category}</dt>
                        <dd>{formatMoney(amount)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            </details>
          </>
        )}
      </section>
    </PublicPage>
  );
}
