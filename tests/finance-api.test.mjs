// Finance routes end to end on real PostgreSQL: the admin Worker handler, the SQL gate, the ledger
// triggers and an in-memory KV namespace. Skipped unless NEON_TEST_DATABASE_URL is set.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import pg from "pg";
import { makeSignature } from "better-auth/crypto";
import { createTestDatabase } from "../db/tests/pg-setup.mjs";
import { financeRoutes, receiptType } from "../src/server/finance-api.ts";
import { readPublicSnapshot, snapshotSchema } from "../src/lib/public-snapshot.ts";
import { manilaDate } from "../src/lib/chapter-events.ts";
import { handleStaffApi } from "../src/server/staff-auth.ts";

const serverUrl = process.env.NEON_TEST_DATABASE_URL;
const origin = "http://localhost:8787";
const secret = "synthetic-test-secret-that-is-long-enough-000000";
const csrf = "c".repeat(64);
const tokens = {
  owner: "finance-owner-session-token-0001",
  treasurer: "finance-treasurer-session-tok-01",
  reviewer: "finance-reviewer-session-token-1",
  editor: "finance-editor-session-token-001",
};
let setup;
let env;

const bucket = new Map();
const MEDIA = {
  async put(key, value) {
    bucket.set(key, new Uint8Array(value));
  },
  async get(key, type) {
    assert.equal(type, "stream");
    const value = bucket.get(key);
    return value ? new Blob([value]).stream() : null;
  },
  async delete(key) {
    assert.equal(typeof key, "string", "KV deletes one key at a time");
    bucket.delete(key);
  },
};

// Signed-in staff with an enrolled authenticator and a fresh authenticator check.
async function signIn(n, name, role, capabilities) {
  const sql = (text, params) => setup.owner.query(text, params);
  const email = `${name}@example.test`;
  await sql("insert into app.staff(email, role, capabilities) values ($1, $2, $3)", [
    email,
    role,
    capabilities,
  ]);
  await sql(
    `insert into auth."user"(id,name,email,"emailVerified","twoFactorEnabled") values ($1,$2,$3,true,true)`,
    [`u${n}`, name, email],
  );
  await sql(
    `insert into auth.account(id,"accountId","providerId","userId") values ($1,$2,'google',$3)`,
    [`a${n}`, `100${n}`, `u${n}`],
  );
  await sql(
    `insert into auth."twoFactor"(id,secret,"backupCodes","userId",verified) values ($1,'x','x',$2,true)`,
    [`t${n}`, `u${n}`],
  );
  await sql(
    `insert into auth.session(id,token,"userId","expiresAt") values ($1,$2,$3,now()+interval '8 hours')`,
    [`s${n}`, tokens[name], `u${n}`],
  );
  const admin = new pg.Client({ connectionString: setup.adminUrl });
  await admin.connect();
  await admin.query("select app.begin_session($1)", [tokens[name]]);
  await admin.query("select app.record_mfa($1, $2)", [
    tokens[name],
    Math.floor(Date.now() / 30000),
  ]);
  await admin.end();
}

before(async () => {
  if (!serverUrl) return;
  setup = await createTestDatabase(serverUrl);
  await signIn(1, "owner", "owner", []);
  await signIn(2, "treasurer", "editor", ["treasurer"]);
  await signIn(3, "reviewer", "editor", ["financial_reviewer"]);
  await signIn(4, "editor", "editor", []);
  env = {
    APP_ORIGIN: origin,
    BETTER_AUTH_SECRET: secret,
    GOOGLE_CLIENT_ID: "synthetic-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "synthetic-client-secret",
    DATABASE_URL_AUTH: setup.authUrl,
    DATABASE_URL_ADMIN: setup.adminUrl,
  };
});
after(async () => {
  if (setup) await setup.drop();
});

