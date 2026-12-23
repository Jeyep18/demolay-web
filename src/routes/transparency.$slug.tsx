import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { PublicPage, PageIntro } from "@/components/PublicPage";
import { BudgetNote, Lines, Meter, ProgressNote, Sum } from "@/components/FinanceDashboard";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { events, photos, reports } from "@/data/content";
import { eventFinanceSummary, formatMoney, formatDate } from "@/lib/finance";
import { pageTitle } from "@/lib/visitor-site";

const reported = events
  .filter((event) => eventFinanceSummary(event.slug, reports))
  .sort((a, b) => b.iso.localeCompare(a.iso));

export const Route = createFileRoute("/transparency/$slug")({
  loader: ({ params }) => {
    const event = events.find((item) => item.slug === params.slug);
    const report = eventFinanceSummary(params.slug, reports);
    if (!event || !report) throw notFound();
    return { event };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: pageTitle(`${loaderData?.event.title ?? "Report unavailable"} · Expense report`) },
    ],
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
  const navigate = Route.useNavigate();
  const { records, report, spent, raised, budget, categories } = eventFinanceSummary(
    event.slug,
    reports,
  )!;
  // An event paid for across terms is still in progress while any of them is.
  const current = records.find((record) => record.report.as_of)?.report ?? report;
  const photo = photos[event.photoIndices[0]!];
  const paid = categories.reduce((sum, [, amount]) => sum + amount, 0);
  const refunds = spent - paid;
  const result = raised - spent;
  return (
    <PublicPage>
      <div className="finance-page-heading">
        <PageIntro eyebrow="Event finances" title={event.title}>
          {formatDate(event.iso)}
        </PageIntro>
        <div className="term-selector finance-filter">
          <div>
            <label id="event-label">Event</label>
            <Select
              value={event.slug}
              onValueChange={(slug) =>
                void navigate({ to: "/transparency/$slug", params: { slug } })
              }
            >
              <SelectTrigger aria-labelledby="event-label">
                <SelectValue>{event.title}</SelectValue>
              </SelectTrigger>
              <SelectContent className="term-options">
                {reported.map((item) => (
                  <SelectItem key={item.slug} value={item.slug}>
                    {item.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
      <div className="public-section finance-workspace">
        <Link className="chapter-text-link" to="/transparency" search={{ term: report.slug }}>
          <ArrowLeft aria-hidden="true" /> {report.label}
        </Link>
        <ProgressNote report={current} />
        <div className={`fund-event${photo ? "" : " has-no-photo"}`}>
          {photo && <img src={photo.src} width={photo.width} height={photo.height} alt="" />}
          <div className="fund-event-spent">
            {budget !== null && budget > 0 && <BudgetRing spent={spent} budget={budget} />}
            <div>
              {/* With money raised, the sum below already states what was spent. */}
              {raised === 0 && (
                <p className="fund-left">
                  Spent <strong>{formatMoney(spent)}</strong>
                </p>
              )}
              <p className="fund-event-budget">
                {budget !== null && (
                  <span>
                    {raised === 0 && "of "}
                    {formatMoney(budget)} budget
                  </span>
                )}
                <BudgetNote budget={budget} spent={spent} open={!!current.as_of} />
              </p>
            </div>
          </div>
          {raised !== 0 && (
            <div className="fund-event-result">
              <Sum
                rows={[
                  { label: "Raised by the event", amount: raised },
                  { label: "Spent on the event", amount: spent, sign: "−" },
                ]}
              />
              <p className="fund-left">
                {result < 0 ? "Paid from chapter funds" : "Added to chapter funds"}{" "}
                <strong>{formatMoney(Math.abs(result))}</strong>
              </p>
            </div>
          )}
        </div>
        <div className="fund-pair">
          <section className="fund-panel">
            <h2>
              What the money paid for <span>{formatMoney(spent)}</span>
            </h2>
            <dl className="fund-bars">
              {categories.map(([category, amount]) => (
                <div key={category}>
                  <dt>{category}</dt>
                  <dd>{formatMoney(amount)}</dd>
                  <Meter part={amount} whole={paid} />
                </div>
              ))}
              {refunds !== 0 && (
                <div>
                  <dt>{refunds < 0 ? "Refunds and corrections" : "Corrections"}</dt>
                  <dd>
                    {refunds < 0 ? "− " : "+ "}
                    {formatMoney(Math.abs(refunds))}
                  </dd>
                </div>
              )}
            </dl>
          </section>
          <section className="fund-panel">
            <h2>Every entry</h2>
            {records.map(({ project, costLines, raisedLines }) => (
              <div key={project.id} id={project.id}>
                {records.length > 1 && <h3>{project.title}</h3>}
                {raisedLines.length > 0 && <h3>Raised</h3>}
                {raisedLines.length > 0 && <Lines lines={raisedLines} />}
                {raisedLines.length > 0 && <h3>Spent</h3>}
                <Lines lines={costLines} />
                {project.attribution && <p className="fund-footnote">{project.attribution}</p>}
              </div>
            ))}
          </section>
        </div>
        <Link className="chapter-text-link" to="/events/$slug" params={{ slug: event.slug }}>
          See the event <ArrowRight aria-hidden="true" />
        </Link>
      </div>
    </PublicPage>
  );
}
function BudgetRing({ spent, budget }: { spent: number; budget: number }) {
  const percent = Math.round((spent / budget) * 100);
  return (
    <div className={`fund-ring${spent > budget ? " is-over" : ""}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="44" />
        <circle
          cx="50"
          cy="50"
          r="44"
          pathLength="100"
          strokeDasharray={`${Math.min(Math.max(percent, 0), 100)} 100`}
        />
      </svg>
      <p>
        <strong>{percent}%</strong> used
      </p>
    </div>
  );
}
