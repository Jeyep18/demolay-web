// Phase 7 publisher: reads the approved Neon publication boundary as the app_publisher login,
// packages approved R2 derivatives, and records build outcomes. Used by scripts/publish.mjs.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { readPublicSnapshot, snapshotSchema } from "../src/lib/public-snapshot.ts";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const mediaName = /^[0-9a-f-]{36}$/;

// One read-only, repeatable-read transaction, so the jobs, snapshot, media list and pending
// reports all describe the same moment. Work approved later stays pending for the next run.
export async function collect(client) {
  await client.query("begin isolation level repeatable read read only");
  try {
    const jobs = await client.query(
      "select id from ops.publication_job where status <> 'success' order by id",
    );
    const snapshot = await client.query("select pub.public_snapshot() as snapshot");
    const media = await client.query(
      "select id, derivative_key, derivative_sha256 from pub.media order by id",
    );
    const reports = await client.query(
      "select id from pub.finance_report where publication_status = 'pending' order by id",
    );
    const parsed = snapshotSchema.parse(snapshot.rows[0].snapshot);
    readPublicSnapshot(parsed);
    return {
      jobs: jobs.rows.map((row) => Number(row.id)),
      snapshot: parsed,
      media: media.rows,
      reports: reports.rows.map((row) => row.id),
    };
  } finally {
    await client.query("commit");
  }
}

export const writeSnapshot = (snapshot, root = ".") =>
  writeFile(
    join(root, "src/data/published-content.json"),
    `${JSON.stringify(snapshot, null, 2)}\n`,
  );

const execFileAsync = promisify(execFile);
export const wranglerDownload = (bucket) => async (key, file) => {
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
};

// Each approved derivative is checked against the hash recorded at approval before it ships.
export async function fetchMedia(media, download, root = ".") {
  const dir = join(root, "public/images/cms");
  await mkdir(dir, { recursive: true });
  let fetched = 0;
  for (const item of media) {
    if (!mediaName.test(item.id)) throw new Error("Invalid media id.");
    const file = join(dir, `${item.id}.webp`);
    const current = await readFile(file).catch(() => null);
    if (current && sha256(current) === item.derivative_sha256) continue;
    const partial = `${file}.part`;
    try {
      await download(item.derivative_key, partial);
      if (sha256(await readFile(partial)) !== item.derivative_sha256)
        throw new Error(`Approved photo ${item.id} does not match its recorded hash.`);
      await rename(partial, file);
      fetched += 1;
    } finally {
      await rm(partial, { force: true });
    }
  }
  return fetched;
}

// Success confirms the collected jobs and pending reports. Failure marks the jobs for retry and
// leaves reports pending, so a temporary build error never takes a report off the website.
export async function recordOutcome(client, run, ok, jobRef) {
  const detail = ok
    ? "Approved snapshot deployed successfully."
    : "Build, deployment or verification failed; automatic retry remains pending.";
  for (const id of run.jobs)
    await client.query("select ops.record_job($1, $2, $3)", [
      id,
      ok ? "success" : "failure",
      detail,
    ]);
  if (!ok) return [];
  const skipped = [];
  for (const id of run.reports) {
    try {
      await client.query("select ops.record_report_publication($1, 'published', $2)", [id, jobRef]);
    } catch (error) {
      // Withdrawn during the run: its own queued job republishes the site without it.
      if (error?.code !== "PT409") throw error;
      skipped.push(id);
    }
  }
  return skipped;
}
