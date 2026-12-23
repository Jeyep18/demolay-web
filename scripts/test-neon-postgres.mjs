// Real-PostgreSQL checks: migrations over node-postgres and multi-connection races.
// Needs NEON_TEST_DATABASE_URL pointing at a local disposable server, for example:
//   docker run -d --rm --name demolay-pg17 -e POSTGRES_PASSWORD=localtest -p 127.0.0.1:55432:5432 postgres:17
//   NEON_TEST_DATABASE_URL=postgres://postgres:localtest@127.0.0.1:55432/postgres npm run test:neon:pg
import assert from "node:assert/strict";
import { runConcurrencyTests } from "../db/tests/concurrency.mjs";
import { createTestDatabase } from "../db/tests/pg-setup.mjs";

const serverUrl = process.env.NEON_TEST_DATABASE_URL;
if (!serverUrl) {
  console.log("Real-Postgres checks skipped: NEON_TEST_DATABASE_URL is not set.");
  process.exit(0);
}
const setup = await createTestDatabase(serverUrl);
try {
  const migrations = (
    await setup.owner.query("select count(*)::int as n from ops.schema_migration")
  ).rows[0].n;
  assert.equal(migrations, 15, "all migrations applied over node-postgres");
  const count = await runConcurrencyTests(setup, assert);
  console.log(`Real PostgreSQL: migrations applied; ${count} concurrency assertions passed.`);
} catch (error) {
  console.error(
    `Real-Postgres verification failed [${error.code ?? "assertion"}]: ${error.message}`,
  );
  process.exitCode = 1;
} finally {
  await setup.drop();
}
