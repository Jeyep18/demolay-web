// End-to-end staff authentication: the real Better Auth handler and SQL gate on real PostgreSQL.
// Only Google's token endpoint is stubbed. Skipped unless NEON_TEST_DATABASE_URL points at a local server.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { inspect } from "node:util";
import pg from "pg";
import { createTestDatabase } from "../db/tests/pg-setup.mjs";
import { handleStaffApi } from "../src/server/staff-auth.ts";
import { totpSecret } from "../src/components/admin/qr.ts";
import { matchTotpStep, totpCode } from "../src/server/totp.ts";

const serverUrl = process.env.NEON_TEST_DATABASE_URL;
const origin = "http://localhost:8787";
let setup;
let env;
const cpu = new Map();
const realFetch = globalThis.fetch;
let identity;
// A route registered the way later phases add theirs; it records the requests that reach it.
const reached = [];
const probeRoutes = [
  async ({ path, method, token, call }) => {
    if (path !== "/api/admin/probe") return undefined;
    reached.push(method);
    return Response.json({
      method,
      token: typeof token,
      status: await call("session_status", token),
    });
  },
];

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const makePool = (connectionString) => new pg.Pool({ connectionString });

before(async () => {
  if (!serverUrl) return;
  setup = await createTestDatabase(serverUrl);
  await setup.owner.query(
    "insert into app.staff(email, role) values ('owner@example.test', 'owner')",
  );
  env = {
    APP_ORIGIN: origin,
    BETTER_AUTH_SECRET: "synthetic-test-secret-that-is-long-enough-000000",
    GOOGLE_CLIENT_ID: "synthetic-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "synthetic-client-secret",
    DATABASE_URL_AUTH: setup.authUrl,
    DATABASE_URL_ADMIN: setup.adminUrl,
  };
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const idToken = `${base64url({ alg: "none" })}.${base64url({
        iss: "https://accounts.google.com",
        aud: env.GOOGLE_CLIENT_ID,
        sub: identity.sub,
        email: identity.email,
        email_verified: true,
        name: "Synthetic Staff",
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}.`;
      return Response.json({
        access_token: "synthetic-access",
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 3600,
      });
    }
    return realFetch(input, init);
  };
});
after(async () => {
  globalThis.fetch = realFetch;
  if (setup) await setup.drop();
  if (cpu.size)
    console.log(
      "Staff auth CPU per request (Node, ms):",
      Object.fromEntries([...cpu].map(([k, v]) => [k, Math.max(...v).toFixed(1)])),
    );
});

function browser() {
  const jar = new Map();
  const send = async (
    path,
    { method = "GET", body, csrf, origin: from = origin, pool = makePool } = {},
  ) => {
    const headers = new Headers();
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    if (body !== undefined) headers.set("content-type", "application/json");
    if (method !== "GET") headers.set("origin", from);
    if (csrf) headers.set("x-csrf-token", csrf);
    const start = process.cpuUsage();
    const response = await handleStaffApi(
      new Request(origin + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      undefined,
      pool,
      probeRoutes,
    );
    const used = process.cpuUsage(start);
    const route = `${method} ${path.split("?")[0]}`;
    cpu.set(route, [...(cpu.get(route) ?? []), (used.user + used.system) / 1000]);
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim();
      if (attributes.some((a) => /max-age=0\b/i.test(a.trim()))) jar.delete(name);
      else jar.set(name, pair.slice(at + 1));
    }
    return response;
  };
  return { jar, send };
}
async function signIn(user, who, callbackPool) {
  identity = who;
  const start = await user.send("/api/auth/google");
  assert.equal(start.status, 302);
  const google = new URL(start.headers.get("location"));
  assert.equal(google.hostname, "accounts.google.com");
  return user.send(
    `/api/auth/callback/google?code=synthetic-code&state=${encodeURIComponent(google.searchParams.get("state"))}`,
    { pool: callbackPool },
  );
}
const base32 = (text) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of text.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (b) => parseInt(b, 2));
};
const code = (secret, offset = 0) => totpCode(secret, Math.floor(Date.now() / 30000) + offset);
const sql = (text, params) => setup.owner.query(text, params);

test("TOTP matches RFC 6238 SHA-1 vectors and returns the step", async () => {
  const key = new TextEncoder().encode("12345678901234567890");
  for (const [time, expected] of [
    [59, "94287082"],
    [1111111109, "07081804"],
    [2000000000, "69279037"],
  ])
    assert.equal(await totpCode(key, Math.floor(time / 30), 8), expected);
  const secret = "synthetic-secret-0123456789abcdef";
  const now = 1_800_000_000_000;
  const current = await totpCode(new TextEncoder().encode(secret), now / 30000);
  assert.equal(await matchTotpStep(secret, current, now), now / 30000);
  assert.equal(await matchTotpStep(secret, current, now + 90_000), null, "outside the ±1 window");
  assert.equal(await matchTotpStep(secret, "12345"), null, "malformed code");
  assert.equal(
    await matchTotpStep(`base32:${secret}`, current, now),
    null,
    "imported secrets refused",
  );
});

