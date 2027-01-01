import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adminHref,
  canOpen,
  parseLocation,
  returnPlace,
  sections,
  toSearch,
} from "../src/components/admin/admin-url.ts";
import { authenticatorIsStale } from "../src/components/admin/authenticator.ts";
import { homeTasks } from "../src/components/admin/home-tasks.ts";
import { contentStatus, nextUpdate, recordStatus } from "../src/components/admin/status.ts";

const id = "4c3d7bdc-ecd1-494c-aff1-95a26ddc8085";
const visible = (role, capabilities = []) =>
  sections.filter((s) => canOpen(s, { role, capabilities })).map((s) => s.id);

test("each role sees only the sections it can use", () => {
  const website = ["home", "events", "articles", "history", "officers", "photos", "page-text"];
  assert.deepEqual(visible("editor"), website);
  assert.deepEqual(visible("editor", ["treasurer"]), [...website, "finances"]);
  assert.deepEqual(visible("editor", ["financial_reviewer"]), [...website, "finances"]);
  assert.deepEqual(visible("owner"), [...website, "finances", "staff", "policies", "updates"]);
});

test("addresses survive a round trip and hold only a section and record ids", () => {
  for (const place of [
    { section: "home" },
    { section: "events" },
    { section: "events", id },
    { section: "articles", id: "new" },
    { section: "finances", view: "end-of-term", term: id },
    { section: "finances", view: "money", id: "expense", project: id },
    { section: "finances", view: "money", id: "income", from: id },
    { section: "finances", view: "projects", id, term: id },
  ]) {
    assert.deepEqual(parseLocation(toSearch(place)), place);
    const url = new URL(adminHref(place), "https://chapter.example");
    assert.deepEqual(parseLocation(Object.fromEntries(url.searchParams)), place);
  }
  assert.equal(adminHref({ section: "home" }), "/admin");
});

test("unknown or tampered addresses open a safe place", () => {
  assert.deepEqual(parseLocation({ section: "nope", id }), { section: "home" });
  assert.deepEqual(parseLocation({ section: "events", id: "<script>" }), { section: "events" });
  assert.deepEqual(parseLocation({ section: "events", id: 12 }), { section: "events" });
  assert.deepEqual(parseLocation({ section: "photos", id }), { section: "photos" });
  assert.deepEqual(parseLocation({ section: "finances", view: "x", term: "y" }), {
    section: "finances",
  });
  assert.deepEqual(parseLocation({ section: "finances", view: "projects", id: "expense" }), {
    section: "finances",
    view: "projects",
  });
  assert.deepEqual(parseLocation({ signin: "failed" }), { section: "home" });
});

test("a returning person goes to their saved place only when landing on Home", () => {
  assert.deepEqual(returnPlace(`section=events&id=${id}`, "home"), { section: "events", id });
  assert.deepEqual(returnPlace("section=finances&view=money&id=expense", "home"), {
    section: "finances",
    view: "money",
    id: "expense",
  });
  assert.deepEqual(returnPlace("section=events&id=<script>", "home"), { section: "events" });
  assert.equal(returnPlace(`section=events&id=${id}`, "articles"), undefined);
  assert.equal(returnPlace("section=home", "home"), undefined);
  assert.equal(returnPlace("section=nope", "home"), undefined);
  assert.equal(returnPlace("", "home"), undefined);
  assert.equal(returnPlace(null, "home"), undefined);
});

const label = (status, is_approved, update_state) =>
  contentStatus({ status, is_approved, update_state }).label;
test("only a recorded successful update is called live", () => {
  assert.equal(label("draft", false, null), "Draft");
  assert.equal(label("submitted", false, null), "Awaiting approval");
  assert.equal(label("published", true, "waiting"), "Approved, waiting for website update");
  assert.equal(label("published", true, "failed"), "Website update failed");
  assert.equal(label("published", true, null), "Approved");
  assert.equal(label("published", true, "done"), "Live");
  assert.equal(label("archived", false, "waiting"), "Archived, removal waiting");
  assert.equal(label("archived", false, "done"), "Archived");
});
test("an approved policy is never called live, because the public pages do not use it", () => {
  const policy = (status) =>
    recordStatus({ kind: "policy", status, is_approved: true, update_state: "done" });
  assert.equal(policy("published").label, "Approved");
  assert.equal(policy("draft").note, undefined);
  const approved = record({
    kind: "policy",
    status: "published",
    is_approved: true,
    update_state: "waiting",
  });
  assert.deepEqual(home({ content: [approved] }, "owner"), { todo: [], inProgress: [] });
});
test("a draft says what is still public", () => {
  const note = (is_approved, update_state) =>
    contentStatus({ status: "draft", is_approved, update_state }).note;
  assert.equal(note(false, null), undefined);
  assert.match(note(true, "done"), /still public/);
  for (const state of ["waiting", "failed", null]) assert.doesNotMatch(note(true, state), /public/);
});

