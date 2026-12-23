import { ChevronRight } from "lucide-react";
import { contentAt, sectionForKind } from "../admin-url.ts";
import { AdminLink } from "../navigation";
import { Notice, RemoteState, StatusLabel, useRemote, type Api, type Content } from "../shared";
import { dateText, recordStatus } from "../status.ts";
import { fixedPages, words, type FixedPage } from "./content-data.ts";

// Page text and policies: one row for each page of the website, whether or not it has text yet.
export function PageList({ api, kind }: { api: Api; kind: "settings" | "policy" }) {
  const list = useRemote<{ items: Content[] }>(api, `/api/admin/content?kind=${kind}&page=1`);
  const row = (page: FixedPage) => {
    const record = list.data?.items.find((item) => item.slug === page.slug);
    const status = record && recordStatus(record);
    return (
      <li key={page.slug}>
        <AdminLink
          to={record ? contentAt(record) : { section: sectionForKind(kind), id: page.slug }}
        >
          <span className="admin-task-text">
            <strong>{page.name}</strong>
            <small>
              {record
                ? [`edited ${dateText(record.updated_at)}`, status?.note]
                    .filter(Boolean)
                    .join(" · ")
                : page.where}
            </small>
          </span>
          {status ? (
            <StatusLabel tone={status.tone}>{status.label}</StatusLabel>
          ) : (
            <StatusLabel tone="neutral">
              {kind === "settings" ? "Original text" : "Not written"}
            </StatusLabel>
          )}
          <ChevronRight size={18} aria-hidden="true" />
        </AdminLink>
      </li>
    );
  };
  return (
    <section>
      <h1 tabIndex={-1}>{words[kind].list}</h1>
      {kind === "policy" ? <PolicyWarning /> : <p>Choose a page to change its text.</p>}
      <RemoteState {...list} retry={list.reload} />
      {list.data && <ul className="admin-tasks">{fixedPages[kind]?.map(row)}</ul>}
    </section>
  );
}

// The public privacy, cookies and terms pages are written in the website's code.
export function PolicyWarning() {
  return (
    <Notice>
      <strong>These drafts do not change the website yet.</strong> The public privacy, cookies and
      terms pages are still edited by the technical operator.
    </Notice>
  );
}
