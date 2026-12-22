import assert from "node:assert/strict";
import { test } from "node:test";
import { validMutation, boundedJson, cookiesFrom } from "../src/server/http.ts";
import { handleStaffApi } from "../src/server/staff-auth.ts";
import { readPublicSnapshot, snapshotSchema } from "../src/lib/public-snapshot.ts";
import { termSummary } from "../src/lib/finance.ts";
import { upgradeSnapshot } from "./legacy-fixtures.ts";
import { saveContentSchema, pesosToCentavos } from "../src/lib/cms-schema.ts";

test("administration fails closed without configuration, with a foreign origin, and without rate controls", async () => {
  const session = (origin, env) =>
    handleStaffApi(new Request(`${origin}/api/admin/session`), env, undefined, () =>
      assert.fail("no database connection is opened"),
    );
  const env = {
    APP_ORIGIN: "https://chapter.example",
    BETTER_AUTH_SECRET: "x".repeat(48),
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-secret",
    DATABASE_URL_AUTH: "postgres://auth.invalid/db",
    DATABASE_URL_ADMIN: "postgres://admin.invalid/db",
  };
  const limiter = (success) => ({ AUTH_LIMITER: { limit: async () => ({ success }) } });
  assert.equal((await session("https://chapter.example", {})).status, 503);
  assert.equal((await session("https://evil.example", { ...env, ...limiter(true) })).status, 403);
  assert.equal((await session("https://chapter.example", env)).status, 503);
  assert.equal(
    (await session("https://chapter.example", { ...env, ...limiter(false) })).status,
    429,
  );
  assert.equal(
    (await session("https://chapter.example", { ...env, ...limiter(true) })).status,
    401,
  );
});
test("mutations require exact origin and an unguessable same-session CSRF token", () => {
  const token = "a".repeat(64);
  const make = (origin, csrf) =>
    new Request("https://chapter.example/api/admin/content", {
      method: "POST",
      headers: { Origin: origin, "X-CSRF-Token": csrf },
    });
  assert.equal(
    validMutation(make("https://chapter.example", token), "https://chapter.example", token),
    true,
  );
  assert.equal(
    validMutation(make("https://evil.example", token), "https://chapter.example", token),
    false,
  );
  assert.equal(
    validMutation(make("https://chapter.example", "bad"), "https://chapter.example", token),
    false,
  );
  assert.equal(
    validMutation(make("https://chapter.example", token), "https://chapter.example", undefined),
    false,
  );
  assert.deepEqual(
    cookiesFrom(
      new Request("https://chapter.example", {
        headers: { cookie: "bad=%ZZ; good=hello%20world" },
      }),
    ),
    [{ name: "good", value: "hello world" }],
  );
});
test("server form readers reject malformed, oversized and non-JSON bodies", async () => {
  const make = (body, type = "application/json") =>
    new Request("https://chapter.example/api/admin/content", {
      method: "POST",
      headers: { "Content-Type": type },
      body,
    });
  await assert.rejects(boundedJson(make("{")), /could not be read/);
  await assert.rejects(boundedJson(make("x".repeat(262145))), /too large/);
  await assert.rejects(boundedJson(make("{}", "text/plain")), /JSON/);
  assert.deepEqual(await boundedJson(make('{"title":"safe"}')), { title: "safe" });
});
test("content schema accepts real prose but rejects HTML, unknown fields, and invalid dates", () => {
  const value = {
    kind: "article",
    slug: "a-real-story",
    title: "A chapter story",
    payload: {
      date: "2026-10-16",
      kicker: "Chapter",
      excerpt: "Summary",
      body: ["a".repeat(1000)],
    },
    mediaIds: [],
  };
  assert.equal(saveContentSchema.safeParse(value).success, true);
  assert.equal(
    saveContentSchema.safeParse({
      ...value,
      payload: { ...value.payload, body: ["<script>alert(1)</script>"] },
    }).success,
    false,
  );
  assert.equal(
    saveContentSchema.safeParse({ ...value, payload: { ...value.payload, date: "2026-02-30" } })
      .success,
    false,
  );
  assert.equal(
    saveContentSchema.safeParse({ ...value, payload: { ...value.payload, privateNote: "secret" } })
      .success,
    false,
  );
  assert.equal(pesosToCentavos("123.45"), 12345);
  assert.throws(() => pesosToCentavos("1e3"));
});
test("published snapshots reject private/draft fields and keep reused financial IDs separate by term", () => {
  const report = (half, opening, spent) => ({
    term: {
      id: `2026-${half}`,
      year: 2026,
      half,
      opening,
      proposedSponsors: 0,
      proposedFundraising: 0,
    },
    projects: [
      {
        id: "p1",
        title: "Project",
        eventSlug: "chapter-service",
        termId: `2026-${half}`,
        proposed: 100,
        notes: "",
        responsible: "Treasurer",
      },
    ],
    income: [],
    expenses: [
      {
        id: "e1",
        projectId: "p1",
        date: half === "A" ? "2026-01-01" : "2026-07-01",
        category: "Supplies",
        description: "Materials",
        amount: spent,
        responsible: "Treasurer",
      },
    ],
  });
  const snapshot = {
    revision: 1,
    content: [],
    media: [],
    finance: [report("A", 100, 30), report("B", 70, 20)],
  };
  // Each report keeps its own projects, so a reused ID never mixes terms.
  const upgraded = upgradeSnapshot(snapshot);
  const data = readPublicSnapshot(upgraded);
  assert.deepEqual(
    data.reports.map((r) => [r.totals.closing, termSummary(r).spent]),
    [
      [70, 30],
      [50, 20],
    ],
  );
  assert.equal(
    snapshotSchema.safeParse({ ...upgraded, staff: [{ email: "private@example.com" }] }).success,
    false,
  );
});
