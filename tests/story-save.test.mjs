import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../src/components/admin/api-error.ts";
import {
  fixedPages,
  formKey,
  slugChoices,
  toForm,
  toPayload,
} from "../src/components/admin/content/content-data.ts";
import { saveStory } from "../src/components/admin/content/story-save.ts";

const mediaId = "4c3d7bdc-ecd1-494c-aff1-95a26ddc8085";
const kinds = {
  event: {
    slug: "coastal-clean-up",
    title: "Coastal clean-up",
    payload: {
      iso: "2026-12-27",
      sections: [{ id: "old-link", title: "What happened", paragraphs: ["One."] }],
    },
    media_ids: [mediaId],
  },
  article: { slug: "welcome", title: "Welcome", payload: { date: "2026-01-02", body: ["One."] } },
  history: { slug: "first-installation", title: "First installation", payload: { year: "2019" } },
  settings: { slug: "home", title: "Welcome", payload: { body: ["One."] } },
};

const makeRecord = (kind, overrides = {}) => ({
  id: `rec-${kind}`,
  kind,
  version: 1,
  status: "draft",
  updated_at: "2026-12-01T00:00:00.000Z",
  media_ids: [],
  ...kinds[kind],
  ...overrides,
});
const list = (...items) => ({ items });
const lookupReq = (kind, slug) => ({
  path: `/api/admin/content?kind=${kind}&q=${encodeURIComponent(slug)}&page=1`,
});
const itemReq = (id) => ({ path: `/api/admin/content/item?id=${encodeURIComponent(id)}` });
const saveReq = (kind, form, { target = null, keepIds = false } = {}) => ({
  path: "/api/admin/content",
  body: {
    ...(target && { id: target.id, expectedVersion: target.version }),
    kind,
    slug: form.slug,
    title: form.title.trim(),
    payload: toPayload(kind, form, keepIds),
    mediaIds: form.mediaIds,
  },
});
const partKeys = (form) => form.parts.map((p) => p.key);
const fail = (error) => () => {
  throw error;
};
const conflict409 = fail(new ApiError(409, "conflict"));
const formOf = (kind, overrides) => toForm(kind, makeRecord(kind, overrides));

async function runSave(handlers, overrides = {}) {
  const kind = overrides.kind ?? "event";
  const record = overrides.record ?? null;
  const form = overrides.form ?? toForm(kind, record ?? makeRecord(kind));
  const calls = [];
  const sentKeys = [];
  let index = 0;
  const api = async (path, body) => {
    calls.push(body === undefined ? { path } : { path, body });
    const handler = handlers[index++];
    if (!handler) throw new Error(`Unexpected API call #${index}: ${path}`);
    return typeof handler === "function" ? handler(path, body) : handler;
  };
  const outcome = await saveStory({
    api,
    kind,
    form,
    record,
    page: undefined,
    ownSlug: false,
    lastSent: "",
    onSending: (key) => sentKeys.push(key),
    ...overrides,
  });
  return { outcome, calls, sentKeys, form };
}

test("new record saves with the first free address and preserves part keys", async () => {
  const form = { ...formOf("event"), title: "  Coastal clean-up  " };
  const saved = makeRecord("event", { id: "created-1" });
  const other = makeRecord("event", { id: "other-1", slug: "coastal-clean-up-2026" });
  const { outcome, calls, sentKeys } = await runSave([list(other), saved], { form });
  assert.equal(outcome.status, "saved");
  assert.deepEqual(outcome.record, saved);
  assert.equal(outcome.form.slug, "coastal-clean-up");
  assert.deepEqual(partKeys(outcome.form), partKeys(form));
  assert.deepEqual(sentKeys, [formKey(form)]);
  assert.deepEqual(calls, [lookupReq("event", "coastal-clean-up"), saveReq("event", form)]);
});

