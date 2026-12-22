// Phase 8: restores a Neon backup into an empty database (local Postgres or a new Neon branch).
// Applies the repository migrations, refuses a backup made with different migrations, loads the
// data in one transaction, resets authenticator sign-in and checks every table and media hash.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { applyMigrations } from "../db/migrate.mjs";
import { driveClient, isMain, main, open, required, sha, verifyIndex } from "./backup-lib.mjs";
import { exportData } from "./neon-backup.mjs";
import { safePath } from "./restore.mjs";

export async function recoverNeon(drive, indexId, privateKey, indexKey) {
  const index = verifyIndex(await drive.get(indexId), indexKey);
  const hashes = new Map(index.files.map((file) => [file.id, file.sha256]));
  const encrypted = await drive.get(index.manifestId);
  if (sha(encrypted) !== index.manifestSha256)
    throw new Error("Authenticated manifest hash mismatch");
  const { plaintext, metadata } = open(encrypted, privateKey);
  const manifest = JSON.parse(plaintext);
  if (
    manifest.format !== "neon" ||
    manifest.version !== 1 ||
    metadata.kind !== "manifest" ||
    manifest.id !== metadata.runId ||
    manifest.id !== index.id ||
    manifest.createdAt !== index.createdAt ||
    JSON.stringify(metadata.refs) !== JSON.stringify(index.refs)
  )
    throw new Error("Invalid recovery manifest");
  const read = async (fileId, expected) => {
    if (!hashes.has(fileId)) throw new Error("Recovery file is not in the authenticated index");
    const file = await drive.get(fileId);
    if (sha(file) !== hashes.get(fileId)) throw new Error("Recovery file hash mismatch");
    const result = open(file, privateKey).plaintext;
    if (sha(result) !== expected) throw new Error("Recovered content hash mismatch");
    return result;
  };
  const data = JSON.parse(await read(manifest.database.fileId, manifest.database.sha256));
  return { manifest, data, readMedia: (item) => read(item.fileId, item.sha256) };
}

// Staff authenticator secrets are never backed up, so everyone enrols again after a restore.
const prepare = (table) =>
  table.name === 'auth."user"'
    ? table.rows.map((row) => ({ ...row, twoFactorEnabled: false }))
    : table.rows;
const sorted = (rows) => rows.map((row) => JSON.stringify(row)).sort();

// Parents before children, so foreign keys hold row by row.
async function loadOrder(client, names) {
  const edges = (
    await client.query(
      `select format('%I.%I', cn.nspname, c.relname) as child, format('%I.%I', pn.nspname, p.relname) as parent
       from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace cn on cn.oid = c.relnamespace
       join pg_class p on p.oid = k.confrelid join pg_namespace pn on pn.oid = p.relnamespace
       where k.contype = 'f' and k.conrelid <> k.confrelid`,
    )
  ).rows;
  const order = [];
  const visiting = new Set();
  const visit = (name) => {
    if (order.includes(name)) return;
    if (visiting.has(name)) throw new Error("Circular table dependency");
    visiting.add(name);
    for (const edge of edges) if (edge.child === name && names.has(edge.parent)) visit(edge.parent);
    visiting.delete(name);
    order.push(name);
  };
  for (const name of [...names].sort()) visit(name);
  return order;
}

