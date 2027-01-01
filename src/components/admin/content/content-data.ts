// Rules of the website content editor that need no screen: the form's shape, web addresses and
// the plain-language checks. The server applies the same limits again (src/lib/cms-schema.ts).
import { payloadSchemas } from "../../../lib/cms-schema.ts";
import type { Content, Kind } from "../shared";

// `path` is set for records that have a page of their own, with an address people can link to.
export const words: Record<Kind, { name: string; list: string; path?: string }> = {
  event: { name: "event", list: "Events", path: "/events/" },
  article: { name: "article", list: "Articles", path: "/articles/" },
  history: { name: "history entry", list: "History" },
  officer: { name: "Past Master Councilor", list: "Past Master Councilors" },
  settings: { name: "page text", list: "Page text" },
  policy: { name: "policy", list: "Policies" },
};
// Page text and policies belong to fixed pages. `heading` says where a page shows the title; without
// it the page has its own heading and the title is only a name in the admin.
export type FixedPage = { slug: string; name: string; where: string; heading?: string };
export const fixedPages: Partial<Record<Kind, FixedPage[]>> = {
  settings: [
    {
      slug: "home",
      name: "Home page",
      where: "Added under the introduction at the top of the home page.",
      heading: "The large title at the top of the home page.",
    },
    {
      slug: "chapter",
      name: "About page",
      where: "Replaces the text beside “What it means to be a member”.",
    },
    {
      slug: "contact",
      name: "Contact page",
      where: "Added as a last section on the contact page.",
      heading: "The title of that section.",
    },
    {
      slug: "history-intro",
      name: "How DeMolay began",
      where:
        "Replaces “Where DeMolay began” on the About page. The first paragraph also appears on the History page.",
    },
  ],
  policy: [
    { slug: "privacy", name: "Privacy notice", where: "" },
    { slug: "cookies", name: "Cookie notice", where: "" },
    { slug: "terms", name: "Terms of use", where: "" },
  ],
};
export const pageOf = (kind: Kind, slug: string | undefined) =>
  fixedPages[kind]?.find((page) => page.slug === slug);
// The other kinds have no place for photos on the website.
export const showsPhotos = (kind: Kind) =>
  kind === "event" || kind === "article" || kind === "officer";
const hasBody = (kind: Kind) => kind !== "event" && kind !== "officer";

export type Part = { key: number; id: string; title: string; text: string };
export type StoryForm = {
  title: string;
  slug: string;
  // The text fields of the kind, by the names in src/lib/cms-schema.ts.
  values: Record<string, string>;
  parts: Part[];
  mediaIds: string[];
};
export type FormError = { field: string; message: string };

export const maxPhotos = 20;
export const maxParts = 20;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const joined = (value: unknown) => (Array.isArray(value) ? value.map(text).join("\n\n") : "");
export const splitParagraphs = (value: string) =>
  value
    .split(/\r?\n[^\S\n]*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);

let lastKey = 0;
export const newPart = (): Part => ({ key: ++lastKey, id: "", title: "", text: "" });

export function toForm(
  kind: Kind,
  record: Pick<Content, "title" | "slug" | "payload" | "media_ids"> | null,
): StoryForm {
  const payload = record?.payload ?? {};
  const values = Object.fromEntries(rules[kind].map(({ field }) => [field, text(payload[field])]));
  if (kind === "event") values["state"] = text(payload["state"]) || "planned";
  if (hasBody(kind)) values["body"] = joined(payload["body"]);
  const sections = Array.isArray(payload["sections"])
    ? (payload["sections"] as Record<string, unknown>[])
    : [];
  return {
    // A Past Master Councilor's record is titled with the name, so the name is typed once.
    title: (kind === "officer" && text(payload["name"])) || (record?.title ?? ""),
    slug: record?.slug ?? "",
    values,
    parts: sections.map((s) => ({
      ...newPart(),
      id: text(s["id"]),
      title: text(s["title"]),
      text: joined(s["paragraphs"]),
    })),
    mediaIds: record?.media_ids ?? [],
  };
}
export function startForm(
  kind: Kind,
  record: Content | null,
  page: FixedPage | undefined,
): StoryForm {
  const form = toForm(kind, record);
  if (page && !record) return { ...form, slug: page.slug, title: page.heading ? "" : page.name };
  // One empty part to write in; it is left out when it stays empty.
  return kind === "event" && !form.parts.length ? { ...form, parts: [newPart()] } : form;
}
const usedParts = (form: StoryForm) => form.parts.filter((p) => p.title.trim() || p.text.trim());
// Two forms with the same content give the same text. Screen-only keys and empty parts are left out.
export const formKey = (form: StoryForm) =>
  JSON.stringify([
    form.title.trim(),
    form.slug,
    Object.entries(form.values)
      .map(([name, value]) => [name, name === "body" ? splitParagraphs(value) : value.trim()])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
    usedParts(form).map((p) => [p.title.trim(), splitParagraphs(p.text)]),
    form.mediaIds,
  ]);

