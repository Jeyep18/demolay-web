import { useEffect, useState } from "react";
import { contentAt, sectionForKind } from "./admin-url.ts";
import { AdminLink, BackLink, useGo } from "./navigation";
import { ContentList, firstView } from "./content/ContentList";
import { pageOf, words } from "./content/content-data.ts";
import { PageList } from "./content/PageList";
import { ReviewScreen } from "./content/ReviewScreen";
import { StoryEditor } from "./content/StoryEditor";
import { RemoteState, useRemote, type Api, type Content, type Kind } from "./shared";

export function ContentManager({
  api,
  kind,
  owner,
  recordId,
  review,
}: {
  api: Api;
  kind: Kind;
  owner: boolean;
  recordId: string | undefined;
  review: boolean;
}) {
  const go = useGo();
  // Kept here so the list returns to the same search and page after a record is closed.
  const [view, setView] = useState(firstView);
  const [editor, setEditor] = useState<{ key: string; record: Content | null }>();
  // The version saved on the way to the review screen, which then says so.
  const [savedVersion, setSavedVersion] = useState(0);
  useEffect(() => {
    if (!recordId) setEditor(undefined);
  }, [recordId]);
  if (!recordId)
    return kind === "settings" || kind === "policy" ? (
      <PageList api={api} kind={kind} />
    ) : (
      <ContentList api={api} kind={kind} view={view} setView={setView} />
    );
  const page = pageOf(kind, recordId);
  const isNew = recordId === "new" || !!page;
  const open =
    editor && (editor.key === recordId || editor.record?.id === recordId)
      ? editor
      : recordId === "new"
        ? { key: "new", record: null }
        : undefined;
  if (!open)
    return page ? (
      <PageLoader
        key={recordId}
        api={api}
        kind={kind}
        slug={page.slug}
        name={page.name}
        missing={() => setEditor({ key: page.slug, record: null })}
      />
    ) : (
      <RecordLoader
        key={recordId}
        api={api}
        kind={kind}
        id={recordId}
        loaded={(record) => setEditor({ key: record.id, record })}
      />
    );
  if (review && open.record)
    return (
      <ReviewScreen
        api={api}
        kind={kind}
        record={open.record}
        owner={owner}
        justSaved={open.record.version === savedVersion}
        update={(record) => setEditor({ key: open.key, record })}
      />
    );
  return (
    <StoryEditor
      key={open.key}
      api={api}
      kind={kind}
      record={open.record}
      page={page ?? pageOf(kind, open.record?.slug)}
      // Without a kept record, the newest version is loaded again.
      reload={() => setEditor(undefined)}
      saved={(record, forward) => {
        setEditor({ key: open.key, record });
        setSavedVersion(forward ? record.version : 0);
        void (async () => {
          if (isNew) await go(contentAt(record, false), { saved: true });
          if (forward) await go(contentAt(record, true), { saved: true, push: true });
        })();
      }}
    />
  );
}

function RecordLoader({
  api,
  kind,
  id,
  loaded,
}: {
  api: Api;
  kind: Kind;
  id: string;
  loaded: (record: Content) => void;
}) {
  const remote = useRemote<Content>(api, `/api/admin/content/item?id=${encodeURIComponent(id)}`);
  const record = remote.data;
  useEffect(() => {
    if (record?.kind === kind) loaded(record);
    // `loaded` changes on every render; the record is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, kind]);
  return (
    <section>
      <BackLink to={{ section: sectionForKind(kind) }}>{words[kind].list}</BackLink>
      <h1 tabIndex={-1}>{record?.title ?? words[kind].list}</h1>
      <RemoteState {...remote} retry={remote.reload} />
      {record && record.kind !== kind && (
        <p>
          This record is in another section.{" "}
          <AdminLink to={{ section: sectionForKind(record.kind), id }}>Open it there</AdminLink>
        </p>
      )}
    </section>
  );
}

// A page without text starts empty. One that got text in the meantime opens its record instead.
function PageLoader({
  api,
  kind,
  slug,
  name,
  missing,
}: {
  api: Api;
  kind: Kind;
  slug: string;
  name: string;
  missing: () => void;
}) {
  const go = useGo();
  const remote = useRemote<{ items: Content[] }>(api, `/api/admin/content?kind=${kind}&page=1`);
  const { data } = remote;
  useEffect(() => {
    if (!data) return;
    const record = data.items.find((item) => item.slug === slug);
    if (record) void go(contentAt(record), { saved: true });
    else missing();
    // `missing` changes on every render; the answer is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, slug]);
  return (
    <section>
      <BackLink to={{ section: sectionForKind(kind) }}>{words[kind].list}</BackLink>
      <h1 tabIndex={-1}>{name}</h1>
      <RemoteState {...remote} retry={remote.reload} />
    </section>
  );
}
