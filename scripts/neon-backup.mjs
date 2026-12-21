// Phase 8: encrypted daily backup of the Neon database and private R2 media to Google Drive.
// Runs as the read-only app_backup login. Reuses the Supabase backup's encryption, authenticated
// index, retention and heartbeat (scripts/backup-lib.mjs, scripts/backup.mjs).
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import {
  backupCodeRevision,
  checkedFetch,
  driveClient,
  isMain,
  keyId,
  mac,
  main,
  required,
  seal,
  sha,
  verifyIndex,
} from "./backup-lib.mjs";
import { retain } from "./backup.mjs";

export const SCHEMAS = ["app", "auth", "fin", "ops"];
// Never backed up: sessions, sign-in tokens, authenticator secrets, rate counters. Migrations are
// recorded separately and recreated from the repository on restore.
export const EXCLUDED = new Set([
  "app.session_assurance",
  "app.totp_step",
  "app.quota",
  "auth.session",
  "auth.verification",
  'auth."twoFactor"',
  "ops.schema_migration",
]);
// app_backup may read only these auth.account columns; OAuth tokens stay out of backups.
const LIMITED = {
  "auth.account": ["id", "accountId", "providerId", "userId", "createdAt", "updatedAt"],
};
const quote = (name) => `"${name.replaceAll('"', '""')}"`;

// Every table, every allowed column, the migration list and the media list, all from one
// repeatable-read snapshot. A table app_backup cannot read fails the backup rather than being skipped.
export async function exportData(client) {
  await client.query("begin isolation level repeatable read read only");
  try {
    await client.query("set local timezone = 'UTC'");
    const tables = (
      await client.query(
        `select format('%I.%I', schemaname, tablename) as name, schemaname, tablename
         from pg_catalog.pg_tables where schemaname = any($1) order by 1`,
        [SCHEMAS],
      )
    ).rows.filter((table) => !EXCLUDED.has(table.name));
    const data = [];
    for (const table of tables) {
      const columns =
        LIMITED[table.name] ??
        (
          await client.query(
            `select attname from pg_catalog.pg_attribute
             where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''
             order by attnum`,
            [table.name],
          )
        ).rows.map((row) => row.attname);
      const rows = (
        await client.query(
          `select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]') as rows
           from (select ${columns.map(quote).join(", ")} from ${table.name}) x`,
        )
      ).rows[0].rows;
      data.push({ name: table.name, columns, rows });
    }
    const migrations = (
      await client.query("select name, sha256 from ops.schema_migration order by name")
    ).rows;
    const media = (
      await client.query(
        `select original_key as key, original_sha256 as sha256 from app.media
         union select derivative_key, derivative_sha256 from app.media
         union select r2_key, sha256 from fin.receipt
         order by 1`,
      )
    ).rows;
    return { tables: data, migrations, media };
  } finally {
    await client.query("commit");
  }
}