async function send(who, path, body, routes = financeRoutes({ MEDIA })) {
  const token = tokens[who];
  const cookie = `demolay.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}; demolay-csrf=${csrf}`;
  const headers = new Headers({ cookie });
  if (body !== undefined) {
    headers.set("origin", origin);
    headers.set("x-csrf-token", csrf);
    if (!(body instanceof FormData)) headers.set("content-type", "application/json");
  }
  return handleStaffApi(
    new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    }),
    env,
    undefined,
    (connectionString) => new pg.Pool({ connectionString }),
    routes,
  );
}
async function ok(who, path, body) {
  const response = await send(who, path, body);
  const text = await response.text();
  assert.equal(response.status, 200, `${who} ${path}: ${text}`);
  return JSON.parse(text);
}
const receipt = (entryId, bytes = new TextEncoder().encode("%PDF-1.7\n%synthetic\n")) => {
  const data = new FormData();
  data.set("file", new File([bytes], "receipt.pdf", { type: "application/pdf" }));
  data.set("entryId", entryId);
  return data;
};
const key = (label) => `test-${label}-${"0".repeat(16)}`;
// Direct calls to the content functions, which the content API tests already cover end to end.
async function db(fn, ...args) {
  const client = new pg.Client({ connectionString: setup.adminUrl });
  await client.connect();
  try {
    const sql = `select app.${fn}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`;
    return (await client.query(sql, args)).rows[0].r;
  } finally {
    await client.end();
  }
}
const eventPayload = (iso) => ({
  iso,
  time: "6:00 PM",
  place: "Naga City",
  state: "planned",
  host: "Chapter",
  lead: "Master Councilor",
  summary: "Public installation.",
  sections: [{ id: "programme", title: "Programme", paragraphs: ["Opening."] }],
});
async function event(slug, iso, publish) {
  const draft = await db(
    "save_content",
    tokens.owner,
    null,
    "event",
    slug,
    "Installation",
    eventPayload(iso),
    [],
    null,
  );
  const submitted = await db(
    "transition_content",
    tokens.owner,
    draft.id,
    draft.version,
    "submit",
    "",
  );
  if (!publish) return submitted;
  return db(
    "transition_content",
    tokens.owner,
    draft.id,
    submitted.version,
    "publish",
    "Approved for release",
  );
}

