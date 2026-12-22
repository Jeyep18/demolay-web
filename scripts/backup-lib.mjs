import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPublicKey,
  publicEncrypt,
  privateDecrypt,
  randomBytes,
  constants,
  timingSafeEqual,
} from "node:crypto";
import { pathToFileURL } from "node:url";

export const LIMIT = 64 * 1024 * 1024;
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function required(env, name) {
  if (!env[name]) throw new Error(`Missing ${name}`);
  return env[name];
}
export function keyId(key) {
  const publicKey = createPublicKey(key);
  if (publicKey.asymmetricKeyType !== "rsa" || publicKey.asymmetricKeyDetails.modulusLength < 3072)
    throw new Error("RSA key must have at least 3072 bits");
  return sha(publicKey.export({ type: "spki", format: "der" }));
}
export function seal(bytes, publicKey, header = {}) {
  if (bytes.length > LIMIT) throw new Error("Backup file exceeds 64 MiB safety limit");
  const metadata = { ...header, version: 1, keyId: keyId(publicKey) };
  const key = randomBytes(32),
    iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(metadata)));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.from(
    JSON.stringify({
      metadata,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      wrapped: publicEncrypt(
        { key: publicKey, oaepHash: "sha256", padding: constants.RSA_PKCS1_OAEP_PADDING },
        key,
      ).toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    }),
  );
}
export function open(bytes, privateKey) {
  const value = JSON.parse(bytes);
  if (value.metadata.version !== 1 || value.metadata.keyId !== keyId(privateKey))
    throw new Error("Wrong backup key or format");
  const key = privateDecrypt(
    { key: privateKey, oaepHash: "sha256", padding: constants.RSA_PKCS1_OAEP_PADDING },
    Buffer.from(value.wrapped, "base64"),
  );
  const cipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.iv, "base64"));
  cipher.setAAD(Buffer.from(JSON.stringify(value.metadata)));
  cipher.setAuthTag(Buffer.from(value.tag, "base64"));
  const plaintext = Buffer.concat([
    cipher.update(Buffer.from(value.ciphertext, "base64")),
    cipher.final(),
  ]);
  if (plaintext.length > LIMIT) throw new Error("Backup file exceeds safety limit");
  return { metadata: value.metadata, plaintext };
}
export const mac = (secret, data) => createHmac("sha256", secret).update(data).digest("hex");
export function verifyIndex(file, secret) {
  if (!secret) throw new Error("Missing trusted backup index key");
  const index = JSON.parse(file);
  const expected = Buffer.from(mac(secret, JSON.stringify(index.data)), "hex");
  const actual = Buffer.from(index.mac ?? "", "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new Error("Backup index authentication failed");
  const validId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id);
  const validHash = (hash) => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash);
  if (
    index.data.version !== 2 ||
    !validId(index.data.id) ||
    !validId(index.data.manifestId) ||
    !validHash(index.data.manifestSha256) ||
    !Array.isArray(index.data.refs) ||
    !Array.isArray(index.data.files) ||
    index.data.files.some((entry) => !validId(entry.id) || !validHash(entry.sha256)) ||
    JSON.stringify(index.data.refs) !== JSON.stringify(index.data.files.map((entry) => entry.id)) ||
    new Set(index.data.refs).size !== index.data.refs.length ||
    index.data.refs.includes(index.data.manifestId) ||
    !Number.isFinite(Date.parse(index.data.createdAt))
  )
    throw new Error("Invalid backup index");
  return index.data;
}
export async function checkedFetch(url, options = {}, request = fetch) {
  let result;
  try {
    result = await request(url, {
      ...options,
      signal: AbortSignal.timeout(120_000),
      redirect: "error",
    });
  } catch {
    throw new Error("Backup network request failed");
  }
  if (!result.ok) throw new Error(`Backup remote request failed (${result.status})`);
  return result;
}
export async function bytes(response, max = LIMIT * 1.5) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > max) {
      await response.body.cancel?.().catch(() => {});
      throw new Error("Remote backup file exceeds safety limit");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export async function driveClient(env, request = fetch) {
  const body = new URLSearchParams({
    client_id: required(env, "BACKUP_GOOGLE_CLIENT_ID"),
    client_secret: required(env, "BACKUP_GOOGLE_CLIENT_SECRET"),
    refresh_token: required(env, "BACKUP_GOOGLE_REFRESH_TOKEN"),
    grant_type: "refresh_token",
  });
  const tokenResponse = await checkedFetch(
    "https://oauth2.googleapis.com/token",
    { method: "POST", body },
    request,
  );
  const token = await tokenResponse.json();
  if (!token.access_token) throw new Error("Drive OAuth did not return an access token");
  const folder = required(env, "BACKUP_DRIVE_FOLDER_ID");
  if (folder && !/^[A-Za-z0-9_-]+$/.test(folder)) throw new Error("Invalid Drive folder ID");
  const call = (path, options = {}) =>
    checkedFetch(
      `https://www.googleapis.com/${path}`,
      {
        ...options,
        headers: { Authorization: `Bearer ${token.access_token}`, ...options.headers },
      },
      request,
    );
  return {
    async list() {
      const all = [];
      let pageToken;
      do {
        const query = new URLSearchParams({
          q: `trashed = false and appProperties has { key='application' and value='demolay-backup-v1' }${folder ? ` and '${folder}' in parents` : ""}`,
          fields: "nextPageToken,files(id,name,createdTime,appProperties)",
          pageSize: "1000",
          ...(pageToken ? { pageToken } : {}),
        });
        const page = await (await call(`drive/v3/files?${query}`)).json();
        all.push(...page.files);
        pageToken = page.nextPageToken;
      } while (pageToken);
      return all;
    },
    async put(name, body, properties) {
      const boundary = `backup-${randomBytes(16).toString("hex")}`;
      const metadata = {
        name,
        appProperties: { application: "demolay-backup-v1", ...properties },
        ...(folder ? { parents: [folder] } : {}),
      };
      const payload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        body,
        Buffer.from(`\r\n--${boundary}--`),
      ]);
      return (
        await call(
          "upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,appProperties",
          {
            method: "POST",
            headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
            body: payload,
          },
        )
      ).json();
    },
    async get(id) {
      if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid Drive file ID");
      return bytes(await call(`drive/v3/files/${id}?alt=media`));
    },
    async remove(id) {
      await call(`drive/v3/files/${id}`, { method: "DELETE" });
    },
  };
}
export function safePath(path) {
  if (
    typeof path !== "string" ||
    !path ||
    path.includes("\\") ||
    path.includes("\0") ||
    path.split("/").some((part) => !part || part === "." || part === ".." || part.includes(":"))
  )
    throw new Error("Unsafe media path");
  return path;
}
export async function retain(drive, files, secret, now = Date.now()) {
  const indices = [];
  // Authenticate every index before deleting anything. A failed/rotated key stops GC safely.
  for (const file of files.filter((f) => f.appProperties.kind === "index")) {
    const data = verifyIndex(await drive.get(file.id), secret);
    indices.push({ file, data });
  }
  const keep = indices.filter(({ data }) => now - Date.parse(data.createdAt) <= 30 * 86400_000);
  if (!keep.length) throw new Error("No recent complete backup; retention stopped");
  const live = new Set(keep.flatMap(({ file, data }) => [file.id, data.manifestId, ...data.refs]));
  const oldIndices = indices.filter(({ file }) => !live.has(file.id));
  // Remove expired recovery points before their content, so no advertised backup loses its media.
  for (const { file, data } of oldIndices) {
    await drive.remove(file.id);
    if (!live.has(data.manifestId)) await drive.remove(data.manifestId);
  }
  const removed = new Set(oldIndices.flatMap(({ file, data }) => [file.id, data.manifestId]));
  for (const file of files) {
    if (
      !live.has(file.id) &&
      !removed.has(file.id) &&
      now - Date.parse(file.createdTime) > 30 * 86400_000 &&
      ["media", "database", "manifest"].includes(file.appProperties.kind)
    )
      await drive.remove(file.id);
  }
}
export function backupCodeRevision(env) {
  if (!env.GITHUB_REPOSITORY && !env.GITHUB_SHA) return null;
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(env.GITHUB_REPOSITORY || "") ||
    !/^[a-f0-9]{40,64}$/.test(env.GITHUB_SHA || "")
  )
    throw new Error("Invalid backup application revision");
  return { repository: env.GITHUB_REPOSITORY, revision: env.GITHUB_SHA };
}
export function isMain(meta) {
  return process.argv[1] && meta === pathToFileURL(process.argv[1]).href;
}
export async function main(action) {
  try {
    await action();
  } catch (error) {
    // Only errors we construct may reach logs. JSON/crypto errors contain no payload, but do not expose them either.
    console.error(
      error.message.startsWith("Missing ")
        ? error.message
        : "Backup operation failed. Check credentials, integrity, quotas and prerequisites privately.",
    );
    process.exitCode = 1;
  }
}
