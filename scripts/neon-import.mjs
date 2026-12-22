// Phase 10: imports a Supabase recovery into an empty Neon database and private R2 bucket.
// The source is the disposable local drill container restored from the encrypted Supabase backup,
// so no live Supabase credentials are needed. Everything loads in one transaction and is checked
// (row by row, public snapshot and R2 hashes) before it commits.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { applyMigrations } from "../db/migrate.mjs";
import { driveClient, isMain, main, required } from "./backup-lib.mjs";
import { checkStale } from "./backup-stale.mjs";
import { recover } from "./restore.mjs";
import { assertRecoveryPoint, localDrill } from "./restore-local-drill.mjs";
import {
  convertLegacyReport,
  legacyTermLabel,
  upgradeContent,
  upgradeSnapshot,
} from "../src/lib/legacy.ts";
import { snapshotSchema, readPublicSnapshot } from "../src/lib/public-snapshot.ts";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
// Stable UUIDs for rows Supabase has no UUID for, so a repeated import gives identical results.
const stableId = (seed) =>
  sha256(seed)
    .slice(0, 32)
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const isTime = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(value);
// Canonical JSON: sorted keys and timestamps as UTC ISO, so source and target formats compare equal.
export const canon = (value) =>
  JSON.stringify(value, (_key, v) => {
    if (isTime(v)) return new Date(v).toISOString();
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, v[k]]),
      );
    return v;
  });

// Each source read is one SQL statement returning one JSON value.
async function readSource(source) {
  const all = (table, order = "1") =>
    source(`select coalesce(json_agg(t order by ${order}), '[]') from ${table} t;`);
  return {
    staff: await all("private.staff", "email"),
    users: await source(
      "select coalesce(json_agg(json_build_object('id', id, 'email', lower(email)) order by id), '[]') from auth.users;",
    ),
    content: await all("private.content", "id"),
    publications: await all("private.content_publications", "id"),
    live: await all("private.live_content", "content_id"),
    contentMedia: await all("private.content_media", "content_id, ordinal"),
    publicationMedia: await all("private.publication_media", "publication_id, ordinal"),
    media: await all("private.media", "id"),
    reports: await source(
      `select coalesce(json_agg(json_build_object('id', p.id, 'payload', private.finance_payload(p.id),
         'published_by', p.published_by, 'published_at', p.published_at) order by lf.term_id), '[]')
       from private.live_finance lf join private.finance_publications p on p.id = lf.publication_id;`,
    ),
    drafts: await all("private.finance_drafts", "term_id"),
    audit: await all("private.audit", "id"),
    snapshot: await source("select private.public_snapshot();"),
  };
}

