// Content and media routes end to end on real PostgreSQL: the admin Worker handler, the SQL gate,
// an in-memory KV namespace and a stub Images binding. Skipped unless NEON_TEST_DATABASE_URL is set.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import pg from "pg";
import { makeSignature } from "better-auth/crypto";
import { createTestDatabase } from "../db/tests/pg-setup.mjs";
import { contentRoutes, stripWebpMetadata } from "../src/server/content-api.ts";
import { handleStaffApi } from "../src/server/staff-auth.ts";

const serverUrl = process.env.NEON_TEST_DATABASE_URL;
const origin = "http://localhost:8787";
const secret = "synthetic-test-secret-that-is-long-enough-000000";
const token = "content-owner-session-token-0001";
const csrf = "c".repeat(64);
let setup;
let env;

// Minimal still images that pass the shared header checks. Pixel data is not decoded.
const jpeg = (width, height) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0,
    8,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    1,
    0xff,
    0xda,
    0,
    0,
  ]);
const webp = (width, height, exif = false) => {
  const bits = (width - 1) | ((height - 1) << 14);
  const vp8l = [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 0x1f, 0];
  const le = (n, bytes) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 255);
  const chunk = (tag, data) => [
    ...Buffer.from(tag),
    ...le(data.length, 4),
    ...data,
    ...(data.length % 2 ? [0] : []),
  ];
  const vp8x = [exif ? 0x08 : 0, 0, 0, 0, ...le(width - 1, 3), ...le(height - 1, 3)];
  const body = [
    ...Buffer.from("WEBP"),
    ...chunk("VP8X", vp8x),
    ...chunk("VP8L", vp8l),
    ...(exif ? chunk("EXIF", [...Buffer.from("GPS 13.62N 123.19E")]) : []),
  ];
  return new Uint8Array([...Buffer.from("RIFF"), ...le(body.length, 4), ...body]);
};

const bucket = new Map();
const MEDIA = {
  async put(key, value) {
    bucket.set(key, new Uint8Array(value));
  },
  async get(key, type) {
    assert.equal(type, "stream");
    const value = bucket.get(key);
    return value ? new Blob([value]).stream() : null;
  },
  async delete(key) {
    assert.equal(typeof key, "string", "KV deletes one key at a time");
    bucket.delete(key);
  },
};
let nextDerivative = () => webp(800, 600, true);
const transforms = [];
const IMAGES = {
  input() {
    const chain = {
      transform(options) {
        transforms.push(options);
        return chain;
      },
      async output() {
        return { response: () => new Response(nextDerivative()) };
      },
    };
    return chain;
  },
};

before(async () => {
  if (!serverUrl) return;
  setup = await createTestDatabase(serverUrl);
  const sql = (text, params) => setup.owner.query(text, params);
  await sql("insert into app.staff(email, role) values ('owner@example.test', 'owner')");
  await sql(
    `insert into auth."user"(id,name,email,"emailVerified","twoFactorEnabled") values ('u1','Owner','owner@example.test',true,true)`,
  );
  await sql(
    `insert into auth.account(id,"accountId","providerId","userId") values ('a1','1001','google','u1')`,
  );
  await sql(
    `insert into auth."twoFactor"(id,secret,"backupCodes","userId",verified) values ('t1','x','x','u1',true)`,
  );
  await sql(
    `insert into auth.session(id,token,"userId","expiresAt") values ('s1',$1,'u1',now()+interval '8 hours')`,
    [token],
  );
  const admin = new pg.Client({ connectionString: setup.adminUrl });
  await admin.connect();
  await admin.query("select app.begin_session($1)", [token]);
  await admin.query("select app.record_mfa($1, $2)", [token, Math.floor(Date.now() / 30000)]);
  await admin.end();
  env = {
    APP_ORIGIN: origin,
    BETTER_AUTH_SECRET: secret,
    GOOGLE_CLIENT_ID: "synthetic-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "synthetic-client-secret",
    DATABASE_URL_AUTH: setup.authUrl,
    DATABASE_URL_ADMIN: setup.adminUrl,
  };
});
after(async () => {
  if (setup) await setup.drop();
});

async function send(path, body) {
  const cookie = `demolay.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}; demolay-csrf=${csrf}`;
  const headers = new Headers({ cookie });
  if (body !== undefined) {
    headers.set("origin", origin);
    headers.set("x-csrf-token", csrf);
    if (!(body instanceof FormData)) headers.set("content-type", "application/json");
  }
  return handleStaffApi(
    new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    }),
    env,
    undefined,
    (connectionString) => new pg.Pool({ connectionString }),
    contentRoutes({ MEDIA, IMAGES }),
  );
}
const form = (file, alt = "Officers at the altar") => {
  const data = new FormData();
  data.set("file", new File([file], "photo.jpg", { type: "image/jpeg" }));
  data.set("alt", alt);
  data.set("caption", "");
  data.set("rightsConfirmed", "true");
  return data;
};

