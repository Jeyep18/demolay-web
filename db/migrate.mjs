import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

const directory = new URL("./migrations/", import.meta.url);

// Applies db/migrations/*.sql in name order, each in its own transaction, recording a checksum.
// A changed file that was already applied is refused: fix forward with a new migration.
// `db` is a PGlite instance or a node-postgres compatible client on a direct (unpooled) connection,
// because the session advisory lock must stay on one connection.
export async function applyMigrations(db) {
  // PGlite needs exec() for multi-statement text; node-postgres runs it through query().
  const run = (text) => (db.exec ? db.exec(text) : db.query(text));
  await run("select pg_advisory_lock(843000)");
  try {
    await run(`create schema if not exists ops;
      create table if not exists ops.schema_migration (
        name text primary key, sha256 text not null, applied_at timestamptz not null default now())`);
    const applied = new Map(
      (await db.query("select name, sha256 from ops.schema_migration")).rows.map((r) => [
        r.name,
        r.sha256,
      ]),
    );
    const files = (await readdir(directory))
      .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
      .sort();
    const ran = [];
    for (const name of files) {
      const text = await readFile(new URL(name, directory), "utf8");
      // Hash with normalized line endings so Windows and CI checkouts agree.
      const sha256 = createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");
      if (applied.has(name)) {
        if (applied.get(name) !== sha256)
          throw new Error(`Applied migration ${name} was modified.`);
        continue;
      }
      await run("begin");
      try {
        await run(text);
        await db.query("insert into ops.schema_migration(name, sha256) values ($1, $2)", [
          name,
          sha256,
        ]);
        await run("commit");
      } catch (error) {
        await run("rollback");
        throw error;
      }
      ran.push(name);
    }
    return ran;
  } finally {
    await run("select pg_advisory_unlock(843000)");
  }
}
