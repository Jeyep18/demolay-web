// Phase 8: twice-daily health check as the read-only app_backup login. Fails (and so alerts the
// owner through GitHub) when backups or publication have stalled.
import pg from "pg";
import { isMain, required } from "./backup-lib.mjs";

const LIMIT_HOURS = 30;

export async function checkHealth(client) {
  const { rows } = await client.query(
    `select
       (select max(created_at) from ops.backup_run where status = 'success') >= now() - make_interval(hours => $1) as backup_ok,
       (select count(*) from ops.publication_job
         where status <> 'success' and created_at < now() - make_interval(hours => $1))::int as stalled_jobs`,
    [LIMIT_HOURS],
  );
  const problems = [];
  if (!rows[0].backup_ok) problems.push(`No successful backup within ${LIMIT_HOURS} hours.`);
  if (rows[0].stalled_jobs)
    problems.push(
      `${rows[0].stalled_jobs} website update(s) not published within ${LIMIT_HOURS} hours.`,
    );
  return problems;
}

if (isMain(import.meta.url)) {
  const client = new pg.Client({
    connectionString: required(process.env, "BACKUP_NEON_URL"),
    connectionTimeoutMillis: 15000,
    statement_timeout: 30000,
  });
  try {
    await client.connect();
    const problems = await checkHealth(client);
    for (const problem of problems) console.error(problem);
    if (problems.length) process.exitCode = 1;
    else console.log("Backups and publication are current.");
  } catch {
    console.error("Health check could not read the database. Check credentials privately.");
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
