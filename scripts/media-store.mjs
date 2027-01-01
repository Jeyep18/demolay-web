// Private media (photo originals, WebP copies and receipts) in Cloudflare Workers KV, through wrangler.
// The caller supplies CLOUDFLARE_API_TOKEN, or is signed in to wrangler.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function kvMedia(namespace, location = ["--remote"], env = process.env) {
  if (!/^[0-9a-f]{32}$/.test(namespace)) throw new Error("Invalid KV namespace id");
  const kv = async (...args) =>
    (
      await execFileAsync(
        process.execPath,
        [
          "node_modules/wrangler/bin/wrangler.js",
          "kv",
          "key",
          ...args,
          "--namespace-id",
          namespace,
          ...location,
        ],
        { env, timeout: 120000, encoding: "buffer", maxBuffer: 64 * 1024 * 1024 },
      )
    ).stdout;
  return {
    get: (key) => kv("get", key),
    put: async (key, file) => {
      await kv("put", key, "--path", file);
    },
  };
}
