import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { contentAt, parseLocation, toSearch } from "../src/components/admin/admin-url.ts";
import {
  checkForm,
  fixedPages,
  formKey,
  newPart,
  slugChoices,
  slugify,
  startForm,
  toForm,
  toPayload,
  withAddress,
} from "../src/components/admin/content/content-data.ts";
import { fitWithin, needsShrinking } from "../src/components/admin/content/photo-size.ts";
import { saveContentSchema } from "../src/lib/cms-schema.ts";

const id = "4c3d7bdc-ecd1-494c-aff1-95a26ddc8085";
const event = {
  title: "Coastal clean-up",
  slug: "coastal-clean-up",
  payload: {
    iso: "2026-12-27",
    time: "09:00",
    place: "Sample beach",
    state: "planned",
    host: "Sample chapter",
    lead: "Alex Example",
    summary: "A fictional day.",
    sections: [{ id: "old-link", title: "What happened", paragraphs: ["One.", "Two."] }],
  },
  media_ids: [id],
};
const article = {
  title: "Welcome",
  slug: "welcome",
  payload: { date: "2026-01-02", kicker: "News", excerpt: "Short.", body: ["One.", "Two."] },
  media_ids: [],
};
const fields = (kind, form) => checkForm(kind, form).map((e) => e.field);

test("web addresses come from the title", () => {
  assert.equal(slugify("Año Nuevo: Members’ Clean-up!"), "ano-nuevo-members-clean-up");
  assert.equal(slugify("  --  "), "");
  assert.equal(slugify("word ".repeat(40)), Array(16).fill("word").join("-"));
  assert.equal(slugify("x".repeat(200)).length, 80);
  const form = toForm("event", event);
  assert.deepEqual(slugChoices("event", form).slice(0, 3), [
    "coastal-clean-up",
    "coastal-clean-up-2026",
    "coastal-clean-up-2026-2",
  ]);
  assert.equal(slugChoices("event", { ...form, title: "Fair 2026" })[1], "fair-2026-2");
  assert.equal(slugChoices("event", { ...form, title: "新年" })[0], "event-2026-12-27");
});

test("the address follows the title until it is the person's own", () => {
  const form = { ...toForm("event", event), title: "River day" };
  assert.equal(withAddress("event", form, false).slug, "river-day");
  assert.equal(
    withAddress("event", { ...form, slug: "river-day-2026" }, false).slug,
    "river-day-2026",
  );
  assert.equal(withAddress("event", form, true).slug, "coastal-clean-up");
});

test("an event without a story starts with one empty part, and other records start as they are", () => {
  const blank = startForm("event", null, undefined);
  assert.deepEqual(
    blank.parts.map(({ title, text }) => [title, text]),
    [["", ""]],
  );
  const { parts } = startForm("event", event, undefined);
  assert.deepEqual(
    parts.map((part) => part.title),
    ["What happened"],
  );
  const withoutStory = { ...event, payload: { ...event.payload, sections: [] } };
  assert.equal(startForm("event", withoutStory, undefined).parts.length, 1);
  assert.deepEqual(startForm("article", null, undefined).parts, []);
});

test("new page text starts at its page's address, and is named only when no heading shows", () => {
  const home = { slug: "home", name: "Home page", where: "", heading: "Shown large." };
  const privacy = { slug: "privacy", name: "Privacy notice", where: "" };
  const start = (...args) => {
    const { slug, title } = startForm(...args);
    return { slug, title };
  };
  assert.deepEqual(start("settings", null, home), { slug: "home", title: "" });
  assert.deepEqual(start("policy", null, privacy), { slug: "privacy", title: "Privacy notice" });
  const written = { slug: "home", title: "Welcome", payload: { body: ["One."] }, media_ids: [] };
  assert.deepEqual(start("settings", written, home), { slug: "home", title: "Welcome" });
});

test("records survive the form unchanged and pass the server's schema", () => {
  for (const [kind, record] of [
    ["event", event],
    ["article", article],
  ]) {
    const form = toForm(kind, record);
    assert.deepEqual(checkForm(kind, form), []);
    const payload = toPayload(kind, form, true);
    assert.deepEqual(payload, record.payload);
    saveContentSchema.parse({
      kind,
      slug: form.slug,
      title: form.title,
      payload,
      mediaIds: form.mediaIds,
    });
  }
});

test("part links follow the heading until the page is public, and never repeat", () => {
  const form = toForm("event", event);
  form.parts.push(
    { ...newPart(), title: "What happened", text: "More." },
    { ...newPart(), title: "Old link", text: "More." },
    newPart(),
  );
  const ids = (keep) => toPayload("event", form, keep).sections.map((s) => s.id);
  assert.deepEqual(ids(false), ["what-happened", "what-happened-2", "old-link"]);
  assert.deepEqual(ids(true), ["old-link", "what-happened", "old-link-2"]);
});

test("every missing field is named, in page order", () => {
  assert.deepEqual(fields("event", toForm("event", null)), [
    "title",
    "iso",
    "time",
    "place",
    "host",
    "lead",
    "summary",
  ]);
  assert.deepEqual(fields("article", toForm("article", null)), [
    "title",
    "date",
    "kicker",
    "excerpt",
    "body",
  ]);
});

