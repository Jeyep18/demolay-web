import { useState, type FormEvent } from "react";
import { ChevronRight, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { manilaDate } from "@/lib/chapter-events";
import { formatDate } from "@/lib/finance";
import { AdminLink } from "../navigation";
import { Field, StatusLabel, TextField } from "../shared";
import { BackLink, financeAt, useFinance, type Step } from "./context";
import {
  incomeKinds,
  isCancelled,
  kindLabels,
  parseAmount,
  peso,
  uncorrected,
  type Entry,
} from "./finance-data.ts";
import { focusFirstError } from "../focus-first-error.ts";
import { ReceiptField } from "./ReceiptField";

function EntryStatus({ entry }: { entry: Entry }) {
  const { overview } = useFinance();
  if (entry.state === "pending") return <StatusLabel tone="waiting">Not counted yet</StatusLabel>;
  if (entry.state === "rejected") return <StatusLabel tone="problem">Rejected</StatusLabel>;
  if (isCancelled(entry, overview.entries))
    return <StatusLabel tone="neutral">Cancelled</StatusLabel>;
  return <StatusLabel tone="good">Counted</StatusLabel>;
}
const amountText = (entry: Entry) =>
  `${entry.direction === "out" ? "−" : "+"}${peso(entry.amount_centavos)}`;

const pageSize = 25;
export function EntryList({ entries }: { entries: Entry[] }) {
  const { overview } = useFinance();
  const [shown, setShown] = useState(pageSize);
  const several = overview.accounts.length > 1;
  // Whatever still needs a decision stays at the top.
  const sorted = [
    ...entries.filter((e) => e.state === "pending"),
    ...entries.filter((e) => e.state !== "pending"),
  ];
  return (
    <>
      <ul className="admin-money">
        {sorted.slice(0, shown).map((entry) => (
          <li key={entry.id}>
            <AdminLink
              to={financeAt({
                view: "money",
                id: entry.id,
                ...(overview.term_id && { term: overview.term_id }),
              })}
            >
              <span className="admin-task-text">
                <strong>{entry.description}</strong>
                <small>
                  {[
                    formatDate(entry.entry_date),
                    overview.projects.find((p) => p.id === entry.project_id)?.title,
                    several && overview.accounts.find((a) => a.id === entry.account_id)?.name,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {(entry.state !== "verified" || isCancelled(entry, overview.entries)) && (
                  <EntryStatus entry={entry} />
                )}
              </span>
              <span className={`admin-amount ${entry.state === "verified" ? "" : "is-uncounted"}`}>
                {amountText(entry)}
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </AdminLink>
          </li>
        ))}
      </ul>
      {sorted.length > shown && (
        <Button variant="outline" onClick={() => setShown(shown + pageSize)}>
          Show {Math.min(pageSize, sorted.length - shown)} more
        </Button>
      )}
    </>
  );
}

export function MoneyList() {
  const { overview, term, openTerm, owner, canRecord, canConfirm, solo } = useFinance();
  const [show, setShow] = useState("all");
  if (!term)
    return (
      <div className="admin-clear">
        <h2>Set up finances</h2>
        {owner ? (
          <ol className="admin-steps-text">
            <li>
              <AdminLink to={financeAt({ view: "settings" })}>
                Add where the chapter keeps its money
              </AdminLink>
              , such as cash on hand and GCash.
            </li>
            <li>
              <AdminLink to={financeAt({ view: "end-of-term" })}>Start the first term</AdminLink>{" "}
              with the money you have now.
            </li>
          </ol>
        ) : (
          <p>An owner needs to start the first term before anything can be recorded.</p>
        )}
      </div>
    );
  const pending = overview.entries.filter((e) => e.state === "pending");
  const entries = overview.entries.filter(
    (e) => show === "all" || (show === "pending" ? e.state === "pending" : e.direction === show),
  );
  const open = term.status === "open";
  return (
    <>
      <div className="admin-balance">
        <p>
          {open ? "Chapter balance" : "Closing balance"}
          <strong>{peso(term.totals.closing)}</strong>
        </p>
        <p className="admin-help">
          Started with {peso(term.totals.opening)}, received {peso(term.totals.income)}, spent{" "}
          {peso(term.totals.expenses)}.
        </p>
        {open && (canRecord || canConfirm) && (
          <AdminLink to={financeAt({ view: "money", id: "check", term: term.id })}>
            Check this against the real money
          </AdminLink>
        )}
      </div>
      {canRecord && open && (
        <div className="admin-actions">
          <Button asChild>
            <AdminLink to={financeAt({ view: "money", id: "expense" })}>
              <Minus aria-hidden="true" />
              Record expense
            </AdminLink>
          </Button>
          <Button asChild variant="outline">
            <AdminLink to={financeAt({ view: "money", id: "income" })}>
              <Plus aria-hidden="true" />
              Record income
            </AdminLink>
          </Button>
        </div>
      )}
      {!open && (
        <p className="admin-help">
          This term is closed, so its records cannot change.{" "}
          {openTerm && (
            <AdminLink to={financeAt({ view: "money", term: openTerm.id })}>
              Go to {openTerm.label}
            </AdminLink>
          )}
        </p>
      )}
      {open && pending.length > 0 && (
        <p className="admin-help">
          {pending.length === 1 ? "1 record is" : `${pending.length} records are`} not counted in
          the balance yet.{" "}
          {solo
            ? "Open each one to check and confirm it."
            : "A second person has to confirm what someone records."}{" "}
          {!solo && owner && (
            <AdminLink to={financeAt({ view: "settings" })}>Change this in Settings</AdminLink>
          )}
        </p>
      )}
      {overview.entries.length > 0 && (
        <div className="admin-term">
          <Field label="Show">
            {(id) => (
              <select id={id} value={show} onChange={(e) => setShow(e.target.value)}>
                <option value="all">Everything</option>
                <option value="out">Money out</option>
                <option value="in">Money in</option>
                <option value="pending">Not counted yet</option>
              </select>
            )}
          </Field>
        </div>
      )}
      {entries.length > 0 ? (
        <EntryList key={`${show}/${term.id}`} entries={entries} />
      ) : (
        <p className="admin-empty">
          {show === "all"
            ? "Nothing is recorded for this term yet."
            : "Nothing matches this choice."}
        </p>
      )}
    </>
  );
}

// ---- One record ----
export function EntryPage({ entry }: { entry: Entry }) {
  const { api, overview, term, canRecord, canConfirm, solo, blocked, busy, run } = useFinance();
  const [file, setFile] = useState<File>();
  const project = overview.projects.find((p) => p.id === entry.project_id);
  const account = overview.accounts.find((a) => a.id === entry.account_id);
  const related = overview.entries.find((e) => e.id === entry.related_entry_id);
  const corrections = overview.entries.filter((e) => e.related_entry_id === entry.id);
  const open = term?.status === "open";
  const left = uncorrected(entry, overview.entries);
  const correctable =
    canRecord && open && entry.state === "verified" && entry.kind !== "reversal" && left > 0;
  const review = (decision: "verified" | "rejected", reason: string | null) =>
    run(
      [
        {
          do: () => api("/api/admin/finance/entry/review", { entryId: entry.id, decision, reason }),
        },
      ],
      () =>
        decision === "verified"
          ? "Confirmed. It now counts in the balance."
          : "Rejected. It does not count in the balance.",
    );
  // Records a cancellation or returned money, and counts it at once when one person may do both.
  function correct(
    kind: "reversal" | "refund",
    amountCentavos: number,
    entryDate: string,
    reason: string | null,
    key: string,
  ) {
    let id = "";
    const steps: Step[] = [
      {
        do: async () => {
          const label = kind === "reversal" ? "Cancelled" : "Returned";
          id = (
            await api<Entry>("/api/admin/finance/entry", {
              idempotencyKey: key,
              kind,
              entryDate,
              amountCentavos,
              description: `${label}: ${entry.description}`.slice(0, 300),
              category: entry.category,
              accountId: null,
              projectId: null,
              relatedEntryId: entry.id,
              direction: null,
              reason,
            })
          ).id;
        },
      },
    ];
    if (solo)
      steps.push({
        failed: "This was saved, but it does not count yet. Open it below to confirm it.",
        do: () =>
          api("/api/admin/finance/entry/review", {
            entryId: id,
            decision: "verified",
            reason: null,
          }),
      });
    const counted = solo ? "" : " It counts once a second person confirms it.";
    const again =
      entry.kind === "expense" ? "expense" : entry.kind in incomeKinds ? "income" : null;
    return run(steps, () =>
      kind === "refund"
        ? `Returned money recorded.${counted}`
        : {
            text: `This record is cancelled.${counted}`,
            ...(again && {
              next: {
                label: "Record it again correctly",
                to: financeAt({ view: "money", id: again, from: entry.id }),
              },
            }),
          },
    );
  }
  return (
    <>
      <BackLink to={financeAt({ view: "money", ...(term && { term: term.id }) })}>
        Money in and out
      </BackLink>
      <h1 tabIndex={-1}>{entry.description}</h1>
      <p className="admin-entry-amount">
        {amountText(entry)} <EntryStatus entry={entry} />
      </p>
      <dl className="admin-facts">
        <Fact label="Type">{kindLabels[entry.kind] ?? entry.kind}</Fact>
        <Fact label="Date">{formatDate(entry.entry_date)}</Fact>
        <Fact label="Project">
          {project ? (
            <AdminLink
              to={financeAt({ view: "projects", id: project.id, ...(term && { term: term.id }) })}
            >
              {project.title}
            </AdminLink>
          ) : (
            "Chapter in general"
          )}
        </Fact>
        {account && (
          <Fact label={entry.direction === "out" ? "Paid from" : "Received in"}>
            {account.name}
          </Fact>
        )}
        {entry.category && <Fact label="Category">{entry.category}</Fact>}
        {entry.reason && <Fact label="Reason">{entry.reason}</Fact>}
        {related && (
          <Fact label="Changes this record">
            <EntryLink entry={related} />
          </Fact>
        )}
        {corrections.map((c) => (
          <Fact key={c.id} label={kindLabels[c.kind] ?? c.kind}>
            <EntryLink entry={c} />
          </Fact>
        ))}
        <Fact label="Receipt">
          {entry.receipts.length === 0
            ? "None added"
            : entry.receipts.map((r, i) => (
                <a
                  key={r.id}
                  className="admin-receipt"
                  href={`/api/admin/finance/receipt?id=${r.id}`}
                  download
                >
                  Download receipt{entry.receipts.length > 1 ? ` ${i + 1}` : ""}
                </a>
              ))}
        </Fact>
      </dl>
      {open && canConfirm && entry.state === "pending" && !blocked(entry.mine) && (
        <section className="admin-decision" aria-labelledby="entry-decision">
          <h2 id="entry-decision">Is this record right?</h2>
          <p>Compare the amount with the receipt. Only confirmed records count in the balance.</p>
          <Button disabled={busy} onClick={() => void review("verified", null)}>
            {busy ? "Saving…" : "Confirm and count it"}
          </Button>
          <details className="admin-details">
            <summary>Something is wrong with it</summary>
            <ReasonForm
              label="What is wrong?"
              action="Reject this record"
              onSubmit={(reason) => review("rejected", reason)}
            />
          </details>
        </section>
      )}
      {open && entry.state === "pending" && canConfirm && blocked(entry.mine) && (
        <p>You recorded this, so a second person has to confirm it.</p>
      )}
      {canRecord && open && (
        <details className="admin-details">
          <summary>{entry.receipts.length ? "Add another receipt" : "Add a receipt"}</summary>
          <form
            className="admin-short-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!file) return;
              const form = event.currentTarget;
              const data = new FormData();
              data.set("file", file);
              data.set("entryId", entry.id);
              void run(
                [{ do: () => api("/api/admin/finance/receipt", data) }],
                () => "Receipt added.",
              ).then((outcome) => {
                if (outcome !== "done") return;
                form.reset();
                setFile(undefined);
              });
            }}
          >
            <ReceiptField file={file} onChange={setFile} />
            <Button type="submit" disabled={busy || !file}>
              {busy ? "Adding…" : "Add receipt"}
            </Button>
          </form>
        </details>
      )}
      {correctable && left === entry.amount_centavos && (
        <details className="admin-details">
          <summary>Fix a mistake</summary>
          <p>
            Counted records are never edited. This cancels the record, keeps both in the history,
            and lets you record it again correctly.
          </p>
          <ReasonForm
            label="What is the mistake?"
            action="Cancel this record"
            onSubmit={(reason, key) =>
              correct("reversal", entry.amount_centavos, today(entry.entry_date), reason, key)
            }
          />
        </details>
      )}
      {correctable && (
        <details className="admin-details">
          <summary>
            {entry.direction === "out" ? "Some money came back" : "Some money was given back"}
          </summary>
          <RefundForm
            most={left}
            earliest={entry.entry_date}
            onSubmit={(amount, date, reason, key) => correct("refund", amount, date, reason, key)}
          />
        </details>
      )}
    </>
  );
}

const today = (earliest: string) => (manilaDate() < earliest ? earliest : manilaDate());

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
function EntryLink({ entry }: { entry: Entry }) {
  const { overview } = useFinance();
  return (
    <AdminLink
      to={financeAt({
        view: "money",
        id: entry.id,
        ...(overview.term_id && { term: overview.term_id }),
      })}
    >
      {amountText(entry)} on {formatDate(entry.entry_date)}
      {entry.state !== "verified" &&
        (entry.state === "pending" ? ", not counted yet" : ", rejected")}
    </AdminLink>
  );
}

// One required explanation and one button. Passes a key that stays the same on a retry.
export function ReasonForm({
  label,
  action,
  hint,
  onSubmit,
}: {
  label: string;
  action: string;
  hint?: string;
  onSubmit: (reason: string, key: string) => Promise<unknown>;
}) {
  const { busy } = useFinance();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  return (
    <form
      className="admin-short-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim().length < 5) {
          setError("Explain in at least 5 characters.");
          focusFirstError(event.currentTarget);
          return;
        }
        void onSubmit(reason.trim(), key).then((outcome) => {
          if (outcome === "failed") return;
          setReason("");
          setKey(crypto.randomUUID());
        });
      }}
    >
      <TextField
        label={label}
        required
        value={reason}
        onChange={(value) => {
          setReason(value);
          setError("");
        }}
        maxLength={1000}
        error={error}
        {...(hint ? { hint } : {})}
      />
      <Button type="submit" variant="outline" disabled={busy}>
        {busy ? "Saving…" : action}
      </Button>
    </form>
  );
}

