import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { applyMigrations } from "../db/migrate.mjs";
import { runFoundationTests } from "../db/tests/foundation.mjs";

const database = new PGlite();
try {
  await applyMigrations(database);
  const count = await runFoundationTests(database, assert);
  console.log(`Neon schema: ${count} assertions passed in isolated PostgreSQL (PGlite).`);
} catch (error) {
  console.error(`Neon schema verification failed [${error.code ?? "assertion"}]: ${error.message}`);
  if (error.where) console.error(error.where);
  process.exitCode = 1;
} finally {
  await database.close();
}