test("first choice taken falls back to the second free address", async () => {
  const form = formOf("event");
  const chosen = { ...form, slug: "coastal-clean-up-2026" };
  const saved = makeRecord("event", { id: "created-2", slug: "coastal-clean-up-2026" });
  const taken = makeRecord("event", { id: "other-1" });
  const { outcome, calls, sentKeys } = await runSave([list(taken), list(), saved], { form });
  assert.equal(outcome.status, "saved");
  assert.equal(outcome.form.slug, "coastal-clean-up-2026");
  assert.deepEqual(partKeys(outcome.form), partKeys(form));
  assert.deepEqual(sentKeys, [formKey(chosen)]);
  assert.deepEqual(calls, [
    lookupReq("event", "coastal-clean-up"),
    lookupReq("event", "coastal-clean-up-2026"),
    saveReq("event", chosen),
  ]);
});

test("all choices taken returns the right message for fixed page, path kind and non-path kind", async () => {
  const cases = [
    [
      "settings",
      fixedPages.settings[0],
      "Someone has just written text for this page. Copy yours, then open theirs from the list.",
    ],
    [
      "event",
      undefined,
      "Another event already uses this address. Add something to tell them apart, such as the year.",
    ],
    [
      "history",
      undefined,
      "There are already several records with this name. Add something to tell them apart.",
    ],
  ];
  for (const [kind, page, message] of cases) {
    const form = toForm(kind, makeRecord(kind));
    const choices = slugChoices(kind, form);
    const handlers = choices.map((slug, i) => list(makeRecord(kind, { id: `taken-${i}`, slug })));
    const { outcome, calls, sentKeys } = await runSave(handlers, { kind, form, page });
    assert.deepEqual(outcome, { status: "address-taken", message }, kind);
    assert.deepEqual(sentKeys, [], kind);
    assert.deepEqual(
      calls,
      choices.map((slug) => lookupReq(kind, slug)),
      kind,
    );
  }
});

test("own address taken checks only the typed address and does not fall back", async () => {
  const form = { ...toForm("event", makeRecord("event")), slug: "custom-day" };
  const other = makeRecord("event", { id: "other-1", slug: "custom-day" });
  const { outcome, calls, sentKeys } = await runSave([list(other)], { form, ownSlug: true });
  assert.deepEqual(outcome, {
    status: "address-taken",
    message:
      "Another event already uses this address. Add something to tell them apart, such as the year.",
  });
  assert.deepEqual(sentKeys, []);
  assert.deepEqual(calls, [lookupReq("event", "custom-day")]);
});

test("unchanged address makes no lookup and keeps published section ids", async () => {
  const record = makeRecord("event", { version: 3, was_published: true });
  const form = { ...toForm("event", record), title: "Updated clean-up" };
  const updated = makeRecord("event", { ...record, version: 4, title: "Updated clean-up" });
  const { outcome, calls } = await runSave([updated], { record, form });
  assert.equal(outcome.status, "saved");
  assert.deepEqual(outcome.record, updated);
  assert.deepEqual(calls, [saveReq("event", form, { target: record, keepIds: true })]);
  assert.equal(calls[0].body.payload.sections[0].id, "old-link");
});

test("existing record changing address ignores itself in the lookup", async () => {
  const record = makeRecord("event", { id: "rec-self", version: 2, slug: "old-address" });
  const form = { ...toForm("event", record), slug: "new-address" };
  const updated = makeRecord("event", { ...record, version: 3, slug: "new-address" });
  const self = makeRecord("event", { id: "rec-self", slug: "new-address" });
  const { outcome, calls } = await runSave([list(self), updated], { record, form, ownSlug: true });
  assert.equal(outcome.status, "saved");
  assert.deepEqual(calls, [
    lookupReq("event", "new-address"),
    saveReq("event", form, { target: record }),
  ]);
});

test("lost answer on a new record continues with that draft's id and version", async () => {
  const form = toForm("event", makeRecord("event"));
  const draft = makeRecord("event", { id: "lost-1", payload: toPayload("event", form, false) });
  const savedAgain = makeRecord("event", { ...draft, version: 2 });
  const { outcome, calls } = await runSave([list(draft), savedAgain], {
    form,
    lastSent: formKey(form),
  });
  assert.equal(outcome.status, "saved");
  assert.deepEqual(outcome.record, savedAgain);
  assert.deepEqual(calls, [
    lookupReq("event", "coastal-clean-up"),
    saveReq("event", form, { target: draft }),
  ]);
});

