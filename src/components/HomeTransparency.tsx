import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { reports } from "@/data/content";
import { closingLabel, formatMoney, termSummary } from "@/lib/finance";

export function HomeTransparency() {
  const report = reports.at(-1);
  const summary = report && termSummary(report);
  return (
    <section
      className="chapter-transparency"
      id="transparency"
      aria-labelledby="home-transparency-title"
    >
      <div className="chapter-finance-copy">
        <h2 id="home-transparency-title" data-reveal="">
          See how chapter funds are used
        </h2>
        <p data-reveal="">
          {report
            ? "Our term reports show what the chapter received, what each event cost and how much remains."
            : "Term reports will show what the chapter received, what each event cost and how much remains. The first will appear here after chapter review."}
        </p>
        <Link to="/transparency" className="chapter-button">
          {report ? "View the full report" : "About our financial reports"}{" "}
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>
      {report && summary && (
        <div className="chapter-finance-report" data-reveal="">
          <div className="chapter-report-top">
            <h3>{report.label}</h3>
          </div>
          <dl className="home-finance-list">
            <div>
              <dt>Money at the start</dt>
              <dd>{formatMoney(summary.opening)}</dd>
            </div>
            <div>
              <dt>Received</dt>
              <dd>+ {formatMoney(summary.income)}</dd>
            </div>
            <div>
              <dt>Spent</dt>
              <dd>− {formatMoney(summary.expenses)}</dd>
            </div>
            <div>
              <dt>{closingLabel(report)}</dt>
              <dd>{formatMoney(summary.closing)}</dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  );
}