test("the next update follows the publishing schedule", async () => {
  assert.equal(
    nextUpdate(new Date("2026-12-23T10:00:00Z")).toISOString(),
    "2026-12-23T16:17:00.000Z",
  );
  assert.equal(
    nextUpdate(new Date("2026-12-31T16:17:00Z")).toISOString(),
    "2027-01-01T16:17:00.000Z",
  );
  const { readFile } = await import("node:fs/promises");
  const workflow = await readFile(
    new URL("../.github/workflows/publish.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /cron:\s*["']17 16 \* \* \*["']/);
});

const at = "2026-12-20T02:00:00Z";
const record = (extra) => ({
  id,
  kind: "event",
  title: "Reading day",
  updated_at: at,
  mine: false,
  was_published: false,
  is_approved: false,
  update_state: null,
  ...extra,
});
const finance = (items = [], independent_review = true) => ({
  independent_review,
  items,
  reports: [],
});
const home = (work, role, capabilities) =>
  homeTasks({ last_update_at: null, finance: null, content: [], ...work }, { role, capabilities });

test("Home gives owners approvals and gives editors their drafts", () => {
  const content = [
    record({ status: "submitted" }),
    record({ status: "draft", mine: true, kind: "article" }),
    record({ status: "draft" }),
    record({ status: "published", is_approved: true, update_state: "failed" }),
    record({ status: "published", is_approved: true, update_state: "waiting" }),
    record({ status: "submitted", kind: "policy" }),
  ];
  const owner = home({ content }, "owner");
  assert.deepEqual(
    owner.todo.map((t) => t.label),
    ["Website update failed", "Review", "Review", "Finish draft"],
    "problems come first, and other people's drafts are left out",
  );
  assert.deepEqual(owner.todo[1].to, { section: "events", id, step: "review" });
  assert.deepEqual(owner.todo[3].to, { section: "articles", id });
  assert.equal(owner.inProgress.length, 1);
  const editor = home({ content }, "editor");
  assert.deepEqual(
    editor.todo.map((t) => t.label),
    ["Finish draft"],
  );
  assert.equal(
    editor.inProgress.length,
    3,
    "policies are left out because editors cannot open them",
  );
  assert.deepEqual(home({}, "owner"), { todo: [], inProgress: [] });
});

test("Home never asks people to review their own finance work", () => {
  const item = (extra) => ({
    type: "entry",
    id,
    term_id: id,
    term: "2026",
    title: "Gloves",
    amount_centavos: 1,
    mine: false,
    at,
    ...extra,
  });
  const work = { finance: finance([item({ mine: true }), item(), item()]) };
  const reviewer = home(work, "editor", ["financial_reviewer"]);
  assert.equal(reviewer.todo[0].title, "2 finance entries");
  assert.deepEqual(reviewer.todo[0].to, { section: "finances", view: "money", term: id });
  assert.equal(reviewer.inProgress[0].title, "Finance entry: Gloves");
  assert.equal(reviewer.inProgress[0].to.id, id, "a single record opens directly");
  assert.deepEqual(home(work, "editor", ["treasurer"]).todo, []);
  const together = home({ finance: finance(work.finance.items, false) }, "owner");
  assert.equal(together.todo[0].title, "3 finance entries");
});

test("a refusal asks for a new code only when the last check is too old", () => {
  const stale = (verified, now, aal = "aal2") =>
    authenticatorIsStale(
      { aal, mfa_verified_at: verified },
      { headers: new Headers({ date: new Date(now).toUTCString() }) },
    );
  assert.equal(stale("2026-12-20T02:00:00Z", "2026-12-20T02:04:00Z"), false);
  assert.equal(stale("2026-12-20T02:00:00Z", "2026-12-20T02:05:01Z"), true);
  assert.equal(stale(null, at), true);
  assert.equal(stale(at, at, "aal1"), true);
});
