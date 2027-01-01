import assert from "node:assert/strict";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const MiB = 1024 * 1024;
const root = fileURLToPath(new URL("../public/", import.meta.url));

test("public files stay 1 MiB below Cloudflare's 25 MiB limit for one file", async () => {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  assert.ok(files.length > 0);
  const tooLarge = [];
  for (const { parentPath, name } of files) {
    const path = join(parentPath, name);
    const { size } = await stat(path);
    if (size > 24 * MiB) tooLarge.push(`${path}: ${(size / MiB).toFixed(1)} MiB`);
  }
  assert.deepEqual(tooLarge, []);
});
