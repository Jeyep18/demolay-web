import { useState } from "react";
import { Button } from "@/components/ui/button";
import { sectionForKind } from "../admin-url.ts";
import { BackLink } from "../navigation";
import { recordStatus } from "../status.ts";
import { StatusLabel, useUnsaved, type Api, type Content, type Kind } from "../shared";
import { showsPhotos, words, type FixedPage } from "./content-data.ts";
import { PolicyWarning } from "./PageList";
import { ParagraphsField, blankLine } from "./ParagraphsField";
import { PhotoPicker } from "./PhotoPicker";
import { StoryBasics } from "./StoryBasics";
import { StoryParts } from "./StoryParts";
import { StoryProblems } from "./StoryProblems";
import { StoryTitle } from "./StoryTitle";
import { useStoryForm } from "./use-story-form.ts";
import { useStorySave } from "./use-story-save.ts";

export function StoryEditor({
  api,
  kind,
  record,
  page,
  saved,
  reload,
}: {
  api: Api;
  kind: Kind;
  record: Content | null;
  // For page text and policies: the page this belongs to.
  page: FixedPage | undefined;
  // Keeps the saved record and, for "Save and review", moves on to the review screen.
  saved: (record: Content, review: boolean) => void;
  reload: () => void;
}) {
  const { name, list, path } = words[kind];
  const story = useStoryForm(kind, record, page);
  const { form, base, dirty, change, setValue, field } = story;
  const { busy, failure, conflict, summary, save } = useStorySave({
    api,
    kind,
    record,
    page,
    story,
    saved,
  });
  const [uploading, setUploading] = useState(false);
  useUnsaved(dirty || uploading);

  return (
    <section>
      <BackLink to={{ section: sectionForKind(kind) }}>{list}</BackLink>
      <h1 tabIndex={-1}>{page ? page.name : record ? `Edit ${name}` : `New ${name}`}</h1>
      {page?.where && <p>{page.where}</p>}
      {kind === "policy" && <PolicyWarning />}
      {record && <RecordStatus record={record} />}
      <StoryProblems
        summary={summary}
        errors={story.errors}
        failure={failure}
        changedRecord={conflict ? record : null}
        reload={reload}
      />
      <form
        className="admin-story-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save(true);
        }}
      >
        <fieldset disabled={!!busy}>
          <fieldset>
            <legend className={path ? undefined : "sr-only"}>{path ? "Basics" : list}</legend>
            <StoryTitle kind={kind} page={page} story={story} />
            <StoryBasics
              kind={kind}
              values={form.values}
              setValue={setValue}
              field={field}
              api={api}
              hasOldBody={!!base.values["body"]}
            />
          </fieldset>
          {path && (
            <fieldset>
              <legend>{kind === "event" ? "Story (optional)" : "Story"}</legend>
              {kind === "article" ? (
                <ParagraphsField
                  label="Article text"
                  value={form.values["body"]!}
                  onChange={setValue("body")}
                  rows={14}
                  hint={blankLine}
                  {...field("body")}
                />
              ) : (
                <StoryParts story={story} canAdd={kind === "event"} />
              )}
            </fieldset>
          )}
          {/* Photos already attached stay visible, also where the website does not show them. */}
          {(showsPhotos(kind) || base.mediaIds.length > 0) && (
            <fieldset>
              <legend>Photos</legend>
              <PhotoPicker
                api={api}
                selected={form.mediaIds}
                onChange={(mediaIds) => change((old) => ({ ...old, mediaIds }), "photos")}
                onTyping={setUploading}
                error={field("photos").error}
                cover={!!path}
              />
            </fieldset>
          )}
          <div className="admin-actions admin-finish">
            <Button type="submit">{busy === "review" ? "Saving…" : "Save and review"}</Button>
            <Button type="button" variant="outline" onClick={() => void save(false)}>
              {busy === "save" ? "Saving…" : "Save draft"}
            </Button>
            <span role="status">
              {story.justSaved ? "Draft saved." : dirty ? "Not saved yet" : ""}
            </span>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

function RecordStatus({ record }: { record: Content }) {
  const status = recordStatus(record);
  return (
    <>
      <p>
        <StatusLabel tone={status.tone}>{status.label}</StatusLabel>
      </p>
      {record.status !== "draft" && (
        <p>
          {record.status === "submitted"
            ? "This is waiting for approval. Saving a change makes it a draft again, so submit it again afterwards."
            : record.is_approved
              ? "Saving a change makes a draft. The approved version stays as it is until the new one is approved."
              : "Saving a change makes this a draft again."}
        </p>
      )}
    </>
  );
}
