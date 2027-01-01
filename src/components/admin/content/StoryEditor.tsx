import { useEffect, useRef, useState } from "react";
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
  errorMessage,
  useUnsaved,
  type Api,
  type Content,
  type Kind,
} from "../shared";
import {
  checkForm,
  formKey,
  maxParts,
  newPart,
  slugChoices,
  toForm,
  type FormError,
  type Part,
  showsPhotos,
  words,
  type FixedPage,
  type StoryForm,
} from "./content-data.ts";
import { PolicyWarning } from "./PageList";
import { ParagraphsField, blankLine } from "./ParagraphsField";
import { PhotoPicker } from "./PhotoPicker";
import { StoryBasics } from "./StoryBasics";
import { saveStory } from "./story-save.ts";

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
  const locked = record?.was_published === true;
  const start = (from: Content | null): StoryForm => {
    const form = toForm(kind, from);
    if (page && !from) return { ...form, slug: page.slug, title: page.heading ? "" : page.name };
    // One empty part to write in; it is left out when it stays empty.
    return kind === "event" && !form.parts.length ? { ...form, parts: [newPart()] } : form;
  };
  const [form, setForm] = useState(() => start(record));
  const [base, setBase] = useState(form);
  const [errors, setErrors] = useState<FormError[]>([]);
  // The address follows the title until someone writes their own or the record is approved.
  const [ownSlug, setOwnSlug] = useState(
    () => !!record && (locked || !slugChoices(kind, form).includes(form.slug)),
  );
  const [editSlug, setEditSlug] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "review">("");
  const [failure, setFailure] = useState("");
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const summary = useRef<HTMLDivElement>(null);
  // What was last sent, to recognise a save whose answer got lost on the way back.
  const sent = useRef("");
  // A record that already had an old-style time such as "9 AM to 12 NN" keeps its text field.
  const [timeType] = useState<"time" | "text">(() =>
    form.values["time"] && !/^\d{2}:\d{2}$/.test(form.values["time"]) ? "text" : "time",
  );
  // Where to show that the address is taken, for records whose address is never on screen.
  const addressField = path ? "slug" : page ? "body" : "title";
  const dirty = formKey(form) !== formKey(base);
  useUnsaved(dirty || uploading);

  const errorOf = (field: string) => errors.find((e) => e.field === field)?.message;
  const change = (update: (old: StoryForm) => StoryForm, ...fields: string[]) => {
    setNotice("");
    setErrors((old) => old.filter((e) => !fields.includes(e.field)));
    setForm((old) => {
      const next = update(old);
      if (ownSlug) return next;
      const choices = slugChoices(kind, next);
      return choices.includes(old.slug) ? next : { ...next, slug: choices[0]! };
    });
  };
  const setValue = (field: string) => (value: string) =>
    change((old) => ({ ...old, values: { ...old.values, [field]: value } }), field, "slug");
  const setPart = (part: Part, next: Partial<Part>, field: string) =>
    change(
      (old) => ({
        ...old,
        parts: old.parts.map((p) => (p.key === part.key ? { ...p, ...next } : p)),
      }),
      `part-${part.key}-${field}`,
    );
  function show(found: FormError[]) {
    setErrors(found);
    if (found.some((e) => e.field === "slug")) setEditSlug(true);
    requestAnimationFrame(() => summary.current?.focus());
  }
  useEffect(() => {
    if (failure || conflict) summary.current?.focus();
  }, [failure, conflict]);

  async function save(review: boolean) {
    setFailure("");
    setConflict(false);
    setNotice("");
    const found = checkForm(kind, form);
    if (found.length) return show(found);
    setErrors([]);
    if (record && !dirty) {
      setNotice("Draft saved.");
      return saved(record, review);
    }
    setBusy(review ? "review" : "save");
    try {
      const outcome = await saveStory({
        api,
        kind,
        form,
        record,
        page,
        ownSlug,
        lastSent: sent.current,
        onSending: (key) => {
          sent.current = key;
        },
      });
      if (outcome.status === "saved") {
        sent.current = "";
        // Same keys as before, so nothing on screen jumps while the saved text replaces the typed one.
        setForm(outcome.form);
        setBase(outcome.form);
        setNotice("Draft saved.");
        saved(outcome.record, review);
      } else if (outcome.status === "address-taken") {
        show([{ field: addressField, message: outcome.message }]);
      } else if (outcome.status === "conflict") {
        setConflict(true);
      } else {
        setFailure(errorMessage(outcome.cause));
      }
    } finally {
      setBusy("");
    }
  }

  const status = record && recordStatus(record);
  const field = (key: string) => ({ id: `f-${key}`, error: errorOf(key) });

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
                onChange={(value) => {
                  setOwnSlug(true);
                  setNotice("");
                  setErrors((old) => old.filter((e) => e.field !== "slug"));
                  setForm((old) => ({ ...old, slug: value.toLowerCase().replace(/\s+/g, "-") }));
                }}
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
              timeType={timeType}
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
                error={errorOf("photos")}
                cover={!!path}
              />
            </fieldset>
          )}
          <div className="admin-actions admin-finish">
            <Button type="submit">{busy === "review" ? "Saving…" : "Save and review"}</Button>
            <Button type="button" variant="outline" onClick={() => void save(false)}>
              {busy === "save" ? "Saving…" : "Save draft"}
            </Button>
            <span role="status">{notice || (dirty ? "Not saved yet" : "")}</span>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
