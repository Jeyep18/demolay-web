// Finance screen for the Neon backend (Phase 5a): the append-only ledger, projects with budgets,
// and terms with accounts. The server decides every permission; the screen only hides actions a
// person cannot take.
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { manilaDate } from "@/lib/chapter-events";
import { formatDate } from "@/lib/finance";
import { pesosToCentavos } from "@/lib/cms-schema";
import { centavosToPesos } from "./money";
import { type Api, Field, Notice, RemoteState, TextField, errorMessage, useRemote } from "./shared";

type Totals = { opening: number; income: number; expenses: number; closing: number };
type Term = {
  id: string;
  label: string;
  starts_on: string;
  ends_on: string | null;
  status: "open" | "closed";
  opening_centavos: number;
  opening_basis: string;
  totals: Totals;
};
type Account = { id: string; name: string; kind: string; active: boolean };
type Project = {
  id: string;
  title: string;
  event_content_id: string | null;
  public_attribution: string | null;
  attribution_approved: boolean;
  mine: boolean;
  proposed_centavos: number | null;
  approved_centavos: number | null;
  proposal_pending: boolean | null;
  proposed_by_me: boolean | null;
};
type Entry = {
  id: string;
  account_id: string;
  project_id: string | null;
  entry_date: string;
  direction: "in" | "out";
  kind: string;
  amount_centavos: number;
  description: string;
  category: string | null;
  related_entry_id: string | null;
  reason: string | null;
  state: "pending" | "verified" | "rejected";
  mine: boolean;
  receipts: { id: string; content_type: string; bytes: number }[];
};
type Overview = {
  independent_review: boolean;
  accounts: Account[];
  terms: Term[];
  term_id: string | null;
  projects: Project[];
  entries: Entry[];
  events: { id: string; slug: string; title: string; date: string }[];
  reconciliations: Reconciliation[];
  reports: Report[];
};
type Reconciliation = {
  id: string;
  as_of: string;
  statement_centavos: number;
  ledger_centavos: number;
  difference_centavos: number;
  note: string | null;
  mine: boolean;
  reviewed: boolean;
};
type Line = {
  date: string;
  kind: string;
  description: string;
  category: string | null;
  amount_centavos: number;
};
type Report = {
  id: string;
  label: string;
  version: number;
  correction_reason: string | null;
  mine: boolean;
  approved: boolean;
  publication: "pending" | "published" | "failed" | "withdrawn" | null;
  payload: {
    // Set while the term was open: a progress report.
    as_of?: string;
    totals: Totals;
    projects: { id: string; title: string; net_spent_centavos: number }[];
    income: Line[];
    expenses: Line[];
  };
};
type Roles = { owner: boolean; treasurer: boolean; reviewer: boolean };
const tabs = {
  ledger: "Ledger",
  projects: "Projects",
  reconciliation: "Reconciliation",
  reports: "Reports",
  terms: "Terms and accounts",
} as const;
type Tab = keyof typeof tabs;