test("staff sign-in, MFA and the SQL gate on real PostgreSQL", { skip: !serverUrl }, async () => {
  const owner = browser();
  const callback = await signIn(owner, {
    sub: "100000000000000000001",
    email: "owner@example.test",
  });
  assert.equal(callback.status, 302, "invited owner returns to the admin page");
  assert.equal(new URL(callback.headers.get("location"), origin).pathname, "/admin");
  assert.ok(owner.jar.has("demolay.session_token") && owner.jar.has("demolay-csrf"));

  let session = await (await owner.send("/api/admin/session")).json();
  assert.equal(session.aal, "aal1", "Google alone reaches aal 1 only");
  assert.equal(session.mfa_enrolled, false);
  const csrf = session.csrfToken;
  assert.equal((await owner.send("/api/admin/staff")).status, 403, "aal 1 cannot reach the gate");

  // CSRF: missing token and foreign origin are both refused.
  assert.equal(
    (await owner.send("/api/auth/mfa/enroll", { method: "POST", body: {} })).status,
    403,
  );
  assert.equal(
    (
      await owner.send("/api/auth/mfa/enroll", {
        method: "POST",
        body: {},
        csrf,
        origin: "https://evil.example",
      })
    ).status,
    403,
  );

  const enrolled = await owner.send("/api/auth/mfa/enroll", { method: "POST", body: {}, csrf });
  assert.equal(enrolled.status, 200);
  const { totpURI, backupCodes } = await enrolled.json();
  assert.equal(backupCodes, undefined, "backup codes are never returned");
  assert.ok(totpSecret(totpURI), "the admin screen can read Better Auth's setup key");
  const secret = base32(new URL(totpURI).searchParams.get("secret"));

  const verify = (value) =>
    owner.send("/api/auth/mfa/verify", { method: "POST", body: { code: value }, csrf });
  const wrong = (await code(secret)) === "000000" ? "111111" : "000000";
  assert.equal((await verify(wrong)).status, 400, "wrong code");
  const good = await code(secret);
  const verified = await verify(good);
  assert.equal(verified.status, 200);
  assert.equal((await verified.json()).aal, 2);
  assert.equal((await verify(good)).status, 403, "a used code cannot be replayed");

  session = await (await owner.send("/api/admin/session")).json();
  assert.equal(session.aal, "aal2");
  assert.equal(session.backend, "neon");

  // Registered routes get the same session and CSRF checks before they run.
  assert.equal((await browser().send("/api/admin/probe")).status, 401, "no session");
  assert.equal(
    (await owner.send("/api/admin/probe", { method: "POST", body: {} })).status,
    403,
    "no CSRF token",
  );
  assert.equal(
    (
      await owner.send("/api/admin/probe", {
        method: "POST",
        body: {},
        csrf,
        origin: "https://evil.test",
      })
    ).status,
    403,
    "foreign origin",
  );
  assert.deepEqual(reached, [], "rejected requests never reach the route");
  const probe = await owner.send("/api/admin/probe", { method: "POST", body: {}, csrf });
  assert.equal(probe.status, 200);
  assert.equal(probe.headers.get("cache-control"), "no-store, private");
  assert.equal((await probe.json()).status.aal, "aal2");
  assert.deepEqual(reached, ["POST"]);
  assert.equal((await owner.send("/api/admin/unknown")).status, 404);
  const staff = await owner.send("/api/admin/staff");
  assert.equal(staff.status, 200);
  assert.equal((await staff.json()).items[0].email, "owner@example.test");
  assert.equal(
    (await owner.send("/api/auth/mfa/enroll", { method: "POST", body: {}, csrf })).status,
    409,
    "an enrolled authenticator cannot be replaced",
  );

  // Every Better Auth route outside the allowlist is unreachable.
  for (const path of [
    "/api/auth/two-factor/generate-backup-codes",
    "/api/auth/two-factor/verify-backup-code",
    "/api/auth/two-factor/enable",
    "/api/auth/two-factor/disable",
    "/api/auth/sign-up/email",
    "/api/auth/link-social",
    "/api/auth/sign-in/social",
  ])
    assert.equal((await owner.send(path, { method: "POST", body: {}, csrf })).status, 404, path);
  assert.equal((await owner.send("/api/auth/get-session")).status, 404);

  // Invite an editor through the gate, then reject an uninvited Google account.
  const invite = await owner.send("/api/admin/staff", {
    method: "POST",
    body: {
      email: "editor@example.test",
      role: "editor",
      active: true,
      capabilities: ["treasurer"],
    },
    csrf,
  });
  assert.equal(invite.status, 200);
  const stranger = browser();
  const refused = await signIn(stranger, {
    sub: "100000000000000000009",
    email: "stranger@example.test",
  });
  assert.equal(refused.status, 302);
  assert.match(refused.headers.get("location"), /signin=failed/);
  assert.ok(!stranger.jar.has("demolay.session_token"), "no session for an uninvited account");
  assert.equal(
    (await sql(`select count(*)::int n from auth."user" where email = 'stranger@example.test'`))
      .rows[0].n,
    0,
  );

  // A suspended staff member's existing Google user cannot start a session.
  const editor = browser();
  assert.equal(
    (await signIn(editor, { sub: "100000000000000000002", email: "editor@example.test" })).status,
    302,
  );
  await sql("update app.staff set active = false where email = 'editor@example.test'");
  const again = browser();
  const denied = await signIn(again, {
    sub: "100000000000000000002",
    email: "editor@example.test",
  });
  assert.match(denied.headers.get("location"), /signin=denied/);
  assert.ok(!again.jar.has("demolay.session_token"), "session cookie cleared");
  assert.equal(
    (
      await sql(
        `select count(*)::int n from auth.session s join auth."user" u on u.id = s."userId" where u.email = 'editor@example.test'`,
      )
    ).rows[0].n,
    0,
    "suspension and the refused sign-in leave no sessions",
  );

  // Limits enforced by the database: fresh MFA for sensitive actions, then idle timeout.
  const sid = `(select id from auth.session where token = split_part($1, '.', 1))`;
  const raw = decodeURIComponent(owner.jar.get("demolay.session_token"));
  await sql(
    `update app.session_assurance set mfa_verified_at = now() - interval '6 minutes' where session_id = ${sid}`,
    [raw],
  );
  assert.equal((await owner.send("/api/admin/staff")).status, 403, "stale MFA cannot manage staff");
  assert.equal(
    (await owner.send("/api/admin/session")).status,
    200,
    "but the session is still valid",
  );
  await sql(
    `update app.session_assurance set last_seen_at = now() - interval '31 minutes' where session_id = ${sid}`,
    [raw],
  );
  assert.equal((await owner.send("/api/admin/session")).status, 401, "idle timeout");
  assert.equal((await owner.send("/api/admin/staff")).status, 401, "on every route");
  await sql(`update app.session_assurance set last_seen_at = now() where session_id = ${sid}`, [
    raw,
  ]);
  const age = (change) =>
    sql(
      `update auth.session set "createdAt" = "createdAt" ${change} interval '9 hours' where token = split_part($1, '.', 1)`,
      [raw],
    );
  await age("-");
  assert.equal((await owner.send("/api/admin/session")).status, 401, "eight-hour limit");
  await age("+");

  // A tampered cookie is rejected before the database is asked.
  const tampered = browser();
  tampered.jar.set("demolay.session_token", encodeURIComponent(`${raw.split(".")[0]}.AAAA`));
  assert.equal((await tampered.send("/api/admin/session")).status, 401);

  // Five authenticator attempts per minute (three used above).
  await verify(wrong);
  await verify(wrong);
  assert.equal((await verify(wrong)).status, 429, "sixth attempt is rate-limited");

  assert.equal(
    (await owner.send("/api/auth/logout", { method: "POST", body: {}, csrf })).status,
    200,
  );
  assert.ok(!owner.jar.has("demolay.session_token"));
  assert.equal(
    (
      await sql("select count(*)::int n from auth.session where token = split_part($1, '.', 1)", [
        raw,
      ])
    ).rows[0].n,
    0,
  );
});

