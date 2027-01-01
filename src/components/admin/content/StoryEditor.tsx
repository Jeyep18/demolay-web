import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { contentAt, sectionForKind } from "../admin-url.ts";
import { AdminLink, BackLink } from "../navigation";
import { recordStatus } from "../status.ts";
import {
  Field,
  Notice,
  StatusLabel,
  TextField,
  useUnsaved,
  type Api,
  type Content,
  type Kind,
} from "../shared";
import {
  maxParts,
  newPart,
  type Part,
  showsPhotos,
  words,
  type FixedPage,
} from "./content-data.ts";
import { PolicyWarning } from "./PageList";
import { ParagraphsField, blankLine } from "./ParagraphsField";
import { PhotoPicker } from "./PhotoPicker";
import { StoryBasics } from "./StoryBasics";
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
  const { form, base, errors, locked, editSlug, setEditSlug, dirty, change, setValue, field } =
    story;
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
  const setPart = (part: Part, next: Partial<Part>, name: string) =>
    change(
      (old) => ({
        ...old,
        parts: old.parts.map((p) => (p.key === part.key ? { ...p, ...next } : p)),
      }),
      `part-${part.key}-${name}`,
    );

  const status = record && recordStatus(record);

  return (
    <section>
      <BackLink to={{ section: sectionForKind(kind) }}>{list}</BackLink>
      <h1 tabIndex={-1}>{page ? page.name : record ? `Edit ${name}` : `New ${name}`}</h1>
      {page?.where && <p>{page.where}</p>}
      {kind === "policy" && <PolicyWarning />}
      {status && (
        <p>
          <StatusLabel tone={status.tone}>{status.label}</StatusLabel>
        </p>
      )}
      {record && record.status !== "draft" && (
        <p>
          {record.status === "submitted"
            ? "This is waiting for approval. Saving a change makes it a draft again, so submit it again afterwards."
            : record.is_approved
              ? "Saving a change makes a draft. The approved version stays as it is until the new one is approved."
              : "Saving a change makes this a draft again."}
        </p>
      )}
      <div ref={summary} tabIndex={-1} className="admin-summary">
        {errors.length > 0 && (
          <Notice error>
            <strong>
              Not saved yet.{" "}
              {errors.length === 1 ? "One thing needs" : `${errors.length} things need`} your
              attention:
            </strong>
            <ul>
              {errors.map((e) => (
                <li key={e.field}>
                  <a
                    href={`#f-${e.field}`}
                    onClick={(event) => {
                      event.preventDefault();
                      const target = document.getElementById(`f-${e.field}`);
                      target?.focus();
                      target?.scrollIntoView({ block: "center" });
                    }}
                  >
                    {e.message}
                  </a>
                </li>
              ))}
            </ul>
          </Notice>
        )}
        {failure && (
          <Notice error>
            <strong>Not saved. Your text is still here.</strong> {failure}
          </Notice>
        )}
        {conflict && record && (
          <Notice error>
            <strong>Not saved. Someone else changed this {name} after you opened it.</strong> Your
            text is still here.{" "}
            <AdminLink to={contentAt(record, true)} target="_blank" rel="noopener">
              Open their version in a new tab
            </AdminLink>
            , copy what you need from yours, then{" "}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (window.confirm("Replace the text on this page with the newer version?"))
                  reload();
              }}
            >
              Load their version here
            </Button>
          </Notice>
        )}
      </div>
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
            {(!page || page.heading) && (
              <TextField
                label={page ? "Heading" : kind === "officer" ? "Name" : "Title"}
                required
                maxLength={200}
                value={form.title}
                onChange={(title) => change((old) => ({ ...old, title }), "title", "slug")}
                {...(page?.heading && { hint: page.heading })}
                {...field("title")}
              />
            )}
            {!path ? null : editSlug && !locked ? (
              <TextField
                label="Web address"
                required
                maxLength={100}
                value={form.slug}
                onChange={story.typeAddress}
                hint={`The last part of the page’s address, after ${path}. It cannot change once the ${name} is approved.`}
                {...field("slug")}
              />
            ) : (
              (form.title.trim() || locked) && (
                <p className="admin-address">
                  <span>
                    Web address: {path}
                    {form.slug}
                  </span>
                  {locked ? (
                    <small>Fixed, so links to this page keep working.</small>
                  ) : (
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => {
                        setEditSlug(true);
                        requestAnimationFrame(() => document.getElementById("f-slug")?.focus());
                      }}
                    >
                      Edit web address
                    </Button>
                  )}
                </p>
              )
            )}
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
                form.parts.map((part, index) => (
                  <div
                    key={part.key}
                    className={index ? "admin-part" : undefined}
                    role="group"
                    aria-label={`Part ${index + 1}`}
                  >
                    <TextField
                      label="Heading"
                      maxLength={200}
                      value={part.title}
                      onChange={(title) => setPart(part, { title }, "title")}
                      {...(!index && { hint: "For example: What happened." })}
                      {...field(`part-${part.key}-title`)}
                    />
                    <Field
                      label="Text"
                      {...(!index && { hint: blankLine })}
                      {...field(`part-${part.key}-text`)}
                    >
                      {(id, state) => (
                        <Textarea
                          id={id}
                          {...state}
                          rows={8}
                          value={part.text}
                          onChange={(event) => setPart(part, { text: event.target.value }, "text")}
                        />
                      )}
                    </Field>
                    {form.parts.length > 1 && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          if (
                            (part.title.trim() || part.text.trim()) &&
                            !window.confirm(`Remove “${part.title.trim() || "this part"}”?`)
                          )
                            return;
                          change(
                            (old) => ({
                              ...old,
                              parts: old.parts.filter((p) => p.key !== part.key),
                            }),
                            `part-${part.key}-title`,
                            `part-${part.key}-text`,
                          );
                          document.getElementById("add-part")?.focus();
                        }}
                      >
                        Remove this part
                      </Button>
                    )}
                  </div>
                ))
              )}
              {kind === "event" && form.parts.length < maxParts && (
                <Button
                  type="button"
                  id="add-part"
                  variant="outline"
                  onClick={() => {
                    const part = newPart();
                    change((old) => ({ ...old, parts: [...old.parts, part] }));
                    requestAnimationFrame(() =>
                      document.getElementById(`f-part-${part.key}-title`)?.focus(),
                    );
                  }}
                >
                  <Plus aria-hidden="true" />
                  Add another part
                </Button>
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
