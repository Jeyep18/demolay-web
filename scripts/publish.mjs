import { spawn } from "node:child_process";
import pg from "pg";
import { access, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { collect, fetchMedia, recordOutcome, writeSnapshot } from "./neon-publisher.mjs";
import { kvMedia } from "./media-store.mjs";
import { prepareVisitorPackage } from "./visitor-package.mjs";
import { verifyVisitor, verifyVisitorPackage } from "./verify-visitor.mjs";
import { upgradeSnapshot } from "../src/lib/legacy.ts";
import { readPublicSnapshot, snapshotSchema } from "../src/lib/public-snapshot.ts";
import { visitorOrigin } from "../src/lib/visitor-site.ts";

const required = (key) => {
  const value = process.env[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
};
const target = process.env.WEBSITE_PUBLISH_TARGET || "visitor";
if (!["staging", "visitor"].includes(target)) throw new Error("Unknown website publish target.");
const neon = process.env.PUBLISH_SOURCE === "neon";
if (neon && target !== "visitor")
  throw new Error("Neon publishing builds the visitor website only.");
const staticVisitor =
  !neon &&
  target === "visitor" &&
  (process.env.PUBLISH_SOURCE === "static" || !process.env.SUPABASE_URL);
if (process.env.PUBLISH_DRY_RUN === "true" && !staticVisitor)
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

async function verifyHostedVisitor(expectedPages) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await verifyVisitor((path, init) => fetch(new URL(path, visitorOrigin), init), expectedPages);
      return;
    } catch (error) {
      if (attempt === 3) throw error;
      await delay(4000);
    }
  }
}

if (staticVisitor) {
  const snapshot = snapshotSchema.parse(
    upgradeSnapshot(JSON.parse(await readFile("src/data/published-content.json", "utf8"))),
  );
  readPublicSnapshot(snapshot, "");
  for (const item of snapshot.media) await access(`public/images/cms/${item.public_path}`);
  await run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    VITE_CMS_REMOTE_MEDIA: "false",
    VITE_SUPABASE_URL: "",
  });
  const config = await prepareVisitorPackage();
  const expectedPages = await verifyVisitorPackage(config);
  if (process.env.PUBLISH_DRY_RUN === "true") {
    console.log(
      `Static visitor dry-run verified (${expectedPages.size} pages, ${snapshot.media.length} packaged photos).`,
    );
    process.exit(0);
  }
  await run(process.execPath, [
    "node_modules/wrangler/bin/wrangler.js",
    "deploy",
    "--config",
    config,
  ]);
  await verifyHostedVisitor(expectedPages);
  console.log("Static visitor website update deployed.");
  process.exit(0);
}

if (neon) {
  const client = new pg.Client({
    connectionString: required("NEON_PUBLISHER_URL"),
    connectionTimeoutMillis: 15000,
    statement_timeout: 30000,
  });
  const media = kvMedia(required("KV_MEDIA_NAMESPACE_ID"));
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
    await run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
      VITE_CMS_REMOTE_MEDIA: "false",
      VITE_SUPABASE_URL: "",
    });
    const config = await prepareVisitorPackage();
    const expectedPages = await verifyVisitorPackage(config);
    await run(process.execPath, [
      "node_modules/wrangler/bin/wrangler.js",
      "deploy",
      "--config",
      config,
    ]);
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
  process.exit(0);
}

const origin = new URL(required("SUPABASE_URL"));
if (origin.protocol !== "https:" || !origin.hostname.endsWith(".supabase.co"))
  throw new Error("Use the approved Supabase project.");
const serviceKey = required("SUPABASE_SERVICE_ROLE_KEY");
const api = async (name, args = {}) => {
  const response = await fetch(`${origin.origin}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Publication status service failed (${response.status}).`);
  return response.status === 204 ? null : response.json();
};
const pending = await api("cms_rebuild_pending");
if (!Array.isArray(pending?.items)) throw new Error("Publication queue response was invalid.");
if (!pending.items.length && process.env.FORCE_PUBLISH !== "true") {
  console.log("No approved website updates pending.");
  process.exit(0);
}
let revision = -1;
try {
  await run(process.execPath, ["scripts/export-snapshot.mjs"]);
  const snapshot = snapshotSchema.parse(
    upgradeSnapshot(JSON.parse(await readFile("src/data/published-content.json", "utf8"))),
  );
  if (typeof snapshot.revision !== "number" || !Number.isSafeInteger(snapshot.revision))
    throw new Error("Invalid publication revision.");
  revision = snapshot.revision;
  await run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"]);
  const config = target === "visitor" ? await prepareVisitorPackage() : "wrangler.jsonc";
  const expectedPages = target === "visitor" ? await verifyVisitorPackage(config) : null;
  await run(process.execPath, [
    "node_modules/wrangler/bin/wrangler.js",
    "deploy",
    "--config",
    config,
  ]);
  if (expectedPages) await verifyHostedVisitor(expectedPages);
  for (const row of pending.items.filter(
    (row) => Number.isSafeInteger(row.id) && row.id <= revision,
  ))
    await api("cms_record_rebuild", {
      p_id: row.id,
      p_status: "success",
      p_detail: "Approved snapshot deployed successfully.",
    });
  console.log("Approved website update deployed.");
} catch (error) {
  // Keep failure details in the runner, without logging request URLs or credentials.
  if (error instanceof Error && error.name === "AssertionError")
    console.error(error.message.split("\n")[0]);
  for (const row of pending.items.filter(
    (row) => Number.isSafeInteger(row.id) && (revision < 0 || row.id <= revision),
  )) {
    try {
      await api("cms_record_rebuild", {
        p_id: row.id,
        p_status: "failure",
        p_detail: "Build, deployment or verification failed; automatic retry remains pending.",
      });
    } catch {
      /* The workflow must still fail if reporting is unavailable. */
    }
  }
  throw new Error(
    "Approved website update failed; check the workflow and retry. No success was recorded for an incomplete deployment.",
  );
}