const kinds: Record<string, string> = {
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
const peso = (centavos: number | null | undefined) =>
  centavos == null
    ? "—"
    : `₱${Number(centavosToPesos(centavos)).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`;
const newKey = () => crypto.randomUUID();

export function NeonFinanceManager({
  api,
  owner,
  capabilities = [],
}: {
  api: Api;
  owner: boolean;
  capabilities?: string[];
}) {
  const roles: Roles = {
    owner,
    treasurer: owner || capabilities.includes("treasurer"),
    reviewer: owner || capabilities.includes("financial_reviewer"),
  };
  const [termId, setTermId] = useState("");
  const [tab, setTab] = useState<Tab>("ledger");
  const data = useRemote<Overview>(
    api,
    termId ? `/api/admin/finance?term=${termId}` : "/api/admin/finance",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Runs one change, reports the outcome and reloads the overview. Returns true on success.
  async function run(done: string, path: string, body: unknown) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(path, body);
      setNotice(done);
      data.reload();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const overview = data.data;
  const term = overview?.terms.find((t) => t.id === overview.term_id);
  const ctx = { overview: overview!, term, roles, busy, run };
  return (
    <section>
      <div className="admin-section-heading">
        <div>
          <h2>Finances</h2>
          <p>
            Record income and expenses as they happen. Only entries verified by a reviewer count
            toward balances and reports.
          </p>
        </div>
      </div>
      <div className="admin-tabs" role="group" aria-label="Finance records">
        {(Object.keys(tabs) as Tab[]).map((name) => (
          <Button
            key={name}
            variant={tab === name ? "default" : "outline"}
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
          >
            {tabs[name]}
          </Button>
        ))}
      </div>
      <RemoteState {...data} retry={data.reload} />
      {error && <Notice error>{error}</Notice>}
      {notice && <Notice>{notice}</Notice>}
      {overview && (
        <>
          {overview.terms.length > 0 && tab !== "terms" && (
            <Field label="Term">
              {(id) => (
                <select
                  id={id}
                  value={overview.term_id ?? ""}
                  onChange={(e) => setTermId(e.target.value)}
                >
                  {overview.terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.status})
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {tab === "ledger" && <Ledger {...ctx} />}
          {tab === "projects" && <Projects {...ctx} />}
          {tab === "reconciliation" && <Reconciliations {...ctx} />}
          {tab === "reports" && <Reports {...ctx} />}
          {tab === "terms" && <Terms {...ctx} />}
        </>
      )}
    </section>
  );
}

type Ctx = {
  overview: Overview;
  term: Term | undefined;
  roles: Roles;
  busy: boolean;
  run: (done: string, path: string, body: unknown) => Promise<boolean>;
};

function Ledger({ overview, term, roles, busy, run }: Ctx) {
  const [form, setForm] = useState({
    kind: "expense",
    entryDate: "",
    amount: "",
    description: "",
    category: "",
    accountId: "",
    projectId: "",
    relatedEntryId: "",
    direction: "in",
    reason: "",
  });
  const [key, setKey] = useState(newKey);
  const [formError, setFormError] = useState("");
  const set = (field: keyof typeof form) => (value: string) =>
    setForm((old) => ({ ...old, [field]: value }));
  const correction = form.kind === "refund" || form.kind === "reversal";
  const activeAccounts = overview.accounts.filter((a) => a.active);
  const correctable = overview.entries.filter(
    (e) => e.state === "verified" && e.kind !== "reversal",
  );
  async function record(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    let amountCentavos: number;
    try {
      amountCentavos = pesosToCentavos(form.amount.trim());
    } catch (cause) {
      setFormError(errorMessage(cause));
      return;
    }
    const saved = await run(
      "Entry recorded. It counts once a reviewer verifies it.",
      "/api/admin/finance/entry",
      {
        idempotencyKey: key,
        kind: form.kind,
        entryDate: form.entryDate,
        amountCentavos,
        description: form.description,
        category: form.category.trim() || null,
        accountId: correction ? null : form.accountId || null,
        projectId: correction ? null : form.projectId || null,
        relatedEntryId: correction ? form.relatedEntryId : null,
        direction: form.kind === "adjustment" ? form.direction : null,
        reason: form.reason.trim() || null,
      },
    );
    if (saved) {
      setKey(newKey());
      setForm((old) => ({
        ...old,
        amount: "",
        description: "",
        category: "",
        reason: "",
        relatedEntryId: "",
      }));
    }
  }
  async function attach(entryId: string, file: File | undefined) {
    if (!file) return;
    const data = new FormData();
    data.set("file", file);
    data.set("entryId", entryId);
    await run("Receipt attached.", "/api/admin/finance/receipt", data);
  }
  const review = (entryId: string, decision: "verified" | "rejected") => {
    const reason =
      decision === "rejected" ? window.prompt("Reason for rejecting this entry")?.trim() : null;
    if (decision === "rejected" && !reason) return;
    void run(
      decision === "verified" ? "Entry verified." : "Entry rejected.",
      "/api/admin/finance/entry/review",
      { entryId, decision, reason },
    );
  };
  if (!term)
    return (
      <p className="admin-empty">
        No term is open yet. An owner opens the first term under Terms and accounts.
      </p>
    );
  return (
    <>
      <div className="admin-table-wrap">
        <table>
          <caption className="sr-only">Verified balance for {term.label}</caption>
          <tbody>
            <tr>
              <th scope="row">Opening balance</th>
              <td>{peso(term.totals.opening)}</td>
            </tr>
            <tr>
              <th scope="row">Verified income</th>
              <td>{peso(term.totals.income)}</td>
            </tr>
            <tr>
              <th scope="row">Verified expenses</th>
              <td>{peso(term.totals.expenses)}</td>
            </tr>
            <tr>
              <th scope="row">Closing balance</th>
              <td>{peso(term.totals.closing)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {roles.treasurer && term.status === "open" && (
        <form className="admin-overview" onSubmit={record}>
          <fieldset disabled={busy}>
            <legend>Record an entry</legend>
            <Field label="Type" required>
              {(id) => (
                <select id={id} value={form.kind} onChange={(e) => set("kind")(e.target.value)}>
                  {Object.entries(kinds).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <TextField
              label="Date"
              type="date"
              required
              value={form.entryDate}
              onChange={set("entryDate")}
            />
            <TextField
              label="Amount (₱)"
              required
              value={form.amount}
              onChange={set("amount")}
              hint="For example 1250.50"
              maxLength={14}
            />
            <TextField
              label="Description"
              required
              value={form.description}
              onChange={set("description")}
              maxLength={300}
            />
            <TextField
              label="Category"
              value={form.category}
              onChange={set("category")}
              maxLength={100}
            />
            {correction ? (
              <Field
                label="Entry to correct"
                required
                hint="Only verified entries can be corrected."
              >
                {(id) => (
                  <select
                    id={id}
                    required
                    value={form.relatedEntryId}
                    onChange={(e) => set("relatedEntryId")(e.target.value)}
                  >
                    <option value="">Choose an entry</option>
                    {correctable.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.entry_date} · {e.description} · {peso(e.amount_centavos)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ) : (
              <>
                {activeAccounts.length > 1 && (
                  <Field label="Account" required>
                    {(id) => (
                      <select
                        id={id}
                        required
                        value={form.accountId}
                        onChange={(e) => set("accountId")(e.target.value)}
                      >
                        <option value="">Choose an account</option>
                        {activeAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                )}
                <Field label="Project">
                  {(id) => (
                    <select
                      id={id}
                      value={form.projectId}
                      onChange={(e) => set("projectId")(e.target.value)}
                    >
                      <option value="">No project</option>
                      {overview.projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </>
            )}
            {form.kind === "adjustment" && (
              <Field label="Direction" required>
                {(id) => (
                  <select
                    id={id}
                    value={form.direction}
                    onChange={(e) => set("direction")(e.target.value)}
                  >
                    <option value="in">Increase balance</option>
                    <option value="out">Decrease balance</option>
                  </select>
                )}
              </Field>
            )}
            {(form.kind === "reversal" || form.kind === "adjustment" || form.kind === "refund") && (
              <TextField
                label="Reason"
                required={form.kind !== "refund"}
                value={form.reason}
                onChange={set("reason")}
                maxLength={1000}
              />
            )}
            {formError && <Notice error>{formError}</Notice>}
            <Button type="submit">{busy ? "Saving…" : "Record entry"}</Button>
          </fieldset>
        </form>
      )}
      <div className="admin-table-wrap">
        <table>
          <caption className="sr-only">Entries for {term.label}</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Description</th>
              <th scope="col">Type</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
              <th scope="col">Receipts</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {overview.entries.map((e) => (
              <tr key={e.id}>
                <td>{formatDate(e.entry_date)}</td>
                <th scope="row">
                  {e.description}
                  {e.reason && <small className="admin-help"> {e.reason}</small>}
                </th>
                <td>{kinds[e.kind] ?? e.kind}</td>
                <td>
                  {e.direction === "out" ? "−" : "+"}
                  {peso(e.amount_centavos)}
                </td>
                <td>
                  {e.state === "pending"
                    ? "Awaiting review"
                    : e.state === "verified"
                      ? "Verified"
                      : "Rejected"}
                </td>
                <td>
                  {e.receipts.map((r, i) => (
                    <a key={r.id} href={`/api/admin/finance/receipt?id=${r.id}`} download>
                      Receipt {i + 1}
                    </a>
                  ))}
                  {roles.treasurer && term.status === "open" && (
                    <label className="admin-row-actions">
                      <span className="sr-only">Attach a receipt to {e.description}</span>
                      <input
                        type="file"
                        accept="application/pdf,image/jpeg,image/png,image/webp"
                        disabled={busy}
                        onChange={(ev) => {
                          void attach(e.id, ev.target.files?.[0]);
                          ev.target.value = "";
                        }}
                      />
                    </label>
                  )}
                </td>
                <td>
                  {roles.reviewer &&
                    e.state === "pending" &&
                    !(e.mine && overview.independent_review) && (
                      <div className="admin-row-actions">
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => review(e.id, "verified")}
                        >
                          Verify
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => review(e.id, "rejected")}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {overview.entries.length === 0 && (
          <p className="admin-empty">No entries recorded for this term.</p>
        )}
      </div>
    </>
  );
}

function Projects({ overview, term, roles, busy, run }: Ctx) {
  const [title, setTitle] = useState("");
  const [eventId, setEventId] = useState("");
  const [attribution, setAttribution] = useState("");
  const [budgets, setBudgets] = useState<Record<string, string>>({});
  const [budgetError, setBudgetError] = useState("");
  if (!term) return <p className="admin-empty">Open a term before adding projects.</p>;
  async function add(event: FormEvent) {
    event.preventDefault();
    if (
      await run("Project added.", "/api/admin/finance/project", {
        termId: term!.id,
        title,
        eventContentId: eventId || null,
        publicAttribution: attribution.trim() || null,
      })
    ) {
      setTitle("");
      setEventId("");
      setAttribution("");
    }
  }
  async function propose(projectId: string) {
    setBudgetError("");
    let amountCentavos: number;
    try {
      amountCentavos = pesosToCentavos((budgets[projectId] ?? "").trim());
    } catch (cause) {
      setBudgetError(errorMessage(cause));
      return;
    }
    const reason = window.prompt("Reason for this budget")?.trim();
    if (!reason) return;
    await run("Budget proposed for approval.", "/api/admin/finance/budget", {
      projectId,
      amountCentavos,
      reason,
    });
  }
  const approve = (projectId: string) => {
    const reason = window
      .prompt("Approval note (for example, the meeting where it was approved)")
      ?.trim();
    if (reason)
      void run("Budget approved.", "/api/admin/finance/budget/approve", { projectId, reason });
  };
  return (
    <>
      {roles.treasurer && term.status === "open" && (
        <form className="admin-overview" onSubmit={add}>
          <fieldset disabled={busy}>
            <legend>Add a project</legend>
            <TextField label="Title" required value={title} onChange={setTitle} maxLength={200} />
            <Field label="Related event" hint="The event must take place within this term.">
              {(id) => (
                <select id={id} value={eventId} onChange={(e) => setEventId(e.target.value)}>
                  <option value="">No event</option>
                  {overview.events.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title} ({e.date})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <TextField
              label="Public attribution"
              value={attribution}
              onChange={setAttribution}
              maxLength={200}
              hint="Shown in public reports only after a reviewer approves it."
            />
            <Button type="submit">Add project</Button>
          </fieldset>
        </form>
      )}
      {budgetError && <Notice error>{budgetError}</Notice>}
      <div className="admin-table-wrap">
        <table>
          <caption className="sr-only">Projects for {term.label}</caption>
          <thead>
            <tr>
              <th scope="col">Project</th>
              <th scope="col">Proposed budget</th>
              <th scope="col">Approved budget</th>
              <th scope="col">Attribution</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {overview.projects.map((p) => (
              <tr key={p.id}>
                <th scope="row">{p.title}</th>
                <td>
                  {peso(p.proposed_centavos)}
                  {p.proposal_pending && " (awaiting approval)"}
                </td>
                <td>{peso(p.approved_centavos)}</td>
                <td>
                  {p.public_attribution ?? "—"}
                  {p.public_attribution && !p.attribution_approved && " (awaiting approval)"}
                </td>
                <td>
                  <div className="admin-row-actions">
                    {roles.treasurer && term.status === "open" && (
                      <>
                        <Input
                          aria-label={`New budget for ${p.title} (₱)`}
                          placeholder="Budget (₱)"
                          value={budgets[p.id] ?? ""}
                          maxLength={14}
                          onChange={(e) =>
                            setBudgets((old) => ({ ...old, [p.id]: e.target.value }))
                          }
                        />
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => void propose(p.id)}
                        >
                          Propose budget
                        </Button>
                      </>
                    )}
                    {roles.reviewer &&
                      p.proposal_pending &&
                      !(p.proposed_by_me && overview.independent_review) && (
                        <Button variant="outline" disabled={busy} onClick={() => approve(p.id)}>
                          Approve budget
                        </Button>
                      )}
                    {roles.reviewer &&
                      p.public_attribution &&
                      !p.attribution_approved &&
                      !(p.mine && overview.independent_review) && (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void run(
                              "Attribution approved.",
                              "/api/admin/finance/project/approve-attribution",
                              { projectId: p.id },
                            )
                          }
                        >
                          Approve attribution
                        </Button>
                      )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {overview.projects.length === 0 && (
          <p className="admin-empty">No projects for this term.</p>
        )}
      </div>
    </>
  );
}

function Terms({ overview, roles, busy, run }: Ctx) {
  const [label, setLabel] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [opening, setOpening] = useState("");
  const [account, setAccount] = useState({ name: "", kind: "e_wallet" });
  const [formError, setFormError] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const first = overview.terms.length === 0;
  const open = overview.terms.find((t) => t.status === "open");
  async function openTerm(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    let openingCentavos: number | null = null;
    if (first) {
      try {
        openingCentavos = pesosToCentavos(opening.trim());
      } catch (cause) {
        setFormError(errorMessage(cause));
        return;
      }
    }
    if (
      await run("Term opened.", "/api/admin/finance/term", { label, startsOn, openingCentavos })
    ) {
      setLabel("");
      setStartsOn("");
      setOpening("");
    }
  }
  return (
    <>
      <div className="admin-table-wrap">
        <table>
          <caption className="sr-only">Terms</caption>
          <thead>
            <tr>
              <th scope="col">Term</th>
              <th scope="col">Period</th>
              <th scope="col">Status</th>
              <th scope="col">Opening balance</th>
              <th scope="col">Closing balance</th>
            </tr>
          </thead>
          <tbody>
            {overview.terms.map((t) => (
              <tr key={t.id}>
                <th scope="row">{t.label}</th>
                <td>
                  {formatDate(t.starts_on)} – {t.ends_on ? formatDate(t.ends_on) : "present"}
                </td>
                <td>{t.status === "open" ? "Open" : "Closed"}</td>
                <td>
                  {peso(t.opening_centavos)}{" "}
                  {t.opening_basis === "verified_initial" ? "(initial)" : "(carried forward)"}
                </td>
                <td>{peso(t.totals.closing)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {first && <p className="admin-empty">No terms yet.</p>}
      </div>
      {roles.owner && open && (
        <form
          className="admin-overview"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              window.confirm(`Close ${open.label}? A closed term and its entries cannot change.`) &&
              (await run("Term closed.", "/api/admin/finance/term/close", {
                termId: open.id,
                endsOn,
              }))
            )
              setEndsOn("");
          }}
        >
          <fieldset disabled={busy}>
            <legend>Close {open.label}</legend>
            <p className="admin-help">
              Every entry must be reviewed, and a reviewed reconciliation dated on the end date must
              match the ledger.
            </p>
            <TextField label="End date" type="date" required value={endsOn} onChange={setEndsOn} />
            <Button type="submit">Close term</Button>
          </fieldset>
        </form>
      )}
      {roles.owner && (
        <form className="admin-overview" onSubmit={(event) => event.preventDefault()}>
          <fieldset disabled={busy}>
            <legend>Independent review</legend>
            <label>
              <input
                type="checkbox"
                checked={overview.independent_review}
                onChange={(e) =>
                  void run("Review policy updated.", "/api/admin/finance/policy", {
                    independentReview: e.target.checked,
                  })
                }
              />{" "}
              Nobody may review, approve or verify their own finance records
            </label>
          </fieldset>
        </form>
      )}
      {roles.owner && (
        <form className="admin-overview" onSubmit={openTerm}>
          <fieldset disabled={busy}>
            <legend>Open a term</legend>
            <TextField
              label="Label"
              required
              value={label}
              onChange={setLabel}
              maxLength={100}
              hint="For example 2027 Term A"
            />
            <TextField
              label="Start date"
              type="date"
              required
              value={startsOn}
              onChange={setStartsOn}
            />
            {first ? (
              <TextField
                label="Verified opening balance (₱)"
                required
                value={opening}
                onChange={setOpening}
                maxLength={14}
                hint="Use the balance shown on the account statement."
              />
            ) : (
              <p className="admin-help">
                The opening balance carries forward from the previous term.
              </p>
            )}
            {formError && <Notice error>{formError}</Notice>}
            <Button type="submit">Open term</Button>
          </fieldset>
        </form>
      )}
      <div className="admin-table-wrap">
        <table>
          <caption className="sr-only">Accounts</caption>
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col">Type</th>
              <th scope="col">Status</th>
              {roles.owner && (
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {overview.accounts.map((a) => (
              <tr key={a.id}>
                <th scope="row">{a.name}</th>
                <td>{a.kind === "e_wallet" ? "E-wallet" : a.kind === "bank" ? "Bank" : "Cash"}</td>
                <td>{a.active ? "In use" : "Retired"}</td>
                {roles.owner && (
                  <td>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          a.active ? "Account retired." : "Account restored.",
                          "/api/admin/finance/account",
                          {
                            id: a.id,
                            name: a.name,
                            kind: a.kind,
                            active: !a.active,
                          },
                        )
                      }
                    >
                      {a.active ? "Retire" : "Restore"}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {overview.accounts.length === 0 && <p className="admin-empty">No accounts yet.</p>}
      </div>
      {roles.owner && (
        <form
          className="admin-overview"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              await run("Account added.", "/api/admin/finance/account", {
                ...account,
                active: true,
              })
            )
              setAccount({ name: "", kind: "e_wallet" });
          }}
        >
          <fieldset disabled={busy}>
            <legend>Add an account</legend>
            <TextField
              label="Name"
              required
              value={account.name}
              onChange={(name) => setAccount((o) => ({ ...o, name }))}
              maxLength={100}
            />
            <Field label="Type" required>
              {(id) => (
                <select
                  id={id}
                  value={account.kind}
                  onChange={(e) => setAccount((o) => ({ ...o, kind: e.target.value }))}
                >
                  <option value="e_wallet">E-wallet</option>
                  <option value="bank">Bank</option>
                  <option value="cash">Cash</option>
                </select>
              )}
            </Field>
            <Button type="submit">Add account</Button>
          </fieldset>
        </form>
      )}
    </>
  );
}

function Reconciliations({ overview, term, roles, busy, run }: Ctx) {
  const [asOf, setAsOf] = useState("");
  const [statement, setStatement] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState("");
  if (!term) return <p className="admin-empty">Open a term before reconciling.</p>;
  async function record(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    let statementCentavos: number;
    try {
      statementCentavos = pesosToCentavos(statement.trim());
    } catch (cause) {
      setFormError(errorMessage(cause));
      return;
    }
    if (
      await run("Reconciliation recorded.", "/api/admin/finance/reconciliation", {
        termId: term!.id,
        asOf,
        statementCentavos,
        note: note.trim() || null,
      })
    ) {
      setStatement("");
      setNote("");
    }
  }
  return (
    <>
      {roles.treasurer && term.status === "open" && (
        <form className="admin-overview" onSubmit={record}>
          <fieldset disabled={busy}>
            <legend>Record a reconciliation</legend>
            <p className="admin-help">
              Enter the balance shown on the account statement. The ledger figure is calculated from
              verified entries up to that date.
            </p>
            <TextField
              label="Statement date"
              type="date"
              required
              value={asOf}
              onChange={setAsOf}
            />
            <TextField
              label="Statement balance (₱)"
              required
              value={statement}
              onChange={setStatement}
              maxLength={14}
            />
            <TextField label="Note" value={note} onChange={setNote} maxLength={1000} />
            {formError && <Notice error>{formError}</Notice>}
            <Button type="submit">Record reconciliation</Button>
          </fieldset>
        </form>
      )}
      <div className="admin-table-wrap">
        <table>
          <caption className="sr-only">Reconciliations for {term.label}</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Statement</th>
              <th scope="col">Ledger</th>
              <th scope="col">Difference</th>
              <th scope="col">Status</th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {overview.reconciliations.map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  {formatDate(r.as_of)}
                  {r.note && <small className="admin-help"> {r.note}</small>}
                </th>
                <td>{peso(r.statement_centavos)}</td>
                <td>{peso(r.ledger_centavos)}</td>
                <td>
                  {r.difference_centavos === 0
                    ? "None"
                    : (r.difference_centavos > 0 ? "+" : "−") +
                      peso(Math.abs(r.difference_centavos))}
                </td>
                <td>{r.reviewed ? "Reviewed" : "Awaiting review"}</td>
                <td>
                  {roles.reviewer && !r.reviewed && !(r.mine && overview.independent_review) && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          "Reconciliation reviewed.",
                          "/api/admin/finance/reconciliation/review",
                          { id: r.id },
                        )
                      }
                    >
                      Mark reviewed
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {overview.reconciliations.length === 0 && (
          <p className="admin-empty">No reconciliations for this term.</p>
        )}
      </div>
    </>
  );
}

const publication = {
  pending: "Awaiting website rebuild",
  published: "Published",
  failed: "Publication failed",
  withdrawn: "Withdrawn",
};

function Reports({ overview, term, roles, busy, run }: Ctx) {
  if (!term) return <p className="admin-empty">Open a term before preparing reports.</p>;
  const latest = overview.reports[0];
  const open = term.status === "open";
  const today = manilaDate();
  const unchecked = overview.entries.filter((e) => e.state === "pending").length;
  // The database refuses these too; saying why here is clearer than its general message.
  const blocked =
    open && term.starts_on > today
      ? `${term.label} has not started yet.`
      : open && overview.entries.some((e) => e.state === "verified" && e.entry_date > today)
        ? "A verified entry is dated in the future. Wait for that date, or reverse the entry."
        : null;
  const correcting = latest && !latest.payload.as_of;
  const replaced = (r: Report) =>
    overview.reports.some(
      (n) =>
        n.version > r.version &&
        (n.publication === "published" ||
          n.publication === "pending" ||
          (r.payload.as_of && n.publication === "withdrawn")),
    );
  const prepare = () => {
    const reason = correcting
      ? window.prompt("Reason for the corrected version (at least 5 characters)")?.trim()
      : null;
    if (correcting && !reason) return;
    void run("Report prepared for approval.", "/api/admin/finance/report", {
      termId: term.id,
      reason,
    });
  };
  const withdraw = (reportId: string) => {
    const reason = window
      .prompt("Reason for withdrawing this report (at least 5 characters)")
      ?.trim();
    if (reason)
      void run("Report withdrawn.", "/api/admin/finance/report/withdraw", { reportId, reason });
  };
  return (
    <>
      {open && (
        <p>
          A progress report shows verified entries up to today, marked “Term in progress”.{" "}
          {unchecked > 0 &&
            `${unchecked} ${unchecked === 1 ? "entry is" : "entries are"} still unchecked and will be left out.`}
        </p>
      )}
      {blocked && <p className="admin-empty">{blocked}</p>}
      {roles.treasurer && (
        <div className="admin-actions">
          <Button disabled={busy || !!blocked} onClick={prepare}>
            {open
              ? "Prepare progress report"
              : correcting
                ? "Prepare a corrected version"
                : "Prepare final report"}
          </Button>
        </div>
      )}
      {overview.reports.map((r) => (
        <article className="admin-overview" key={r.id}>
          <h3>
            {r.label}, version {r.version}{" "}
            {r.payload.as_of ? `(progress, as of ${formatDate(r.payload.as_of)})` : "(final)"}
          </h3>
          <p>
            {r.approved
              ? r.publication
                ? replaced(r) && r.publication !== "withdrawn"
                  ? "Replaced by a later version"
                  : publication[r.publication]
                : "Approved"
              : r === latest && (open || !r.payload.as_of)
                ? "Awaiting approval"
                : "Not approved, no longer needed"}
            {r.correction_reason && ` · Reason: ${r.correction_reason}`}
          </p>
          <div className="admin-table-wrap">
            <table>
              <caption className="sr-only">Totals</caption>
              <tbody>
                <tr>
                  <th scope="row">Opening balance</th>
                  <td>{peso(r.payload.totals.opening)}</td>
                </tr>
                <tr>
                  <th scope="row">Income ({r.payload.income.length} lines)</th>
                  <td>{peso(r.payload.totals.income)}</td>
                </tr>
                <tr>
                  <th scope="row">Expenses ({r.payload.expenses.length} lines)</th>
                  <td>{peso(r.payload.totals.expenses)}</td>
                </tr>
                <tr>
                  <th scope="row">
                    {r.payload.as_of ? "Balance on that date" : "Closing balance"}
                  </th>
                  <td>{peso(r.payload.totals.closing)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <details>
            <summary>Line items</summary>
            <div className="admin-table-wrap">
              <table>
                <caption className="sr-only">Line items</caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Description</th>
                    <th scope="col">Type</th>
                    <th scope="col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ...r.payload.income.map((l) => ({ ...l, sign: "+" })),
                    ...r.payload.expenses.map((l) => ({ ...l, sign: "−" })),
                  ]
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map((l, i) => (
                      <tr key={i}>
                        <td>{formatDate(l.date)}</td>
                        <th scope="row">{l.description}</th>
                        <td>{kinds[l.kind] ?? l.kind}</td>
                        <td>
                          {l.sign}
                          {peso(l.amount_centavos)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
          <div className="admin-row-actions">
            {roles.reviewer &&
              !r.approved &&
              r === latest &&
              (open || !r.payload.as_of) &&
              !(r.mine && overview.independent_review) && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm("Approve this report for publication on the public website?")
                    )
                      void run(
                        "Report approved. It is published after the next website rebuild.",
                        "/api/admin/finance/report/approve",
                        { reportId: r.id },
                      );
                  }}
                >
                  Approve for publication
                </Button>
              )}
            {roles.owner && r.publication === "published" && !replaced(r) && (
              <Button variant="outline" disabled={busy} onClick={() => withdraw(r.id)}>
                Withdraw
              </Button>
            )}
          </div>
        </article>
      ))}
    </>
  );
}
