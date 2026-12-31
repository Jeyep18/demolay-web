// The local admin preview must stay on this computer and out of everything that is deployed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createPreviewApi, sampleCode } from "../preview/server.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = async (directory) =>
  (await readdir(join(root, directory), { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
const text = /\.(?:[cm]?[jt]sx?|json|jsonc|css|html|ya?ml|map|txt)$/;
const marker =
  /CHAPTER-LOCAL-PREVIEW|chapter-admin-preview|__preview\/|preview-bar|createPreviewApi|SAMPLEPREVIEWKEY|@example\.test/;

test("website source, scripts and deployment settings never refer to the preview", async () => {
  const sources = [
    ...(await files("src")),
    ...(await files("scripts")),
    ...(await files(".github")),
    ...["vite.config.ts", "wrangler.jsonc", "wrangler.visitor.jsonc"].map((f) => join(root, f)),
  ].filter((file) => text.test(file));
  assert.ok(sources.length > 50);
  for (const file of sources) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /(?:from|import)\s*\(?["'][^"']*\/preview\//, file);
    if (!file.includes("scripts")) assert.doesNotMatch(source, marker, file);
  }
});

test("built website and visitor files contain no preview code or sample records", async (t) => {
  const built = [".output", "dist"].filter((directory) => existsSync(join(root, directory)));
  if (!built.includes(".output")) {
    assert.ok(!process.env.CI, "The production build must exist before this check runs in CI.");
    return t.skip("No production build here. Run npm run build first.");
  }
  let checked = 0;
  for (const directory of built)
    for (const file of (await files(directory)).filter((name) => text.test(name))) {
      assert.doesNotMatch(await readFile(file, "utf8"), marker, file);
      checked++;
    }
  assert.ok(checked > 20);
});

test("the preview never loads the website's configuration, environment or connection code", async () => {
  const sources = (await files("preview")).filter((file) => text.test(file));
  for (const file of sources) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /(?:from|import)\s*\(?["'][^"']*(?:staff-auth|server\.ts)/, file);
    assert.doesNotMatch(
      source,
      /@neondatabase|better-auth|loadEnv|process\.env|DATABASE_URL/,
      file,
    );
  }
  const config = await readFile(join(root, "preview/vite.config.mjs"), "utf8");
  assert.match(config, /envDir: false/);
  assert.match(config, /host: "127\.0\.0\.1"/);
  assert.match(config, /cannot be built/);
});

test("the preview shows the same admin page and crash screen as the website", async () => {
  for (const file of ["preview/main.tsx", "src/routes/admin.tsx"])
    assert.match(
      await readFile(join(root, file), "utf8"),
      /component: AdminPage,\s+errorComponent: AdminCrash,/,
      file,
    );
});

test("connections to other computers are refused", () => {
  const script = `
    import { blockOutgoingConnections } from "./preview/block-network.mjs";
    import net from "node:net";
    blockOutgoingConnections();
    const refused = await fetch("https://example.com").then(() => false, (e) => /does not allow/.test(String(e.cause ?? e)));
    const server = net.createServer((s) => s.end()).listen(0, "127.0.0.1", () => {
      net.connect(server.address().port, "127.0.0.1").on("close", () => { console.log(refused); server.close(); }).resume();
    });`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: root,
    encoding: "utf8",
    timeout: 20000,
  });
  assert.equal(run.stdout.trim(), "true", run.stderr);
});

// ---- The preview answers with the real rules ----
const origin = "http://127.0.0.1:5184";
let api;
before(async () => {
  api = await createPreviewApi();
});
after(() => api?.close());

async function person(name) {
  const signedIn = await api.handle(
    new Request(`${origin}/__preview/control`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ action: "role", value: name }),
    }),
  );
  const cookie = signedIn.headers.get("set-cookie").split(";")[0];
  let csrf = "";
  const send = async (path, body, headers = {}) => {
    const response = await api.handle(
      new Request(origin + path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie,
          origin,
          "x-csrf-token": csrf,
          ...(body ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  csrf = (await send("/api/admin/session")).body.csrfToken;
  return send;
}

test("unknown API requests get an error and signed-out requests are refused", async () => {
  const owner = await person("owner");
  assert.equal((await owner("/api/admin/nothing-here")).status, 404);
  assert.equal((await owner("/api/admin/nothing-here", { a: 1 })).status, 404);
  assert.equal((await api.handle(new Request(`${origin}/api/admin/work`))).status, 401);
  assert.equal(
    (await owner("/api/admin/content/action", {}, { "x-csrf-token": "wrong" })).status,
    403,
  );
});

test("an editor submits, only an owner approves, and an old authenticator check is refused", async () => {
  const editor = await person("editor");
  const owner = await person("owner");
  const saved = await editor("/api/admin/content", {
    kind: "article",
    slug: "preview-check",
    title: "Preview check",
    payload: { date: "2026-12-01", kicker: "News", excerpt: "Short.", body: ["Text."] },
  });
  assert.equal(saved.status, 200);
  const act = (who, version, action, reason = "Checked it") =>
    who("/api/admin/content/action", {
      id: saved.body.id,
      expectedVersion: version,
      action,
      reason,
    });
  assert.equal((await act(editor, 1, "submit")).body.status, "submitted");
  assert.equal((await act(editor, 2, "publish")).status, 403);
  assert.equal((await act(owner, 1, "publish")).status, 409);
  await owner("/__preview/control", { action: "authenticator" });
  assert.equal((await act(owner, 2, "publish")).status, 403);
  assert.equal((await owner("/api/auth/mfa/verify", { code: "000000" })).status, 400);
  assert.equal((await owner("/api/auth/mfa/verify", { code: sampleCode })).status, 200);
  assert.equal((await act(owner, 2, "publish")).body.update_state, "waiting");
  const item = async () =>
    (await editor(`/api/admin/content/item?id=${saved.body.id}`)).body.update_state;
  await owner("/__preview/control", { action: "update", value: "failure" });
  assert.equal(await item(), "failed");
  await owner("/__preview/control", { action: "update", value: "success" });
  assert.equal(await item(), "done");
});

test("the work summary, single records and update status follow each role", async () => {
  const [editor, reviewer, owner] = [
    await person("editor"),
    await person("reviewer"),
    await person("owner"),
  ];
  assert.equal((await editor("/api/admin/work")).body.finance, null);
  assert.ok((await reviewer("/api/admin/work")).body.finance.items.length > 0);
  assert.equal((await editor("/api/admin/backups")).status, 403);
  const status = await owner("/api/admin/backups");
  assert.ok(status.body.items.length > 0 && status.body.rebuilds.length > 0);
  const missing = "00000000-0000-4000-8000-000000000000";
  assert.equal((await editor(`/api/admin/content/item?id=${missing}`)).status, 404);
  assert.equal((await editor("/api/admin/content/item?id=nope")).status, 400);
});
