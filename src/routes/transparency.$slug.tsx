import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { PublicPage, PageIntro } from "@/components/PublicPage";
import { BudgetStatus } from "@/components/ContentCards";
import { events, reports } from "@/data/content";
import { eventFinanceSummary, formatMoney, formatDate, eventStatus } from "@/lib/finance";

export const Route = createFileRoute("/transparency/$slug")({
  loader: ({ params }) => {
    const event = events.find((item) => item.slug === params.slug);
    const report = eventFinanceSummary(params.slug, reports);
    if (!event || !report) throw notFound();
    return { event };
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.event.title ?? "Report unavailable"} · Expense report` }],
  }),
  notFoundComponent: () => (
    <PublicPage>
      <PageIntro eyebrow="Transparency" title="Report unavailable.">
        No financial records are available for this activity.{" "}
        <Link to="/transparency">Back to transparency</Link>
      </PageIntro>
    </PublicPage>
  ),
  component: ExpenseReport,
});
function ExpenseReport() {
  const { event } = Route.useLoaderData();
  const summary = eventFinanceSummary(event.slug, reports)!;
  const term = summary.report;
  return (
    <PublicPage>
      <PageIntro eyebrow={`${term.label} · Expense report`} title={event.title}>
        {eventStatus(event)} · {formatDate(event.iso)}. Project and supporting fundraising expenses,
        recorded together.
      </PageIntro>
      <div className="public-section expense-workspace">
        <Link className="finance-back" to="/transparency" search={{ term: term.slug }}>
          <ArrowLeft aria-hidden="true" /> {term.label} dashboard
        </Link>
        <div className="finance-dashboard-card">
          <dl className="finance-metrics">
            <div>
              <dt>Approved budget</dt>
              <dd>{summary.budget === null ? "Not provided" : formatMoney(summary.budget)}</dd>
            </div>
            <div>
              <dt>Total spent</dt>
              <dd>{formatMoney(summary.spent)}</dd>
            </div>
            <div>
              <dt>
                {summary.over !== null && summary.over > 0
                  ? "Over allocation"
                  : "Unspent allocation"}
              </dt>
              <dd className={summary.over !== null && summary.over > 0 ? "over-budget" : ""}>
                {summary.over === null ? "Unavailable" : formatMoney(Math.abs(summary.over))}
              </dd>
            </div>
          </dl>
          <div className="expense-categories">
            <h2>Spending by category</h2>
            {summary.categories.map(([category, amount]) => (
              <div className="category-row" key={category}>
                <div>
                  <span>{category}</span>
                  <strong>{formatMoney(amount)}</strong>
                </div>
                <div className="budget-track">
                  <span
                    style={{ width: `${summary.spent > 0 ? (amount / summary.spent) * 100 : 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="finance-list-heading">
          <div>
            <p className="chapter-eyebrow">The detailed record</p>
            <h2>Every expense, explained.</h2>
          </div>
          <p>Amounts in Philippine pesos. Refunds are shown as negative amounts.</p>
        </div>
        {summary.records.map(({ project, items, spent, ...variance }) => (
          <section className="expense-project" id={project.id} key={project.id}>
            <div className="expense-project-heading">
              <div>
                <h3>{project.title}</h3>
                {project.attribution && <p>{project.attribution}</p>}
              </div>
              <BudgetStatus variance={variance} />
            </div>
            <p className="project-allocation">
              Approved allocation:{" "}
              <strong>
                {project.approved_budget_centavos === null
                  ? "Not provided"
                  : formatMoney(project.approved_budget_centavos)}
              </strong>
            </p>
            <div className="expense-ledger" role="table" aria-label={`${project.title} expenses`}>
              <div className="expense-ledger-head" role="row">
                <span role="columnheader">Date</span>
                <span role="columnheader">Item & category</span>
                <span role="columnheader">Amount</span>
              </div>
              {items.map((item, index) => (
                <div className="expense-line" role="row" key={index}>
                  <span role="cell" className="expense-date">
                    {formatDate(item.date)}
                  </span>
                  <div role="cell" className="expense-item">
                    <strong>{item.description}</strong>
                    <span>{item.category ?? "Uncategorized"}</span>
                  </div>
                  <strong role="cell" className="expense-amount">
                    {formatMoney(item.amount_centavos)}
                  </strong>
                </div>
              ))}
            </div>
            <div className="expense-subtotal">
              <span>Project subtotal</span>
              <strong>{formatMoney(spent)}</strong>
            </div>
          </section>
        ))}
        <div className="expense-story-link">
          <div>
            <h2>The story behind the numbers.</h2>
            <p className="muted">Explore the activity, its purpose and the people involved.</p>
          </div>
          <Link className="finance-primary" to="/events/$slug" params={{ slug: event.slug }}>
            Read event report <ArrowUpRight aria-hidden="true" />
          </Link>
        </div>
      </div>
    </PublicPage>
  );
}