function RefundForm({
  most,
  earliest,
  onSubmit,
}: {
  most: number;
  earliest: string;
  onSubmit: (amount: number, date: string, reason: string | null, key: string) => Promise<unknown>;
}) {
  const { busy } = useFinance();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today(earliest));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; date?: string }>({});
  const [key, setKey] = useState(() => crypto.randomUUID());
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = parseAmount(amount);
    const found: typeof errors = {};
    if (value === null || value > most) found.amount = `Enter an amount up to ${peso(most)}.`;
    if (!date || date < earliest || date > today(earliest))
      found.date = "Choose a date from the original record up to today.";
    setErrors(found);
    if (value === null || Object.keys(found).length) return focusFirstError(event.currentTarget);
    void onSubmit(value, date, reason.trim() || null, key).then((outcome) => {
      if (outcome === "failed") return;
      setAmount("");
      setReason("");
      setKey(crypto.randomUUID());
    });
  }
  return (
    <form className="admin-short-form" onSubmit={submit} noValidate>
      <TextField
        label="How much? (₱)"
        required
        inputMode="decimal"
        value={amount}
        onChange={setAmount}
        maxLength={18}
        error={errors.amount}
      />
      <TextField
        label="Date"
        type="date"
        required
        value={date}
        onChange={setDate}
        error={errors.date}
      />
      <TextField label="Note (optional)" value={reason} onChange={setReason} maxLength={1000} />
      <Button type="submit" variant="outline" disabled={busy}>
        {busy ? "Saving…" : "Save returned money"}
      </Button>
    </form>
  );
}