test("receipt types come from file contents", () => {
  assert.equal(receiptType(new TextEncoder().encode("%PDF-1.4")), "application/pdf");
  assert.equal(receiptType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(receiptType(new TextEncoder().encode("<html>")), undefined);
});

test("finance ledger on real PostgreSQL", { skip: !serverUrl }, async () => {
  // Only owners and finance roles reach the ledger.
  assert.equal((await send("editor", "/api/admin/finance")).status, 403);

  const term = await ok("owner", "/api/admin/finance/term", {
    label: "2026 Term",
    startsOn: "2026-01-01",
    openingCentavos: 500_000,
  });
  assert.equal(term.opening_basis, "verified_initial");
  // Owner-only setup is refused for the treasurer.
  assert.equal(
    (
      await send("treasurer", "/api/admin/finance/account", {
        name: "Cash box",
        kind: "cash",
        active: true,
      })
    ).status,
    403,
  );
  await ok("owner", "/api/admin/finance/account", { name: "Cash box", kind: "cash", active: true });

  const installation = await event("installation-night", "2026-03-14", true);
  const project = await ok("treasurer", "/api/admin/finance/project", {
    termId: term.id,
    title: "Installation night",
    eventContentId: installation.id,
  });
  await ok("treasurer", "/api/admin/finance/budget", {
    projectId: project.id,
    amountCentavos: 200_000,
    reason: "Venue and food",
  });
  // The proposer cannot approve their own budget; the owner can.
  assert.equal(
    (
      await send("treasurer", "/api/admin/finance/budget/approve", {
        projectId: project.id,
        reason: "Approved",
      })
    ).status,
    403,
  );
  await ok("owner", "/api/admin/finance/budget/approve", {
    projectId: project.id,
    reason: "Approved at the meeting",
  });

  const expense = {
    idempotencyKey: key("expense"),
    kind: "expense",
    entryDate: "2026-03-01",
    amountCentavos: 75_000,
    description: "Venue deposit",
    projectId: project.id,
  };
  const entry = await ok("treasurer", "/api/admin/finance/entry", expense);
  assert.equal(entry.direction, "out");
  // A retried save returns the same entry; another person reusing the key is refused.
  assert.equal((await ok("treasurer", "/api/admin/finance/entry", expense)).id, entry.id);
  assert.equal((await send("owner", "/api/admin/finance/entry", expense)).status, 409);
  assert.equal(
    (
      await send("treasurer", "/api/admin/finance/entry", {
        ...expense,
        idempotencyKey: key("outside"),
        entryDate: "2025-06-01",
      })
    ).status,
    400,
    "dates outside every term are refused",
  );

  // Receipts: stored privately, downloaded as attachments only.
  assert.equal(
    (
      await send(
        "treasurer",
        "/api/admin/finance/receipt",
        receipt(entry.id, new Uint8Array([1, 2])),
      )
    ).status,
    400,
  );
  const stored = await ok("treasurer", "/api/admin/finance/receipt", receipt(entry.id));
  assert.equal(stored.content_type, "application/pdf");
  assert.ok(bucket.has(`receipts/${stored.id}`));
  const download = await send("reviewer", `/api/admin/finance/receipt?id=${stored.id}`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("content-disposition"), "attachment; filename=receipt");
  assert.equal(download.headers.get("content-security-policy"), "sandbox");
  assert.match(await download.text(), /^%PDF-/);
  assert.equal((await send("editor", `/api/admin/finance/receipt?id=${stored.id}`)).status, 403);

  // The recorder cannot verify their own entry; two reviewers at once: exactly one wins.
  const review = { entryId: entry.id, decision: "verified" };
  assert.equal((await send("treasurer", "/api/admin/finance/entry/review", review)).status, 403);
  const results = await Promise.all([
    send("owner", "/api/admin/finance/entry/review", review),
    send("reviewer", "/api/admin/finance/entry/review", review),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], "one review succeeds");

  // A reversal undoes the verified entry once it is verified itself.
  const reversal = await ok("treasurer", "/api/admin/finance/entry", {
    idempotencyKey: key("reversal"),
    kind: "reversal",
    entryDate: "2026-03-02",
    amountCentavos: 75_000,
    description: "Deposit returned",
    relatedEntryId: entry.id,
    reason: "Venue cancelled",
  });
  assert.equal(reversal.direction, "in");
  await ok("reviewer", "/api/admin/finance/entry/review", {
    entryId: reversal.id,
    decision: "verified",
  });

  const overview = await ok("reviewer", "/api/admin/finance");
  assert.equal(overview.term_id, term.id);
  assert.equal(overview.entries.length, 2);
  assert.deepEqual(
    overview.entries.map((e) => e.state),
    ["verified", "verified"],
  );
  assert.equal(overview.projects[0].approved_centavos, 200_000);
  assert.equal(overview.terms[0].totals.closing, 500_000, "reversal restores the balance");

  // An event linked to a project cannot be published with a date outside the project's term.
  const outing = await event("summer-outing", "2026-05-01", false);
  await ok("treasurer", "/api/admin/finance/project", {
    termId: term.id,
    title: "Summer outing",
    eventContentId: outing.id,
  });
  const moved = await db(
    "save_content",
    tokens.owner,
    outing.id,
    "event",
    "summer-outing",
    "Installation",
    eventPayload("2025-12-01"),
    [],
    outing.version,
  );
  const resubmitted = await db(
    "transition_content",
    tokens.owner,
    outing.id,
    moved.version,
    "submit",
    "",
  );
  await assert.rejects(
    db(
      "transition_content",
      tokens.owner,
      outing.id,
      resubmitted.version,
      "publish",
      "Approved for release",
    ),
    (error) => error.code === "23514",
  );

  // Closing needs a reviewed reconciliation on the end date that matches the ledger.
  const close = { termId: term.id, endsOn: "2026-06-30" };
  const reconciliation = await ok("treasurer", "/api/admin/finance/reconciliation", {
    termId: term.id,
    asOf: "2026-06-30",
    statementCentavos: 500_000,
    note: "E-wallet statement",
  });
  assert.equal(reconciliation.difference_centavos, 0);
  assert.equal((await send("owner", "/api/admin/finance/term/close", close)).status, 400);
  assert.equal(
    (await send("treasurer", "/api/admin/finance/reconciliation/review", { id: reconciliation.id }))
      .status,
    403,
  );
  await ok("reviewer", "/api/admin/finance/reconciliation/review", { id: reconciliation.id });
  assert.equal((await send("treasurer", "/api/admin/finance/term/close", close)).status, 403);
  assert.equal((await ok("owner", "/api/admin/finance/term/close", close)).status, "closed");

  // The treasurer prepares; a different reviewer approves, exactly once.
  const report = await ok("treasurer", "/api/admin/finance/report", { termId: term.id });
  const approve = { reportId: report.id };
  assert.equal((await send("treasurer", "/api/admin/finance/report/approve", approve)).status, 403);
  const approvals = await Promise.all([
    send("owner", "/api/admin/finance/report/approve", approve),
    send("reviewer", "/api/admin/finance/report/approve", approve),
  ]);
  assert.deepEqual(approvals.map((r) => r.status).sort(), [200, 409], "one approval succeeds");
  const sql = (text, params) => setup.owner.query(text, params);
  assert.equal(
    (await sql("select count(*)::int as n from ops.publication_job where reason = 'finance'"))
      .rows[0].n,
    1,
  );
  const published = (await sql("select payload from pub.finance_report")).rows;
  assert.equal(published.length, 1);
  assert.equal(
    published[0].payload.projects.find((p) => p.event)?.event.slug,
    "installation-night",
  );
  assert.equal(published[0].payload.expenses.length, 1, "verified lines only");
  // A report names the event's live publication, never an unpublished edit.
  await sql("begin");
  await sql("update app.content set title = 'Unpublished rename' where id = $1", [installation.id]);
  const payload = (await sql("select fin.report_payload($1) as p", [term.id])).rows[0].p;
  await sql("rollback");
  assert.equal(payload.projects.find((p) => p.event)?.event.title, "Installation");

  // The publisher's snapshot is exactly what the visitor build reads.
  await sql("begin");
  await sql("set local role app_publisher");
  const snapshot = (await sql("select pub.public_snapshot() as r")).rows[0].r;
  await sql("rollback");
  const visitor = readPublicSnapshot(snapshotSchema.parse(snapshot));
  assert.deepEqual(
    visitor.reports.map((r) => [r.slug, r.totals.closing]),
    [["2026-term", 500_000]],
  );
  assert.deepEqual(
    visitor.events.map((e) => e.slug),
    ["installation-night"],
    "only published events",
  );

  // A report that names an event keeps that event from being archived until it is withdrawn.
  const live = (await sql("select version from app.content where id = $1", [installation.id]))
    .rows[0];
  await assert.rejects(
    db(
      "transition_content",
      tokens.owner,
      installation.id,
      live.version,
      "archive",
      "Event cancelled",
    ),
    (error) => error.code === "23514",
  );
  await sql("select ops.record_report_publication($1, 'published', 'job-1')", [report.id]);
  const withdraw = { reportId: report.id, reason: "Figures under review" };
  assert.equal(
    (await send("reviewer", "/api/admin/finance/report/withdraw", withdraw)).status,
    403,
  );
  await ok("owner", "/api/admin/finance/report/withdraw", withdraw);
  assert.equal((await sql("select count(*)::int as n from pub.finance_report")).rows[0].n, 0);
  await db(
    "transition_content",
    tokens.owner,
    installation.id,
    live.version,
    "archive",
    "Event cancelled",
  );
  const latest = await ok("reviewer", "/api/admin/finance");
  assert.deepEqual(
    [latest.reports[0].publication, latest.reconciliations[0].reviewed],
    ["withdrawn", true],
  );
});

test(
  "an open term is reported as progress until its final report",
  { skip: !serverUrl },
  async () => {
    const sql = (text, params) => setup.owner.query(text, params);
    const api = (path) => `/api/admin/finance/${path}`;
    const term = await ok("owner", api("term"), {
      label: "2026 Second Term",
      startsOn: "2026-07-01",
    });
    const entry = async (amountCentavos, entryDate, verify = true) => {
      const row = await ok("treasurer", api("entry"), {
        idempotencyKey: crypto.randomUUID(),
        kind: "dues",
        entryDate,
        amountCentavos,
        description: `Dues of ${amountCentavos}`,
      });
      if (verify)
        await ok("reviewer", api("entry/review"), { entryId: row.id, decision: "verified" });
      return row;
    };
    const prepare = (reason) => ok("treasurer", api("report"), { termId: term.id, reason });
    const approve = (id, who = "reviewer") => send(who, api("report/approve"), { reportId: id });
    const publish = async (id) => {
      assert.equal((await approve(id)).status, 200);
      await sql("select ops.record_report_publication($1, 'published', 'job')", [id]);
    };
    const live = async () => {
      const { snapshot } = (await sql("select pub.public_snapshot() as snapshot")).rows[0];
      return readPublicSnapshot(snapshotSchema.parse(snapshot)).reports.find(
        (r) => r.slug === "2026-second-term",
      );
    };

    // Only verified entries count, and the report carries today's Manila date.
    await entry(1_000, "2026-07-02");
    const unchecked = await entry(7_000, "2026-07-03", false);
    assert.equal((await send("reviewer", api("report"), { termId: term.id })).status, 403);
    const first = await prepare();
    assert.equal((await approve(first.id, "treasurer")).status, 403, "independent approval");
    assert.equal(await live(), undefined, "not public before approval");
    await publish(first.id);
    const shown = await live();
    assert.deepEqual(
      [shown.as_of, shown.term.ends_on, shown.income.length, shown.totals.income],
      [manilaDate(), null, 1, 1_000],
    );

    // Updates need no typed reason and replace the earlier one.
    await ok("reviewer", api("entry/review"), { entryId: unchecked.id, decision: "verified" });
    assert.equal((await live()).totals.income, 1_000, "a report stays frozen");
    const second = await prepare();
    await publish(second.id);
    assert.equal((await live()).totals.income, 8_000);

    // Withdrawing never brings an older progress report back.
    const withdraw = (reportId) =>
      ok("owner", api("report/withdraw"), { reportId, reason: "Figures under review" });
    await withdraw(second.id);
    assert.equal(await live(), undefined);
    const third = await prepare();
    await publish(third.id);
    assert.equal((await live()).totals.income, 8_000, "a new report returns the term");

    // A verified entry dated in the future blocks the report.
    await sql("begin");
    const future = await sql(
      `insert into fin.entry(term_id, account_id, entry_date, direction, kind, amount_centavos,
         description, idempotency_key, created_by) select $1, a.id, '2999-01-01', 'in', 'dues', 1, 'Future',
         'future-entry-key-0001', s.id from fin.account a, app.staff s
         where a.active and s.email = 'treasurer@example.test' returning id`,
      [term.id],
    );
    await sql(
      `insert into fin.entry_review(entry_id, decision, reviewer_id)
         select $1, 'verified', id from app.staff where email = 'reviewer@example.test'`,
      [future.rows[0].id],
    );
    await assert.rejects(
      sql("select fin.prepare_report($1, $2, null)", [tokens.treasurer, term.id]),
      /dated after this report/,
    );
    await sql("rollback");

    // Closing blocks a waiting progress report; the live one stays until the final report.
    const waiting = await prepare();
    const onHome = async () => {
      const { rows } = await sql("select app.work_summary($1) as work", [tokens.owner]);
      return rows[0].work.finance.items.some((item) => item.id === waiting.id);
    };
    assert.equal(await onHome(), true, "Home asks an owner to review it");
    const reconciliation = await ok("treasurer", api("reconciliation"), {
      termId: term.id,
      asOf: "2026-12-31",
      statementCentavos: 508_000,
    });
    await ok("reviewer", api("reconciliation/review"), { id: reconciliation.id });
    await ok("owner", api("term/close"), { termId: term.id, endsOn: "2026-12-31" });
    assert.equal((await approve(waiting.id)).status, 400);
    assert.equal(await onHome(), false, "Home does not ask for a review that is refused");
    assert.ok((await live()).as_of, "still shown as progress");
    const final = await prepare();
    await publish(final.id);
    const finished = await live();
    assert.deepEqual([finished.as_of, finished.term.ends_on], [undefined, "2026-12-31"]);
    assert.equal(
      (await send("treasurer", api("report"), { termId: term.id })).status,
      400,
      "a correction of the final report needs a reason",
    );
    await withdraw(final.id);
    assert.equal(await live(), undefined, "no progress report returns for a closed term");
    const reasons = (await ok("reviewer", "/api/admin/finance")).reports.map(
      (r) => r.correction_reason,
    );
    assert.deepEqual(reasons, [
      "Final report",
      "Progress update",
      "Progress update",
      "Progress update",
      null,
    ]);
  },
);

test("receipt uploads fail closed without storage", { skip: !serverUrl }, async () => {
  const response = await send(
    "treasurer",
    "/api/admin/finance/receipt",
    receipt(crypto.randomUUID()),
    financeRoutes({}),
  );
  assert.equal(response.status, 503);
});
