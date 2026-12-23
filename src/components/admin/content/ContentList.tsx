import { ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/finance";
import { contentAt, sectionForKind } from "../admin-url.ts";
import { AdminLink } from "../navigation";
import { contentStatus, dateText } from "../status.ts";
import { Field, RemoteState, StatusLabel, textValue, useRemote } from "../shared";
import type { Api, Content, Kind } from "../shared";
import { words } from "./content-data.ts";

export type ListView = { query: string; search: string; state: string; page: number };
export const firstView: ListView = { query: "", search: "", state: "", page: 1 };
const states = [
  ["", "All"],
  ["draft", "Drafts"],
  ["submitted", "Awaiting approval"],
  ["waiting", "Waiting for website update"],
  ["live", "Live"],
  ["failed", "Website update failed"],
  ["archived", "Archived"],
] as const;
const pageSize = 20;

function facts({ kind, payload, updated_at, ...item }: Content) {
  const date = textValue(payload[kind === "event" ? "iso" : "date"]);
  const when = textValue(payload[kind === "history" ? "year" : "term"]);
  const { note } = contentStatus(item);
  return [
    /^\d{4}-\d{2}-\d{2}$/.test(date) ? formatDate(date) : when,
    `edited ${dateText(updated_at)}`,
    note ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function ContentList({
  api,
  kind,
  view,
  setView,
}: {
  api: Api;
  kind: Kind;
  view: ListView;
  setView: (update: (view: ListView) => ListView) => void;
}) {
  const { list: label, name: noun } = words[kind];
  // A title of office keeps its capitals inside a sentence.
  const inText = kind === "officer" ? label : label.toLowerCase();
  const { query, search, state, page } = view;
  const list = useRemote<{ items: Content[]; total: number }>(
    api,
    `/api/admin/content?kind=${kind}&q=${encodeURIComponent(search)}&page=${page}&state=${state}`,
  );
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const filtered = !!search || !!state;
  const setPage = (next: number) => {
    setView((old) => ({ ...old, page: next }));
    document.querySelector<HTMLElement>("#admin-main h1")?.focus();
  };
  return (
    <section>
      <div className="admin-section-heading">
        <h1 tabIndex={-1}>{label}</h1>
        <Button asChild>
          <AdminLink to={{ section: sectionForKind(kind), id: "new" }}>
            <Plus aria-hidden="true" />
            {kind === "officer" ? "Add" : "Create"} {noun}
          </AdminLink>
        </Button>
      </div>
      {kind === "history" &&
        list.data &&
        !filtered &&
        !list.data.items.some((i) => i.is_approved) && (
          <p>
            The timeline on the website shows its original moments until an entry here goes live.
            From then on it shows only the entries here, so prepare the whole timeline first.
          </p>
        )}
      <form
        className="admin-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          setView((old) => ({ ...old, search: query.trim(), page: 1 }));
        }}
      >
        <Field label={`Search ${inText}`}>
          {(id) => (
            <Input
              id={id}
              type="search"
              maxLength={100}
              value={query}
              onChange={(event) => {
                const { value } = event.target;
                // Emptying the box, also with its own clear button, shows everything again.
                setView((old) => ({
                  ...old,
                  query: value,
                  ...(!value && old.search && { search: "", page: 1 }),
                }));
              }}
            />
          )}
        </Field>
        <Button type="submit" variant="outline">
          Search
        </Button>
        <Field label="Show">
          {(id) => (
            <select
              id={id}
              value={state}
              onChange={(event) => {
                const { value } = event.target;
                setView((old) => ({ ...old, search: query.trim(), state: value, page: 1 }));
              }}
            >
              {states.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          )}
        </Field>
      </form>
      <RemoteState {...list} retry={list.reload} />
      {list.data && (
        <>
          <p role="status" className="admin-help">
            {total === 0
              ? filtered
                ? "Nothing matches."
                : `No ${inText} yet.`
              : `${total} ${total === 1 ? "result" : "results"}${pages > 1 ? `, page ${page} of ${pages}` : ""}`}
          </p>
          {list.data.items.length > 0 && (
            <ul className="admin-tasks">
              {list.data.items.map((item) => {
                const status = contentStatus(item);
                return (
                  <li key={item.id}>
                    <AdminLink to={contentAt(item)}>
                      <span className="admin-task-text">
                        <strong>{item.title}</strong>
                        <small>{facts(item)}</small>
                      </span>
                      <StatusLabel tone={status.tone}>{status.label}</StatusLabel>
                      <ChevronRight size={18} aria-hidden="true" />
                    </AdminLink>
                  </li>
                );
              })}
            </ul>
          )}
          {total === 0 && filtered && (
            <Button variant="outline" onClick={() => setView(() => firstView)}>
              Show all {inText}
            </Button>
          )}
          {pages > 1 && (
            <div className="admin-actions">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
