import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv, promisify } from "node:util";
import pg from "pg";
import { driveClient, isMain } from "./backup-lib.mjs";
import { latestBackup } from "./backup-stale.mjs";
import { recoverNeon, restoreMedia, restoreNeon } from "./neon-restore.mjs";

const execute = promisify(execFile);
async function docker(args, extra = {}) {
  const { stdout } = await execute("docker", args, {
    timeout: args[0] === "desktop" ? 135000 : 90000,
    windowsHide: true,
    env: { ...process.env, ...extra },
  });
  return stdout.trim();
}

export async function startDatabase(run = docker) {
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) throw new Error("Docker override");
  const endpoint = await run(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
  if (
    !/^(npipe:\/\/\/\/\.\/pipe\/docker(DesktopLinuxEngine|_engine)|unix:\/\/\/.*docker\.sock)$/.test(
      endpoint,
    )
  )
    throw new Error("Local Docker required");
  try {
    await run(["info", "--format", "{{.ServerVersion}}"]);
  } catch {
    await run(["desktop", "start", "--timeout", "120"]);
  }
  const password = randomBytes(32).toString("hex");
  const name = "demolay-drill-" + randomUUID();
  const id = await run(
    [
      "create",
      "--pull=never",
      "--name",
      name,
      "-e",
      "POSTGRES_PASSWORD",
      "-p",
      "127.0.0.1::5432",
      "postgres:17",
    ],
    { POSTGRES_PASSWORD: password },
  );
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Unexpected container ID");
  return {
    name,
    async connect() {
      await run(["start", id]);
      const binding = await run(["port", id, "5432/tcp"]);
      const port = Number(/^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1]);
      if (!port || port > 65535) throw new Error("Unexpected port");
      for (let attempt = 0; attempt < 60; attempt++) {
        const client = new pg.Client({
          host: "127.0.0.1",
          port,
          user: "postgres",
          password,
          database: "postgres",
          ssl: false,
          connectionTimeoutMillis: 1500,
        });
        try {
          await client.connect();
          return client;
        } catch {
          await client.end().catch(() => {});
          await delay(500);
        }
      }
      throw new Error("Postgres unavailable");
    },
    remove: () => run(["rm", "-f", "-v", id]),
  };
}

export async function drill(
  { drive, privateKey, indexKey },
  create = startDatabase,
  log = console.log,
) {
  const start = performance.now();
  let database, client, directory;
  let stage = "checking backup age, signature and completeness";
  let report;
  try {
    log("Checking the latest completed backup...");
    const { index, fileId } = await latestBackup(drive, indexKey);
    stage = "decrypting the selected backup";
    const recovery = await recoverNeon(drive, fileId, privateKey, indexKey);
    const { manifest } = recovery;
    if (manifest.id !== index.id || manifest.createdAt !== index.createdAt) throw new Error();
    stage = "starting local Docker and PostgreSQL 17";
    log("Preparing disposable PostgreSQL...");
    database = await create();
    client = await database.connect();
    stage = "checking migrations and restoring tables";
    log("Restoring and comparing database tables...");
    const restored = await restoreNeon(client, recovery);
    await client.end();
    client = undefined;
    stage = "restoring and verifying media";
    directory = await mkdtemp(join(tmpdir(), "demolay-drill-"));
    log("Verifying media...");
    const media = await restoreMedia(recovery, directory);
    const migration = manifest.migrations.at(-1).name.slice(0, 4);
    if (!/^\d{4}$/.test(migration)) throw new Error();
    report = {
      backup: new Date(index.createdAt).toISOString(),
      migration,
      tables: restored.tables.length,
      media,
    };
  } catch (error) {
    if (error.message?.startsWith("Backup migrations differ"))
      stage = "matching migrations (check backup date and checkout)";
    throw new Error("Drill failed while " + stage + ".");
  } finally {
    const failures = [];
    if (client) await client.end().catch(() => failures.push("database connection"));
    if (database) await database.remove().catch(() => failures.push(database.name));
    if (directory)
      await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() =>
        failures.push(directory),
      );
    if (failures.length) throw new Error("Cleanup incomplete. Check " + failures.join(", "));
    log("Temporary resources cleaned up.");
  }
  return { ...report, seconds: Math.round((performance.now() - start) / 10) / 100 };
}

async function ownerDrill() {
  if (!process.stdin.isTTY || process.env.CI) throw new Error("Use an interactive local terminal.");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const reply = await prompt.question(
      "Read the latest Drive backup, restore locally and delete this drill's temporary copies? [y/N] ",
    );
    if (!/^y(es)?$/i.test(reply.trim())) return;
  } finally {
    prompt.close();
  }
  const kit =
    process.env.DEMOLAY_RECOVERY_DIR ||
    join(homedir(), "Documents", "07 Backups", "Demolay Web Backups");
  let inputs;
  try {
    const config = parseEnv(await readFile(join(kit, "backup-drive-production.env.local"), "utf8"));
    const privateKey = await readFile(join(kit, "recovery-keys", "backup-private.pem"), "utf8");
    const indexKey = (
      await readFile(join(kit, "recovery-keys", "backup-index.key"), "utf8")
    ).trim();
    if (!indexKey || !privateKey.trim()) throw new Error();
    const { list, get } = await driveClient(config);
    inputs = { drive: { list, get }, privateKey, indexKey };
  } catch {
    throw new Error("Check DEMOLAY_RECOVERY_DIR, key files and Drive credentials privately.");
  }
  const result = await drill(inputs);
  console.log("Restore verified.", result);
}

if (isMain(import.meta.url)) {
  process.on("SIGINT", () =>
    console.log("Finishing the drill and cleanup. Keep this window open."),
  );
  await ownerDrill().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