test("another person's record at the same address is never taken over", async () => {
  const form = formOf("event");
  const theirs = makeRecord("event", {
    id: "theirs",
    payload: { iso: "2026-12-27", lead: "Someone" },
  });
  const chosen = { ...form, slug: "coastal-clean-up-2026" };
  const { calls } = await runSave([list(theirs), list(), makeRecord("event")], {
    form,
    lastSent: formKey(form),
  });
  assert.deepEqual(calls, [
    lookupReq("event", "coastal-clean-up"),
    lookupReq("event", "coastal-clean-up-2026"),
    saveReq("event", chosen),
  ]);
});

test("an existing record never moves onto another record with the same text", async () => {
  const record = makeRecord("event", { id: "mine", slug: "old-address" });
  const form = { ...toForm("event", record), slug: "coastal-clean-up" };
  const twin = makeRecord("event", { id: "twin" });
  const { outcome, calls } = await runSave([list(twin)], {
    record,
    form,
    ownSlug: true,
    lastSent: formKey(form),
  });
  assert.equal(outcome.status, "address-taken");
  assert.deepEqual(calls, [lookupReq("event", "coastal-clean-up")]);
});

test("the saved form keeps the address the server answered with", async () => {
  const saved = makeRecord("event", { slug: "address-from-server" });
  const { outcome } = await runSave([list(), saved]);
  assert.equal(outcome.form.slug, "address-from-server");
});

test("409 on a new record fails with its cause, because there is no version to compare", async () => {
  const cause = new ApiError(409, "conflict");
  const { outcome, calls } = await runSave([list(), fail(cause)]);
  assert.deepEqual(outcome, { status: "failed", cause });
  assert.equal(calls.length, 2);
});

test("409 with matching latest version returns saved and preserves part keys", async () => {
  const record = makeRecord("event", { id: "rec-409", version: 2 });
  const form = { ...toForm("event", record), title: "Edited once" };
  const latest = makeRecord("event", {
    id: "rec-409",
    version: 3,
    title: "Edited once",
    payload: toPayload("event", form, false),
  });
  const { outcome, calls } = await runSave([conflict409, latest], { record, form });
  assert.equal(outcome.status, "saved");
  assert.deepEqual(outcome.record, latest);
  assert.equal(outcome.form.slug, latest.slug);
  assert.deepEqual(partKeys(outcome.form), partKeys(form));
  assert.deepEqual(calls, [saveReq("event", form, { target: record }), itemReq("rec-409")]);
});

test("409 with different latest version returns conflict", async () => {
  const record = makeRecord("event", { id: "rec-409-diff", version: 2 });
  const form = { ...toForm("event", record), title: "My version" };
  const latest = makeRecord("event", { id: "rec-409-diff", version: 3, title: "Other version" });
  const { outcome, calls } = await runSave([conflict409, latest], { record, form });
  assert.deepEqual(outcome, { status: "conflict" });
  assert.deepEqual(calls, [saveReq("event", form, { target: record }), itemReq("rec-409-diff")]);
});

test("409 when latest version cannot be read returns conflict", async () => {
  const record = makeRecord("event", { id: "rec-409-err", version: 2 });
  const form = { ...toForm("event", record), title: "My version" };
  const down = fail(new Error("down"));
  const { outcome, calls } = await runSave([conflict409, down], { record, form });
  assert.deepEqual(outcome, { status: "conflict" });
  assert.deepEqual(calls, [saveReq("event", form, { target: record }), itemReq("rec-409-err")]);
});

