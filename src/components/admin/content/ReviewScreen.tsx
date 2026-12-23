import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { contentAt, sectionForKind } from "../admin-url.ts";
import { AdminLink, BackLink } from "../navigation";
import {
  ApiError,
  Notice,
  RemoteState,
  StatusLabel,
  TextField,
  errorMessage,
  useRemote,
  useUnsaved,
  type Api,
  type Content,
  type Kind,
  type Media,
} from "../shared";
import { dateTimeText, nextUpdate, recordStatus } from "../status.ts";
import { ContentPreview } from "./ContentPreview";
import { pageOf, words } from "./content-data.ts";
import { PolicyWarning } from "./PageList";

type Action = "submit" | "publish" | "archive";

// Shows the saved record as visitors will see it, with the one next step under it.
export function ReviewScreen({
  api,
  kind,
  record,
  owner,
  justSaved,
  update,
}: {
  api: Api;
  kind: Kind;
  record: Content;
  owner: boolean;
  justSaved: boolean;
  update: (record: Content) => void;
}) {
  const media = useRemote<Media[] | { items: Media[] }>(api, "/api/admin/media");
  const [reason, setReason] = useState("");
  const [archiveReason, setArchiveReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [archiveError, setArchiveError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [failure, setFailure] = useState("");
  const message = useRef<HTMLDivElement>(null);
  useUnsaved(!!reason.trim() || !!archiveReason.trim());
  useEffect(() => {
    if (done || failure) message.current?.focus();
  }, [done, failure]);

  const { name, list, path } = words[kind];
  const page = pageOf(kind, record.slug);
  const status = recordStatus(record);
  const isPublic = record.is_approved && kind !== "policy";
  const goesLive = `It goes live with the next website update, expected ${dateTimeText(nextUpdate(new Date()))}, Philippine time.`;

  async function act(actions: Action[], text: string) {
    setBusy(true);
    setDone("");
    setFailure("");
    let now = record;
    let submitted = false;
    const succeeded = (action: Action) =>
      action === "submit"
        ? `Submitted. An owner checks it before it is published.`
        : action === "publish"
          ? kind === "policy"
            ? "Approved."
            : `Approved. ${goesLive}`
          : now.update_state === "waiting" && kind !== "policy"
            ? "Archived. It stays public until the next website update removes it."
            : "Archived.";
    try {
      for (const action of actions) {
        try {
          now = await api<Content>("/api/admin/content/action", {
            id: now.id,
            expectedVersion: now.version,
            action,
            reason: action === "submit" ? "" : text,
          });
          update(now);
          if (action === "submit") submitted = true;
        } catch (cause) {
          const code = cause instanceof ApiError ? cause.status : 0;
          // Say what is true now, not what was expected: a lost answer can still have worked.
          const latest = await api<Content>(
            `/api/admin/content/item?id=${encodeURIComponent(now.id)}`,
          ).catch(() => undefined);
          const reached = { submit: "submitted", publish: "published", archive: "archived" }[
            action
          ];
          if (code === 0 && latest?.version === now.version + 1 && latest.status === reached) {
            now = latest;
            update(now);
            if (action === "submit") submitted = true;
            continue;
          }
          // The submit step already worked, so the refusal of the next one is worded without this.
          const problem = submitted
            ? errorMessage(cause).replace("Nothing was changed. ", "")
            : errorMessage(cause);
          const first = submitted
            ? "It was submitted, but it is not approved yet."
            : { submit: "Not submitted.", publish: "Not approved.", archive: "Not archived." }[
                action
              ];
          if (latest && latest.version !== now.version) {
            update(latest);
            setFailure(
              `${first} Someone changed this while you were reading. The latest version is shown below. Read it again before you continue.`,
            );
          } else
            setFailure(
              `${first} ${
                code !== 400
                  ? problem
                  : action === "archive" && kind === "event"
                    ? "A Past Master Councilor or a published term report may still use this event. Change that first."
                    : action === "publish" && kind === "event"
                      ? "If this event is linked to a finance project, its date must be within the term of that project."
                      : action === "publish" && kind === "officer"
                        ? "The event it links to must be approved first."
                        : problem
              }`,
            );
          return;
        }
      }
      setReason("");
      setArchiveReason("");
      setDone(succeeded(actions.at(-1)!));
    } finally {
      setBusy(false);
    }
  }
  const tooShort = "Write a reason of at least 5 characters.";
  const plain = (text: string) =>
    text.trim().length < 5 ? tooShort : /[<>]/.test(text) ? "Remove < and > from the reason." : "";
  function approve() {
    const problem = plain(reason);
    setReasonError(problem);
    if (problem) document.getElementById("f-reason")?.focus();
    else void act(record.status === "draft" ? ["submit", "publish"] : ["publish"], reason.trim());
  }
  function archive() {
    const problem = plain(archiveReason);
    setArchiveError(problem);
    if (problem) document.getElementById("f-archive")?.focus();
    else if (window.confirm(`Archive “${page?.name ?? record.title}”?`))
      void act(["archive"], archiveReason.trim());
  }
  const open = record.status === "draft" || record.status === "submitted";

  return (
    <section>
      <BackLink to={{ section: sectionForKind(kind) }}>{list}</BackLink>
      <div className="admin-section-heading">
        <div>
          <h1 tabIndex={-1}>{page?.name ?? record.title}</h1>
          <p>
            <StatusLabel tone={status.tone}>{status.label}</StatusLabel>
          </p>
          {status.note && <p>{status.note}</p>}
        </div>
        <Button asChild variant="outline">
          <AdminLink to={contentAt(record, false)}>Edit</AdminLink>
        </Button>
      </div>
      <div ref={message} tabIndex={-1} className="admin-summary">
        {failure ? (
          <Notice error>{failure}</Notice>
        ) : done ? (
          <Notice>{done}</Notice>
        ) : (
          justSaved &&
          record.status === "draft" && (
            <Notice>
              Draft saved. Read it through, then {owner ? "publish" : "submit"} it below the
              preview.
            </Notice>
          )
        )}
      </div>
      {kind === "policy" && <PolicyWarning />}
      <RemoteState {...media} retry={media.reload} />
      {media.data && (
        <>
          <ContentPreview record={record} media={media.data} />
          {open && (
            <section className="admin-next" aria-labelledby="next-step">
              <h2 id="next-step">
                {owner ? "Ready to publish?" : record.status === "draft" ? "Ready?" : "Submitted"}
              </h2>
              {owner ? (
                <fieldset disabled={busy}>
                  {kind !== "policy" && <p>{goesLive}</p>}
                  <TextField
                    id="f-reason"
                    label="What did you check?"
                    required
                    maxLength={1000}
                    value={reason}
                    onChange={(value) => {
                      setReason(value);
                      setReasonError("");
                    }}
                    hint="Kept in the chapter’s private records. For example: Checked the names, date and photo permissions."
                    error={reasonError || undefined}
                  />
                  <div className="admin-actions">
                    <Button type="button" onClick={approve}>
                      {busy ? "Working…" : "Approve and publish"}
                    </Button>
                    {record.status === "draft" && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void act(["submit"], "")}
                      >
                        Leave it for another owner
                      </Button>
                    )}
                  </div>
                </fieldset>
              ) : record.status === "draft" ? (
                <>
                  <p>An owner checks it before it is published.</p>
                  <div className="admin-actions">
                    <Button type="button" disabled={busy} onClick={() => void act(["submit"], "")}>
                      {busy ? "Submitting…" : "Submit for approval"}
                    </Button>
                  </div>
                </>
              ) : (
                <p>An owner will check it. There is nothing else for you to do.</p>
              )}
            </section>
          )}
        </>
      )}
      {owner && record.status !== "archived" && (
        <details className="admin-details">
          <summary>{isPublic ? "Remove from the website" : `Archive this ${name}`}</summary>
          <p>
            {isPublic
              ? page
                ? "The website goes back to its original text with the next website update. This text is kept here."
                : `${path ? "The page" : "It"} leaves the website with the next website update. The record is kept here under Archived.`
              : "It is kept here and can be edited again later."}
          </p>
          <fieldset disabled={busy} className="admin-next">
            <TextField
              id="f-archive"
              label="Why?"
              required
              maxLength={1000}
              value={archiveReason}
              onChange={(value) => {
                setArchiveReason(value);
                setArchiveError("");
              }}
              hint="Kept in the chapter’s private records."
              error={archiveError || undefined}
            />
            <div className="admin-actions">
              <Button type="button" variant="destructive" onClick={archive}>
                Archive
              </Button>
            </div>
          </fieldset>
        </details>
      )}
    </section>
  );
}