export async function restoreNeon(target, recovery) {
  const { manifest, data } = recovery;
  if ((await target.query("select to_regclass('ops.schema_migration') as t")).rows[0].t)
    throw new Error("Restore target must be an empty database");
  await applyMigrations(target);
  const applied = (
    await target.query("select name, sha256 from ops.schema_migration order by name")
  ).rows;
  if (JSON.stringify(applied) !== JSON.stringify(manifest.migrations))
    throw new Error(
      `Backup migrations differ from this checkout; check out ${manifest.application?.revision ?? "the backup's revision"} and retry`,
    );

  const tables = new Map(data.tables.map((table) => [table.name, table]));
  const order = await loadOrder(target, new Set(tables.keys()));
  await target.query("begin");
  try {
    for (const name of order) await target.query(`alter table ${name} disable trigger user`);
    // Migrations seed some rows (for example fin.policy); the backup replaces them.
    for (const name of [...order].reverse()) await target.query(`delete from ${name}`);
    for (const name of order) {
      const table = tables.get(name);
      const rows = prepare(table);
      if (!rows.length) continue;
      const columns = table.columns.map((column) => `"${column.replaceAll('"', '""')}"`).join(", ");
      await target.query(
        `insert into ${name} (${columns}) overriding system value
         select ${columns} from jsonb_populate_recordset(null::${name}, $1::jsonb)`,
        [JSON.stringify(rows)],
      );
    }
    for (const name of order) await target.query(`alter table ${name} enable trigger user`);
    const identities = (
      await target.query(
        `select format('%I.%I', table_schema, table_name) as name, column_name
         from information_schema.columns where is_identity = 'YES' and table_schema = any($1)`,
        [["app", "auth", "fin", "ops"]],
      )
    ).rows.filter((row) => tables.has(row.name));
    for (const { name, column_name: column } of identities)
      await target.query(
        `select setval(pg_get_serial_sequence($1, $2), coalesce(max("${column}"), 0) + 1, false) from ${name}`,
        [name, column],
      );
    await target.query("commit");
  } catch (error) {
    await target.query("rollback");
    throw error;
  }

  // Read everything back and compare with the backup.
  const restored = await exportData(target);
  for (const table of restored.tables) {
    const expected = tables.get(table.name);
    if (!expected) {
      if (table.rows.length) throw new Error(`Unexpected rows in ${table.name}`);
      continue;
    }
    if (JSON.stringify(sorted(table.rows)) !== JSON.stringify(sorted(prepare(expected))))
      throw new Error(`Restored ${table.name} does not match the backup`);
  }
  return restored;
}

// Writes each media file under its R2 key and optionally uploads it to a bucket.
export async function restoreMedia(recovery, directory, upload) {
  const root = resolve(directory);
  for (const item of recovery.manifest.media) {
    const content = await recovery.readMedia(item);
    const file = join(root, ...safePath(item.key).split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, { mode: 0o600 });
    if (upload) await upload(item.key, file);
  }
  return recovery.manifest.media.length;
}

const execFileAsync = promisify(execFile);
const wranglerPut = (bucket) => async (key, file) => {
  await execFileAsync(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      "r2",
      "object",
      "put",
      `${bucket}/${key}`,
      "--file",
      file,
      "--remote",
    ],
    { timeout: 120000 },
  );
};

if (isMain(import.meta.url))
  await main(async () => {
    const [indexId, mediaDirectory, flag, bucket] = process.argv.slice(2);
    if (!indexId || !mediaDirectory || (flag && (flag !== "--r2-bucket" || !bucket)))
      throw new Error(
        "Missing restore arguments: COMPLETION_INDEX_ID MEDIA_DIRECTORY [--r2-bucket BUCKET]",
      );
    const privateKey = await readFile(required(process.env, "RESTORE_PRIVATE_KEY_FILE"), "utf8");
    const indexKey = await readFile(required(process.env, "RESTORE_INDEX_KEY_FILE"), "utf8");
    const recovery = await recoverNeon(
      await driveClient(process.env),
      indexId,
      privateKey,
      indexKey.trim(),
    );
    const target = new pg.Client({ connectionString: required(process.env, "RESTORE_TARGET_URL") });
    await target.connect();
    try {
      await restoreNeon(target, recovery);
    } finally {
      await target.end();
    }
    const count = await restoreMedia(recovery, mediaDirectory, bucket && wranglerPut(bucket));
    console.log(
      `Database restored and verified; ${count} media files written. Staff must enrol their authenticator again.`,
    );
  });
