import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import {
  backupCodeRevision,
  driveClient,
  mac,
  main,
  open,
  retain,
  safePath,
  seal,
  sha,
  verifyIndex,
} from "../scripts/backup-lib.mjs";
import { generateBackupKeys } from "../scripts/backup-keygen.mjs";
import { checkStale } from "../scripts/backup-stale.mjs";
import { performNeonBackup } from "../scripts/neon-backup.mjs";

test("manual snapshot opt-in does not enable disabled backup schedules or default dispatches", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/backup.yml", import.meta.url),
    "utf8",
  );
  const expression = workflow.match(/SNAPSHOT_REQUESTED: \$\{\{ (.+) \}\}/)?.[1];
  assert.ok(expression);
  assert.match(workflow, /create_snapshot:[\s\S]*?type: boolean\s+default: false/);
  assert.match(
    workflow,
    /name: Create encrypted Neon backup\s+if: env.SNAPSHOT_REQUESTED == 'true'/,
  );
  for (const [enabled, event, requested, expected] of [
    ["false", "schedule", false, false],
    ["false", "schedule", true, false],
    ["false", "workflow_dispatch", undefined, false],
    ["false", "workflow_dispatch", false, false],
    ["false", "workflow_dispatch", true, true],
    ["false", "push", true, false],
    ["true", "schedule", undefined, true],
    ["true", "workflow_dispatch", false, true],
  ]) {
    assert.equal(
      Boolean(
        runInNewContext(
          expression,
          {
            vars: { BACKUPS_ENABLED: enabled },
            github: { event_name: event },
            inputs: { create_snapshot: requested },
          },
          // Bound runaway expressions while allowing for parallel test workers on Windows.
          { timeout: 1000 },
        ),
      ),
      expected,
      `${enabled}/${event}/${requested}`,
    );
  }
});

