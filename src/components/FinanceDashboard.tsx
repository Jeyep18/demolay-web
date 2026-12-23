import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronDown, Clock, TriangleAlert } from "lucide-react";
import { events, photos, type FinanceReport } from "@/data/content";
import {
  balanceTimeline,
  budgetVariance,
  closingLabel,
  entryGroups,
  entryKinds,
  eventFinanceSummary,
  formatDate,
  formatMoney,
  projectFunds,
  reportEnd,
} from "@/lib/finance";

type Line = FinanceReport["income"][number];
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    timeZone: "Asia/Manila",
  }).format(new Date(`${iso}T00:00:00+08:00`));

export function FinanceDashboard({ report }: { report: FinanceReport }) {
  const { opening, income, expenses, closing } = report.totals;
  const cards = events
    .filter((event) => report.projects.some((p) => p.event?.slug === event.slug))
    .sort((a, b) => b.iso.localeCompare(a.iso));
  const projects = report.projects.filter((p) => !cards.some((e) => e.slug === p.event?.slug));
  const kind = (line: Line) => entryKinds[line.kind] ?? line.kind;
  return (
    <>
      <div className="fund-overview">
        <div>
          <Sum
            rows={[
              { label: "Money at the start", amount: opening },
              { label: "Received", amount: income, sign: "+" },
              { label: "Spent", amount: expenses, sign: "−" },
            ]}
          />
          <p className="fund-left">
            {`${closingLabel(report)} `}
            <strong>{formatMoney(closing)}</strong>
          </p>
        </div>
        <BalanceChart report={report} key={report.slug} />
      </div>

      <div className="fund-pair">
        <Groups title="Where the money came from" groups={entryGroups(report.income, kind)} />
        <Groups
          title="What the money paid for"
          groups={entryGroups(report.expenses, (line) => line.category ?? kind(line))}
        />
      </div>

      {cards.length > 0 && (
        <section className="fund-section" aria-labelledby="fund-events">
          <h2 id="fund-events">What each event cost</h2>
          <ul className="fund-cards">
            {cards.map((event) => (
              <li key={event.slug}>
                <EventFundCard event={event} report={report} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {projects.length > 0 && (
        <section className="fund-panel" aria-labelledby="fund-projects">
          <h2 id="fund-projects">What other projects cost</h2>
          {projects.map((project) => {
            const { cost, costLines, raisedLines } = projectFunds(report, project);
            return (
              <FundRow
                key={project.id}
                label={project.title}
                amount={cost}
                budget={project.approved_budget_centavos}
                open={!!report.as_of}
                lines={[...costLines, ...raisedLines]}
              />
            );
          })}
        </section>
      )}

      <details className="fund-panel fund-all">
        <summary>
          <h2>All {report.income.length + report.expenses.length} entries</h2>
          <ChevronDown aria-hidden="true" />
        </summary>
        <EntryTable report={report} />
      </details>
    </>
  );
}

export function ProgressNote({ report }: { report: FinanceReport }) {
  if (!report.as_of) return null;
  return (
    <p className="fund-progress">
      <Clock aria-hidden="true" />
      <span>
        <strong>Term in progress, as of {formatDate(report.as_of)}.</strong> Only checked entries
        are included.
      </span>
    </p>
  );
}
// Amounts written as a sum, so each figure explains the next.
export function Sum({ rows }: { rows: { label: string; amount: number; sign?: string }[] }) {
  return (
    <dl className="fund-sum">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>
            {row.sign && <span>{row.sign} </span>}
            {formatMoney(row.amount)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function Meter({ part, whole, over }: { part: number; whole: number; over?: boolean }) {
  const width = whole > 0 ? Math.min(Math.max((part / whole) * 100, 0), 100) : part > 0 ? 100 : 0;
  return (
    <span className={`fund-meter${over ? " is-over" : ""}`} aria-hidden="true">
      <span style={{ width: `${width}%` }} />
    </span>
  );
}
export function BudgetNote({
  budget,
  spent,
  open,
}: {
  budget: number | null;
  spent: number;
  open?: boolean | undefined;
}) {
  const { over } = budgetVariance(budget, spent);
  if (over === null) return <span className="fund-note">No budget set</span>;
  if (over === 0) return <span className="fund-note">Exactly on budget</span>;
  if (over < 0)
    return (
      <span className="fund-note">{`${formatMoney(-over)} ${open ? "left in the budget" : "under budget"}`}</span>
    );
  return (
    <span className="fund-note over-budget">
      <TriangleAlert aria-hidden="true" /> {formatMoney(over)} over budget
    </span>
  );
}

function EventFundCard({
  event,
  report,
}: {
  event: (typeof events)[number];
  report: FinanceReport;
}) {
  const { spent, budget } = eventFinanceSummary(event.slug, [report])!;
  const photo = photos[event.photoIndices[0]!];
  return (
    <Link className="fund-card" to="/transparency/$slug" params={{ slug: event.slug }}>
      {photo && (
        <img src={photo.src} width={photo.width} height={photo.height} alt="" loading="lazy" />
      )}
      <span className="fund-card-copy">
        <strong>
          {event.title} <ArrowRight aria-hidden="true" />
        </strong>
        <time dateTime={event.iso}>{shortDate(event.iso)}</time>
        <span className="fund-card-figures">
          <b>{formatMoney(spent)}</b> spent{budget !== null && ` of ${formatMoney(budget)} budget`}
        </span>
        {budget !== null && <Meter part={spent} whole={budget} over={spent > budget} />}
        <BudgetNote budget={budget} spent={spent} open={!!report.as_of} />
      </span>
    </Link>
  );
}

export function Lines({ lines }: { lines: Line[] }) {
  return (
    <ul className="fund-lines">
      {lines.map((line, index) => (
        <li key={index}>
          <time dateTime={line.date}>{shortDate(line.date)}</time>
          <span>{line.description}</span>
          <strong>{formatMoney(line.amount_centavos).replace("-", "− ")}</strong>
        </li>
      ))}
    </ul>
  );
}

function FundRow({
  label,
  amount,
  lines,
  whole,
  budget,
  open,
}: {
  label: string;
  amount: number;
  lines: Line[];
  whole?: number;
  budget?: number | null;
  open?: boolean | undefined;
}) {
  return (
    <details className="fund-row">
      <summary>
        <strong>{label}</strong>
        <b>{formatMoney(amount)}</b>
        <ChevronDown aria-hidden="true" />
        {(budget ?? whole) !== undefined && (
          <Meter
            part={amount}
            whole={(budget ?? whole)!}
            over={budget != null && amount > budget}
          />
        )}
        {budget !== undefined && (
          <span className="fund-row-budget">
            {budget !== null && <span className="fund-note">of {formatMoney(budget)} budget</span>}
            <BudgetNote budget={budget} spent={amount} open={open} />
          </span>
        )}
      </summary>
      <Lines lines={lines} />
    </details>
  );
}
function Groups({ title, groups }: { title: string; groups: ReturnType<typeof entryGroups> }) {
  const total = groups.reduce((sum, group) => sum + group.amount, 0);
  return (
    <section className="fund-panel">
      <h2>
        {title} <span>{formatMoney(total)}</span>
      </h2>
      {groups.length === 0 && <p className="muted">Nothing recorded.</p>}
      {groups.map((group) => (
        <FundRow
          key={group.label}
          label={group.label}
          amount={group.amount}
          whole={total}
          lines={group.lines}
        />
      ))}
    </section>
  );
}

function EntryTable({ report }: { report: FinanceReport }) {
  return (
    <table className="fund-table">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Entry</th>
          <th scope="col">Amount</th>
          <th scope="col">Balance</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>{shortDate(report.term.starts_on)}</td>
          <td>
            <strong>Carried over from last term</strong>
          </td>
          <td />
          <td>{formatMoney(report.totals.opening)}</td>
        </tr>
        {balanceTimeline(report).flatMap((point) =>
          point.entries.map((entry, index) => (
            <tr key={`${point.date}-${index}`}>
              <td>{shortDate(point.date)}</td>
              <td>
                <strong>{entry.description}</strong>
                <small>
                  {entry.category ?? entryKinds[entry.kind] ?? entry.kind}
                  {entry.project && `, ${entry.project}`}
                </small>
              </td>
              <td>
                {entry.change < 0 ? "− " : "+ "}
                {formatMoney(Math.abs(entry.change))}
              </td>
              <td>{formatMoney(entry.balance)}</td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  );
}

function niceStep(range: number) {
  const base = 10 ** Math.floor(Math.log10(range / 3));
  return [1, 2, 5, 10].map((n) => n * base).find((step) => range / step <= 4)!;
}
// The balance after each day's entries. Labels are HTML so they keep their size at any width.
function BalanceChart({ report }: { report: FinanceReport }) {
  const plot = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const points = balanceTimeline(report);
  if (!points.length) return null;
  const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
  const start = day(report.term.starts_on);
  const span = Math.max(day(reportEnd(report)) - start, 1);
  const balances = [report.totals.opening, ...points.map((p) => p.balance)];
  const low = Math.min(0, ...balances);
  const high = Math.max(...balances, low + 100);
  const step = niceStep(high - low);
  const bottom = Math.floor(low / step) * step;
  const top = Math.ceil(high / step) * step;
  const x = (iso: string) => ((day(iso) - start) / span) * 100;
  const y = (value: number) => ((top - value) / (top - bottom)) * 100;
  const ticks = Array.from(
    { length: Math.round((top - bottom) / step) + 1 },
    (_, i) => bottom + i * step,
  );
  const months: { label: string; left: number }[] = [];
  const cursor = new Date(`${report.term.starts_on.slice(0, 7)}-01T00:00:00Z`);
  for (; cursor.getTime() / 86_400_000 < start + span; cursor.setUTCMonth(cursor.getUTCMonth() + 1))
    months.push({
      label: cursor.toLocaleString("en-PH", { month: "short", timeZone: "UTC" }),
      left: Math.max(x(cursor.toISOString().slice(0, 10)), 0),
    });
  const line =
    `M0 ${y(report.totals.opening)}` +
    points.map((p) => `H${x(p.date)}V${y(p.balance)}`).join("") +
    "H100";
  // Until someone points at the chart, explain its largest movement.
  const largest = points.reduce((a, b) => (Math.abs(b.change) > Math.abs(a.change) ? b : a));
  const shown = active === null ? largest : points[active]!;
  const names = shown.entries.map((entry) => entry.description).join(", ");
  const describe = `${formatDate(shown.date)}: ${names}. ${shown.change < 0 ? "Down" : "Up"} ${formatMoney(Math.abs(shown.change))}, balance ${formatMoney(shown.balance)}`;
  const point = (event: PointerEvent) => {
    const box = plot.current!.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * 100;
    const distance = (i: number) => Math.abs(x(points[i]!.date) - at);
    setActive(points.reduce((best, _, i) => (distance(i) < distance(best) ? i : best), 0));
  };
  const key = (event: KeyboardEvent) => {
    const last = points.length - 1;
    const at = active ?? points.indexOf(largest);
    const next = {
      ArrowRight: Math.min(at + 1, last),
      ArrowUp: Math.min(at + 1, last),
      ArrowLeft: Math.max(at - 1, 0),
      ArrowDown: Math.max(at - 1, 0),
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };
  return (
    <figure className="fund-chart">
      <figcaption>
        <h3>Money we had each day</h3>
        <p className="fund-readout">
          <span>
            {active === null && "Biggest change, "}
            {shortDate(shown.date)}
          </span>
          <strong>{names}</strong>
          <span>
            {shown.change < 0 ? "− " : "+ "}
            {formatMoney(Math.abs(shown.change))} → {formatMoney(shown.balance)}
          </span>
        </p>
      </figcaption>
      <div className="fund-plot-area">
        <div className="fund-axis" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ top: `${y(tick)}%` }}>
              {formatMoney(tick)}
            </span>
          ))}
        </div>
        <div
          ref={plot}
          className="fund-plot"
          role="slider"
          tabIndex={0}
          aria-label="Money we had each day"
          aria-valuemin={1}
          aria-valuemax={points.length}
          aria-valuenow={points.indexOf(shown) + 1}
          aria-valuetext={describe}
          onPointerDown={point}
          onPointerMove={point}
          onPointerLeave={(event) =>
            event.pointerType === "mouse" &&
            document.activeElement !== plot.current &&
            setActive(null)
          }
          onKeyDown={key}
          onBlur={() => setActive(null)}
        >
          {ticks.map((tick) => (
            <i key={tick} style={{ top: `${y(tick)}%` }} className={tick === 0 ? "is-zero" : ""} />
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path className="fund-area" d={`${line}V${y(0)}H0Z`} />
            <path className="fund-line" d={line} />
          </svg>
          <span className="fund-cursor" style={{ left: `${x(shown.date)}%` }} />
          <span
            className="fund-dot"
            style={{ left: `${x(shown.date)}%`, top: `${y(shown.balance)}%` }}
          />
        </div>
        <div className="fund-months" aria-hidden="true">
          {months.map((month) => (
            <span key={month.left} style={{ left: `${month.left}%` }}>
              {month.label}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
