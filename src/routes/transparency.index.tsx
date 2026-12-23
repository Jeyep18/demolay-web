import { createFileRoute, Link } from "@tanstack/react-router";
import { BadgeCheck } from "lucide-react";
import { z } from "zod";
import { selectedReport } from "@/lib/report-period";
import { PublicPage, PageIntro } from "@/components/PublicPage";
import { FinanceDashboard, ProgressNote } from "@/components/FinanceDashboard";
import { reports, reportAsOf } from "@/data/content";
import { formatDate, periodLabel } from "@/lib/finance";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { pageTitle } from "@/lib/visitor-site";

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
      { title: pageTitle("Financial Transparency") },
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
  return (
    <PublicPage>
      <div className="finance-page-heading">
        <PageIntro eyebrow="Naga City Chapter No. 120" title="Financial transparency">
          Where our money comes from and where it goes.
        </PageIntro>
        <div className="term-selector finance-filter">
          <div>
            <label id="period-label">Term</label>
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
        {!report ? (
          <div className="missing-report">
            <h2>Report unavailable.</h2>
            <p>There are no records for this term. Choose another reporting period.</p>
          </div>
        ) : (
          <>
            <div className="sr-only">
              <h2>{report.label}</h2>
            </div>
            <ProgressNote report={report} />
            <FinanceDashboard report={report} />
            <p className="fund-footnote">
              <BadgeCheck aria-hidden="true" />
              {report.basis === "imported_historical"
                ? "Earlier published report"
                : "Checked by a financial reviewer"}
              , {periodLabel(report)}.{reportAsOf && ` Updated ${formatDate(reportAsOf)}.`}
            </p>
          </>
        )}
      </section>
    </PublicPage>
  );
}