const execFileAsync = promisify(execFile);
export const wranglerGet = (bucket) => async (key) => {
  const directory = await mkdtemp(join(tmpdir(), "demolay-r2-"));
  try {
    const file = join(directory, "object");
    await execFileAsync(
      process.execPath,
      [
        "node_modules/wrangler/bin/wrangler.js",
        "r2",
        "object",
        "get",
        `${bucket}/${key}`,
        "--file",
        file,
        "--remote",
      ],
      { timeout: 120000 },
    );
    return await readFile(file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

export async function performNeonBackup(env = process.env, deps = {}) {
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const client =
    deps.client ??
    new pg.Client({
      connectionString: required(env, "BACKUP_NEON_URL"),
      connectionTimeoutMillis: 15000,
      statement_timeout: 120000,
    });
  if (!deps.client) await client.connect();
  let complete = false;
  try {
    const publicKey =
      env.BACKUP_PUBLIC_KEY_PEM ||
      (await readFile(required(env, "BACKUP_PUBLIC_KEY_FILE"), "utf8"));
    if (publicKey.includes("PRIVATE KEY"))
      throw new Error("Backup runner accepts only an offline owner's public key");
    const secret = required(env, "BACKUP_INDEX_KEY");
    if (Buffer.from(secret, "base64").length < 32)
      throw new Error("Index key must be at least 32 random bytes");
    const drive = deps.drive ?? (await driveClient(env));
    const r2 = deps.r2 ?? wranglerGet(required(env, "R2_MEDIA_BUCKET"));

    const existing = await drive.list();
    const trusted = new Map();
    for (const file of existing.filter((entry) => entry.appProperties.kind === "index")) {
      for (const entry of verifyIndex(await drive.get(file.id), secret).files) {
        if (trusted.has(entry.id) && trusted.get(entry.id) !== entry.sha256)
          throw new Error("Conflicting authenticated backup file hashes");
        trusted.set(entry.id, entry.sha256);
      }
    }
    const hashes = new Map();
    const put = async (name, plaintext, kind) => {
      const encoded = seal(plaintext, publicKey, { runId: id, kind });
      const file = await drive.put(name, encoded, { kind, sha256: sha(encoded) });
      if (sha(await drive.get(file.id)) !== sha(encoded))
        throw new Error("Drive upload readback mismatch");
      return { file, encoded };
    };

    const { tables, migrations, media } = await exportData(client);
    const database = Buffer.from(JSON.stringify({ tables, migrations }));
    const stored = await put(`${id}-database.enc`, database, "database");
    hashes.set(stored.file.id, sha(stored.encoded));

    // Media is stored once per recorded hash; unchanged files are neither downloaded nor uploaded.
    const prefix = keyId(publicKey).slice(0, 16);
    const mediaFiles = [];
    for (const item of media) {
      const name = `media-${prefix}-${mac(secret, item.sha256)}.enc`;
      let file = existing.find(
        (entry) =>
          entry.name === name && entry.appProperties.kind === "media" && trusted.has(entry.id),
      );
      if (file) hashes.set(file.id, trusted.get(file.id));
      else {
        const content = await r2(item.key);
        if (sha(content) !== item.sha256)
          throw new Error("A stored file does not match its recorded hash");
        const result = await put(name, content, "media");
        file = result.file;
        existing.push(file);
        trusted.set(file.id, sha(result.encoded));
        hashes.set(file.id, sha(result.encoded));
      }
      mediaFiles.push({ key: item.key, sha256: item.sha256, fileId: file.id });
    }

    const manifest = {
      format: "neon",
      version: 1,
      application: backupCodeRevision(env),
      id,
      createdAt,
      database: { fileId: stored.file.id, sha256: sha(database) },
      migrations,
      counts: Object.fromEntries(tables.map((table) => [table.name, table.rows.length])),
      media: mediaFiles,
      restrictions:
        "Application data only. No sessions, sign-in tokens, OAuth tokens, authenticator secrets or rate counters. Staff enrol their authenticator again after a restore.",
    };
    const refs = [...hashes.keys()];
    const encoded = seal(Buffer.from(JSON.stringify(manifest)), publicKey, {
      runId: id,
      kind: "manifest",
      createdAt,
      refs,
    });
    const manifestFile = await drive.put(`${id}-manifest.enc`, encoded, {
      kind: "manifest",
      sha256: sha(encoded),
    });
    if (sha(await drive.get(manifestFile.id)) !== sha(encoded))
      throw new Error("Manifest upload readback mismatch");
    const data = {
      version: 2,
      id,
      createdAt,
      manifestId: manifestFile.id,
      manifestSha256: sha(encoded),
      refs,
      files: [...hashes].map(([fileId, sha256]) => ({ id: fileId, sha256 })),
    };
    const index = Buffer.from(JSON.stringify({ data, mac: mac(secret, JSON.stringify(data)) }));
    const indexFile = await drive.put(`${id}-complete.json`, index, { kind: "index" });
    verifyIndex(await drive.get(indexFile.id), secret);
    await client.query("select ops.record_backup($1, 'success', $2, $3, $4)", [
      id,
      createdAt,
      manifestFile.id,
      `Encrypted backup uploaded and read back. Recovery index: ${indexFile.id}`,
    ]);
    complete = true;
    await checkedFetch(
      required(env, "BACKUP_HEARTBEAT_URL"),
      { method: "POST", body: "Encrypted backup complete" },
      deps.fetch,
    );
    await retain(drive, await drive.list(), secret);
    return { id, indexId: indexFile.id, manifest };
  } catch (error) {
    if (!complete)
      await client
        .query("select ops.record_backup($1, 'failure', $2, null, $3)", [
          id,
          createdAt,
          "Backup failed; inspect the workflow privately.",
        ])
        .catch(() => {});
    throw error;
  } finally {
    if (!deps.client) await client.end();
  }
}

if (isMain(import.meta.url))
  await main(async () => {
    await performNeonBackup();
    console.log("Encrypted Neon backup uploaded and verified; 30-day retention completed.");
  });
