// Phase 10: Supabase-to-Neon import. The Supabase side is the repository schema on PGlite with
// fictional data; the Neon side is a fresh PostgreSQL 17 database; the media store is in memory.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../db/tests/pg-setup.mjs";
import { importSupabase } from "../scripts/neon-import.mjs";

const serverUrl = process.env.NEON_TEST_DATABASE_URL;
const targets = [];
after(async () => {
  for (const target of targets) await target.drop();
});

const OWNER = "00000000-0000-4000-8000-000000000001";
const EDITOR = "00000000-0000-4000-8000-000000000002";
const FORMER = "00000000-0000-4000-8000-000000000003";
const EVENT = "10000000-0000-4000-8000-000000000001";
const ARTICLE = "10000000-0000-4000-8000-000000000002";
const PUBLICATION = "20000000-0000-4000-8000-000000000001";
const READY = "30000000-0000-4000-8000-000000000001";
const PENDING = "30000000-0000-4000-8000-000000000002";
const REPORT = "40000000-0000-4000-8000-000000000001";

const eventPayload = {
  iso: "2026-03-14",
  time: "6:00 PM",
  place: "Naga City",
  state: "completed",
  termId: "2026-A",
  host: "Chapter",
  lead: "Master Councilor",
  summary: "Public installation.",
  sections: [{ id: "programme", title: "Programme", paragraphs: ["Opening."] }],
};
const article = { date: "2026-04-01", kicker: "News", excerpt: "Draft.", body: ["Text."] };

async function supabaseSource({ mediaStatus = "ready" } = {}) {
  const db = new PGlite();
  await db.exec(await readFile("supabase/tests/bootstrap.sql", "utf8"));
  for (const file of (await readdir("supabase/migrations")).sort())
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  const json = (value) => JSON.stringify(value).replaceAll("'", "''");
  await db.exec(`
    insert into auth.users(id, email) values ('${OWNER}', 'owner@example.org'),
      ('${EDITOR}', 'editor@example.org'), ('${FORMER}', 'former@example.org');
    insert into private.staff(email, user_id, role) values ('owner@example.org', '${OWNER}', 'owner'),
      ('editor@example.org', '${EDITOR}', 'editor');
    insert into private.staff(email, role, active) values ('invited@example.org', 'editor', true);
    insert into private.content(id, kind, slug, title, payload, version, status, updated_by)
      values ('${EVENT}', 'event', 'installation-night', 'Installation', '${json(eventPayload)}', 2, 'published', '${OWNER}'),
             ('${ARTICLE}', 'article', 'draft-news', 'Draft news', '${json(article)}', 1, 'draft', '${FORMER}');
    insert into private.content_publications(id, content_id, kind, slug, title, payload, version, published_by, reason)
      values ('${PUBLICATION}', '${EVENT}', 'event', 'installation-night', 'Installation', '${json(eventPayload)}', 2, '${OWNER}', 'Approved for release');
    insert into private.live_content values ('${EVENT}', '${PUBLICATION}', 'event', 'installation-night');
    insert into private.upload_receipts(id, user_id, original_path, derivative_path, width, height)
      values ('${READY}', '${EDITOR}', '${EDITOR}/${READY}.original', '${READY}.webp', 800, 600),
             ('${PENDING}', '${EDITOR}', '${EDITOR}/${PENDING}.original', '${PENDING}.webp', 800, 600);
    insert into private.media(id, uploaded_by, alt, caption, width, height, original_path, derivative_path, public_path, rights_confirmed, status, operation_id, approved_by, approved_at)
      values ('${READY}', '${EDITOR}', 'Officers on stage', '', 800, 600, '${EDITOR}/${READY}.original', '${READY}.webp',
              ${mediaStatus === "ready" ? `'${READY}.webp'` : "null"}, true, '${mediaStatus}',
              ${mediaStatus === "promoting" ? `'${PENDING}'` : "null"}, '${OWNER}', now()),
             ('${PENDING}', '${EDITOR}', 'Hall', '', 800, 600, '${EDITOR}/${PENDING}.original', '${PENDING}.webp', null, true, 'pending', null, null, null);
    insert into private.content_media values ('${EVENT}', '${READY}', 1), ('${EVENT}', '${PENDING}', 2);
    insert into private.publication_media values ('${PUBLICATION}', '${READY}', 1);
    insert into private.finance_drafts values ('2026-A', '{}', 1, '${OWNER}'), ('2026-B', '{"note": "unpublished"}', 1, '${OWNER}');
    insert into private.finance_publications(id, term_id, version, published_by, reason)
      values ('${REPORT}', '2026-A', 1, '${OWNER}', 'Term report');
    insert into private.finance_terms values ('${REPORT}', '2026-A', 2026, 'A', 500000, 0, 0);
    insert into private.finance_projects values ('${REPORT}', 'proj-1', '2026-A', 'Installation night', '${PUBLICATION}', 'installation-night', 100000, '', 'Treasurer');
    insert into private.finance_income values ('${REPORT}', 'inc-1', '2026-A', '2026-02-01', 'sponsor', 'Sponsor gift', 200000);
    insert into private.finance_expenses values ('${REPORT}', 'exp-1', 'proj-1', '2026-03-14', 'Venue', 'Hall rental', 150000, 'Treasurer');
    insert into private.live_finance values ('2026-A', '${REPORT}');
    insert into private.audit(actor_id, action, record_id) values ('${OWNER}', 'publish', '${EVENT}'), ('${FORMER}', 'save', '${ARTICLE}');
  `);
  const source = async (text) =>
    Object.values((await db.query(text.replace(/;\s*$/, ""))).rows[0])[0];
  return { db, source };
}

