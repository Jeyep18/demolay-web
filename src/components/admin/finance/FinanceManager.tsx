import { useEffect, useMemo, useRef, useState } from "react";
import { Settings } from "lucide-react";
import { manilaDate } from "@/lib/chapter-events";
import type { AdminLocation, FinanceView } from "../admin-url.ts";
import { AdminLink, useGo } from "../navigation";
import { Field, Notice, RemoteState, errorMessage, useRemote, type Api } from "../shared";
import { BalanceCheck } from "./BalanceCheck";
import {
  BackLink,
  FinanceContext,
  financeAt,
  type Counts,
  type Finance,
  type Message,
} from "./context";
import { EndOfTerm, FinanceSettings } from "./EndOfTerm";
import type { Overview } from "./finance-data.ts";
import { EntryPage, MoneyList } from "./Money";
import { AddProject, ProjectList, ProjectPage } from "./Projects";
import { RecordForm } from "./RecordForm";

const tabs: [FinanceView, string][] = [
  ["money", "Money in and out"],
  ["projects", "Projects"],
  ["end-of-term", "End of term"],
];

export function FinanceManager({
  api,
  owner,
  capabilities = [],
  location,
}: {
  api: Api;
  owner: boolean;
  capabilities?: string[];
  location: AdminLocation;
}) {
  const go = useGo();
  const { view = "money", id, term: termId } = location;
  const path = termId ? `/api/admin/finance?term=${termId}` : "/api/admin/finance";
  const remote = useRemote<Overview>(api, path);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState<Message>();
  const [counts, setCounts] = useState<Counts>({ date: manilaDate(), amounts: {}, note: "" });

  // Refreshing after a save keeps the screen, and anything typed on it, in place.
  const last = useRef<{ path: string; data: Overview } | undefined>(undefined);
  if (remote.data) last.current = { path, data: remote.data };
  const overview =
    remote.data ?? (last.current?.path === path && !remote.error ? last.current.data : undefined);

  // A result belongs to the screen it happened on, or to the one a save leads to.
  const keepResult = useRef(false);
  const place = `${view}/${id ?? ""}/${termId ?? ""}`;
  useEffect(() => {
    if (keepResult.current) {
      keepResult.current = false;
      return;
    }
    setError("");
    setMessage(undefined);
  }, [place]);

  const { reload } = remote;
  const finance = useMemo<Finance | null>(() => {
    if (!overview) return null;
    const canRecord = owner || capabilities.includes("treasurer");
    const canConfirm = owner || capabilities.includes("financial_reviewer");
    return {
      api,
      overview,
      owner,
      canRecord,
      canConfirm,
      term: overview.terms.find((t) => t.id === overview.term_id),
      openTerm: overview.terms.find((t) => t.status === "open"),
      solo: canRecord && canConfirm && !overview.independent_review,
      blocked: (mine) => mine === true && overview.independent_review,
      busy,
      counts,
      setCounts,
      async run(steps, done) {
        setBusy(true);
        setError("");
        setMessage(undefined);
        let finished = 0;
        try {
          for (const step of steps) {
            await step.do();
            finished++;
          }
          const result = done();
          setMessage(typeof result === "string" ? { text: result } : result);
          reload();
          return "done";
        } catch (cause) {
          const saved = finished > 0 ? `${steps[finished]?.failed ?? ""} ` : "";
          // Earlier steps did change something, so the usual reassurance would be wrong here.
          const why = errorMessage(cause);
          setError(finished > 0 ? saved + why.replace(/^Nothing was changed\. /, "") : why);
          if (finished > 0) reload();
          return finished > 0 ? "partial" : "failed";
        } finally {
          setBusy(false);
        }
      },
      finish(to) {
        const next = `${to.view ?? "money"}/${to.id ?? ""}/${to.term ?? ""}`;
        keepResult.current = next !== place;
        go(to, { saved: true });
      },
    };
    // `reload` is a new function on every render but always does the same thing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, overview, owner, capabilities, busy, counts, place, go]);

  const inside = !!id || view === "settings";
  const inTerm = termId ? { term: termId } : {};
  return (
    <FinanceContext.Provider value={finance}>
      <section>
        {!inside && (
          <>
            <div className="admin-section-heading">
              <h1 tabIndex={-1}>Finances</h1>
              <AdminLink className="admin-quiet-link" to={financeAt({ view: "settings" })}>
                <Settings size={18} aria-hidden="true" />
                Settings
              </AdminLink>
            </div>
            <nav className="admin-view-tabs" aria-label="Finances">
              {tabs.map(([name, label]) => (
                <AdminLink
                  key={name}
                  to={financeAt({ view: name, ...inTerm })}
                  aria-current={view === name ? "page" : undefined}
                >
                  {label}
                </AdminLink>
              ))}
            </nav>
          </>
        )}
        {error && <Notice error>{error}</Notice>}
        {message && (
          <Notice>
            {message.text}{" "}
            {message.next && <AdminLink to={message.next.to}>{message.next.label}</AdminLink>}
          </Notice>
        )}
        {!overview && inside && <h1 tabIndex={-1}>Finances</h1>}
        {!overview && <RemoteState {...remote} retry={reload} />}
        {finance && (
          <>
            {!inside && finance.overview.terms.length > 1 && (
              <div className="admin-term">
                <Field label="Term">
                  {(field) => (
                    <select
                      id={field}
                      value={finance.overview.term_id ?? ""}
                      onChange={(e) => go(financeAt({ view, term: e.target.value }))}
                    >
                      {finance.overview.terms.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                          {t.status === "closed" ? " (closed)" : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
            )}
            <Screen location={{ ...location, view }} finance={finance} />
          </>
        )}
      </section>
    </FinanceContext.Provider>
  );
}

function Screen({ location, finance }: { location: AdminLocation; finance: Finance }) {
  const { view, id } = location;
  if (view === "settings") return <FinanceSettings />;
  if (view === "end-of-term") return <EndOfTerm />;
  if (view === "projects") {
    if (!id) return <ProjectList />;
    if (id === "new") return <AddProject />;
    const project = finance.overview.projects.find((p) => p.id === id);
    return project ? <ProjectPage key={id} project={project} /> : <Missing view="projects" />;
  }
  if (!id) return <MoneyList />;
  if (id === "check") return <BalanceCheck />;
  if (id === "expense" || id === "income" || id === "correction")
    return (
      <RecordForm
        key={`${id}/${location.from ?? ""}/${location.project ?? ""}`}
        type={id}
        from={location.from}
        project={location.project}
      />
    );
  const entry = finance.overview.entries.find((e) => e.id === id);
  return entry ? <EntryPage key={id} entry={entry} /> : <Missing view="money" />;
}

function Missing({ view }: { view: FinanceView }) {
  return (
    <>
      <BackLink to={financeAt({ view })}>Back to the list</BackLink>
      <h1 tabIndex={-1}>Record not found</h1>
      <p>It may belong to another term. Choose the term on the list, then open it from there.</p>
    </>
  );
}
