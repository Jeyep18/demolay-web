// Phase 7 publisher on real PostgreSQL, connected as the app_publisher login with a stub R2
// downloader. Skipped unless NEON_TEST_DATABASE_URL is set.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { createTestDatabase } from "../db/tests/pg-setup.mjs";
import { collect, fetchMedia, recordOutcome, writeSnapshot } from "../scripts/neon-publisher.mjs";

const serverUrl = process.env.NEON_TEST_DATABASE_URL;
const photo = new TextEncoder().encode("RIFF synthetic webp");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
let setup;
let publisher;
let root;
const ids = { media: randomUUID(), report: randomUUID() };

const payload = {
  term: { label: "2025 Term B", starts_on: "2025-07-01", ends_on: "2025-12-31" },
  totals: { opening: 100000, income: 50000, expenses: 20000, closing: 130000 },
  projects: [],
  income: [],
  expenses: [],
};

before(async () => {
  if (!serverUrl) return;
  setup = await createTestDatabase(serverUrl);
  const sql = (text, params) => setup.owner.query(text, params);
  const staff = (
    await sql(
      "insert into app.staff(email, role, capabilities) values ('owner@example.test','owner','{}') returning id",
    )
  ).rows[0].id;
  const content = (
    await sql(
      `insert into app.content(kind, slug, title, payload, status, updated_by)
       values ('article','welcome','Welcome', $1, 'published', $2) returning id`,
      [{ date: "2025-08-01", kicker: "News", excerpt: "Hello.", body: ["Welcome."] }, staff],
    )
  ).rows[0].id;
  const publication = (
    await sql(
      `insert into app.content_publication(content_id, kind, slug, title, payload, version, published_by, reason)
       select id, kind, slug, title, payload, 1, $2, 'Synthetic publication' from app.content where id = $1 returning id`,
      [content, staff],
    )
  ).rows[0].id;
  await sql(
    "insert into app.live_content(content_id, publication_id, kind, slug) values ($1, $2, 'article', 'welcome')",
    [content, publication],
  );
  await sql(
    `insert into app.media(id, uploaded_by, alt, caption, width, height, original_key, original_sha256,
       derivative_key, derivative_sha256, rights_confirmed, status, approved_by, approved_at,
       original_bytes, derivative_bytes)
     values ($1, $2, 'Members', '', 10, 10, 'originals/x', $3, $4, $3, true, 'approved', $2, now(), 19, 19)`,
    [ids.media, staff, hash(photo), `derivatives/${ids.media}.webp`],
  );
  await sql("insert into app.publication_media values ($1, $2, 1)", [publication, ids.media]);
  await sql(
    `insert into fin.report(id, basis, label, version, payload, approved_by, approved_at)
     values ($1, 'imported_historical', '2025 Term B', 1, $2, $3, now())`,
    [ids.report, payload, staff],
  );
  await sql("insert into fin.report_publication(report_id, status) values ($1, 'pending')", [
    ids.report,
  ]);
  await sql("insert into ops.publication_job(reason) values ('content'), ('finance')");
  publisher = new pg.Client({ connectionString: setup.publisherUrl });
  await publisher.connect();
  root = await mkdtemp(join(tmpdir(), "publisher-"));
  await mkdir(join(root, "src/data"), { recursive: true });
});
after(async () => {
  await publisher?.end();
  if (setup) await setup.drop();
  if (root) await rm(root, { recursive: true, force: true });
});

const status = async () =>
  (await setup.owner.query("select id::int, status from ops.publication_job order by id")).rows;
const reportStatus = async () =>
  (
    await setup.owner.query(
      "select status from fin.report_publication where report_id = $1 order by id desc limit 1",
      [ids.report],
    )
  ).rows[0].status;

test(
  "publisher exports the approved snapshot and packages verified photos",
  { skip: !serverUrl },
  async () => {
    const run = await collect(publisher);
    assert.deepEqual(run.jobs, [1, 2]);
    assert.deepEqual(run.reports, [ids.report]);
    assert.equal(run.snapshot.revision, 2);
    assert.deepEqual(
      run.snapshot.content.map((item) => item.slug),
      ["welcome"],
    );
    assert.deepEqual(run.snapshot.media[0].public_path, `${ids.media}.webp`);
    assert.deepEqual(
      run.snapshot.finance.map((report) => report.label),
      ["2025 Term B"],
    );

    await writeSnapshot(run.snapshot, root);
    const written = JSON.parse(
      await readFile(join(root, "src/data/published-content.json"), "utf8"),
    );
    assert.deepEqual(written, run.snapshot);

    // A tampered derivative never reaches the package.
    const tampered = async (_key, file) => writeFile(file, "tampered");
    await assert.rejects(fetchMedia(run.media, tampered, root), /does not match/);
    await assert.rejects(readFile(join(root, `public/images/cms/${ids.media}.webp`)));

    const requested = [];
    const download = async (key, file) => {
      requested.push(key);
      await writeFile(file, photo);
    };
    assert.equal(await fetchMedia(run.media, download, root), 1);
    assert.deepEqual(requested, [`derivatives/${ids.media}.webp`]);
    // Unchanged photos are not downloaded again.
    assert.equal(await fetchMedia(run.media, download, root), 0);
  },
);

test("a failed build leaves jobs retryable and reports pending", { skip: !serverUrl }, async () => {
  const run = await collect(publisher);
  await recordOutcome(publisher, run, false, "test-run-1");
  assert.deepEqual(await status(), [
    { id: 1, status: "failure" },
    { id: 2, status: "failure" },
  ]);
  assert.equal(await reportStatus(), "pending");
  assert.deepEqual((await collect(publisher)).jobs, [1, 2]);
});

test(
  "success confirms collected work; later work stays pending",
  { skip: !serverUrl },
  async () => {
    const run = await collect(publisher);
    await setup.owner.query("insert into ops.publication_job(reason) values ('manual')");
    assert.deepEqual(await recordOutcome(publisher, run, true, "test-run-2"), []);
    assert.deepEqual(await status(), [
      { id: 1, status: "success" },
      { id: 2, status: "success" },
      { id: 3, status: "pending" },
    ]);
    assert.equal(await reportStatus(), "published");
    const next = await collect(publisher);
    assert.deepEqual(next.jobs, [3]);
    assert.deepEqual(next.reports, []);
    assert.deepEqual(
      next.snapshot.finance.map((report) => report.label),
      ["2025 Term B"],
    );
  },
);

test(
  "the publisher login cannot read private tables or change content",
  { skip: !serverUrl },
  async () => {
    await assert.rejects(publisher.query("select * from app.media"), { code: "42501" });
    await assert.rejects(publisher.query("select * from fin.entry"), { code: "42501" });
    await assert.rejects(publisher.query("delete from ops.publication_job"), { code: "42501" });
  },
);