const keys = generateKeyPairSync("rsa", {
  modulusLength: 3072,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const now = Date.now(),
  secret = "fixture-only-test-index-key";
function fixture() {
  const files = new Map(),
    records = [];
  let n = 0;
  const drive = {
    async get(id) {
      if (!files.has(id)) throw new Error("Missing backup file");
      return files.get(id);
    },
    async list() {
      return records.filter((r) => files.has(r.id));
    },
    async remove(id) {
      files.delete(id);
    },
  };
  function put(body, kind, createdAt = new Date(now).toISOString()) {
    const id = `fixture_${++n}`;
    files.set(id, body);
    records.push({ id, createdTime: createdAt, appProperties: { kind } });
    return id;
  }
  const db = Buffer.from("fixture database"),
    media = Buffer.from("fixture media bytes");
  const dbId = put(seal(db, keys.publicKey, { kind: "database" }), "database");
  const mediaId = put(seal(media, keys.publicKey, { kind: "media" }), "media");
  const manifest = { version: 1, id: "fixture-run", createdAt: new Date(now).toISOString() };
  const manifestId = put(
    seal(Buffer.from(JSON.stringify(manifest)), keys.publicKey, {
      runId: manifest.id,
      kind: "manifest",
      refs: [dbId, mediaId],
    }),
    "manifest",
  );
  const index = {
    version: 2,
    id: manifest.id,
    createdAt: manifest.createdAt,
    manifestId,
    manifestSha256: sha(files.get(manifestId)),
    refs: [dbId, mediaId],
    files: [dbId, mediaId].map((id) => ({ id, sha256: sha(files.get(id)) })),
  };
  put(
    Buffer.from(JSON.stringify({ data: index, mac: mac(secret, JSON.stringify(index)) })),
    "index",
  );
  return { files, drive, manifestId, dbId, mediaId, put, index };
}

test("completion index must be signed by the trusted key and bind exact distinct file hashes", () => {
  const { index } = fixture();
  const signed = (data, key = secret) =>
    Buffer.from(JSON.stringify({ data, mac: mac(key, JSON.stringify(data)) }));
  assert.equal(verifyIndex(signed(index), secret).id, "fixture-run");
  assert.throws(() => verifyIndex(signed(index)), /Missing trusted backup index key/);
  assert.throws(() => verifyIndex(signed(index, "wrong"), secret), /index authentication failed/);
  const altered = JSON.parse(signed(index));
  altered.data.manifestId = "attacker_manifest";
  assert.throws(
    () => verifyIndex(Buffer.from(JSON.stringify(altered)), secret),
    /index authentication failed/,
  );
  assert.throws(
    () => verifyIndex(signed({ ...index, refs: index.refs.slice(1) }), secret),
    /Invalid backup index/,
  );
});
test("corrupted ciphertext and a wrong offline key are rejected", () => {
  const sealed = seal(Buffer.from("test"), keys.publicKey, { kind: "media" });
  const envelope = JSON.parse(sealed);
  const content = Buffer.from(envelope.ciphertext, "base64");
  content[0] ^= 1;
  envelope.ciphertext = content.toString("base64");
  assert.throws(() => open(Buffer.from(JSON.stringify(envelope)), keys.privateKey));
  const wrong = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  assert.throws(() => open(sealed, wrong.privateKey), /Wrong backup key/);
});
test("changing authenticated header is rejected", () => {
  const body = JSON.parse(seal(Buffer.from("test"), keys.publicKey, { kind: "media" }));
  body.metadata.kind = "database";
  assert.throws(() => open(Buffer.from(JSON.stringify(body)), keys.privateKey));
});
test("expired/revoked OAuth returns safe failure without echoing provider response or credentials", async () => {
  const env = {
    BACKUP_GOOGLE_CLIENT_ID: "private-client",
    BACKUP_GOOGLE_CLIENT_SECRET: "private-secret",
    BACKUP_GOOGLE_REFRESH_TOKEN: "private-refresh",
  };
  await assert.rejects(
    driveClient(env, async () => new Response("private-secret: invalid_grant", { status: 400 })),
    { message: "Backup remote request failed (400)" },
  );
});
test("missing OAuth authentication fails before a request", async () => {
  let called = false;
  await assert.rejects(
    driveClient({}, async () => {
      called = true;
    }),
    /Missing BACKUP_GOOGLE_CLIENT_ID/,
  );
  assert.equal(called, false);
});
test("media path traversal is rejected", () => {
  assert.equal(safePath("originals/photo"), "originals/photo");
  for (const path of ["", "../x", "a//b", "a/./b", "C:/x", "a\\b", "a\0b"])
    assert.throws(() => safePath(path), /Unsafe media path/, path);
});
test("retention keeps shared immutable media and removes only expired recovery points/unreferenced old blobs", async () => {
  const f = fixture(),
    old = new Date(now - 31 * 86400_000).toISOString();
  const oldManifest = f.put(Buffer.from("old ciphertext"), "manifest", old);
  const orphan = f.put(Buffer.from("orphan ciphertext"), "media", old);
  const data = { ...f.index, id: "old", createdAt: old, manifestId: oldManifest };
  const oldIndex = f.put(
    Buffer.from(JSON.stringify({ data, mac: mac(secret, JSON.stringify(data)) })),
    "index",
    old,
  );
  await retain(f.drive, await f.drive.list(), secret, now);
  assert.equal(f.files.has(f.mediaId), true);
  assert.equal(f.files.has(f.dbId), true);
  for (const id of [oldManifest, oldIndex, orphan]) assert.equal(f.files.has(id), false);
});
test("tampered retention index prevents all deletion", async () => {
  const f = fixture(),
    data = { ...f.index, refs: [] };
  f.put(Buffer.from(JSON.stringify({ data, mac: "00" })), "index");
  const count = f.files.size;
  await assert.rejects(retain(f.drive, await f.drive.list(), secret, now), /authentication failed/);
  assert.equal(f.files.size, count);
  assert.throws(() => verifyIndex(Buffer.from(JSON.stringify({ data, mac: "00" })), secret));
});
test("independent stale check rejects old or incomplete recovery points", async () => {
  const f = fixture();
  assert.equal((await checkStale(f.drive, secret, now)).manifestId, f.manifestId);
  await assert.rejects(checkStale(f.drive, secret, now + 37 * 3600_000), /30 hours/);
  f.files.delete(f.mediaId);
  await assert.rejects(checkStale(f.drive, secret, now), /missing files/);
});
test("backup refuses private keys in CI before requesting credentials", async () => {
  await assert.rejects(
    performNeonBackup(
      { BACKUP_PUBLIC_KEY_PEM: keys.privateKey },
      { client: { query: async () => ({ rows: [] }) } },
    ),
    /only an offline owner's public key/,
  );
});
test("offline key generation creates usable keys and refuses replacement", async () => {
  const parent = await mkdtemp(join(tmpdir(), "demolay-keygen-test-")),
    destination = join(parent, "offline");
  try {
    await generateBackupKeys(destination);
    const publicKey = await readFile(join(destination, "backup-public.pem"), "utf8");
    const privateKey = await readFile(join(destination, "backup-private.pem"), "utf8");
    assert.equal(
      open(seal(Buffer.from("key self check"), publicKey), privateKey).plaintext.toString(),
      "key self check",
    );
    assert.equal(
      Buffer.from(await readFile(join(destination, "backup-index.key"), "utf8"), "base64").length,
      32,
    );
    await assert.rejects(generateBackupKeys(destination));
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("backup records validated workflow code provenance without guessing a local revision", () => {
  assert.equal(backupCodeRevision({}), null);
  const env = { GITHUB_REPOSITORY: "chapter/site", GITHUB_SHA: "a".repeat(40) };
  assert.deepEqual(backupCodeRevision(env), {
    repository: "chapter/site",
    revision: "a".repeat(40),
  });
  for (const bad of [
    { GITHUB_SHA: "a".repeat(40) },
    { ...env, GITHUB_REPOSITORY: "https://untrusted.invalid/site" },
    { ...env, GITHUB_SHA: "main" },
  ])
    assert.throws(() => backupCodeRevision(bad), /Invalid backup application revision/);
});

test("backup CLI names a missing setting and masks provider details", async () => {
  const originalError = console.error,
    originalExit = process.exitCode,
    messages = [];
  console.error = (message) => messages.push(message);
  try {
    for (const message of ["Missing BACKUP_NEON_URL", "provider-secret-token"])
      await main(async () => {
        throw new Error(message);
      });
    assert.equal(messages[0], "Missing BACKUP_NEON_URL");
    assert.equal(messages[1].includes("provider-secret-token"), false);
    assert.equal(process.exitCode, 1);
  } finally {
    console.error = originalError;
    process.exitCode = originalExit;
  }
});
