import { spawn } from "node:child_process";
import pg from "pg";
import { access, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { collect, fetchMedia, recordOutcome, writeSnapshot } from "./neon-publisher.mjs";
import { kvMedia } from "./media-store.mjs";
import { takeCredentials } from "./publish-credentials.mjs";
import { prepareVisitorPackage } from "./visitor-package.mjs";
import { verifyVisitor, verifyVisitorPackage } from "./verify-visitor.mjs";
import { readPublicSnapshot, snapshotSchema } from "../src/lib/public-snapshot.ts";
import { visitorOrigin } from "../src/lib/visitor-site.ts";

const credentials = takeCredentials(process.env);
const deployment = { CLOUDFLARE_API_TOKEN: credentials.CLOUDFLARE_API_TOKEN };
const required = (key, env = process.env) => {
  const value = env[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
};
const source = process.env.PUBLISH_SOURCE;
if (!["static", "neon"].includes(source)) throw new Error("PUBLISH_SOURCE must be static or neon.");
if (process.env.PUBLISH_DRY_RUN === "true" && source !== "static")
  throw new Error("Dry runs require a static visitor build.");

const run = (program, args, extraEnv = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      stdio: "inherit",
      shell: process.platform === "win32" && program.endsWith(".cmd"),
      env: { ...process.env, ...extraEnv },
    });
    child.on("error", () => reject(new Error("A required build tool could not start.")));
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error("Build/deployment failed; previous website remains live.")),
    );
  });

// Cloudflare can serve old pages for a while after a deploy, so allow two minutes.
async function verifyHostedVisitor(expectedPages) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await verifyVisitor((path, init) => fetch(new URL(path, visitorOrigin), init), expectedPages);
      return;
    } catch (error) {
      if (attempt === 13) throw error;
      await delay(10000);
    }
  }
}

if (source === "static") {
  const snapshot = snapshotSchema.parse(
    JSON.parse(await readFile("src/data/published-content.json", "utf8")),
  );
  readPublicSnapshot(snapshot);
  for (const item of snapshot.media) await access(`public/images/cms/${item.public_path}`);
  await run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"]);
  const config = await prepareVisitorPackage();
  const expectedPages = await verifyVisitorPackage(config);
  if (process.env.PUBLISH_DRY_RUN === "true") {
    console.log(
      `Static visitor dry-run verified (${expectedPages.size} pages, ${snapshot.media.length} packaged photos).`,
    );
    process.exit(0);
  }
  await run(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "deploy", "--config", config],
    deployment,
  );
  await verifyHostedVisitor(expectedPages);
  console.log("Static visitor website update deployed.");
  process.exit(0);
}

const client = new pg.Client({
  connectionString: required("NEON_PUBLISHER_URL", credentials),
  connectionTimeoutMillis: 15000,
  statement_timeout: 30000,
});
const media = kvMedia(required("KV_MEDIA_NAMESPACE_ID"), undefined, {
  ...process.env,
  ...deployment,
});
await client.connect();
const work = await collect(client);
if (!work.jobs.length && process.env.FORCE_PUBLISH !== "true") {
  console.log("No approved website updates pending.");
  await client.end();
  process.exit(0);
}
const jobRef = process.env.GITHUB_RUN_ID
  ? `github-run-${process.env.GITHUB_RUN_ID}`
  : `local-${new Date().toISOString()}`;
try {
  await writeSnapshot(work.snapshot);
  await fetchMedia(work.media, media.get);
  await run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"]);
  const config = await prepareVisitorPackage();
  const expectedPages = await verifyVisitorPackage(config);
  await run(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "deploy", "--config", config],
    deployment,
  );
  await verifyHostedVisitor(expectedPages);
} catch (error) {
  if (error instanceof Error && error.name === "AssertionError")
    console.error(error.message.split("\n")[0]);
  try {
    await recordOutcome(client, work, false, jobRef);
  } catch {
    /* The workflow must still fail if reporting is unavailable. */
  }
  await client.end();
  throw new Error(
    "Approved website update failed; check the workflow and retry. No success was recorded for an incomplete deployment.",
  );
}
const skipped = await recordOutcome(client, work, true, jobRef);
await client.end();
if (skipped.length) console.log(`${skipped.length} report(s) were withdrawn during the run.`);
console.log("Approved website update deployed.");
