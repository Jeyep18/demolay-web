import { useMemo, useState } from "react";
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
import { overviewPath, type Overview } from "./finance-data.ts";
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
  const [terms, setTerms] = useState<Overview["terms"]>([]);
  const remote = useRemote<Overview>(api, overviewPath(termId, terms));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState<Message>();
  const [counts, setCounts] = useState<Counts>({ date: manilaDate(), amounts: {}, note: "" });

  // Refreshing after a save keeps the screen, and anything typed on it, in place.
  const overview = remote.data ?? remote.lastForPath;
  if (remote.data && remote.data.terms !== terms) setTerms(remote.data.terms);

  // A result belongs to the screen it happened on, or to the one a save leads to.
  const [keepResult, setKeepResult] = useState(false);
  const place = `${view}/${id ?? ""}/${termId ?? ""}`;
  const [shownPlace, setShownPlace] = useState(place);
  if (place !== shownPlace) {
    setShownPlace(place);
    setKeepResult(false);
    if (!keepResult) {
      setError("");
      setMessage(undefined);
    }
  }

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
        setKeepResult(next !== place);
        go(to, { saved: true });
      },
    };
  }, [api, overview, owner, capabilities, busy, counts, place, go, reload]);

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
        {!inside && terms.length > 1 && (
          <TermPicker
            terms={terms}
            shown={overview?.term_id ?? termId ?? terms[0]?.id ?? ""}
            choose={(term) => go(financeAt({ view, term }))}
          />
        )}
        {!overview && inside && <h1 tabIndex={-1}>Finances</h1>}
        {!overview && <RemoteState {...remote} retry={reload} />}
        {finance && <Screen location={{ ...location, view }} finance={finance} />}
      </section>
    </FinanceContext.Provider>
  );
}

function TermPicker({
  terms,
  shown,
  choose,
}: {
  terms: Overview["terms"];
  shown: string;
  choose: (term: string) => void;
}) {
  return (
    <div className="admin-term">
      <Field label="Term">
        {(field) => (
          <select id={field} value={shown} onChange={(e) => choose(e.target.value)}>
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
                {t.status === "closed" ? " (closed)" : ""}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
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
