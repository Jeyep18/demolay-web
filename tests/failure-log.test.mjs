import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { makeSignature } from "better-auth/crypto";
import { logFailure } from "../src/server/failure-log.ts";
import { handleStaffApi } from "../src/server/staff-auth.ts";
import visitor from "../src/visitor-worker.ts";
import worker from "../src/worker.ts";

const origin = "https://chapter.example";
const token = "synthetictoken".repeat(3);
const privateText = `person@example.test ${token} PHP 12,345.67 column relation table`;
const privateValue = /person|example\.test|synthetictoken|12,345|SECRET/i;
const env = {
  APP_ORIGIN: origin,
  BETTER_AUTH_SECRET: "x".repeat(48),
  GOOGLE_CLIENT_ID: "test-client",
  GOOGLE_CLIENT_SECRET: "test-SECRET",
  DATABASE_URL_AUTH: "postgres://person:SECRET@auth.invalid/db",
  DATABASE_URL_ADMIN: "postgres://person:SECRET@admin.invalid/db",
  AUTH_LIMITER: { limit: async () => ({ success: true }) },
};

function captureConsole(t) {
  const lines = [];
  for (const method of ["log", "info", "warn", "error", "debug"])
    t.mock.method(console, method, (...args) =>
      lines.push(args.map((arg) => (arg instanceof Error ? arg.stack : String(arg))).join(" ")),
    );
  return () => {
    for (const line of lines) assert.doesNotMatch(line, privateValue);
    return lines.map((line) => JSON.parse(line));
  };
}
const failingPool = (error) => () => {
  const fail = async () => {
    throw error;
  };
  return { query: fail, connect: fail, end: async () => {} };
};
const databaseError = (code) =>
  Object.assign(new Error(privateText), { code, detail: privateText });
const signedIn = async (path) =>
  new Request(origin + path, {
    headers: {
      cookie: `__Secure-demolay.session_token=${encodeURIComponent(
        `${token}.${await makeSignature(token, env.BETTER_AUTH_SECRET)}`,
      )}`,
    },
  });

test("a database failure for signed-in staff is logged without private values", async (t) => {
  const logged = captureConsole(t);
  const response = await handleStaffApi(
    await signedIn("/api/admin/session?email=person@example.test"),
    env,
    undefined,
    failingPool(databaseError("42883")),
  );
  assert.equal(response.status, 503);
  assert.deepEqual(logged(), [
    {
      event: "staff_request_failed",
      route: "/api/admin/session",
      method: "GET",
      status: 503,
      operation: "session_status",
      type: "Error",
      code: "42883",
    },
  ]);
});

test("expected refusals are not logged as failures", async (t) => {
  const logged = captureConsole(t);
  for (const code of ["42501", "P0001", "PT409", "23505"])
    await handleStaffApi(
      await signedIn("/api/admin/session"),
      env,
      undefined,
      failingPool(databaseError(code)),
    );
  assert.deepEqual(logged(), []);
});

test("a missing database permission is logged although staff see an ordinary refusal", async (t) => {
  const logged = captureConsole(t);
  const denied = Object.assign(new Error("permission denied for function session_status"), {
    code: "42501",
  });
  const response = await handleStaffApi(
    await signedIn("/api/admin/session"),
    env,
    undefined,
    failingPool(denied),
  );
  assert.equal(response.status, 403);
  assert.deepEqual(
    logged().map(({ status, operation, code }) => [status, operation, code]),
    [[403, "session_status", "42501"]],
  );
});

test("missing production settings are logged", async (t) => {
  const logged = captureConsole(t);
  for (const missing of ["GOOGLE_CLIENT_SECRET", "AUTH_LIMITER"]) {
    const response = await handleStaffApi(await signedIn("/api/admin/session"), {
      ...env,
      [missing]: undefined,
    });
    assert.equal(response.status, 503);
  }
  assert.deepEqual(
    logged().map((r) => r.operation),
    ["staff_settings", "staff_rate_limiter"],
  );
});

test("sign-in failures are logged without the Google code, state or library messages", async (t) => {
  const logged = captureConsole(t);
  for (const path of [
    "/api/auth/google",
    "/api/auth/callback/google?code=SECRETcode&state=SECRETstate",
    "/api/auth/callback/google?error=SECRETerror",
  ])
    await handleStaffApi(
      new Request(origin + path),
      env,
      undefined,
      failingPool(databaseError("ECONNREFUSED")),
    );
  const records = logged();
  for (const route of ["/api/auth/google", "/api/auth/callback/google"])
    assert.ok(records.some((r) => r.event === "staff_request_failed" && r.route === route));
  assert.ok(records.some((r) => r.event === "auth_library_notice"));
});

test("an uncaught page failure is logged and answered safely by both sites", async (t) => {
  const logged = captureConsole(t);
  const ASSETS = {
    fetch: async () => {
      throw databaseError("SECRET");
    },
  };
  for (const [site, path] of [
    [worker, "/admin"],
    [visitor, "/events"],
  ]) {
    const response = await site.fetch(new Request(origin + path), { ...env, ASSETS });
    assert.equal(response.status, 500);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.doesNotMatch(await response.text(), privateValue);
  }
  assert.deepEqual(
    logged().map(({ event, route, code }) => [event, route, code]),
    [
      ["page_request_failed", "/admin", undefined],
      ["page_request_failed", "/events", undefined],
    ],
  );
});

test("a page error returned by the asset store is logged once and passed through", async (t) => {
  const logged = captureConsole(t);
  const ASSETS = { fetch: async () => new Response("busy", { status: 503 }) };
  for (const site of [worker, visitor]) {
    const response = await site.fetch(new Request(`${origin}/events`), { ...env, ASSETS });
    assert.equal(response.status, 503);
    assert.equal(await response.text(), "busy");
  }
  await worker.fetch(new Request(`${origin}/api/admin/session`), { ASSETS });
  assert.deepEqual(
    logged().map(({ event, route }) => [event, route]),
    [
      ["page_request_failed", "/events"],
      ["page_request_failed", "/events"],
      ["staff_request_failed", "/api/admin/session"],
    ],
  );
});

test("page names typed by a visitor are not logged", (t) => {
  const logged = captureConsole(t);
  for (const path of ["/articles/sample-member-suspended", "/sample-member"])
    logFailure({
      event: "page_request_failed",
      request: new Request(origin + path),
      status: 500,
    });
  assert.deepEqual(
    logged().map((r) => r.route),
    ["/articles/:value", "/:value"],
  );
});

test("unexpected names, codes and path values are dropped", (t) => {
  const logged = captureConsole(t);
  const error = { name: privateText, code: "123456", message: privateText };
  const request = new Request(`${origin}/api/person@example.test/12345`);
  logFailure({ event: "page_request_failed", request, status: 500, error });
  logFailure({ event: "page_request_failed", request, status: 500, error: privateText });
  for (const record of logged())
    assert.deepEqual(record, {
      event: "page_request_failed",
      route: "/api/:value/:value",
      method: "GET",
      status: 500,
    });
});

test("both sites keep logs without per-request records or query strings", async () => {
  for (const file of ["wrangler.jsonc", "wrangler.visitor.jsonc"]) {
    const { observability } = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(observability, {
      redact_query_string: true,
      logs: { enabled: true, invocation_logs: false },
    });
  }
});
