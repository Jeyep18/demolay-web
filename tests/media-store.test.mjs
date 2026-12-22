// The wrangler KV helper against a local namespace: bytes must survive the round trip unchanged.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { kvMedia } from "../scripts/media-store.mjs";

test("KV media keeps binary files intact and refuses a bad namespace", async (t) => {
  assert.throws(() => kvMedia("demolay-media"), /Invalid KV namespace/);
  const directory = await mkdtemp(join(tmpdir(), "demolay-kv-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }));
  const media = kvMedia("0".repeat(32), ["--local", "--persist-to", join(directory, "state")]);
  // The largest receipt the site accepts.
  const bytes = randomBytes(10 * 1024 * 1024);
  const file = join(directory, "object");
  await writeFile(file, bytes);
  await media.put("receipts/one", file);
  assert.ok((await media.get("receipts/one")).equals(bytes));
});