test("half-written parts, pasted markup and long text are caught beside their field", () => {
  const form = toForm("event", event);
  const [first] = form.parts;
  const withPart = (part) => ({ ...form, parts: [{ ...first, ...part }] });
  assert.deepEqual(fields("event", withPart({ text: " " })), [`part-${first.key}-text`]);
  assert.deepEqual(fields("event", withPart({ title: "" })), [`part-${first.key}-title`]);
  assert.deepEqual(fields("event", withPart({ title: "", text: "" })), []);
  assert.deepEqual(fields("event", withPart({ text: "<b>Hi</b>" })), [`part-${first.key}-text`]);
  assert.deepEqual(fields("event", withPart({ text: "x".repeat(5001) })), [
    `part-${first.key}-text`,
  ]);
  assert.deepEqual(fields("event", { ...form, slug: "Not Good" }), ["slug"]);
  const long = { ...form, values: { ...form.values, summary: "x".repeat(1501) } };
  assert.deepEqual(fields("event", long), ["summary"]);
});

test("only real changes count as unsaved", () => {
  const form = toForm("event", event);
  assert.equal(formKey(form), formKey(toForm("event", event)));
  assert.equal(formKey(form), formKey({ ...form, parts: [...form.parts, newPart()] }));
  assert.notEqual(formKey(form), formKey({ ...form, title: "Changed" }));
  assert.notEqual(formKey(form), formKey({ ...form, mediaIds: [] }));
});

test("drafts open for writing and everything else opens for reading", () => {
  const at = (kind, status) => contentAt({ id, kind, status });
  assert.deepEqual(at("event", "draft"), { section: "events", id });
  assert.deepEqual(at("article", "submitted"), { section: "articles", id, step: "review" });
  assert.deepEqual(at("history", "published"), { section: "history", id, step: "review" });
  const place = at("event", "published");
  assert.deepEqual(parseLocation(toSearch(place)), place);
  assert.deepEqual(parseLocation({ section: "events", id: "new", step: "review" }), {
    section: "events",
    id: "new",
  });
  assert.deepEqual(parseLocation({ section: "photos", id, step: "review" }), {
    section: "photos",
  });
});

const others = {
  history: {
    title: "First installation",
    slug: "first-installation",
    payload: { year: "c. 2019", label: "Our chapter", snippet: "It began.", body: [] },
  },
  officer: {
    title: "Jamie Sample",
    slug: "jamie-sample",
    payload: {
      name: "Jamie Sample",
      term: "2026–2027",
      eventSlug: "coastal-clean-up",
      summary: "One.\n\nTwo.",
      lesson: "Listen.",
    },
  },
  settings: { title: "Welcome", slug: "home", payload: { body: ["One.", "Two."] } },
  policy: { title: "Privacy notice", slug: "privacy", payload: { body: ["One."] } },
};
test("history, officers, page text and policies survive the form unchanged", () => {
  for (const [kind, record] of Object.entries(others)) {
    const form = toForm(kind, { ...record, media_ids: [id] });
    assert.deepEqual(checkForm(kind, form), [], kind);
    assert.deepEqual(toPayload(kind, form, true), record.payload);
    assert.deepEqual(form.mediaIds, [id], "photos the editor does not show are kept");
    saveContentSchema.parse({ ...record, kind, payload: toPayload(kind, form, true) });
  }
  const kept = { ...others.history, media_ids: [] };
  kept.payload = { ...kept.payload, body: ["Longer text."] };
  assert.deepEqual(toPayload("history", toForm("history", kept), true), kept.payload);
});

test("their missing fields are named, and their addresses need no typing", () => {
  assert.deepEqual(fields("history", toForm("history", null)), [
    "title",
    "year",
    "label",
    "snippet",
  ]);
  assert.deepEqual(fields("officer", toForm("officer", null)), [
    "title",
    "term",
    "eventSlug",
    "summary",
    "lesson",
  ]);
  const page = { ...toForm("settings", null), slug: "home", title: "Welcome" };
  assert.deepEqual(fields("settings", page), ["body"]);
  const first = (kind) =>
    slugChoices(kind, toForm(kind, { ...others[kind], media_ids: [] })).slice(0, 2);
  assert.deepEqual(first("officer"), ["jamie-sample", "jamie-sample-2026"]);
  assert.deepEqual(first("history"), ["first-installation", "first-installation-2019"]);
  assert.deepEqual(first("settings"), ["home"], "a page never gets another address");
});

test("the fixed pages are the ones the database accepts, and their links hold nothing else", async () => {
  const sql = await readFile(
    new URL("../db/migrations/0008_content_media_api.sql", import.meta.url),
    "utf8",
  );
  for (const [kind, section] of [
    ["settings", "page-text"],
    ["policy", "policies"],
  ]) {
    const slugs = fixedPages[kind].map((page) => page.slug);
    const allowed = new RegExp(`p_kind = '${kind}' and p_slug not in \\(([^)]*)\\)`).exec(sql)[1];
    assert.deepEqual([...slugs].sort(), allowed.replaceAll("'", "").split(",").sort());
    for (const slug of slugs)
      assert.deepEqual(parseLocation({ section, id: slug }), { section, id: slug });
    assert.deepEqual(parseLocation({ section, id: "new" }), { section });
  }
  assert.deepEqual(parseLocation({ section: "events", id: "home" }), { section: "events" });
  assert.deepEqual(parseLocation({ section: "staff", id }), { section: "staff", id });
  assert.deepEqual(parseLocation({ section: "staff", id: "a@example.com" }), { section: "staff" });
});

test("only photos over the server's limits are made smaller, in proportion", () => {
  assert.equal(needsShrinking(5 * 1024 * 1024, 5000, 4000), false);
  assert.equal(needsShrinking(5 * 1024 * 1024 + 1, 100, 100), true);
  assert.equal(needsShrinking(1000, 5001, 4000), true);
  assert.deepEqual(fitWithin(8064, 6048, 4096), { width: 4096, height: 3072 });
  assert.deepEqual(fitWithin(300, 200, 4096), { width: 300, height: 200 });
  assert.deepEqual(fitWithin(20000, 2, 2000), { width: 2000, height: 1 });
});
