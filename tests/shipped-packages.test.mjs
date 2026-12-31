import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { packageOf, shippedPackages } from "../scripts/shipped-packages.ts";

test("package names come from the innermost installed folder", () => {
  assert.equal(packageOf("/app/node_modules/zod/index.js"), "zod");
  assert.equal(packageOf("node_modules/a/node_modules/@scope/b/x.js?v=1"), "@scope/b");
  assert.equal(packageOf("C:\\app\\node_modules\\jose\\index.js"), "jose");
  assert.equal(packageOf("/app/src/worker.ts"), undefined);
});

test("the audited package list matches what the build ships", async (t) => {
  if (!existsSync(".wrangler/browser-packages.json")) {
    assert.ok(!process.env.CI, "The production build must exist before this check runs in CI.");
    return t.skip("No production build here. Run npm run build first.");
  }
  assert.deepEqual(
    JSON.parse(await readFile("scripts/shipped-packages.json", "utf8")),
    await shippedPackages(),
    "Update scripts/shipped-packages.json to match the packages the build ships.",
  );
});