test("the admin Worker routes its API to staff authentication", async () => {
  const { default: worker } = await import("../src/worker.ts");
  const response = await worker.fetch(new Request(`${origin}/api/admin/session`), {
    ASSETS: { fetch: async () => new Response("unused") },
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).configured, false, "missing Neon settings fail closed");
  assert.equal(response.headers.get("cache-control"), "no-store, private");
});

test(
  "a database lost at any point during sign-in is logged without private values",
  { skip: !serverUrl },
  async (t) => {
    const lines = [];
    for (const method of ["log", "info", "warn", "error"])
      t.mock.method(console, method, (...args) => lines.push(inspect(args)));
    const who = { sub: "100000000000000000001", email: "owner@example.test" };
    let failedQueries = 0;
    for (let healthyQueries = 0; healthyQueries < 60; healthyQueries += 1) {
      let queries = 0;
      const pool = (connectionString) =>
        makePool(connectionString).on("connect", (client) => {
          const send = client.query.bind(client);
          client.query = (...args) => {
            queries += 1;
            if (queries <= healthyQueries) return send(...args);
            const lost = Object.assign(new Error("owner@example.test synthetic-access column"), {
              code: "08006",
            });
            const callback = args.findLast((arg) => typeof arg === "function");
            return callback ? callback(lost) : Promise.reject(lost);
          };
        });
      const before = lines.length;
      await signIn(browser(), who, pool);
      if (queries <= healthyQueries) break;
      failedQueries += 1;
      const logged = lines.slice(before);
      assert.ok(
        logged.some((line) => line.includes("08006")),
        `failure after ${healthyQueries} queries shows the database was lost: ${logged}`,
      );
    }
    assert.ok(failedQueries > 3 && failedQueries < 60, `${failedQueries} failure points covered`);
    for (const line of lines) {
      assert.doesNotMatch(line, /owner@example|synthetic-(access|code|client)/);
      assert.match(line, /"event":"(staff_request_failed|auth_library_notice)"/);
    }
  },
);