// Pure transformation from Supabase rows to Neon rows (Phase 1 mapping table).
export function buildImport(src, readMedia) {
  const staff = [];
  const staffOf = new Map();
  for (const s of src.staff) {
    const id = s.user_id ?? stableId(`staff:${s.email}`);
    // Unbound: each person is linked to Google by email at first sign-in and enrols again.
    staff.push({ id, email: s.email, role: s.role, capabilities: [], active: s.active });
    if (s.user_id) staffOf.set(s.user_id, id);
  }
  const emails = new Map(src.users.map((u) => [u.id, u.email]));
  // Former staff who authored records keep their identity as inactive editors.
  const actor = (userId, nullable = false) => {
    if (userId == null) return null;
    if (staffOf.has(userId)) return userId;
    const email = emails.get(userId);
    if (!email || staff.some((s) => s.email === email)) {
      if (nullable) return null;
      throw new Error(`Record author ${userId} has no importable staff identity`);
    }
    staff.push({ id: userId, email, role: "editor", capabilities: [], active: false });
    staffOf.set(userId, userId);
    return userId;
  };
  const content = src.content.map((r) => {
    const up = upgradeContent(r);
    return {
      id: r.id,
      kind: r.kind,
      slug: r.slug,
      title: r.title,
      payload: up.payload,
      version: r.version,
      status: r.status,
      updated_by: actor(r.updated_by),
      updated_at: r.updated_at,
    };
  });
  const publications = src.publications.map((r) => ({
    id: r.id,
    content_id: r.content_id,
    kind: r.kind,
    slug: r.slug,
    title: r.title,
    payload: upgradeContent(r).payload,
    version: r.version,
    published_by: actor(r.published_by),
    published_at: r.published_at,
    reason: r.reason,
  }));
  const media = src.media.map((m) => {
    // In-flight Supabase states have no Neon equivalent; finish or cancel them in Supabase first.
    if (!["pending", "ready"].includes(m.status))
      throw new Error(
        `Media ${m.id} is ${m.status}; finish or cancel it in Supabase before importing`,
      );
    if (!m.rights_confirmed) throw new Error(`Media ${m.id} has no rights confirmation`);
    const original = readMedia("cms-originals", m.original_path);
    const derivative = readMedia("cms-derivatives", m.derivative_path);
    if (!original || !derivative)
      throw new Error(`Media ${m.id} files are missing from the backup`);
    return {
      row: {
        id: m.id,
        uploaded_by: actor(m.uploaded_by),
        alt: m.alt,
        caption: m.caption,
        width: m.width,
        height: m.height,
        original_key: `originals/${m.id}`,
        original_sha256: sha256(original),
        original_bytes: original.length,
        derivative_key: `derivatives/${m.id}.webp`,
        derivative_sha256: sha256(derivative),
        derivative_bytes: derivative.length,
        rights_confirmed: true,
        status: m.status === "ready" ? "approved" : "pending",
        approved_by: m.status === "ready" ? actor(m.approved_by) : null,
        approved_at: m.status === "ready" ? m.approved_at : null,
        created_at: m.created_at,
      },
      files: [
        [`originals/${m.id}`, original],
        [`derivatives/${m.id}.webp`, derivative],
      ],
    };
  });
  // Reports name events by their live publication, as fin.report_payload does (migration 0012).
  const liveRecords = src.live.map((l) => {
    const p = src.publications.find((x) => x.id === l.publication_id);
    return upgradeContent({
      id: p.content_id,
      kind: p.kind,
      slug: p.slug,
      title: p.title,
      payload: p.payload,
    });
  });
  const reports = [];
  const reportPublications = [];
  for (const r of src.reports) {
    const converted = convertLegacyReport(r.payload, liveRecords);
    const approver = actor(r.published_by);
    reports.push({
      id: r.id,
      basis: "imported_historical",
      label: converted.label,
      version: 1,
      payload: converted.payload,
      prepared_at: r.published_at,
      approved_by: approver,
      approved_at: r.published_at,
    });
    for (const status of ["pending", "published"])
      reportPublications.push({
        report_id: r.id,
        status,
        job_ref: "supabase-import",
        changed_by: approver,
        changed_at: r.published_at,
      });
  }
  const notes = src.drafts.map((d) => ({
    id: stableId(`draft:${d.term_id}`),
    label: legacyTermLabel(d.term_id),
    payload: d.payload,
    imported_at: d.updated_at,
  }));
  const audit = src.audit.map((a) => ({
    id: a.id,
    actor_staff_id: actor(a.actor_id, true),
    action: a.action,
    record_id: a.record_id,
    detail: a.detail,
    created_at: a.created_at,
  }));
  if (!staff.some((s) => s.role === "owner" && s.active))
    throw new Error("No active owner to import");
  const tables = [
    ["app.staff", staff],
    ["app.content", content],
    ["app.content_publication", publications],
    [
      "app.live_content",
      src.live.map(({ content_id, publication_id, kind, slug }) => ({
        content_id,
        publication_id,
        kind,
        slug,
      })),
    ],
    ["app.media", media.map((m) => m.row)],
    ["app.content_media", src.contentMedia],
    ["app.publication_media", src.publicationMedia],
    ["fin.report", reports],
    ["fin.report_publication", reportPublications],
    ["fin.legacy_draft_note", notes],
    ["app.audit", audit],
  ];
  const files = media.flatMap((m) => m.files);
  const checksum = sha256(
    canon({ tables, files: files.map(([key, bytes]) => [key, sha256(bytes)]) }),
  );
  return { tables, files, checksum };
}

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const readBack = async (target, table, columns) =>
  (
    await target.query(
      `select coalesce(jsonb_agg(jsonb_build_object(${columns.map((c) => `'${c}', ${quote(c)}`).join(", ")})), '[]') as r from ${table}`,
    )
  ).rows[0].r;
const sortedCanon = (rows) => rows.map(canon).sort();

// Compares what visitors would see; report ids and approval times differ by design.
const visible = (snapshot) => ({
  content: snapshot.content,
  media: snapshot.media,
  finance: snapshot.finance.map(({ label, basis, version, payload }) => ({
    label,
    basis,
    version,
    payload,
  })),
});

