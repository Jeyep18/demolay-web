import { useState, type FormEvent } from "react";
import { ChevronRight, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/finance";
import { AdminLink } from "../navigation";
import { Field, StatusLabel, TextField, useUnsaved } from "../shared";
import { BackLink, financeAt, useFinance, type Step } from "./context";
import { parseAmount, peso, projectMoney, type Project } from "./finance-data.ts";
import { EntryList, ReasonForm } from "./Money";
import { focusFirstError } from "../focus-first-error.ts";

function budgetText({ spent, budget, left }: ReturnType<typeof projectMoney>) {
  if (budget === null || left === null) return `${peso(spent)} spent, no budget set`;
  return left < 0
    ? `${peso(spent)} spent of ${peso(budget)}, ${peso(-left)} over budget`
    : `${peso(spent)} spent of ${peso(budget)}, ${peso(left)} left`;
}
const needsDecision = (p: Project) =>
  !!p.proposal_pending || (!!p.public_attribution && !p.attribution_approved);

export function ProjectList() {
  const { overview, term, canRecord } = useFinance();
  if (!term) return <p className="admin-empty">Projects can be added once a term is open.</p>;
  return (
    <>
      <p>Group the spending of one activity, such as a clean-up, and see what is left to spend.</p>
      {canRecord && term.status === "open" && (
        <div className="admin-actions">
          <Button asChild>
            <AdminLink to={financeAt({ view: "projects", id: "new" })}>
              <Plus aria-hidden="true" />
              Add project
            </AdminLink>
          </Button>
        </div>
      )}
      {overview.projects.length === 0 ? (
        <p className="admin-empty">No projects in this term yet.</p>
      ) : (
        <ul className="admin-money">
          {overview.projects.map((project) => (
            <li key={project.id}>
              <AdminLink to={financeAt({ view: "projects", id: project.id, term: term.id })}>
                <span className="admin-task-text">
                  <strong>{project.title}</strong>
                  <small>{budgetText(projectMoney(project, overview.entries))}</small>
                  {term.status === "open" && needsDecision(project) && (
                    <StatusLabel tone="waiting">Waiting for approval</StatusLabel>
                  )}
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </AdminLink>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function AddProject() {
  const { api, overview, term, canRecord, solo, busy, run, finish } = useFinance();
  const [form, setForm] = useState({ title: "", event: "", credit: "" });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useUnsaved(!saved && Object.values(form).some(Boolean));
  const set = (field: keyof typeof form) => (value: string) =>
    setForm((old) => ({ ...old, [field]: value }));
  const events = overview.events.filter((e) => term && e.date >= term.starts_on);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError("Enter a name for the project.");
      return focusFirstError(event.currentTarget);
    }
    let id = "";
    const steps: Step[] = [
      {
        do: async () => {
          id = (
            await api<{ id: string }>("/api/admin/finance/project", {
              termId: term!.id,
              title: form.title.trim(),
              eventContentId: form.event || null,
              publicAttribution: form.credit.trim() || null,
            })
          ).id;
          setSaved(true);
        },
      },
    ];
    if (solo && form.credit.trim())
      steps.push({
        failed: "The project was added, but its public credit is not approved yet.",
        do: () => api("/api/admin/finance/project/approve-attribution", { projectId: id }),
      });
    await run(steps, () => "Project added. You can set its budget or record its expenses here.");
    if (id) finish(financeAt({ view: "projects", id }));
  }
  return (
    <>
      <BackLink to={financeAt({ view: "projects" })}>Projects</BackLink>
      <h1 tabIndex={-1}>Add project</h1>
      {!canRecord || term?.status !== "open" ? (
        <p>Projects can be added by someone who records finances, while a term is open.</p>
      ) : (
        <form className="admin-short-form" onSubmit={(e) => void submit(e)} noValidate>
          <fieldset disabled={busy}>
            <TextField
              label="Project name"
              required
              value={form.title}
              onChange={(value) => {
                set("title")(value);
                setError("");
              }}
              maxLength={200}
              error={error}
            />
            <Field
              label="Event on the website (optional)"
              hint="Links the project's spending to the event page once the term report is public."
            >
              {(id) => (
                <select id={id} value={form.event} onChange={(e) => set("event")(e.target.value)}>
                  <option value="">No event</option>
                  {events.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title} ({formatDate(e.date)})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <TextField
              label="Public credit (optional)"
              value={form.credit}
              onChange={set("credit")}
              maxLength={200}
              hint="Who to thank in the public report, such as a committee. It is public, so ask first."
            />
            <Button type="submit">{busy ? "Saving…" : "Add project"}</Button>
          </fieldset>
        </form>
      )}
    </>
  );
}

export function ProjectPage({ project }: { project: Project }) {
  const { api, overview, term, canRecord, canConfirm, blocked, busy, run } = useFinance();
  const open = term?.status === "open";
  const money = projectMoney(project, overview.entries);
  const entries = overview.entries.filter((e) => e.project_id === project.id);
  const event = overview.events.find((e) => e.id === project.event_content_id);
  const approveBudget = open && canConfirm && project.proposal_pending;
  const approveCredit =
    open && canConfirm && project.public_attribution && !project.attribution_approved;
  return (
    <>
      <BackLink to={financeAt({ view: "projects", ...(term && { term: term.id }) })}>
        Projects
      </BackLink>
      <h1 tabIndex={-1}>{project.title}</h1>
      <dl className="admin-facts">
        <div>
          <dt>Budget</dt>
          <dd>
            {money.budget === null ? "Not set" : peso(money.budget)}
            {project.proposal_pending &&
              ` (${peso(project.proposed_centavos)} is waiting for approval)`}
          </dd>
        </div>
        <div>
          <dt>Spent</dt>
          <dd>
            {peso(money.spent)}
            {money.received > 0 && ` (after ${peso(money.received)} received for this project)`}
          </dd>
        </div>
        {money.left !== null && (
          <div>
            <dt>{money.left < 0 ? "Over budget by" : "Left to spend"}</dt>
            <dd>{peso(Math.abs(money.left))}</dd>
          </div>
        )}
        {event && (
          <div>
            <dt>Event</dt>
            <dd>{event.title}</dd>
          </div>
        )}
        {project.public_attribution && (
          <div>
            <dt>Public credit</dt>
            <dd>
              {project.public_attribution}
              {!project.attribution_approved && " (waiting for approval)"}
            </dd>
          </div>
        )}
      </dl>
      {approveBudget && !blocked(project.proposed_by_me) && (
        <section className="admin-decision" aria-labelledby="budget-decision">
          <h2 id="budget-decision">Approve a budget of {peso(project.proposed_centavos)}?</h2>
          <ReasonForm
            label="Where was this agreed?"
            hint="For example: chapter meeting on 3 March."
            action="Approve budget"
            onSubmit={(reason) =>
              run(
                [
                  {
                    do: () =>
                      api("/api/admin/finance/budget/approve", { projectId: project.id, reason }),
                  },
                ],
                () => "Budget approved.",
              )
            }
          />
        </section>
      )}
      {approveCredit && !blocked(project.mine) && (
        <section className="admin-decision" aria-labelledby="credit-decision">
          <h2 id="credit-decision">Show this credit in the public report?</h2>
          <p>“{project.public_attribution}”</p>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(
                [
                  {
                    do: () =>
                      api("/api/admin/finance/project/approve-attribution", {
                        projectId: project.id,
                      }),
                  },
                ],
                () => "Public credit approved.",
              )
            }
          >
            Approve credit
          </Button>
        </section>
      )}
      {canRecord && open && (
        <>
          <div className="admin-actions">
            <Button asChild>
              <AdminLink to={financeAt({ view: "money", id: "expense", project: project.id })}>
                <Minus aria-hidden="true" />
                Record expense for this project
              </AdminLink>
            </Button>
          </div>
          <details className="admin-details">
            <summary>{money.budget === null ? "Set a budget" : "Change the budget"}</summary>
            <BudgetForm project={project} />
          </details>
        </>
      )}
      <h2>Money in and out</h2>
      {entries.length > 0 ? (
        <EntryList entries={entries} />
      ) : (
        <p className="admin-empty">Nothing is recorded for this project yet.</p>
      )}
    </>
  );
}

function BudgetForm({ project }: { project: Project }) {
  const { api, solo, busy, run } = useFinance();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; reason?: string }>({});
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = parseAmount(amount, { zero: true });
    const found: typeof errors = {};
    if (value === null) found.amount = "Enter an amount, such as 5000.";
    if (reason.trim().length < 5) found.reason = "Explain in at least 5 characters.";
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(event.currentTarget);
    const why = reason.trim();
    const steps: Step[] = [
      {
        do: () =>
          api("/api/admin/finance/budget", {
            projectId: project.id,
            amountCentavos: value,
            reason: why,
          }),
      },
    ];
    if (solo)
      steps.push({
        failed: "The budget was saved, but it is not approved yet. You can approve it above.",
        do: () => api("/api/admin/finance/budget/approve", { projectId: project.id, reason: why }),
      });
    const outcome = await run(steps, () =>
      solo ? "Budget set." : "Budget saved. It applies once a second person approves it.",
    );
    if (outcome === "failed") return;
    setAmount("");
    setReason("");
  }
  return (
    <form className="admin-short-form" onSubmit={(e) => void submit(e)} noValidate>
      <TextField
        label="Budget (₱)"
        required
        inputMode="decimal"
        value={amount}
        onChange={setAmount}
        maxLength={18}
        error={errors.amount}
      />
      <TextField
        label="Where was this agreed?"
        required
        value={reason}
        onChange={setReason}
        maxLength={1000}
        hint="For example: chapter meeting on 3 March."
        error={errors.reason}
      />
      <Button type="submit" variant="outline" disabled={busy}>
        {busy ? "Saving…" : "Save budget"}
      </Button>
    </form>
  );
}
