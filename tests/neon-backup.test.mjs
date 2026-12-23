// Phase 8 restore drill on real PostgreSQL: back up a seeded database as the app_backup login into
// an in-memory Drive and media store, restore into an empty database and compare. Skipped unless
// NEON_TEST_DATABASE_URL is set.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { createTestDatabase } from "../db/tests/pg-setup.mjs";
import { checkStale } from "../scripts/backup-stale.mjs";
import { drill } from "../scripts/restore-drill.mjs";
import { exportData, performNeonBackup } from "../scripts/neon-backup.mjs";
import { checkHealth } from "../scripts/neon-health.mjs";
import { recoverNeon, restoreMedia, restoreNeon } from "../scripts/neon-restore.mjs";

const serverUrl = process.env.NEON_TEST_DATABASE_URL;
const keys = generateKeyPairSync("rsa", {
  modulusLength: 3072,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const secret = randomBytes(32).toString("base64");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const objects = new Map([
  ["originals/photo.jpg", Buffer.from("synthetic original")],
  ["derivatives/photo.webp", Buffer.from("synthetic derivative")],
  ["receipts/r1.pdf", Buffer.from("%PDF-1.7 synthetic receipt")],
]);
let source;
let backup;
const targets = [];
let mediaDir;

function memoryDrive() {
  const files = new Map();
  let n = 0;
  return {
    files,
    async list() {
      return [...files.values()].map(({ body: _body, ...meta }) => meta);
    },
    async put(name, body, appProperties) {
      const id = `file_${++n}`;
      files.set(id, { id, name, createdTime: new Date().toISOString(), appProperties, body });
      return { id, name, appProperties };
    },
    async get(id) {
      if (!files.has(id)) throw new Error("Missing backup file");
      return files.get(id).body;
    },
    async remove(id) {
      files.delete(id);
    },
  };
}
const drive = memoryDrive();
const downloads = [];
const deps = (extra = {}) => ({
  client: backup,
  drive,
  readMedia: async (key) => {
    downloads.push(key);
    return objects.get(key);
  },
  fetch: async () => new Response("ok"),
  ...extra,
});
const env = {
  BACKUP_PUBLIC_KEY_PEM: keys.publicKey,
  BACKUP_INDEX_KEY: secret,
  BACKUP_HEARTBEAT_URL: "https://heartbeat.example.test/ping",
};

before(async () => {
  if (!serverUrl) return;
  source = await createTestDatabase(serverUrl);
  const sql = (text, params) => source.owner.query(text, params);
  const one = async (text, params) => (await sql(text, params)).rows[0].id;
  const owner = await one(
    "insert into app.staff(email, role, capabilities) values ('owner@example.test','owner','{}') returning id",
  );
  const treasurer = await one(
    "insert into app.staff(email, role, capabilities) values ('t@example.test','editor','{treasurer}') returning id",
  );
  await sql(
    `insert into auth."user"(id,name,email,"emailVerified","twoFactorEnabled") values ('u1','Owner','owner@example.test',true,true)`,
  );
  await sql(
    `insert into auth.account(id,"accountId","providerId","userId","accessToken","refreshToken") values ('a1','1001','google','u1','secret-access','secret-refresh')`,
  );
  await sql(
    `insert into auth."twoFactor"(id,secret,"backupCodes","userId",verified) values ('t1','totp-secret','x','u1',true)`,
  );
  await sql(
    `insert into auth.session(id,token,"userId","expiresAt") values ('s1','session-token','u1',now()+interval '1 hour')`,
  );
  const content = await one(
    `insert into app.content(kind, slug, title, payload, status, updated_by)
     values ('article','welcome','Welcome', $1, 'published', $2) returning id`,
    [{ date: "2025-08-01", kicker: "News", excerpt: "Hello.", body: ["Welcome."] }, owner],
  );
  const publication = await one(
    `insert into app.content_publication(content_id, kind, slug, title, payload, version, published_by, reason)
     select id, kind, slug, title, payload, 1, $2, 'Synthetic publication' from app.content where id = $1 returning id`,
    [content, owner],
  );
  await sql(
    "insert into app.live_content(content_id, publication_id, kind, slug) values ($1, $2, 'article', 'welcome')",
    [content, publication],
  );
  const media = randomUUID();
  await sql(
    `insert into app.media(id, uploaded_by, alt, caption, width, height, original_key, original_sha256,
       derivative_key, derivative_sha256, rights_confirmed, status, approved_by, approved_at, original_bytes, derivative_bytes)
     values ($1, $2, 'Members', '', 10, 10, 'originals/photo.jpg', $3, 'derivatives/photo.webp', $4, true, 'approved', $2, now(), 18, 20)`,
    [
      media,
      owner,
      hash(objects.get("originals/photo.jpg")),
      hash(objects.get("derivatives/photo.webp")),
    ],
  );
  await sql("insert into app.publication_media values ($1, $2, 1)", [publication, media]);
  const account = await one(
    "insert into fin.account(name, kind) values ('GCash','e_wallet') returning id",
  );
  const term = await one(
    `insert into fin.term(label, starts_on, opening_centavos, opening_basis, created_by)
     values ('2026 term', '2026-01-01', 100000, 'verified_initial', $1) returning id`,
    [owner],
  );
  const entry = await one(
    `insert into fin.entry(term_id, account_id, entry_date, direction, kind, amount_centavos, description, idempotency_key, created_by)
     values ($1, $2, '2026-02-01', 'out', 'expense', 25000, 'Hall rental', 'synthetic-key-000001', $3) returning id`,
    [term, account, treasurer],
  );
  await sql(
    "insert into fin.entry_review(entry_id, decision, reviewer_id) values ($1, 'verified', $2)",
    [entry, owner],
  );
  await sql(
    `insert into fin.receipt(entry_id, r2_key, sha256, content_type, bytes, uploaded_by)
     values ($1, 'receipts/r1.pdf', $2, 'application/pdf', 26, $3)`,
    [entry, hash(objects.get("receipts/r1.pdf")), treasurer],
  );
  await sql("insert into ops.publication_job(reason) values ('content')");
  backup = new pg.Client({ connectionString: source.backupUrl });
  await backup.connect();
  mediaDir = await mkdtemp(join(tmpdir(), "neon-restore-"));
});
after(async () => {
  await backup?.end();
  for (const target of targets) await target.drop();
  if (source) await source.drop();
  if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
});

const emptyTarget = async () => {
  const target = await createTestDatabase(serverUrl, { migrate: false });
  targets.push(target);
  return target;
};

test(
  "backup as app_backup excludes secrets and stores each file once",
  { skip: !serverUrl },
  async () => {
    const first = await performNeonBackup(env, deps());
    assert.equal(downloads.length, 3);
    const second = await performNeonBackup(env, deps());
    assert.equal(downloads.length, 3, "unchanged media is not downloaded again");
    assert.equal(second.manifest.media.length, 3);
    assert.equal(
      (await checkStale(drive, secret)).id,
      second.id,
      "the staleness check reads Neon backups",
    );
    assert.equal(first.manifest.counts['auth."user"'], 1);
    for (const name of [
      "auth.session",
      'auth."twoFactor"',
      "app.totp_step",
      "ops.schema_migration",
    ])
      assert.equal(name in second.manifest.counts, false, name);
    const runs = (await source.owner.query("select status from ops.backup_run order by created_at"))
      .rows;
    assert.deepEqual(
      runs.map((row) => row.status),
      ["success", "success"],
    );
    const stored = [...drive.files.values()].map((file) => file.body.toString()).join("\n");
    for (const value of ["secret-access", "secret-refresh", "totp-secret", "session-token"])
      assert.equal(stored.includes(value), false, value);
  },
);

test(
  "a changed stored file stops the backup and is recorded as a failure",
  { skip: !serverUrl },
  async () => {
    await source.owner.query(
      `insert into fin.receipt(entry_id, r2_key, sha256, content_type, bytes, uploaded_by)
     select entry_id, 'receipts/changed.pdf', $1, 'application/pdf', 5, uploaded_by from fin.receipt limit 1`,
      ["0".repeat(64)],
    );
    objects.set("receipts/changed.pdf", Buffer.from("other"));
    await assert.rejects(performNeonBackup(env, deps()), /does not match its recorded hash/);
    const last = (
      await source.owner.query("select status from ops.backup_run order by created_at desc limit 1")
    ).rows[0];
    assert.equal(last.status, "failure");
    await source.owner.query("alter table fin.receipt disable trigger user");
    await source.owner.query("delete from fin.receipt where r2_key = 'receipts/changed.pdf'");
    await source.owner.query("alter table fin.receipt enable trigger user");
  },
);

test(
  "automated drill cleans up failed startup and reports cleanup errors",
  { skip: !serverUrl },
  async () => {
    await performNeonBackup(env, deps());
    const inputs = { drive, privateKey: keys.privateKey, indexKey: secret };
    let removed = false;
    const broken = async () => ({
      async connect() {
        throw new Error("sensitive details");
      },
      async remove() {
        removed = true;
      },
    });
    await assert.rejects(drill(inputs, broken), {
      message: "Drill failed while starting local Docker and PostgreSQL 17.",
    });
    assert.equal(removed, true);
    await assert.rejects(
      drill(inputs, async () => ({
        ...(await broken()),
        name: "test-container",
        async remove() {
          throw new Error();
        },
      })),
      /Cleanup incomplete.*test-container/,
    );
  },
);
test(
  "automated drill restores a synthetic snapshot in a fresh Docker container",
  { skip: !serverUrl || process.env.TEST_DRILL_DOCKER !== "1" },
  async () => {
    const result = await performNeonBackup(env, deps());
    const inputs = { drive, privateKey: keys.privateKey, indexKey: secret };

    const report = await drill(inputs);
    assert.equal(report.media, 3);
    assert.equal(report.tables, Object.keys(result.manifest.counts).length);
    assert.equal(report.backup, result.manifest.createdAt);
  },
);

test(
  "restore drill: an empty database matches the source; staff enrol again",
  { skip: !serverUrl },
  async () => {
    const result = await performNeonBackup(env, deps());
    const recovery = await recoverNeon(drive, result.indexId, keys.privateKey, secret);
    const target = await emptyTarget();
    await restoreNeon(target.owner, recovery);

    const before = await exportData(source.owner);
    const after = await exportData(target.owner);
    const rows = (data, name) => data.tables.find((table) => table.name === name).rows;
    for (const table of before.tables) {
      if (table.name === 'auth."user"') continue;
      // A run records its own success after its snapshot, so that row is not in it.
      const expected =
        table.name === "ops.backup_run"
          ? table.rows.filter((row) => row.id !== result.id)
          : table.rows;
      assert.deepEqual(rows(after, table.name), expected, table.name);
    }
    assert.equal(rows(after, 'auth."user"')[0].twoFactorEnabled, false);
    for (const name of ["auth.session", 'auth."twoFactor"'])
      assert.equal(
        (await target.owner.query(`select count(*)::int as n from ${name}`)).rows[0].n,
        0,
        name,
      );
    assert.equal(
      (await target.owner.query(`select "accessToken" from auth.account`)).rows[0].accessToken,
      null,
    );
    const snapshot = async (db) => {
      await db.owner.query("begin; set local role app_publisher");
      const value = (await db.owner.query("select pub.public_snapshot() as s")).rows[0].s;
      await db.owner.query("rollback");
      return value;
    };
    assert.deepEqual(await snapshot(target), await snapshot(source));
    const totals = "select fin.term_totals(id) as t from fin.term";
    assert.deepEqual(
      (await target.owner.query(totals)).rows,
      (await source.owner.query(totals)).rows,
    );
    // Identity counters continue after the restored rows.
    await target.owner.query("insert into ops.publication_job(reason) values ('manual')");

    assert.equal(await restoreMedia(recovery, mediaDir), 3);
    assert.deepEqual(
      await readFile(join(mediaDir, "receipts", "r1.pdf")),
      objects.get("receipts/r1.pdf"),
    );
    await assert.rejects(restoreNeon(target.owner, recovery), /must be an empty database/);
  },
);

test(
  "restore refuses a wrong key, a tampered file and different migrations",
  { skip: !serverUrl },
  async () => {
    const result = await performNeonBackup(env, deps());
    const other = generateKeyPairSync("rsa", {
      modulusLength: 3072,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    await assert.rejects(
      recoverNeon(drive, result.indexId, other.privateKey, secret),
      /Wrong backup key/,
    );
    await assert.rejects(
      recoverNeon(drive, result.indexId, keys.privateKey, randomBytes(32).toString("base64")),
      /authentication failed/,
    );
    const database = drive.files.get(result.manifest.database.fileId);
    const original = database.body;
    // Always a different character: the random ciphertext may already start with A.
    database.body = Buffer.from(
      original
        .toString()
        .replace(/("ciphertext":")(.)/, (_, key, first) => key + (first === "A" ? "B" : "A")),
    );
    await assert.rejects(
      recoverNeon(drive, result.indexId, keys.privateKey, secret),
      /hash mismatch/,
    );
    database.body = original;

    const recovery = await recoverNeon(drive, result.indexId, keys.privateKey, secret);
    recovery.manifest.migrations = recovery.manifest.migrations.slice(0, -1);
    await assert.rejects(restoreNeon((await emptyTarget()).owner, recovery), /migrations differ/);
  },
);

test(
  "health check flags missing backups and stalled publication",
  { skip: !serverUrl },
  async () => {
    assert.deepEqual(await checkHealth(backup), []);
    await source.owner.query(
      "insert into ops.publication_job(reason, created_at) values ('manual', now() - interval '31 hours')",
    );
    assert.match((await checkHealth(backup)).join(" "), /1 website update/);
    const empty = await createTestDatabase(serverUrl);
    targets.push(empty);
    const client = new pg.Client({ connectionString: empty.backupUrl });
    await client.connect();
    try {
      assert.match((await checkHealth(client)).join(" "), /No successful backup/);
    } finally {
      await client.end();
    }
  },
);