export async function importSupabase({ source, target, readMedia, upload, download }) {
  const src = await readSource(source);
  const plan = buildImport(src, readMedia);
  if ((await target.query("select to_regclass('ops.schema_migration') as t")).rows[0].t)
    throw new Error("Import target must be an empty database");
  await applyMigrations(target);
  await target.query("begin");
  try {
    // Table rules stay on, so the finance triggers check every imported report and publication.
    for (const [table, rows] of plan.tables) {
      if (!rows.length) continue;
      const columns = Object.keys(rows[0]).map(quote).join(", ");
      const identity = table === "app.audit" ? "overriding system value" : "";
      await target.query(
        `insert into ${table} (${columns}) ${identity} select ${columns} from jsonb_populate_recordset(null::${table}, $1::jsonb)`,
        [JSON.stringify(rows)],
      );
    }
    await target.query(
      "select setval(pg_get_serial_sequence('app.audit', 'id'), coalesce(max(id), 0) + 1, false) from app.audit",
    );
    // Supabase checked content with its own rules; every row must also pass Neon's.
    await target.query("select app.validate_content(kind, slug, title, payload) from app.content");
    await target.query(
      "select app.validate_content(kind, slug, title, payload) from app.content_publication",
    );
    for (const [table, rows] of plan.tables) {
      if (!rows.length) continue;
      const back = await readBack(target, table, Object.keys(rows[0]));
      if (canon(sortedCanon(back)) !== canon(sortedCanon(rows)))
        throw new Error(`Imported ${table} does not match the source`);
    }
    const neon = (await target.query("select pub.public_snapshot() as s")).rows[0].s;
    readPublicSnapshot(snapshotSchema.parse(neon));
    if (canon(visible(neon)) !== canon(visible(upgradeSnapshot(src.snapshot))))
      throw new Error("The Neon public snapshot differs from the Supabase public snapshot");
    for (const [key, bytes] of plan.files) {
      await upload(key, bytes);
      if (sha256(await download(key)) !== sha256(bytes))
        throw new Error(`R2 object ${key} does not match`);
    }
    await target.query("commit");
  } catch (error) {
    await target.query("rollback");
    throw error;
  }
  return {
    checksum: plan.checksum,
    counts: Object.fromEntries(plan.tables.map(([t, r]) => [t, r.length])),
    files: plan.files.length,
  };
}

const execFileAsync = promisify(execFile);
const wrangler = (args) =>
  execFileAsync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "r2", "object", ...args, "--remote"],
    {
      timeout: 120000,
      encoding: "buffer",
      maxBuffer: 64 * 1024 * 1024,
    },
  );

if (isMain(import.meta.url))
  await main(async () => {
    const [flag, bucket] = process.argv.slice(2);
    if (flag !== "--r2-bucket" || !bucket)
      throw new Error("Missing import arguments: --r2-bucket BUCKET");
    const privateKey = await readFile(required(process.env, "RESTORE_PRIVATE_KEY_FILE"), "utf8");
    const indexKey = await readFile(required(process.env, "RESTORE_INDEX_KEY_FILE"), "utf8");
    const drive = await driveClient(process.env);
    const newest = await checkStale(drive, indexKey);
    const files = await drive.list();
    const index =
      files.find(
        (file) => file.appProperties.kind === "index" && file.appProperties.runId === newest.id,
      ) || files.find((file) => file.name === `${newest.id}-complete.json`);
    if (!index) throw new Error("Completed recovery index missing");
    const recovery = await recover(drive, index.id, privateKey, indexKey);
    assertRecoveryPoint(recovery.manifest, newest);
    const byPath = new Map(
      recovery.manifest.media.map((m) => [`${m.bucket}/${m.path}`, recovery.values.get(m.fileId)]),
    );
    const target = new pg.Client({ connectionString: required(process.env, "IMPORT_TARGET_URL") });
    const scratch = await mkdtemp(join(tmpdir(), "demolay-import-"));
    await target.connect();
    try {
      let result, failure;
      // The drill hides container errors; the import keeps its own message (it names no secrets).
      await localDrill(recovery, undefined, async ({ query }) => {
        result = await importSupabase({
          source: (text) => query(text),
          target,
          readMedia: (bucket, path) => byPath.get(`${bucket}/${path}`),
          upload: async (key, bytes) => {
            const file = join(scratch, "object");
            await writeFile(file, bytes, { mode: 0o600 });
            await wrangler(["put", `${bucket}/${key}`, "--file", file]);
          },
          download: async (key) => (await wrangler(["get", `${bucket}/${key}`, "--pipe"])).stdout,
        }).catch((error) => {
          failure = error;
        });
      });
      if (failure) throw failure;
      console.log(
        `Import verified. Checksum ${result.checksum}; ${result.files} media files; counts ${JSON.stringify(result.counts)}`,
      );
    } finally {
      await target.end();
      await rm(scratch, { recursive: true, force: true });
    }
  });