const files = {
  [`cms-originals/${EDITOR}/${READY}.original`]: Buffer.from("original-ready"),
  [`cms-derivatives/${READY}.webp`]: Buffer.from("derivative-ready"),
  [`cms-originals/${EDITOR}/${PENDING}.original`]: Buffer.from("original-pending"),
  [`cms-derivatives/${PENDING}.webp`]: Buffer.from("derivative-pending"),
};
const readMedia = (bucket, path) => files[`${bucket}/${path}`];
const bucket = (corrupt = "") => {
  const objects = new Map();
  return {
    objects,
    upload: async (key, bytes) => objects.set(key, key === corrupt ? Buffer.from("x") : bytes),
    download: async (key) => objects.get(key),
  };
};
const emptyTarget = async () => {
  const target = await createTestDatabase(serverUrl, { migrate: false });
  targets.push(target);
  return target;
};

test(
  "imports Supabase content, media and finance and verifies them",
  { skip: !serverUrl },
  async () => {
    const { db, source } = await supabaseSource();
    try {
      const target = await emptyTarget();
      const store = bucket();
      const result = await importSupabase({ source, target: target.owner, readMedia, ...store });
      const sql = async (text) => (await target.owner.query(text)).rows;
      assert.equal(result.files, 4);
      assert.deepEqual([...store.objects.keys()].sort(), [
        `derivatives/${READY}.webp`,
        `derivatives/${PENDING}.webp`,
        `originals/${READY}`,
        `originals/${PENDING}`,
      ]);
      // Staff keep their ids, start unbound and without finance duties; the author who left is inactive.
      assert.deepEqual(
        (
          await sql(
            "select email, role, active, user_id, capabilities from app.staff order by email",
          )
        ).map((s) => [s.email, s.role, s.active, s.user_id, s.capabilities.length]),
        [
          ["editor@example.org", "editor", true, null, 0],
          ["former@example.org", "editor", false, null, 0],
          ["invited@example.org", "editor", true, null, 0],
          ["owner@example.org", "owner", true, null, 0],
        ],
      );
      assert.equal(
        (await sql(`select id from app.staff where email = 'owner@example.org'`))[0].id,
        OWNER,
      );
      // Event payloads drop the legacy termId; ready media is approved, pending stays pending.
      const [event] = await sql(`select payload from app.content where id = '${EVENT}'`);
      assert.equal("termId" in event.payload, false);
      assert.deepEqual(
        (await sql("select id, status from app.media order by id")).map((m) => m.status),
        ["approved", "pending"],
      );
      // The live report is imported history, approved and published; the other draft is a note.
      const [report] = await sql("select basis, label, approved_by, payload from fin.report");
      assert.deepEqual(
        [report.basis, report.label, report.approved_by],
        ["imported_historical", "2026 Term A", OWNER],
      );
      assert.equal(report.payload.totals.closing, 550000);
      assert.equal(report.payload.projects[0].event.slug, "installation-night");
      assert.deepEqual(
        (await sql("select status from fin.report_publication order by id")).map((r) => r.status),
        ["pending", "published"],
      );
      assert.deepEqual(
        (await sql("select label from fin.legacy_draft_note order by label")).map((n) => n.label),
        ["2026 Term A", "2026 Term B"],
      );
      assert.equal((await sql("select count(*)::int as n from app.audit"))[0].n, 2);
      // No sign-in state is carried over.
      for (const table of ['auth."user"', "auth.session", "auth.account", 'auth."twoFactor"'])
        assert.equal((await sql(`select count(*)::int as n from ${table}`))[0].n, 0, table);

      // A second import of the same source gives the same checksum.
      const again = await importSupabase({
        source,
        target: (await emptyTarget()).owner,
        readMedia,
        ...bucket(),
      });
      assert.equal(again.checksum, result.checksum);
      await assert.rejects(
        importSupabase({ source, target: target.owner, readMedia, ...bucket() }),
        /must be an empty database/,
      );
    } finally {
      await db.close();
    }
  },
);

test(
  "refuses media in flight, missing files and a changed stored file",
  { skip: !serverUrl },
  async () => {
    const promoting = await supabaseSource({ mediaStatus: "promoting" });
    try {
      await assert.rejects(
        importSupabase({
          source: promoting.source,
          target: (await emptyTarget()).owner,
          readMedia,
          ...bucket(),
        }),
        /is promoting; finish or cancel it in Supabase/,
      );
    } finally {
      await promoting.db.close();
    }
    const { db, source } = await supabaseSource();
    try {
      await assert.rejects(
        importSupabase({
          source,
          target: (await emptyTarget()).owner,
          readMedia: () => undefined,
          ...bucket(),
        }),
        /files are missing from the backup/,
      );
      const target = await emptyTarget();
      await assert.rejects(
        importSupabase({
          source,
          target: target.owner,
          readMedia,
          ...bucket(`originals/${READY}`),
        }),
        /does not match/,
      );
      // The failed import committed nothing.
      assert.equal(
        (await target.owner.query("select count(*)::int as n from app.content")).rows[0].n,
        0,
      );
    } finally {
      await db.close();
    }
  },
);