test("400 with changed address now taken returns the right message for path and non-path kinds", async () => {
  const cases = [
    ["article", "welcome", "Another article has just taken this address."],
    [
      "history",
      "first-installation",
      "Someone has just saved a record with this name. Choose “Save” again.",
    ],
  ];
  for (const [kind, slug, message] of cases) {
    const taken = makeRecord(kind, { id: "raced-1", slug });
    const { outcome, calls, form } = await runSave(
      [list(), fail(new ApiError(400, "duplicate")), list(taken)],
      { kind },
    );
    assert.deepEqual(outcome, { status: "address-taken", message }, kind);
    assert.deepEqual(calls, [lookupReq(kind, slug), saveReq(kind, form), lookupReq(kind, slug)]);
  }
});

test("400 with unchanged address fails without an address lookup", async () => {
  const record = makeRecord("article");
  const cause = new ApiError(400, "bad field");
  const { outcome, calls, form } = await runSave([fail(cause)], { kind: "article", record });
  assert.deepEqual(outcome, { status: "failed", cause });
  assert.deepEqual(calls, [saveReq("article", form, { target: record })]);
});

test("400 with changed address not taken fails with the original cause", async () => {
  const cause = new ApiError(400, "invalid payload");
  const handlers = [list(), fail(cause), list()];
  const { outcome, calls, form } = await runSave(handlers, { kind: "article" });
  assert.deepEqual(outcome, { status: "failed", cause });
  assert.deepEqual(calls, [
    lookupReq("article", "welcome"),
    saveReq("article", form),
    lookupReq("article", "welcome"),
  ]);
});

test("400 swallows a failed address lookup and returns the original 400", async () => {
  const cause = new ApiError(400, "original 400");
  const handlers = [list(), fail(cause), fail(new Error("lookup offline"))];
  const { outcome, calls, form } = await runSave(handlers, { kind: "article" });
  assert.deepEqual(outcome, { status: "failed", cause });
  assert.deepEqual(calls, [
    lookupReq("article", "welcome"),
    saveReq("article", form),
    lookupReq("article", "welcome"),
  ]);
});

test("500 from POST returns failed with the cause", async () => {
  const record = makeRecord("article");
  const cause = new ApiError(500, "server error");
  const { outcome, calls, form } = await runSave([fail(cause)], { kind: "article", record });
  assert.deepEqual(outcome, { status: "failed", cause });
  assert.deepEqual(calls, [saveReq("article", form, { target: record })]);
});

test("network error from POST returns failed with the cause", async () => {
  const record = makeRecord("article");
  const cause = new TypeError("Failed to fetch");
  const { outcome, calls, form } = await runSave([fail(cause)], { kind: "article", record });
  assert.deepEqual(outcome, { status: "failed", cause });
  assert.deepEqual(calls, [saveReq("article", form, { target: record })]);
});

test("pre-save lookup failure returns failed without sending POST or recording sent key", async () => {
  const cause = new ApiError(400, "bad lookup");
  const { outcome, calls, sentKeys } = await runSave([fail(cause)], { kind: "article" });
  assert.deepEqual(outcome, { status: "failed", cause });
  assert.deepEqual(sentKeys, []);
  assert.deepEqual(calls, [lookupReq("article", "welcome")]);
});

test("last-sent key is recorded before the POST when POST fails", async () => {
  const form = formOf("article");
  const events = [];
  const handlers = [
    () => (events.push("lookup"), list()),
    () => {
      events.push("post");
      throw new Error("connection reset");
    },
  ];
  const onSending = (key) => events.push(`sending:${key}`);
  const { outcome } = await runSave(handlers, { kind: "article", form, onSending });
  assert.equal(outcome.status, "failed");
  assert.deepEqual(events, ["lookup", `sending:${formKey(form)}`, "post"]);
});

test("last-sent key is recorded before the POST while POST never answers", async () => {
  const form = formOf("article");
  const events = [];
  let releasePost;
  const handlers = [
    () => (events.push("lookup"), list()),
    () => (events.push("post"), new Promise((resolve) => (releasePost = resolve))),
  ];
  const onSending = (key) => events.push(`sending:${key}`);
  const pending = runSave(handlers, { kind: "article", form, onSending });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["lookup", `sending:${formKey(form)}`, "post"]);
  releasePost(makeRecord("article"));
  assert.equal((await pending).outcome.status, "saved");
});
