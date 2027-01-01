import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { manilaDate } from "@/lib/chapter-events";
import { formatDate } from "@/lib/finance";
import { AdminLink } from "../navigation";
import { StatusLabel, TextField } from "../shared";
import { BackLink, financeAt, useFinance, type Step } from "./context";
import { parseAmount, peso, recordedBalance, type Check } from "./finance-data.ts";
import { focusFirstError } from "../focus-first-error.ts";

const differenceText = (difference: number) =>
  difference === 0
    ? "It matches."
    : difference < 0
      ? `You have ${peso(-difference)} less than the records show.`
      : `You have ${peso(difference)} more than the records show.`;

export function BalanceCheck() {
  const finance = useFinance();
  const { api, overview, term, canRecord, canConfirm, solo, blocked, busy, run } = finance;
  // Kept while the person goes to look for a missing record and comes back.
  const { counts, setCounts } = finance;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const accounts = overview.accounts.filter((a) => a.active);
  if (!term)
    return (
      <>
        <BackLink to={financeAt({ view: "money" })}>Money in and out</BackLink>
        <h1 tabIndex={-1}>Check the balance</h1>
        <p>There is nothing to check until a term is open.</p>
      </>
    );
  const amounts = accounts.map((a) => parseAmount(counts.amounts[a.id] ?? "", { zero: true }));
  const complete = accounts.length > 0 && amounts.every((a) => a !== null);
  const counted = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  const recorded = recordedBalance(term, overview.entries, counts.date);
  const difference = counted - recorded;
  const pending = overview.entries.filter((e) => e.state === "pending").length;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Record<string, string> = {};
    accounts.forEach((a, i) => {
      if (amounts[i] === null) found[a.id] = "Enter the amount, or 0 if there is none.";
    });
    if (!counts.date || counts.date < term!.starts_on || counts.date > manilaDate())
      found["date"] =
        `Choose a date from ${formatDate(term!.starts_on)}, the first day of this term, up to today.`;
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError(event.currentTarget);
    // The saved check holds one total, so the separate amounts go in its note.
    const parts =
      accounts.length > 1
        ? accounts.map((a, i) => `${a.name} ${peso(amounts[i])}`).join(" + ")
        : "";
    const note = [parts, counts.note.trim()].filter(Boolean).join(". ").slice(0, 1000);
    let check: Check | undefined;
    const steps: Step[] = [
      {
        do: async () => {
          check = await api<Check>("/api/admin/finance/reconciliation", {
            termId: term!.id,
            accountId: accounts[0]!.id,
            asOf: counts.date,
            statementCentavos: counted,
            note: note || null,
          });
        },
      },
    ];
    if (solo)
      steps.push({
        failed: "The check was saved, but it is not confirmed yet. Confirm it below.",
        do: () => api("/api/admin/finance/reconciliation/review", { id: check!.id }),
      });
    const outcome = await run(
      steps,
      () =>
        `Check saved. ${differenceText(check!.difference_centavos)}${solo ? "" : " A second person needs to confirm it."}`,
    );
    if (outcome !== "failed") setCounts({ date: manilaDate(), amounts: {}, note: "" });
  }

  return (
    <>
      <BackLink to={financeAt({ view: "money", term: term.id })}>Money in and out</BackLink>
      <h1 tabIndex={-1}>Check the balance</h1>
      <p>
        Count the money you really have and compare it with the records. Do this about once a month,
        and on the last day of the term.
      </p>
      {canRecord && term.status === "open" && (
        <form className="admin-short-form" onSubmit={(e) => void save(e)} noValidate>
          <fieldset disabled={busy}>
            {accounts.map((account) => (
              <TextField
                key={account.id}
                label={`${account.name} (₱)`}
                required
                inputMode="decimal"
                value={counts.amounts[account.id] ?? ""}
                onChange={(value) =>
                  setCounts({ ...counts, amounts: { ...counts.amounts, [account.id]: value } })
                }
                maxLength={18}
                hint={
                  account.kind === "cash"
                    ? "Count the cash."
                    : "Use the balance shown in the app or on the statement."
                }
                error={errors[account.id]}
              />
            ))}
            {accounts.length === 0 && (
              <p>
                Add where the chapter keeps its money under{" "}
                <AdminLink to={financeAt({ view: "settings" })}>Settings</AdminLink> first.
              </p>
            )}
            <TextField
              label="Date counted"
              type="date"
              required
              value={counts.date}
              onChange={(date) => setCounts({ ...counts, date })}
              error={errors["date"]}
            />
            <div className="admin-compare" role="status">
              {complete && counts.date && (
                <>
                  <dl>
                    <div>
                      <dt>You counted</dt>
                      <dd>{peso(counted)}</dd>
                    </div>
                    <div>
                      <dt>The records show</dt>
                      <dd>{peso(recorded)}</dd>
                    </div>
                  </dl>
                  <p>
                    <StatusLabel tone={difference === 0 ? "good" : "problem"}>
                      {differenceText(difference)}
                    </StatusLabel>
                  </p>
                </>
              )}
            </div>
            {complete && difference !== 0 && (
              <div className="admin-decision">
                <h2>What to look for</h2>
                <ol className="admin-steps-text">
                  <li>
                    Something was not recorded.{" "}
                    <AdminLink
                      to={financeAt({
                        view: "money",
                        id: difference < 0 ? "expense" : "income",
                      })}
                    >
                      Record {difference < 0 ? "the missing expense" : "the missing income"}
                    </AdminLink>
                  </li>
                  {pending > 0 && (
                    <li>
                      {pending === 1 ? "1 record is" : `${pending} records are`} not counted yet.{" "}
                      <AdminLink to={financeAt({ view: "money" })}>Confirm what is left</AdminLink>
                    </li>
                  )}
                  <li>An amount was typed wrong. Open the record and choose “Fix a mistake”.</li>
                  <li>
                    You looked and cannot find it.{" "}
                    <AdminLink to={financeAt({ view: "money", id: "correction" })}>
                      Correct the balance with a reason
                    </AdminLink>
                  </li>
                </ol>
                <p className="admin-help">Your count stays here while you look.</p>
              </div>
            )}
            <TextField
              label="Note (optional)"
              value={counts.note}
              onChange={(note) => setCounts({ ...counts, note })}
              maxLength={500}
            />
            <Button type="submit" disabled={accounts.length === 0}>
              {busy ? "Saving…" : "Save this check"}
            </Button>
            {accounts.length > 1 && (
              <p className="admin-help">
                Moving money between {accounts.map((a) => a.name).join(" and ")} does not change the
                total, so it does not need a record.
              </p>
            )}
          </fieldset>
        </form>
      )}
      <h2>Earlier checks</h2>
      {overview.reconciliations.length === 0 ? (
        <p className="admin-empty">No checks in this term yet.</p>
      ) : (
        <ul className="admin-checks">
          {overview.reconciliations.map((c) => (
            <li key={c.id}>
              <div>
                <strong>{formatDate(c.as_of)}</strong>
                <small>
                  Counted {peso(c.statement_centavos)}, records showed {peso(c.ledger_centavos)}
                  {c.note && `. ${c.note}`}
                </small>
              </div>
              <StatusLabel tone={c.difference_centavos === 0 ? "good" : "problem"}>
                {c.difference_centavos === 0
                  ? "Matched"
                  : `${peso(Math.abs(c.difference_centavos))} ${c.difference_centavos < 0 ? "short" : "extra"}`}
              </StatusLabel>
              {!c.reviewed &&
                (canConfirm && !blocked(c.mine) ? (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        [
                          {
                            do: () => api("/api/admin/finance/reconciliation/review", { id: c.id }),
                          },
                        ],
                        () => "Check confirmed.",
                      )
                    }
                  >
                    Confirm check
                  </Button>
                ) : (
                  <small>Waiting for a second person</small>
                ))}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
