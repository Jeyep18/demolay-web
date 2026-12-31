import assert from "node:assert/strict";
import { test } from "node:test";
import { sections } from "../src/components/admin/admin-url.ts";
import {
  createCrashReporter,
  describeCrash,
  settledWithin,
} from "../src/components/admin/crash-report.ts";
import { crashRoutes } from "../src/server/crash-api.ts";
import { handleStaffApi } from "../src/server/staff-auth.ts";

const origin = "https://chapter.example";
const privateText = "person@example.test PHP 12,345.67 synthetic-token";
const privateValue = /person|example\.test|12,345|synthetic-token|0a1b2c3d/;
const report = {
  section: "events",
  source: "screen",
  type: "TypeError",
  places: ["admin-Ab_1.js:10:200"],
};
const [route] = crashRoutes;
const post = (body, call = async () => ({})) =>
  route({
    path: "/api/admin/crash",
    method: "POST",
    token: "synthetic-token",
    call,
    request: new Request(`${origin}/api/admin/crash`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });

test("a crash is described without its message, record id or typed text", () => {
  const error = new TypeError(privateText);
  error.stack = [
    `TypeError: ${privateText}`,
    `    at save (${origin}/assets/admin-Ab_1.js:10:200)`,
    `person@${origin}/assets/index-Cd-2.js:3:40`,
    "    at chrome-extension://abcdef/assets/content.js:1:1",
    "    at https://other.example/assets/other.js:1:1",
  ].join("\n");
  const crash = describeCrash(error, "screen", {
    origin,
    search: "?section=events&id=0a1b2c3d-0000-4000-8000-000000000000&note=person",
  });
  assert.deepEqual(crash, {
    ...report,
    places: ["admin-Ab_1.js:10:200", "index-Cd-2.js:3:40"],
  });
  assert.doesNotMatch(JSON.stringify(crash), privateValue);
});

test("React's own error number is kept, and non-errors are reported safely", () => {
  const at = { origin, search: "" };
  const minified = new Error("Minified React error #310; visit https://react.dev/errors/310");
  assert.equal(describeCrash(minified, "screen", at).reactError, 310);
  for (const thrown of [privateText, undefined, { message: privateText }])
    assert.deepEqual(describeCrash(thrown, "promise", at), {
      section: "home",
      source: "promise",
      type: "NotAnError",
      places: [],
    });
});

test("repeats are sent once, and background errors never use up a screen's report", async () => {
  const sent = [];
  const reporter = createCrashReporter(async (crash) => sent.push(crash) > 0);
  assert.deepEqual(await Promise.all([reporter(report), reporter({ ...report })]), [true, true]);
  assert.equal(sent.length, 1);
  for (let line = 1; line < 10; line += 1)
    await reporter({ ...report, source: "promise", places: [`a.js:${line}:1`] });
  assert.equal(sent.length, 6);
  assert.equal(await reporter({ ...report, type: "RangeError" }), true);
});

test("a report that could not be delivered is sent again next time", async () => {
  const answers = [false, true];
  const reporter = createCrashReporter(async () => answers.shift());
  assert.equal(await reporter(report), false);
  assert.equal(await reporter(report), true);
  assert.equal(await reporter(report), true);
});

test("leaving the crash screen waits for the report, but never for long", async () => {
  let delivered = false;
  const quick = new Promise((resolve) => setTimeout(resolve, 20)).then(() => (delivered = true));
  await settledWithin(quick, 5000);
  assert.equal(delivered, true);
  await settledWithin(new Promise(() => {}), 20);
});

test("the server logs an accepted report and accepts every admin section", async (t) => {
  const lines = [];
  t.mock.method(console, "error", (line) => lines.push(JSON.parse(line)));
  for (const { id } of sections)
    assert.equal((await post({ ...report, section: id })).status, 200, id);
  assert.deepEqual(lines[1], { event: "admin_browser_error", ...report });
});

test("the server refuses free text, extra fields and long reports", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  for (const change of [
    { message: privateText },
    { type: privateText },
    { section: "person" },
    { places: [privateText] },
    { places: Array(6).fill("a.js:1:1") },
  ])
    await assert.rejects(post({ ...report, ...change }), { name: "ZodError" });
  assert.equal(logged.mock.callCount(), 0);
});

test("a report needs a live staff session and the form token", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const ended = async () => {
    throw new Error("Session ended");
  };
  await assert.rejects(post(report, ended), /Session ended/);
  const env = {
    APP_ORIGIN: origin,
    BETTER_AUTH_SECRET: "x".repeat(48),
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    DATABASE_URL_AUTH: "postgres://auth.invalid/db",
    DATABASE_URL_ADMIN: "postgres://admin.invalid/db",
    AUTH_LIMITER: { limit: async () => ({ success: true }) },
  };
  const { makeSignature } = await import("better-auth/crypto");
  const token = "synthetictoken".repeat(3);
  const signature = await makeSignature(token, env.BETTER_AUTH_SECRET);
  const send = (cookie) =>
    handleStaffApi(
      new Request(`${origin}/api/admin/crash`, {
        method: "POST",
        headers: { "Content-Type": "application/json", origin, cookie },
        body: JSON.stringify(report),
      }),
      env,
      undefined,
      () => assert.fail("the database must not be reached"),
      crashRoutes,
    );
  assert.equal((await send("")).status, 401);
  const signedIn = `__Secure-demolay.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
  assert.equal((await send(signedIn)).status, 403);
  assert.equal(logged.mock.callCount(), 0);
});
