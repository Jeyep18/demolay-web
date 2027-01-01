import { useState, type FormEvent, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { manilaDate } from "@/lib/chapter-events";
import { formatDate } from "@/lib/finance";
import { AdminLink } from "../navigation";
import { Field, StatusLabel, TextField, useReturnFocus } from "../shared";
import { BackLink, financeAt, useFinance } from "./context";
import {
  closingChecks,
  isReplaced,
  kindLabels,
  parseAmount,
  peso,
  progressBlocked,
  type Report,
} from "./finance-data.ts";
import { ReasonForm } from "./Money";
import { focusFirstError } from "../focus-first-error.ts";

function StepItem({
  title,
  done,
  children,
}: {
  title: string;
  done: boolean;
  children?: ReactNode;
}) {
  return (
    <li>
      <h2>
        {title} {done && <StatusLabel tone="good">Done</StatusLabel>}
      </h2>
      {children}
    </li>
  );
}

export function EndOfTerm() {
  const { overview, term, openTerm, owner } = useFinance();
  if (!term)
    return owner ? (
      <StartTerm />
    ) : (
      <p className="admin-empty">An owner starts the first term here.</p>
    );
  const pending = overview.entries.filter((e) => e.state === "pending").length;
  const checks = closingChecks(term, overview.reconciliations);
  const closed = term.status === "closed";
  const latest = overview.reports[0];
  return (
    <>
      <p>
        {closed
          ? `${term.label} ended on ${formatDate(term.ends_on!)}.`
          : `When ${term.label} ends, do these steps in order. Nothing here is needed before then.`}
      </p>
      <ol className="admin-steps">
        <StepItem title="Confirm every record" done={closed || pending === 0}>
          {!closed && pending > 0 && (
            <p>
              {pending === 1 ? "1 record is" : `${pending} records are`} not counted yet.{" "}
              <AdminLink to={financeAt({ view: "money", term: term.id })}>Open the list</AdminLink>
            </p>
          )}
        </StepItem>
        <StepItem title="Check the balance on the last day" done={closed || checks.length > 0}>
          {!closed && (
            <p>
              {checks.length > 0
                ? `The check on ${formatDate(checks[0]!.as_of)} matches the records.`
                : "Count the money and compare it with the records. They have to match."}{" "}
              <AdminLink to={financeAt({ view: "money", id: "check", term: term.id })}>
                Check the balance
              </AdminLink>
            </p>
          )}
        </StepItem>
        <StepItem title="Close the term" done={closed}>
          {!closed &&
            (!owner ? (
              <p>An owner closes the term after the first two steps.</p>
            ) : pending > 0 || checks.length === 0 ? (
              <p>You can do this after the first two steps.</p>
            ) : (
              <CloseTerm dates={[...new Set(checks.map((c) => c.as_of))]} />
            ))}
        </StepItem>
        <StepItem
          title="Publish the report"
          done={closed && latest?.publication === "published" && !latest.payload.as_of}
        >
          {closed ? (
            <Reports />
          ) : (
            <p>The report is made from the confirmed records once the term is closed.</p>
          )}
        </StepItem>
      </ol>
      {!closed && <ProgressReports pending={pending} />}
      {closed && !openTerm && owner && <StartTerm />}
    </>
  );
}

function CloseTerm({ dates }: { dates: string[] }) {
  const { api, term, busy, run } = useFinance();
  const [date, setDate] = useState(dates[0]!);
  const [asking, setAsking] = useState(false);
  const focus = useReturnFocus();
  const endsOn = dates.includes(date) ? date : dates[0]!;
  return (
    <>
      {dates.length > 1 ? (
        <Field label="Last day of the term" hint="Only days with a matching balance check.">
          {(id) => (
            <select id={id} value={endsOn} onChange={(e) => setDate(e.target.value)}>
              {dates.map((d) => (
                <option key={d} value={d}>
                  {formatDate(d)}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        <p>
          The term will end on {formatDate(endsOn)}, the day of the matching balance check. For
          another last day, check the balance for that date first.
        </p>
      )}
      <Button disabled={busy} onClick={() => setAsking(true)}>
        {busy ? "Closing…" : "Close term"}
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent {...focus} className="admin-app admin-dialog">
          <AlertDialogTitle>Close {term!.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            It ends on {formatDate(endsOn)} with {peso(term!.totals.closing)}. This cannot be
            undone: nothing in a closed term can be added or changed.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it open</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                void run(
                  [
                    {
                      do: () => api("/api/admin/finance/term/close", { termId: term!.id, endsOn }),
                    },
                  ],
                  () => "Term closed. You can prepare its report now.",
                )
              }
            >
              Close term
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const publication = {
  pending: ["waiting", "Approved, not public yet"],
  published: ["good", "Live"],
  failed: ["problem", "Website update failed"],
  withdrawn: ["neutral", "Withdrawn"],
} as const;

function usePrepare() {
  const { api, term, run } = useFinance();
  return (reason: string | null) =>
    run(
      [{ do: () => api("/api/admin/finance/report", { termId: term!.id, reason }) }],
      () => "Report prepared. Read it before you publish it.",
    );
}

function EarlierReports({ reports }: { reports: Report[] }) {
  if (!reports.length) return null;
  return (
    <details className="admin-details">
      <summary>Earlier versions ({reports.length})</summary>
      {reports.map((r) => (
        <ReportView key={r.id} report={r} latest={false} />
      ))}
    </details>
  );
}

// Optional, so it stays closed until a prepared report needs reading.
function ProgressReports({ pending }: { pending: number }) {
  const { overview, term, canRecord, busy } = useFinance();
  const prepare = usePrepare();
  const [latest, ...earlier] = overview.reports;
  const waiting = !!latest && !latest.approved;
  const blocked = progressBlocked(term!, overview.entries, manilaDate());
  return (
    <details className="admin-details" key={latest?.id} open={waiting}>
      <summary>Share progress so far (optional)</summary>
      <p>
        Shows the public what the chapter received and spent up to today, before the term ends.
        {pending > 0 &&
          ` ${pending === 1 ? "1 record is" : `${pending} records are`} not confirmed yet and will be left out.`}
      </p>
      {latest && <ReportView key={latest.id} report={latest} latest />}
      {blocked ? (
        <p>{blocked}</p>
      ) : canRecord ? (
        <div className="admin-actions">
          <Button
            variant={waiting ? "outline" : "default"}
            disabled={busy}
            onClick={() => void prepare(null)}
          >
            {busy ? "Preparing…" : latest ? "Prepare a newer report" : "Prepare progress report"}
          </Button>
        </div>
      ) : (
        !latest && <p>Someone who records finances prepares the report.</p>
      )}
      <EarlierReports reports={earlier} />
    </details>
  );
}

// For a closed term. Progress reports made before it closed count as earlier versions.
function Reports() {
  const { overview, canRecord, busy } = useFinance();
  const prepare = usePrepare();
  const latest = overview.reports[0]?.payload.as_of ? undefined : overview.reports[0];
  return (
    <>
      {!latest &&
        (canRecord ? (
          <Button disabled={busy} onClick={() => void prepare(null)}>
            {busy ? "Preparing…" : "Prepare final report"}
          </Button>
        ) : (
          <p>Someone who records finances prepares the report.</p>
        ))}
      {latest && <ReportView key={latest.id} report={latest} latest />}
      {latest && canRecord && (
        <details className="admin-details">
          <summary>Make a corrected version</summary>
          <ReasonForm
            label="What is being corrected?"
            action="Prepare corrected version"
            onSubmit={(reason) => prepare(reason)}
          />
        </details>
      )}
      <EarlierReports reports={overview.reports.filter((r) => r !== latest)} />
    </>
  );
}

function ReportView({ report, latest }: { report: Report; latest: boolean }) {
  const { api, overview, owner, canConfirm, blocked, busy, run } = useFinance();
  const { totals, income, expenses, as_of: asOf } = report.payload;
  const replaced = isReplaced(report, overview.reports);
  const [tone, label] =
    replaced && report.publication !== "withdrawn"
      ? (["neutral", report.approved ? "Replaced by a newer report" : "Not used"] as const)
      : report.publication
        ? publication[report.publication]
        : !latest && !report.approved
          ? (["neutral", "Not used"] as const)
          : (["action", report.approved ? "Approved" : "Not published yet"] as const);
  // The database writes these two itself; only a reason typed by a person says something new.
  const corrected =
    !!report.correction_reason &&
    !["Progress update", "Final report"].includes(report.correction_reason);
  const lines = [
    ...income.map((l) => ({ ...l, sign: "+" })),
    ...expenses.map((l) => ({ ...l, sign: "−" })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <article className="admin-report">
      <h3>
        {asOf ? `Progress on ${formatDate(asOf)}` : `Final report, version ${report.version}`}{" "}
        <StatusLabel tone={tone}>{label}</StatusLabel>
      </h3>
      {corrected && <p>Corrected: {report.correction_reason}</p>}
      <dl className="admin-facts">
        <div>
          <dt>Started with</dt>
          <dd>{peso(totals.opening)}</dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>{peso(totals.income)}</dd>
        </div>
        <div>
          <dt>Spent</dt>
          <dd>{peso(totals.expenses)}</dd>
        </div>
        <div>
          <dt>{asOf ? "Had that day" : "Ended with"}</dt>
          <dd>{peso(totals.closing)}</dd>
        </div>
      </dl>
      <details className="admin-details" open={latest && !report.approved}>
        <summary>Every line that becomes public ({lines.length})</summary>
        <ul className="admin-lines">
          {lines.map((l, i) => (
            <li key={i}>
              <span>
                {l.description}
                <small>
                  {formatDate(l.date)} · {kindLabels[l.kind] ?? l.kind}
                  {l.category && ` · ${l.category}`}
                </small>
              </span>
              <span className="admin-amount">
                {l.sign}
                {peso(l.amount_centavos)}
              </span>
            </li>
          ))}
        </ul>
      </details>
      {latest &&
        !report.approved &&
        (canConfirm && !blocked(report.mine) ? (
          <>
            <p>
              Check that no line shows personal details. After you approve, the report goes public
              with the next website update.
            </p>
            <Button
              disabled={busy}
              onClick={() =>
                void run(
                  [
                    {
                      do: () => api("/api/admin/finance/report/approve", { reportId: report.id }),
                    },
                  ],
                  () => "Report approved. It goes public with the next website update.",
                )
              }
            >
              {busy ? "Saving…" : "Approve and publish"}
            </Button>
          </>
        ) : (
          <p>A second person has to approve this report before it is published.</p>
        ))}
      {owner && report.publication === "published" && !replaced && (
        <details className="admin-details">
          <summary>Take this report off the website</summary>
          {asOf && <p>The term then shows no figures until a newer report is approved.</p>}
          <ReasonForm
            label="Why is it being taken down?"
            action="Withdraw report"
            onSubmit={(reason) =>
              run(
                [
                  {
                    do: () =>
                      api("/api/admin/finance/report/withdraw", { reportId: report.id, reason }),
                  },
                ],
                () => "Report withdrawn. It leaves the website with the next update.",
              )
            }
          />
        </details>
      )}
    </article>
  );
}

function StartTerm() {
  const { api, overview, busy, run, finish } = useFinance();
  const first = overview.terms.length === 0;
  const [form, setForm] = useState({ label: "", startsOn: "", opening: "" });
  const [errors, setErrors] = useState<Partial<typeof form>>({});
  const set = (field: keyof typeof form) => (value: string) =>
    setForm((old) => ({ ...old, [field]: value }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const opening = first ? parseAmount(form.opening, { zero: true }) : null;
    const found: typeof errors = {};
    if (!form.label.trim()) found.label = "Enter a name for the term.";
    if (!form.startsOn) found.startsOn = "Choose the first day.";
    if (first && opening === null) found.opening = "Enter the amount, or 0 if there is none.";
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(event.currentTarget);
    const outcome = await run(
      [
        {
          do: () =>
            api("/api/admin/finance/term", {
              label: form.label.trim(),
              startsOn: form.startsOn,
              openingCentavos: opening,
            }),
        },
      ],
      () => "Term started. You can record income and expenses now.",
    );
    if (outcome === "done") finish(financeAt({ view: "money" }));
  }
  return (
    <section className="admin-decision" aria-labelledby="start-term">
      <h2 id="start-term">Start {first ? "the first" : "the next"} term</h2>
      <form className="admin-short-form" onSubmit={(e) => void submit(e)} noValidate>
        <fieldset disabled={busy}>
          <TextField
            label="Term name"
            required
            value={form.label}
            onChange={set("label")}
            maxLength={100}
            hint="For example 2027 Term A"
            error={errors.label}
          />
          <TextField
            label="First day"
            type="date"
            required
            value={form.startsOn}
            onChange={set("startsOn")}
            error={errors.startsOn}
          />
          {first ? (
            <TextField
              label="Money the chapter has now (₱)"
              required
              inputMode="decimal"
              value={form.opening}
              onChange={set("opening")}
              maxLength={18}
              hint="Add up everything, such as cash on hand and GCash. This cannot be changed later."
              error={errors.opening}
            />
          ) : (
            <p className="admin-help">It starts with the money left from the previous term.</p>
          )}
          <Button type="submit">{busy ? "Saving…" : "Start term"}</Button>
        </fieldset>
      </form>
    </section>
  );
}

// ---- Settings ----
const accountKinds: Record<string, string> = {
  cash: "Cash",
  e_wallet: "E-wallet, such as GCash",
  bank: "Bank account",
};
export function FinanceSettings() {
  const { api, overview, owner, busy, run } = useFinance();
  const [account, setAccount] = useState({ name: "", kind: "cash" });
  const [error, setError] = useState("");
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account.name.trim()) {
      setError("Enter a name.");
      return focusFirstError(event.currentTarget);
    }
    const outcome = await run(
      [
        {
          do: () =>
            api("/api/admin/finance/account", {
              name: account.name.trim(),
              kind: account.kind,
              active: true,
            }),
        },
      ],
      () => "Added.",
    );
    if (outcome === "done") setAccount({ name: "", kind: "cash" });
  }
  return (
    <>
      <BackLink to={financeAt({ view: "money" })}>Finances</BackLink>
      <h1 tabIndex={-1}>Finance settings</h1>
      {!owner && <p>Only an owner can change these.</p>}
      <h2>Who confirms records</h2>
      <label className="admin-check">
        <input
          type="checkbox"
          checked={overview.independent_review}
          disabled={!owner || busy}
          onChange={(e) => {
            const independentReview = e.target.checked;
            void run([{ do: () => api("/api/admin/finance/policy", { independentReview }) }], () =>
              independentReview
                ? "A second person must now confirm every record."
                : "One person can now record and confirm.",
            );
          }}
        />
        <span>
          A second person must confirm every record
          <small>
            When this is off, an owner, or someone who holds both finance duties, does the whole job
            alone. Every action is still kept in the history with their account.
          </small>
        </span>
      </label>
      <h2>Where the chapter keeps its money</h2>
      {overview.accounts.length === 0 ? (
        <p className="admin-empty">Nothing added yet.</p>
      ) : (
        <ul className="admin-checks">
          {overview.accounts.map((a) => (
            <li key={a.id}>
              <div>
                <strong>{a.name}</strong>
                <small>
                  {accountKinds[a.kind]}
                  {!a.active && " · No longer used"}
                </small>
              </div>
              {owner && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      [
                        {
                          do: () =>
                            api("/api/admin/finance/account", {
                              id: a.id,
                              name: a.name,
                              kind: a.kind,
                              active: !a.active,
                            }),
                        },
                      ],
                      () => (a.active ? "No longer offered in forms." : "Back in use."),
                    )
                  }
                >
                  {a.active ? "Stop using" : "Use again"}
                  <span className="sr-only"> {a.name}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {owner && (
        <details className="admin-details" open={overview.accounts.length === 0}>
          <summary>Add another place</summary>
          <form className="admin-short-form" onSubmit={(e) => void add(e)} noValidate>
            <fieldset disabled={busy}>
              <TextField
                label="Name"
                required
                value={account.name}
                onChange={(name) => {
                  setAccount((old) => ({ ...old, name }));
                  setError("");
                }}
                maxLength={100}
                hint="For example: Cash on hand. Leave out account numbers."
                error={error}
              />
              <Field label="Type" required>
                {(id) => (
                  <select
                    id={id}
                    value={account.kind}
                    onChange={(e) => setAccount((old) => ({ ...old, kind: e.target.value }))}
                  >
                    {Object.entries(accountKinds).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Button type="submit" variant="outline">
                {busy ? "Saving…" : "Add"}
              </Button>
            </fieldset>
          </form>
        </details>
      )}
      <h2>Terms</h2>
      {overview.terms.length === 0 ? (
        <p className="admin-empty">No terms yet.</p>
      ) : (
        <ul className="admin-checks">
          {overview.terms.map((t) => (
            <li key={t.id}>
              <div>
                <strong>{t.label}</strong>
                <small>
                  {formatDate(t.starts_on)} to {t.ends_on ? formatDate(t.ends_on) : "now"}
                </small>
                <small>
                  Started with {peso(t.opening_centavos)}
                  {t.opening_basis === "verified_initial" ? "" : " from the previous term"},{" "}
                  {t.status === "open" ? "now has" : "ended with"} {peso(t.totals.closing)}
                </small>
              </div>
              <StatusLabel tone={t.status === "open" ? "action" : "neutral"}>
                {t.status === "open" ? "Open" : "Closed"}
              </StatusLabel>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
