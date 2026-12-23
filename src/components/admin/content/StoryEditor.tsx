import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { manilaDate } from "@/lib/chapter-events";
import { contentAt, sectionForKind } from "../admin-url.ts";
import { AdminLink, BackLink } from "../navigation";
import { recordStatus } from "../status.ts";
import {
  ApiError,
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
  toPayload,
  type FormError,
  type Part,
  showsPhotos,
  words,
  type FixedPage,
  type StoryForm,
} from "./content-data.ts";
import { EventPicker } from "./EventPicker";
import { PolicyWarning } from "./PageList";
import { PhotoPicker } from "./PhotoPicker";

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
  const [timeType] = useState(() =>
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

  // The record that uses an address, if any. The list puts an exact address first.
  const holderOf = async (slug: string) => {
    const { items } = await api<{ items: Content[] }>(
      `/api/admin/content?kind=${kind}&q=${encodeURIComponent(slug)}&page=1`,
    );
    return items.find((item) => item.slug === slug && item.id !== record?.id);
  };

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
    let now = form;
    let target = record;
    const finish = (result: Content) => {
      sent.current = "";
      // Same keys as before, so nothing on screen jumps while the saved text replaces the typed one.
      const next = { ...now, slug: result.slug };
      setForm(next);
      setBase(next);
      setNotice("Draft saved.");
      saved(result, review);
    };
    try {
      if (now.slug !== record?.slug) {
        const choices = ownSlug ? [now.slug] : slugChoices(kind, now);
        let free: string | undefined;
        for (const slug of choices) {
          const holder = await holderOf(slug);
          if (!holder) {
            free = slug;
            break;
          }
          // An earlier try was saved although its answer never arrived: continue with that draft.
          if (!record && sent.current && formKey(toForm(kind, holder)) === sent.current) {
            target = holder;
            free = slug;
            break;
          }
        }
        if (!free)
          return show([
            {
              field: addressField,
              message: page
                ? "Someone has just written text for this page. Copy yours, then open theirs from the list."
                : path
                  ? `Another ${name} already uses this address. Add something to tell them apart, such as the year.`
                  : "There are already several records with this name. Add something to tell them apart.",
            },
          ]);
        now = { ...now, slug: free };
      }
      sent.current = formKey(now);
      const result = await api<Content>("/api/admin/content", {
        ...(target && { id: target.id, expectedVersion: target.version }),
        kind,
        slug: now.slug,
        title: now.title.trim(),
        payload: toPayload(kind, now, locked),
        mediaIds: now.mediaIds,
      });
      finish(result);
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      if (record && status === 409) {
        const latest = await api<Content>(
          `/api/admin/content/item?id=${encodeURIComponent(record.id)}`,
        ).catch(() => undefined);
        if (latest && sent.current && formKey(toForm(kind, latest)) === sent.current)
          return finish(latest);
        setConflict(true);
      } else if (status === 400 && now.slug !== record?.slug) {
        // Someone may have taken the address between the check and the save.
        const taken = await holderOf(now.slug).catch(() => undefined);
        if (taken)
          show([
            {
              field: addressField,
              message: path
                ? `Another ${name} has just taken this address.`
                : "Someone has just saved a record with this name. Choose “Save” again.",
            },
          ]);
        else setFailure(errorMessage(cause));
      } else setFailure(errorMessage(cause));
    } finally {
      setBusy("");
    }
  }

  const status = record && recordStatus(record);
  const planned = kind === "event" && form.values["state"] === "planned";
  const passed = planned && !!form.values["iso"] && form.values["iso"] < manilaDate();
  const field = (key: string) => ({ id: `f-${key}`, error: errorOf(key) });
  const paragraphs = (
    key: string,
    label: string,
    value: string,
    set: (value: string) => void,
    rows: number,
    hint?: string,
  ) => (
    <Field label={label} required {...field(key)} {...(hint && { hint })}>
      {(id, state) => (
        <Textarea
          id={id}
          {...state}
          rows={rows}
          value={value}
          onChange={(event) => set(event.target.value)}
        />
      )}
    </Field>
  );
  const blankLine = "Leave a blank line between paragraphs.";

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
            {kind === "event" ? (
              <>
                <div className="admin-form-grid">
                  <TextField
                    label="Date"
                    type="date"
                    required
                    value={form.values["iso"]!}
                    onChange={setValue("iso")}
                    {...field("iso")}
                  />
                  <TextField
                    label="Start time"
                    type={timeType}
                    required
                    maxLength={80}
                    value={form.values["time"]!}
                    onChange={setValue("time")}
                    {...field("time")}
                  />
                </div>
                <Field
                  label="Has it happened?"
                  {...field("state")}
                  {...(passed && {
                    hint: "This date has passed. If it took place, choose “Yes”.",
                  })}
                >
                  {(id, state) => (
                    <select
                      id={id}
                      {...state}
                      value={form.values["state"]}
                      onChange={(event) => setValue("state")(event.target.value)}
                    >
                      <option value="planned">Not yet, it is planned</option>
                      <option value="completed">Yes, it took place</option>
                    </select>
                  )}
                </Field>
                <TextField
                  label="Where"
                  required
                  maxLength={300}
                  value={form.values["place"]!}
                  onChange={setValue("place")}
                  {...field("place")}
                />
                <div className="admin-form-grid">
                  <TextField
                    label="Organized by"
                    required
                    maxLength={200}
                    value={form.values["host"]!}
                    onChange={setValue("host")}
                    {...field("host")}
                  />
                  <TextField
                    label="Person responsible"
                    required
                    maxLength={200}
                    value={form.values["lead"]!}
                    onChange={setValue("lead")}
                    {...field("lead")}
                  />
                </div>
                {paragraphs(
                  "summary",
                  "Short summary",
                  form.values["summary"]!,
                  setValue("summary"),
                  3,
                  "One or two sentences. They appear under the title.",
                )}
              </>
            ) : kind === "article" ? (
              <>
                <div className="admin-form-grid">
                  <TextField
                    label="Date"
                    type="date"
                    required
                    value={form.values["date"]!}
                    onChange={setValue("date")}
                    {...field("date")}
                  />
                  <TextField
                    label="Category"
                    required
                    maxLength={200}
                    value={form.values["kicker"]!}
                    onChange={setValue("kicker")}
                    hint="For example: Chapter news."
                    {...field("kicker")}
                  />
                </div>
                {paragraphs(
                  "excerpt",
                  "Short introduction",
                  form.values["excerpt"]!,
                  setValue("excerpt"),
                  3,
                  "One or two sentences. They appear under the title and in the article list.",
                )}
              </>
            ) : kind === "history" ? (
              <>
                <div className="admin-form-grid">
                  <TextField
                    label="Year or period"
                    required
                    maxLength={20}
                    value={form.values["year"]!}
                    onChange={setValue("year")}
                    hint="For example: 2019 or 1990s."
                    {...field("year")}
                  />
                  <TextField
                    label="Label"
                    required
                    maxLength={200}
                    value={form.values["label"]!}
                    onChange={setValue("label")}
                    hint="Small text above the title. For example: Our chapter."
                    {...field("label")}
                  />
                </div>
                {paragraphs(
                  "snippet",
                  "What happened?",
                  form.values["snippet"]!,
                  setValue("snippet"),
                  5,
                )}
                {base.values["body"] && (
                  <Field
                    label="Longer text (not shown on the website)"
                    hint={blankLine}
                    {...field("body")}
                  >
                    {(id, state) => (
                      <Textarea
                        id={id}
                        {...state}
                        rows={6}
                        value={form.values["body"]}
                        onChange={(event) => setValue("body")(event.target.value)}
                      />
                    )}
                  </Field>
                )}
              </>
            ) : kind === "officer" ? (
              <>
                <TextField
                  label="Term"
                  required
                  maxLength={100}
                  value={form.values["term"]!}
                  onChange={setValue("term")}
                  hint="For example: 2026–2027."
                  {...field("term")}
                />
                <EventPicker
                  api={api}
                  value={form.values["eventSlug"]!}
                  onChange={setValue("eventSlug")}
                  error={errorOf("eventSlug")}
                />
                {paragraphs(
                  "summary",
                  "What happened during the term?",
                  form.values["summary"]!,
                  setValue("summary"),
                  6,
                )}
                {paragraphs(
                  "lesson",
                  "A lesson to carry forward",
                  form.values["lesson"]!,
                  setValue("lesson"),
                  4,
                )}
              </>
            ) : (
              paragraphs("body", "Text", form.values["body"]!, setValue("body"), 12, blankLine)
            )}
          </fieldset>
          {path && (
            <fieldset>
              <legend>{kind === "event" ? "Story (optional)" : "Story"}</legend>
              {kind === "article"
                ? paragraphs(
                    "body",
                    "Article text",
                    form.values["body"]!,
                    setValue("body"),
                    14,
                    blankLine,
                  )
                : form.parts.map((part, index) => (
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
                            onChange={(event) =>
                              setPart(part, { text: event.target.value }, "text")
                            }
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
                  ))}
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