test("WebP metadata stripping removes EXIF and keeps the image", () => {
  const stripped = stripWebpMetadata(webp(10, 10, true));
  assert.ok(!Buffer.from(stripped).includes("GPS"), "EXIF removed");
  assert.equal(stripped[20] & 0x08, 0, "EXIF flag cleared");
  assert.equal(
    new DataView(stripped.buffer).getUint32(4, true) + 8,
    stripped.length,
    "RIFF size updated",
  );
  assert.throws(() => stripWebpMetadata(new Uint8Array(20)));
});

test("content and media on real PostgreSQL", { skip: !serverUrl }, async () => {
  // Upload: header check, conversion box, metadata stripped, both objects stored, registered pending.
  const uploaded = await send("/api/admin/media/upload", form(jpeg(5000, 3200)));
  assert.equal(uploaded.status, 200);
  const media = await uploaded.json();
  assert.deepEqual([media.status, media.width, media.height], ["pending", 800, 600]);
  assert.deepEqual(
    transforms.at(-1),
    { width: 4096, height: 2621, fit: "scale-down" },
    "bounded to 4096 px and 16 MP",
  );
  assert.ok(bucket.has(`originals/${media.id}`) && bucket.has(`derivatives/${media.id}.webp`));
  assert.ok(
    !Buffer.from(bucket.get(`derivatives/${media.id}.webp`)).includes("GPS"),
    "stored derivative has no EXIF",
  );

  const preview = await send(`/api/admin/media/preview?id=${media.id}`);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("content-type"), "image/webp");
  assert.equal(preview.headers.get("cache-control"), "no-store, private");
  assert.equal((await send("/api/admin/media/preview?id=not-a-uuid")).status, 400);

  // A file that is not a still image is refused before any storage or conversion work.
  const before = transforms.length;
  assert.equal(
    (await send("/api/admin/media/upload", form(new Uint8Array([1, 2, 3, 4])))).status,
    400,
  );
  assert.equal(transforms.length, before);

  // A registration the database refuses leaves nothing in storage.
  nextDerivative = () => webp(4096, 4096);
  const objects = bucket.size;
  assert.equal((await send("/api/admin/media/upload", form(jpeg(4000, 4000)))).status, 400);
  assert.equal(bucket.size, objects, "both objects removed");
  nextDerivative = () => webp(800, 600, true);

  // Save, submit and two simultaneous publishes of the same version: exactly one wins.
  const payload = {
    iso: "2026-03-14",
    time: "6:00 PM",
    place: "Naga City",
    state: "planned",
    host: "Chapter",
    lead: "Master Councilor",
    summary: "Public installation.",
    sections: [{ id: "programme", title: "Programme", paragraphs: ["Opening."] }],
  };
  const saved = await send("/api/admin/content", {
    kind: "event",
    slug: "spring-gathering",
    title: "Spring gathering",
    payload,
    mediaIds: [media.id],
  });
  assert.equal(saved.status, 200);
  const draft = await saved.json();
  assert.deepEqual(draft.media_ids, [media.id]);
  const stale = await send("/api/admin/content", {
    id: draft.id,
    kind: "event",
    slug: "spring-gathering",
    title: "Spring",
    payload,
    mediaIds: [],
    expectedVersion: 9,
  });
  assert.equal(stale.status, 409, "version conflict maps to 409");
  const action = (name, version, reason = "Approved for release") =>
    send("/api/admin/content/action", {
      id: draft.id,
      expectedVersion: version,
      action: name,
      reason,
    });
  assert.equal((await action("submit", 1, "")).status, 200);
  const results = await Promise.all([action("publish", 2), action("publish", 2)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], "one publish succeeds");

  const list = await (await send("/api/admin/content?kind=event&q=spring&page=1")).json();
  assert.deepEqual([list.total, list.items[0].status], [1, "published"]);
  const listed = await (await send("/api/admin/media")).json();
  assert.equal(listed.items.find((m) => m.id === media.id).status, "approved");
  assert.equal((await action("archive", 3, "Event cancelled")).status, 200);

  // Registered routes keep the CSRF check.
  const forged = await handleStaffApi(
    new Request(origin + "/api/admin/content", {
      method: "POST",
      headers: {
        origin: "https://evil.test",
        "content-type": "application/json",
        cookie: `demolay-csrf=${csrf}`,
      },
      body: "{}",
    }),
    env,
    undefined,
    (connectionString) => new pg.Pool({ connectionString }),
    contentRoutes({ MEDIA, IMAGES }),
  );
  assert.equal(forged.status, 401);
});

test("media uploads fail closed without storage bindings", { skip: !serverUrl }, async () => {
  const cookie = `demolay.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}; demolay-csrf=${csrf}`;
  const response = await handleStaffApi(
    new Request(origin + "/api/admin/media/upload", {
      method: "POST",
      headers: { cookie, origin, "x-csrf-token": csrf },
      body: form(jpeg(10, 10)),
    }),
    env,
    undefined,
    (connectionString) => new pg.Pool({ connectionString }),
    contentRoutes({}),
  );
  assert.equal(response.status, 503);
});