// "Año Nuevo clean-up!" becomes "ano-nuevo-clean-up". Long titles end at a whole word.
export function slugify(value: string, max = 80) {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max + 1);
  return cut.slice(0, cut.lastIndexOf("-") > 0 ? cut.lastIndexOf("-") : max);
}
const whenField: Partial<Record<Kind, string>> = {
  event: "iso",
  article: "date",
  history: "year",
  officer: "term",
};
// Addresses to try in turn. Yearly events share a title, so the year is the first way to tell them apart.
export function slugChoices(kind: Kind, form: StoryForm): string[] {
  if (fixedPages[kind]) return [form.slug];
  const when = form.values[whenField[kind] ?? ""] ?? "";
  const base = slugify(form.title) || slugify(`${kind} ${when}`);
  const year = /\d{4}/.exec(when)?.[0];
  const dated = year && !base.split("-").includes(year) ? `${base}-${year}` : base;
  return [...new Set([base, dated, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${dated}-${n}`)])];
}

export function withAddress(kind: Kind, form: StoryForm, ownSlug: boolean): StoryForm {
  if (ownSlug) return form;
  const choices = slugChoices(kind, form);
  return choices.includes(form.slug) ? form : { ...form, slug: choices[0]! };
}

// Headings give each part its link name. Parts already on the website keep theirs.
export function toPayload(kind: Kind, form: StoryForm, keepIds: boolean) {
  const values = Object.fromEntries(Object.entries(form.values).map(([k, v]) => [k, v.trim()]));
  if (hasBody(kind)) return { ...values, body: splitParagraphs(values["body"] ?? "") };
  if (kind === "officer") return { ...values, name: form.title.trim() };
  const parts = usedParts(form);
  const taken = new Set(keepIds ? parts.map((p) => p.id).filter(Boolean) : []);
  return {
    ...values,
    sections: parts.map((part) => {
      let id = keepIds ? part.id : "";
      if (!id) {
        const base = slugify(part.title) || "part";
        id = base;
        for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
        taken.add(id);
      }
      return { id, title: part.title.trim(), paragraphs: splitParagraphs(part.text) };
    }),
  };
}

type Rule = { field: string; empty: string; max: number };
const rules: Record<Kind, Rule[]> = {
  event: [
    { field: "iso", empty: "Choose the date.", max: 10 },
    { field: "time", empty: "Choose the start time.", max: 80 },
    { field: "place", empty: "Say where it is held.", max: 300 },
    { field: "host", empty: "Say who organized it.", max: 200 },
    { field: "lead", empty: "Name the person responsible.", max: 200 },
    { field: "summary", empty: "Write a short summary.", max: 1500 },
  ],
  article: [
    { field: "date", empty: "Choose the date.", max: 10 },
    { field: "kicker", empty: "Enter a category, such as Chapter news.", max: 200 },
    { field: "excerpt", empty: "Write a short introduction.", max: 1500 },
  ],
  history: [
    { field: "year", empty: "Enter the year, such as 2019.", max: 20 },
    { field: "label", empty: "Enter a short label, such as First installation.", max: 200 },
    { field: "snippet", empty: "Say what happened.", max: 1500 },
  ],
  officer: [
    { field: "term", empty: "Enter the term, such as 2026–2027.", max: 100 },
    { field: "eventSlug", empty: "Choose an event from the term.", max: 100 },
    { field: "summary", empty: "Say what happened during the term.", max: 5000 },
    { field: "lesson", empty: "Write one lesson from the term.", max: 5000 },
  ],
  settings: [],
  policy: [],
};
// The same characters the server refuses, so pasted markup is caught beside its field.
// eslint-disable-next-line no-control-regex -- control characters are what this looks for
const refused = /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const tooLong = (max: number) => `Shorten this to ${max.toLocaleString("en")} characters or fewer.`;
const plain = "Remove < and > or any hidden symbols that came with pasted text.";

function checkParagraphs(value: string): string | undefined {
  const list = splitParagraphs(value);
  if (refused.test(value)) return plain;
  if (list.length > 80) return "Use at most 80 paragraphs.";
  if (list.some((p) => p.length > 5000))
    return "One paragraph is longer than 5,000 characters. Split it with a blank line.";
  return undefined;
}

// Problems in the order of the page, so the first one listed is the first one on screen.
export function checkForm(kind: Kind, form: StoryForm): FormError[] {
  const errors: FormError[] = [];
  const add = (field: string, message: string | undefined) => {
    if (message) errors.push({ field, message });
  };
  const check = (field: string, value: string, empty: string, max: number) =>
    add(
      field,
      !value.trim()
        ? empty
        : refused.test(value)
          ? plain
          : value.trim().length > max
            ? tooLong(max)
            : undefined,
    );
  check("title", form.title, kind === "officer" ? "Enter the name." : "Enter a title.", 200);
  // Without a title there is no address yet, and one message is enough.
  const noAddress = !form.slug && !form.title.trim();
  if (!noAddress && (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug) || form.slug.length > 100))
    add("slug", "Use only small letters, numbers and single hyphens, such as chapter-service-day.");
  for (const { field, empty, max } of rules[kind]) {
    const value = form.values[field] ?? "";
    check(field, value, empty, max);
    if (
      (field === "iso" || field === "date") &&
      value &&
      (value < "1900-01-01" || value > "2200-12-31")
    )
      add(field, "Check the year of this date.");
  }
  if (hasBody(kind)) {
    const body = form.values["body"] ?? "";
    const empty = kind === "article" ? "Write the article text." : "Write the text.";
    // The website shows only the introduction of a history entry, so its longer text is optional.
    add("body", body.trim() ? checkParagraphs(body) : kind === "history" ? undefined : empty);
  }
  for (const part of usedParts(form)) {
    check(`part-${part.key}-title`, part.title, "Give this part a heading.", 200);
    add(
      `part-${part.key}-text`,
      part.text.trim() ? checkParagraphs(part.text) : "Write the text for this part.",
    );
  }
  if (form.mediaIds.length > maxPhotos)
    add(
      "photos",
      `Choose at most ${maxPhotos} photos. Remove ${form.mediaIds.length - maxPhotos}.`,
    );
  // Anything the checks above do not know about must still stop here rather than at the server.
  if (!errors.length && !payloadSchemas[kind].safeParse(toPayload(kind, form, true)).success)
    add(
      fixedPages[kind] ? "body" : "title",
      "Something on this page could not be accepted. Check the dates and the text.",
    );
  return errors;
}
