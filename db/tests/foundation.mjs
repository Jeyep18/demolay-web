// Executes the Neon migrations in isolated PostgreSQL (PGlite) with synthetic data only.
// Better Auth is emulated by writing its tables directly; Google, TOTP codes and HTTP are not exercised here.
import { applyMigrations } from "../migrate.mjs";
import { financeReportSchema } from "../../src/lib/cms-schema.ts";

export async function runFoundationTests(db, assert) {
  let count = 0;
  const sql = (text, params = []) => db.query(text, params);
  const one = async (text, params = []) => (await sql(text, params)).rows[0];
  const eq = (actual, expected, message) => {
    assert.deepEqual(actual, expected, message);
    count++;
  };
  const ok = (value, message) => {
    assert.ok(value, message);
    count++;
  };
  const fails = async (code, text, params = []) => {
    await assert.rejects(sql(text, params), (e) => e.code === code, `${code} expected: ${text}`);
    count++;
    await db.exec("reset role");
  };
  const su = () => db.exec("reset role");
  const as = async (role) => {
    await su();
    await db.exec(`set role ${role}`);
  };
  const step = () => Math.floor(Date.now() / 30000);

  // ---- Migration ledger ----
  eq((await applyMigrations(db)).length, 0, "re-running applies nothing");
  eq(
    (await one("select count(*)::int as n from ops.schema_migration")).n,
    14,
    "fourteen migrations recorded",
  );
  const first = "where name = '0001_schemas_roles.sql'";
  const original = (await one(`select sha256 from ops.schema_migration ${first}`)).sha256;
  await sql(`update ops.schema_migration set sha256 = repeat('0', 64) ${first}`);
  await assert.rejects(applyMigrations(db), /was modified/);
  count++;
  await sql(`update ops.schema_migration set sha256 = $1 ${first}`, [original]);

  // ---- Synthetic people (Better Auth rows written directly) ----
  const person = async (key, email, sub, verified = true) => {
    await su();
    await sql(`insert into auth."user"(id,name,email,"emailVerified") values ($1,$2,$3,$4)`, [
      `u-${key}`,
      key,
      email,
      verified,
    ]);
    await sql(
      `insert into auth.account(id,"accountId","providerId","userId") values ($1,$2,'google',$3)`,
      [`a-${key}`, sub, `u-${key}`],
    );
  };
  const openSession = async (key, token, created = "now()") => {
    await su();
    await sql(
      `insert into auth.session(id,token,"userId","expiresAt","createdAt") values ($1,$2,$3,now()+interval '8 hours',${created})`,
      [`s-${token}`, token, `u-${key}`],
    );
  };
  const enroll = async (key) => {
    await su();
    await sql(
      `insert into auth."twoFactor"(id,secret,"backupCodes","userId",verified) values ($1,'encrypted','encrypted',$2,true)`,
      [`t-${key}`, `u-${key}`],
    );
    await sql(`update auth."user" set "twoFactorEnabled" = true where id = $1`, [`u-${key}`]);
  };
  const begin = async (token) => {
    await as("app_admin");
    const result = await one("select app.begin_session($1) as r", [token]);
    await su();
    return result.r;
  };
  const mfa = async (key, token) => {
    await su();
    await sql("delete from app.totp_step where user_id = $1", [`u-${key}`]);
    await as("app_admin");
    await sql("select app.record_mfa($1,$2)", [token, step()]);
    await su();
  };
  const gate = async (token, permission = "editor", fresh = false) => {
    await as("app_admin");
    const result = await one("select app.require_staff($1,$2,$3) as r", [token, permission, fresh]);
    await su();
    return result.r;
  };
  const signIn = async (key, token) => {
    await openSession(key, token);
    await begin(token);
    if (!(await one(`select "twoFactorEnabled" as e from auth."user" where id=$1`, [`u-${key}`])).e)
      await enroll(key);
    await mfa(key, token);
  };

  // First owner is seeded by the migration owner; everyone else is invited through save_staff.
  await sql("insert into app.staff(email, role) values ('owner@example.test','owner')");
  await person("owner", "owner@example.test", "1001");

  // ---- Invitation-only user creation (Better Auth hook) ----
  await as("app_auth");
  eq(
    (await one("select app.can_create_user('Owner@Example.test', true) as r")).r,
    true,
    "open invitation matched case-insensitively",
  );
  eq(
    (await one("select app.can_create_user('stranger@example.test', true) as r")).r,
    false,
    "uninvited email rejected",
  );
  await su();
  await sql("insert into app.staff(email, role) values ('pending@example.test','editor')");
  await as("app_auth");
  eq(
    (await one("select app.can_create_user('pending@example.test', false) as r")).r,
    false,
    "unverified email rejected",
  );
  eq(
    (await one("select app.can_create_user('pending@example.test', true) as r")).r,
    true,
    "open invitation accepted",
  );
  await fails("42501", "select app.require_staff('x')");
  await as("app_auth");
  await fails("42501", "select * from app.staff");
  await su();

  // ---- Sign-in contract: Google alone reaches aal 1 only ----
  const T = { owner: "tok-owner-0000000001" };
  await openSession("owner", T.owner);
  eq((await begin(T.owner)).aal, 1, "Google sign-in starts at aal 1");
  await as("app_admin");
  const status1 = (await one("select app.session_status($1) as r", [T.owner])).r;
  eq([status1.aal, status1.mfa_enrolled], ["aal1", false], "status reports aal 1 before enrolment");
  await su();
  ok(
    (
      await one(
        "select google_sub = '1001' and user_id = 'u-owner' as r from app.staff where role='owner'",
      )
    ).r,
    "invitation bound to Google subject",
  );
  await as("app_auth");
  eq(
    (await one("select app.can_create_user('owner@example.test', true) as r")).r,
    false,
    "bound invitation cannot create another user",
  );
  await as("app_admin");
  await fails("42501", "select app.require_staff($1)", [T.owner]);
  await as("app_admin");
  eq(
    (await one("select app.mfa_enrollment_allowed($1) as r", [T.owner])).r,
    true,
    "enrollment allowed before an authenticator exists",
  );
  await fails("42501", "select app.record_mfa($1,$2)", [T.owner, step()]);
  await enroll("owner");
  await as("app_admin");
  eq(
    (await one("select app.mfa_enrollment_allowed($1) as r", [T.owner])).r,
    false,
    "a stolen Google session cannot replace the authenticator",
  );
  await fails("22023", "select app.record_mfa($1,$2)", [T.owner, step() + 5]);
  await as("app_admin");
  await sql("select app.record_mfa($1,$2)", [T.owner, step()]);
  await fails("42501", "select app.record_mfa($1,$2)", [T.owner, step()]);
  eq((await gate(T.owner)).role, "owner", "aal 2 session passes the gate");
  eq((await gate(T.owner, "owner", true)).role, "owner", "fresh MFA passes sensitive check");
  await as("app_admin");
  eq(
    (await one("select app.session_status($1) as r", [T.owner])).r.aal,
    "aal2",
    "status reports aal 2",
  );
  for (let i = 0; i < 5; i++) await sql("select app.mfa_attempt($1)", [T.owner]);
  await fails("P0001", "select app.mfa_attempt($1)", [T.owner]);
  await as("app_admin");
  await fails("42501", "select app.mfa_attempt('tok-unknown-000000001')");
  await as("app_admin");
  await fails("22023", "select app.require_staff($1,'superuser')", [T.owner]);

  // Uninvited and mismatched identities.
  await person("stranger", "stranger@example.test", "2002");
  await openSession("stranger", "tok-stranger-00000001");
  await as("app_admin");
  await fails("42501", "select app.begin_session('tok-stranger-00000001')");
  await su();
  // Same invited email, different Google subject than the one already bound.
  await sql(`update auth.account set "accountId" = '7777' where id = 'a-owner'`);
  await as("app_admin");
  await fails("42501", "select app.require_staff($1)", [T.owner]);
  await sql(`update auth.account set "accountId" = '1001' where id = 'a-owner'`);
  // Changed email at the provider no longer matches the invitation.
  await sql(`update auth."user" set email = 'renamed@example.test' where id = 'u-owner'`);
  await as("app_admin");
  await fails("42501", "select app.require_staff($1)", [T.owner]);
  await sql(`update auth."user" set email = 'owner@example.test' where id = 'u-owner'`);
  // Stale sign-in cannot be started late.
  await openSession("owner", "tok-owner-late-000001", "now() - interval '6 minutes'");
  await as("app_admin");
  await fails("42501", "select app.begin_session('tok-owner-late-000001')");

  // ---- Session limits ----
  await sql(
    "update app.session_assurance set mfa_verified_at = now() - interval '6 minutes' where session_id = $1",
    [`s-${T.owner}`],
  );
  ok(await gate(T.owner), "older MFA still fine for ordinary actions");
  await as("app_admin");
  await fails("42501", "select app.require_staff($1,'owner',true)", [T.owner]);
  await sql(
    "update app.session_assurance set last_seen_at = now() - interval '31 minutes' where session_id = $1",
    [`s-${T.owner}`],
  );
  await as("app_admin");
  await fails("42501", "select app.require_staff($1)", [T.owner]);
  await sql(
    `update auth.session set "createdAt" = now() - interval '8 hours 1 minute' where token = $1`,
    [T.owner],
  );
  await sql("update app.session_assurance set last_seen_at = now() where session_id = $1", [
    `s-${T.owner}`,
  ]);
  await as("app_admin");
  await fails("42501", "select app.require_staff($1)", [T.owner]);
  await sql(
    `update auth.session set "createdAt" = now(), "expiresAt" = now() - interval '1 second' where token = $1`,
    [T.owner],
  );
  await as("app_admin");
  await fails("42501", "select app.require_staff($1)", [T.owner]);

  // ---- Staff management ----
  T.owner = "tok-owner-0000000002";
  await signIn("owner", T.owner);
  const save = async (email, role, active, caps = []) => {
    await as("app_admin");
    const r = await one("select app.save_staff($1,$2,$3,$4,$5) as r", [
      T.owner,
      email,
      role,
      active,
      caps,
    ]);
    await su();
    return r.r;
  };
  const staffId = async (email) =>
    (await one("select id from app.staff where email = $1", [email])).id;
  await save("treasurer@example.test", "editor", true, ["treasurer"]);
  await save("mc@example.test", "editor", true, ["financial_reviewer"]);
  await save("sc@example.test", "editor", true, ["financial_reviewer"]);
  await as("app_admin");
  await fails(
    "22023",
    "select app.save_staff($1,'x@example.test','editor',true,array['auditor'])",
    [T.owner],
  );
  for (const [key, sub] of [
    ["treasurer", "4001"],
    ["mc", "4002"],
    ["sc", "4003"],
  ]) {
    await person(key, `${key}@example.test`, sub);
    await signIn(key, `tok-${key}-0000000001`);
  }
  ok(await gate("tok-treasurer-0000000001", "treasurer"), "treasurer capability granted");

  // Better Auth's own routes (app_auth) cannot replace, alter or remove an enrolled authenticator.
  const factorAttacks = [
    `insert into auth."twoFactor"(id,secret,"backupCodes","userId",verified) values ('t-attacker','x','x','u-treasurer',false)`,
    `update auth."twoFactor" set secret = 'attacker' where "userId" = 'u-treasurer'`,
    `update auth."twoFactor" set verified = false where "userId" = 'u-treasurer'`,
    `delete from auth."twoFactor" where "userId" = 'u-treasurer'`,
    `update auth."user" set "twoFactorEnabled" = false where id = 'u-treasurer'`,
  ];
  for (const attack of factorAttacks) {
    await as("app_auth");
    await fails("42501", attack);
  }
  await as("app_auth");
  await sql(
    `update auth."twoFactor" set "failedVerificationCount" = 1 where "userId" = 'u-treasurer'`,
  );
  await su();
  ok(true, "lockout counters remain writable for Better Auth");
  await as("app_admin");
  await fails("42501", "select app.require_staff('tok-treasurer-0000000001','financial_reviewer')");
  await as("app_admin");
  await fails("42501", "select app.require_staff('tok-treasurer-0000000001','owner')");
  await as("app_admin");
  await fails("42501", "select app.list_staff('tok-mc-000000000001')");
  await as("app_admin");
  eq(
    (await one("select jsonb_array_length(app.list_staff($1)) as n", [T.owner])).n,
    5,
    "owner lists staff",
  );

  // Suspension is immediate.
  await save("sc@example.test", "editor", false, ["financial_reviewer"]);
  eq(
    (await one(`select count(*)::int as n from auth.session where "userId" = 'u-sc'`)).n,
    0,
    "suspension deletes sessions",
  );
  await as("app_admin");
  await fails("42501", "select app.require_staff('tok-sc-000000000001')");
  await save("sc@example.test", "editor", true, ["financial_reviewer"]);
  await signIn("sc", "tok-sc-000000000002");

  // Final active owner protection.
  await as("app_admin");
  await fails("23514", "select app.save_staff($1,'owner@example.test','editor',true,'{}')", [
    T.owner,
  ]);
  await fails("23514", "update app.staff set active = false where role = 'owner'");
  await save("second-owner@example.test", "owner", true);
  // An invited owner who has never signed in does not count.
  await as("app_admin");
  await fails("23514", "select app.save_staff($1,'owner@example.test','editor',true,'{}')", [
    T.owner,
  ]);
  ok(
    await one("select count(*)::int as n from app.staff where role='owner' and active"),
    "second owner added",
  );

  // Owner-assisted MFA reset and protected self-recovery.
  const ownerId = await staffId("owner@example.test");
  const mcId = await staffId("mc@example.test");
  await as("app_admin");
  await fails("42501", "select app.reset_mfa($1,$2)", [T.owner, ownerId]);
  await as("app_admin");
  await sql("select app.reset_mfa($1,$2)", [T.owner, mcId]);
  await su();
  eq(
    (await one(`select count(*)::int as n from auth."twoFactor" where "userId"='u-mc'`)).n,
    0,
    "authenticator removed",
  );
  eq(
    (await one(`select count(*)::int as n from auth.session where "userId"='u-mc'`)).n,
    0,
    "sessions revoked",
  );
  await signIn("mc", "tok-mc-000000000002");
  await as("app_admin");
  await fails(
    "42501",
    "select app.break_glass_reset_owner('owner@example.test','Lost authenticator device')",
  );
  await sql("select app.break_glass_reset_owner('owner@example.test','Lost authenticator device')");
  ok(
    (await one(`select "twoFactorEnabled" = false as r from auth."user" where id='u-owner'`)).r,
    "break-glass reset as migration owner",
  );
  await signIn("owner", (T.owner = "tok-owner-0000000003"));

  await as("app_admin");
  await sql("select app.end_session('tok-sc-000000000002')");
  await su();
  eq(
    (await one("select count(*)::int as n from auth.session where token='tok-sc-000000000002'")).n,
    0,
    "sign-out deletes the session",
  );

  // ---- Audit log is append-only ----
  ok((await one("select count(*)::int as n from app.audit")).n > 10, "actions audited");
  await fails("23514", "update app.audit set action = 'x'");
  await fails("23514", "delete from app.audit");
  await fails("23514", "truncate app.audit");

  // ---- Role boundaries ----
  const denied = [
    ["app_admin", "select * from app.staff"],
    ["app_admin", "select * from fin.entry"],
    ["app_admin", "select * from auth.session"],
    ["app_admin", "insert into app.audit(action) values ('forged')"],
    ["app_publisher", "select * from fin.entry"],
    ["app_publisher", "select * from fin.receipt"],
    ["app_publisher", "select * from app.content"],
    ["app_publisher", "select * from app.staff"],
    ["app_publisher", "select * from fin.report"],
    ["app_auth", "select * from fin.entry"],
    ["app_backup", "select * from auth.session"],
    ["app_backup", `select * from auth."twoFactor"`],
    ["app_backup", "select * from auth.verification"],
    ["app_backup", `select "accessToken" from auth.account`],
    ["app_backup", "select * from app.session_assurance"],
    ["app_backup", "insert into fin.account(name,kind) values ('x','cash')"],
  ];
  for (const [role, text] of denied) {
    await as(role);
    await fails("42501", text);
  }
  await as("app_backup");
  ok(
    (await sql(`select id, "accountId" from auth.account`)).rows.length > 0,
    "backup reads identity mappings",
  );
  ok((await sql("select * from app.staff")).rows.length > 0, "backup reads staff");
  await su();

  // ---- Finance ledger ----
  const id = {
    treasurer: await staffId("treasurer@example.test"),
    mc: await staffId("mc@example.test"),
    sc: await staffId("sc@example.test"),
  };
  let key = 0;
  const entry = async (fields) => {
    const e = {
      account: account,
      term: term1,
      date: "2026-02-01",
      project: null,
      related: null,
      reason: null,
      by: id.treasurer,
      ...fields,
    };
    return (
      await one(
        `insert into fin.entry(term_id,account_id,project_id,entry_date,direction,kind,amount_centavos,description,related_entry_id,reason,idempotency_key,created_by)
       values ($1,$2,$3,$4,$5,$6,$7,'Synthetic entry',$8,$9,$10,$11) returning id`,
        [
          e.term,
          e.account,
          e.project,
          e.date,
          e.direction,
          e.kind,
          e.amount,
          e.related,
          e.reason,
          e.key ?? `synthetic-key-${String(++key).padStart(6, "0")}`,
          e.by,
        ],
      )
    ).id;
  };
  const verify = (entryId, by = id.mc, decision = "verified", reason = null) =>
    sql("insert into fin.entry_review(entry_id,decision,reviewer_id,reason) values ($1,$2,$3,$4)", [
      entryId,
      decision,
      by,
      reason,
    ]);
  const totals = async (t) => (await one("select fin.term_totals($1) as r", [t])).r;

  const account = (
    await one(
      "insert into fin.account(name,kind) values ('Chapter e-wallet','e_wallet') returning id",
    )
  ).id;
  const term1 = (
    await one(
      "insert into fin.term(label,starts_on,opening_centavos,opening_basis,created_by) values ('2026 Master Councilor term','2026-01-01',100000,'verified_initial',$1) returning id",
      [id.treasurer],
    )
  ).id;
  await fails(
    "23514",
    "insert into fin.term(label,starts_on,opening_centavos,opening_basis,created_by) values ('Second','2027-01-01',0,'verified_initial',$1)",
    [id.treasurer],
  );
  await fails(
    "23514",
    "insert into fin.term(label,starts_on,opening_centavos,opening_basis,created_by) values ('Second','2027-01-01',100000,'carried_forward',$1)",
    [id.treasurer],
  );

  const project = (
    await one(
      "insert into fin.project(term_id,title,created_by) values ($1,'Installation',$2) returning id",
      [term1, id.treasurer],
    )
  ).id;
  const income = await entry({ direction: "in", kind: "sponsor", amount: 50000, project });
  const expense = await entry({ direction: "out", kind: "expense", amount: 20000, project });
  await fails(
    "23514",
    "insert into fin.entry(term_id,account_id,entry_date,direction,kind,amount_centavos,description,idempotency_key,created_by) values ($1,$2,'2025-12-31','in','sponsor',1,'x','synthetic-key-early1',$3)",
    [term1, account, id.treasurer],
  );
  await fails(
    "23514",
    "insert into fin.entry(term_id,account_id,entry_date,direction,kind,amount_centavos,description,idempotency_key,created_by) values ($1,$2,'2026-02-01','out','sponsor',1,'x','synthetic-key-dir001',$3)",
    [term1, account, id.treasurer],
  );
  await fails(
    "23514",
    "insert into fin.entry(term_id,account_id,entry_date,direction,kind,amount_centavos,description,idempotency_key,created_by) values ($1,$2,'2026-02-01','in','sponsor',0,'x','synthetic-key-zero01',$3)",
    [term1, account, id.treasurer],
  );
  await assert.rejects(
    entry({ direction: "in", kind: "dues", amount: 100, key: "synthetic-key-000001" }),
    (e) => e.code === "23505",
  );
  count++;
  eq(
    await totals(term1),
    { opening: 100000, income: 0, expenses: 0, closing: 100000 },
    "unverified entries excluded from official balance",
  );
  await assert.rejects(verify(income, id.treasurer), (e) => e.code === "42501");
  count++;
  await verify(income);
  await verify(expense, id.sc);
  eq(
    await totals(term1),
    { opening: 100000, income: 50000, expenses: 20000, closing: 130000 },
    "verified entries counted",
  );
  await fails("23514", "update fin.entry set amount_centavos = 1 where id = $1", [income]);
  await fails("23514", "delete from fin.entry where id = $1", [income]);
  await fails("23514", "truncate fin.entry cascade");
  await fails("23514", "update fin.entry_review set decision = 'rejected'");
  await assert.rejects(verify(income, id.sc), (e) => e.code === "23505");
  count++;
  const pending = await entry({ direction: "in", kind: "dues", amount: 1000 });
  await assert.rejects(
    entry({
      direction: "out",
      kind: "reversal",
      amount: 1000,
      related: pending,
      reason: "Entered twice",
    }),
    (e) => e.code === "23514",
  );
  count++;
  await verify(pending, id.mc, "rejected", "Duplicate of another entry");

  // Reversals and refunds.
  await assert.rejects(
    entry({
      direction: "out",
      kind: "reversal",
      amount: 100,
      related: income,
      reason: "Wrong amount",
    }),
    (e) => e.code === "23514",
  );
  count++;
  await assert.rejects(
    entry({ direction: "out", kind: "reversal", amount: 50000, related: income }),
    (e) => e.code === "23514",
  );
  count++;
  const reversal = await entry({
    direction: "out",
    kind: "reversal",
    amount: 50000,
    related: income,
    reason: "Sponsor cheque returned",
  });
  await assert.rejects(
    entry({ direction: "out", kind: "reversal", amount: 50000, related: income, reason: "Twice" }),
    (e) => e.code === "23514",
  );
  count++;
  await verify(reversal);
  eq((await totals(term1)).closing, 80000, "verified reversal nets the original to zero");
  await assert.rejects(
    entry({ direction: "in", kind: "refund", amount: 20001, related: expense }),
    (e) => e.code === "23514",
  );
  count++;
  const refund = await entry({
    direction: "in",
    kind: "refund",
    amount: 5000,
    related: expense,
    project,
  });
  await verify(refund);
  await assert.rejects(
    entry({ direction: "in", kind: "refund", amount: 15001, related: expense }),
    (e) => e.code === "23514",
  );
  count++;
  // A refunded entry cannot also be reversed in full.
  await assert.rejects(
    entry({ direction: "in", kind: "reversal", amount: 20000, related: expense, reason: "Undo" }),
    (e) => e.code === "23514",
  );
  count++;
  // A rejected reversal does not block a corrected one.
  const dues = await entry({ direction: "in", kind: "dues", amount: 3000 });
  await verify(dues);
  const badReversal = await entry({
    direction: "out",
    kind: "reversal",
    amount: 3000,
    related: dues,
    reason: "Wrong member",
  });
  await verify(badReversal, id.sc, "rejected", "Reason was incomplete");
  await verify(
    await entry({
      direction: "out",
      kind: "reversal",
      amount: 3000,
      related: dues,
      reason: "Dues paid twice by mistake",
    }),
  );

  // Budgets.
  const budget = (rev, kind, amount, by) =>
    sql(
      "insert into fin.budget_revision(project_id,revision,kind,amount_centavos,reason,created_by) values ($1,$2,$3,$4,'Synthetic budget',$5)",
      [project, rev, kind, amount, by],
    );
  await assert.rejects(budget(1, "approved", 30000, id.mc), (e) => e.code === "23514");
  count++;
  await budget(1, "proposed", 30000, id.treasurer);
  await assert.rejects(budget(3, "proposed", 1, id.treasurer), (e) => e.code === "PT409");
  count++;
  await assert.rejects(budget(2, "approved", 30000, id.treasurer), (e) => e.code === "42501");
  count++;
  await budget(2, "approved", 30000, id.mc);
  await budget(3, "proposed", 35000, id.treasurer);
  eq(
    await one(
      "select proposed_centavos::int as p, approved_centavos::int as a from fin.project_budget where project_id=$1",
      [project],
    ),
    { p: 35000, a: 30000 },
    "budget revision history",
  );

  // Reconciliation computes the ledger figure itself.
  const rec = await one(
    "insert into fin.reconciliation(term_id,account_id,as_of,statement_centavos,ledger_centavos,performed_by) values ($1,$2,'2026-03-01',85000,999,$3) returning id, ledger_centavos::int as l, difference_centavos::int as d",
    [term1, account, id.treasurer],
  );
  eq([rec.l, rec.d], [85000, 0], "ledger balance computed from verified entries");
  await fails(
    "42501",
    "update fin.reconciliation set reviewed_by = $1, reviewed_at = now() where id = $2",
    [id.treasurer, rec.id],
  );
  await sql("update fin.reconciliation set reviewed_by = $1, reviewed_at = now() where id = $2", [
    id.mc,
    rec.id,
  ]);
  await fails("23514", "update fin.reconciliation set note = 'edited' where id = $1", [rec.id]);

  // Closing the term.
  const late = await entry({
    direction: "in",
    kind: "fundraising",
    amount: 2500,
    date: "2026-12-15",
  });
  await fails(
    "23514",
    "update fin.term set ends_on = '2026-11-30', status = 'closed', closed_by = $1, closed_at = now() where id = $2",
    [id.mc, term1],
  );
  await verify(late, id.sc);
  await fails(
    "23514",
    "update fin.term set ends_on = '2026-11-30', status = 'closed', closed_by = $1, closed_at = now() where id = $2",
    [id.mc, term1],
  );
  await sql(
    "update fin.term set ends_on = '2026-12-31', status = 'closed', closed_by = $1, closed_at = now() where id = $2",
    [id.mc, term1],
  );
  await assert.rejects(
    entry({ direction: "in", kind: "dues", amount: 1 }),
    (e) => e.code === "23514",
  );
  count++;
  await fails("23514", "update fin.term set label = 'Renamed' where id = $1", [term1]);
  await fails("23514", "delete from fin.term where id = $1", [term1]);
  const closing = (await totals(term1)).closing;
  eq(closing, 87500, "closing balance");
  await fails(
    "23514",
    "insert into fin.term(label,starts_on,opening_centavos,opening_basis,created_by) values ('2027 term','2027-01-01',1,'carried_forward',$1)",
    [id.treasurer],
  );
  await fails(
    "23P01",
    "insert into fin.term(label,starts_on,opening_centavos,opening_basis,created_by) values ('Overlap','2026-06-01',$1,'carried_forward',$2)",
    [closing, id.treasurer],
  );
  const term2 = (
    await one(
      "insert into fin.term(label,starts_on,opening_centavos,opening_basis,created_by) values ('2027 extended term','2027-01-01',$1,'carried_forward',$2) returning id",
      [closing, id.treasurer],
    )
  ).id;
  eq((await totals(term2)).opening, closing, "opening carried forward");

  // Reports: frozen, verified totals only, independent approval.
  const report = (fields) => {
    const r = {
      basis: "verified_ledger",
      term: term1,
      label: "2026 Master Councilor term",
      version: 1,
      previous: null,
      reason: null,
      by: id.treasurer,
      approvedBy: null,
      ...fields,
    };
    return one(
      `insert into fin.report(basis,term_id,label,version,payload,previous_report_id,correction_reason,prepared_by,approved_by,approved_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,case when $9::uuid is null then null else now() end) returning id, content_sha256`,
      [
        r.basis,
        r.term,
        r.label,
        r.version,
        JSON.stringify(r.payload),
        r.previous,
        r.reason,
        r.by,
        r.approvedBy,
      ],
    );
  };
  const good = { totals: await totals(term1), summary: "Synthetic report" };
  await assert.rejects(
    report({ payload: { totals: { ...good.totals, closing: 1 } } }),
    (e) => e.code === "23514",
  );
  count++;
  await assert.rejects(
    report({ term: term2, payload: { totals: await totals(term2) } }),
    (e) => e.code === "23514",
  );
  count++;
  const v1 = await report({ payload: good });
  ok(/^[0-9a-f]{64}$/.test(v1.content_sha256), "content hash computed by the database");
  await fails(
    "42501",
    "update fin.report set approved_by = prepared_by, approved_at = now() where id = $1",
    [v1.id],
  );
  await sql("update fin.report set approved_by = $1, approved_at = now() where id = $2", [
    id.mc,
    v1.id,
  ]);
  await fails("23514", "update fin.report set approved_by = $1 where id = $2", [id.sc, v1.id]);
  await fails("23514", "update fin.report set payload = '{}' where id = $1", [v1.id]);

  // Publication states are separate from approval.
  const publicReports = async () => {
    await as("app_publisher");
    const rows = (
      await sql(
        "select label, version, publication_status as s from pub.finance_report order by label",
      )
    ).rows;
    await su();
    return rows;
  };
  eq(await publicReports(), [], "approved but unpublished report is not public");
  await fails(
    "PT409",
    "insert into fin.report_publication(report_id,status) values ($1,'published')",
    [v1.id],
  );
  await sql("insert into fin.report_publication(report_id,status) values ($1,'pending')", [v1.id]);
  eq(
    await publicReports(),
    [{ label: "2026 Master Councilor term", version: 1, s: "pending" }],
    "pending report is handed to the build",
  );
  await as("app_publisher");
  await fails("22023", "select ops.record_report_publication($1,'withdrawn',null)", [v1.id]);
  await as("app_publisher");
  await sql("select ops.record_report_publication($1,'published','run-1')", [v1.id]);
  eq((await publicReports())[0].s, "published", "publisher confirms deployment");

  // Corrections are new versions; a failed correction leaves the previous version public.
  await assert.rejects(report({ payload: good, version: 2 }), (e) => e.code === "PT409");
  count++;
  const v2 = await report({
    payload: { ...good, summary: "Corrected wording" },
    version: 2,
    previous: v1.id,
    reason: "Clarified project description",
  });
  await sql("update fin.report set approved_by = $1, approved_at = now() where id = $2", [
    id.sc,
    v2.id,
  ]);
  await sql("insert into fin.report_publication(report_id,status) values ($1,'pending')", [v2.id]);
  eq((await publicReports())[0].version, 2, "correction supersedes");
  await sql("insert into fin.report_publication(report_id,status) values ($1,'failed')", [v2.id]);
  eq(
    (await publicReports())[0].version,
    1,
    "failed correction falls back to the last good version",
  );

  await assert.rejects(
    report({
      label: "Pre-approved",
      payload: good,
      approvedBy: id.mc,
    }),
    (e) => e.code === "23514",
  );
  count++;

  // Imported history never becomes verified ledger activity.
  const entriesBefore = (await one("select count(*)::int as n from fin.entry")).n;
  const imported = await report({
    basis: "imported_historical",
    term: null,
    label: "2025 Term B (imported)",
    payload: { income: [{ amount: 100 }] },
    by: null,
    approvedBy: id.mc,
  });
  eq(
    (await one("select count(*)::int as n from fin.entry")).n,
    entriesBefore,
    "imported report creates no ledger entries",
  );
  await sql("insert into fin.report_publication(report_id,status) values ($1,'pending')", [
    imported.id,
  ]);
  eq(
    (await publicReports()).find((r) => r.label.includes("imported"))?.version,
    1,
    "imported report public once published",
  );

  // A correction cannot switch basis or term.
  await assert.rejects(
    report({
      label: "2025 Term B (imported)",
      version: 2,
      previous: imported.id,
      reason: "Recast as ledger report",
      payload: good,
    }),
    (e) => e.code === "23514",
  );
  count++;

  // Projects: term fixed, changed public wording loses approval, closed terms frozen.
  const project2 = (
    await one(
      "insert into fin.project(term_id,title,public_attribution,attribution_approved_by,created_by) values ($1,'Outreach','Chapter officers',$2,$3) returning id",
      [term2, id.mc, id.treasurer],
    )
  ).id;
  await sql("update fin.project set public_attribution = 'Edited wording' where id = $1", [
    project2,
  ]);
  eq(
    (await one("select attribution_approved_by from fin.project where id = $1", [project2]))
      .attribution_approved_by,
    null,
    "changed attribution needs re-approval",
  );
  await fails("23514", "update fin.project set term_id = $1 where id = $2", [term1, project2]);
  await fails("23514", "update fin.project set title = 'Renamed' where id = $1", [project]);
  await fails("23514", "delete from fin.project where id = $1", [project2]);

  // The independence rule can be relaxed only through an audited policy change.
  await fails("23514", "update fin.policy set independent_review = false");
  await sql("update fin.policy set independent_review = false, updated_by = $1", [id.mc]);
  ok(
    (await one("select count(*)::int as n from app.audit where action = 'fin.policy'")).n === 1,
    "policy change audited",
  );
  const solo = await entry({
    term: term2,
    date: "2027-02-01",
    direction: "in",
    kind: "dues",
    amount: 100,
  });
  await verify(solo, id.treasurer);
  await sql("update fin.policy set independent_review = true");
  ok(true, "self-review allowed only when independent review is off");

  // ---- Public content views ----
  const editor = id.treasurer;
  const content = (
    await one(
      "insert into app.content(kind,slug,title,payload,status,updated_by) values ('event','installation','Installation','{}','published',$1) returning id",
      [editor],
    )
  ).id;
  await sql(
    "insert into app.content(kind,slug,title,payload,updated_by) values ('event','draft-event','Draft','{}',$1)",
    [editor],
  );
  const media = async (name, status) =>
    (
      await one(
        `insert into app.media(uploaded_by,alt,caption,width,height,original_key,original_sha256,original_bytes,derivative_key,derivative_sha256,derivative_bytes,rights_confirmed,status,approved_by,approved_at)
     values ($1,'Alt','',10,10,$2,repeat('a',64),100,$3,repeat('b',64),50,true,$4,${status === "approved" ? "$1" : "null"},${status === "approved" ? "now()" : "null"}) returning id`,
        [editor, `originals/${name}`, `derivatives/${name}`, status],
      )
    ).id;
  const approvedMedia = await media("one", "approved");
  const pendingMedia = await media("two", "pending");
  const publication = (
    await one(
      "insert into app.content_publication(content_id,kind,slug,title,payload,version,published_by,reason) values ($1,'event','installation','Installation','{}',2,$2,'Approved by owner') returning id",
      [content, editor],
    )
  ).id;
  await sql("insert into app.publication_media values ($1,$2,1),($1,$3,2)", [
    publication,
    approvedMedia,
    pendingMedia,
  ]);
  await sql("insert into app.live_content values ($1,$2,'event','installation')", [
    content,
    publication,
  ]);
  await fails("23514", "update app.content_publication set title = 'x'");
  await as("app_publisher");
  eq(
    (await sql("select slug from pub.content")).rows,
    [{ slug: "installation" }],
    "only live content is publishable",
  );
  eq(
    (await sql("select id from pub.media")).rows,
    [{ id: approvedMedia }],
    "pending media never publishable",
  );
  await su();

  // ---- Content and media API (Phase 4) ----
  const call = async (fn, ...args) => {
    await as("app_admin");
    const r = await one(
      `select ${fn.includes(".") ? fn : `app.${fn}`}(${args.map((_, i) => `$${i + 1}`).join(",")}) as r`,
      args,
    );
    await su();
    return r.r;
  };
  const refused = async (code, fn, ...args) => {
    await as("app_admin");
    await fails(
      code,
      `select ${fn.includes(".") ? fn : `app.${fn}`}(${args.map((_, i) => `$${i + 1}`).join(",")})`,
      args,
    );
  };
  const ed = "tok-treasurer-0000000001";
  await mfa("owner", T.owner);
  const eventPayload = () => ({
    iso: "2026-03-14",
    time: "6:00 PM",
    place: "Naga City",
    state: "planned",
    host: "Chapter",
    lead: "Master Councilor",
    summary: "Public installation.",
    sections: [{ id: "programme", title: "Programme", paragraphs: ["Opening."] }],
  });
  const json = (value) => JSON.stringify(value);
  // Validation carried over from Supabase.
  for (const [kind, slug, title, payload] of [
    ["event", "Bad Slug", "T", eventPayload()],
    ["event", "x", "<b>T</b>", eventPayload()],
    ["event", "x", "T", { ...eventPayload(), extra: 1 }],
    ["event", "x", "T", { ...eventPayload(), termId: "2026-A" }],
    ["event", "x", "T", { ...eventPayload(), iso: "2026-02-30" }],
    ["settings", "not-reserved", "T", { body: ["x"] }],
    ["article", "x", "T", { date: "2026-01-01", kicker: "k", excerpt: "e", body: [] }],
  ])
    await refused("22023", "save_content", ed, null, kind, slug, title, json(payload), [], null);
  await refused(
    "22023",
    "save_content",
    ed,
    null,
    "event",
    "x",
    "T",
    json(eventPayload()),
    ["00000000-0000-4000-8000-000000000000"],
    null,
  );

  // Upload gate: rate limit and storage ceiling are checked before any storage work.
  await call("begin_media_upload", ed, 1000);
  await refused("22023", "begin_media_upload", ed, 6000000);
  const mediaId = "11111111-1111-4111-8111-111111111111";
  const otherId = "22222222-2222-4222-8222-222222222222";
  const hashes = ["c".repeat(64), "d".repeat(64)];
  const registered = await call(
    "register_media",
    ed,
    mediaId,
    "Officers at the altar",
    "",
    1200,
    800,
    hashes[0],
    4000,
    hashes[1],
    2000,
  );
  eq([registered.status, registered.width], ["pending", 1200], "media registered as pending");
  ok(!("original_key" in registered), "storage keys are not returned to staff");
  eq(
    await call("media_derivative_key", ed, mediaId),
    `derivatives/${mediaId}.webp`,
    "derivative key derived from the id",
  );
  await refused(
    "22023",
    "register_media",
    ed,
    otherId,
    " ",
    "",
    10,
    10,
    hashes[0],
    10,
    hashes[1],
    10,
  );
  await refused(
    "22023",
    "register_media",
    ed,
    otherId,
    "Alt",
    "",
    4096,
    4096,
    hashes[0],
    10,
    hashes[1],
    10,
  );
  await sql(
    `insert into app.media(uploaded_by,alt,caption,width,height,original_key,original_sha256,original_bytes,derivative_key,derivative_sha256,derivative_bytes,rights_confirmed)
     select $1,'Filler','',1,1,'originals/f'||n,repeat('e',64),5242880,'derivatives/f'||n,repeat('f',64),5242880,true
     from generate_series(1,86) n`,
    [id.treasurer],
  );
  await refused("23514", "begin_media_upload", ed, 1000);
  await refused(
    "23514",
    "register_media",
    ed,
    otherId,
    "Alt",
    "",
    10,
    10,
    hashes[0],
    10,
    hashes[1],
    10,
  );
  await sql("delete from app.media where original_key like 'originals/f%'");
  await sql("update app.quota set count = 30, window_start = now() where action = 'media_upload'");
  await refused("P0001", "begin_media_upload", ed, 1000);
  await sql(
    "update app.quota set window_start = now() - interval '61 minutes' where action = 'media_upload'",
  );
  await call("begin_media_upload", ed, 1000);
  ok(true, "uploads stop at the 900 MB ceiling and after 30 per hour");

  // Save, submit, publish, archive.
  const draft = await call(
    "save_content",
    ed,
    null,
    "event",
    "spring-gathering",
    "Spring gathering",
    json(eventPayload()),
    [mediaId],
    null,
  );
  eq(
    [draft.status, draft.version, draft.media_ids],
    ["draft", 1, [mediaId]],
    "draft saved with media",
  );
  await refused(
    "40001",
    "save_content",
    ed,
    draft.id,
    "event",
    "spring-gathering",
    "Spring",
    json(eventPayload()),
    [mediaId],
    7,
  );
  await refused(
    "23505",
    "save_content",
    ed,
    null,
    "event",
    "spring-gathering",
    "Duplicate",
    json(eventPayload()),
    [],
    null,
  );
  eq(
    (await call("transition_content", ed, draft.id, 1, "submit", "")).status,
    "submitted",
    "editor submits",
  );
  await refused("42501", "transition_content", ed, draft.id, 2, "publish", "Approved for release");
  await refused("22023", "transition_content", T.owner, draft.id, 2, "publish", "ok");
  await sql(
    `update app.session_assurance set mfa_verified_at = now() - interval '6 minutes'
     where session_id = (select id from auth.session where token = $1)`,
    [T.owner],
  );
  await refused(
    "42501",
    "transition_content",
    T.owner,
    draft.id,
    2,
    "publish",
    "Approved for release",
  );
  await mfa("owner", T.owner);
  const published = await call(
    "transition_content",
    T.owner,
    draft.id,
    2,
    "publish",
    "Approved for release",
  );
  eq([published.status, published.version], ["published", 3], "owner publishes");
  eq(
    (await one("select status from app.media where id = $1", [mediaId])).status,
    "approved",
    "publishing approves its images",
  );
  await as("app_publisher");
  eq(
    (await sql("select id from pub.media where id = $1", [mediaId])).rows.length,
    1,
    "published image is publishable",
  );
  await su();

  // ---- Work summary, one record and update states (0014) ----
  const work = async (token) => call("work_summary", token);
  const item = async (token, id) => (await work(token)).content.find((r) => r.id === id);
  const waiting = await item(ed, draft.id);
  eq(
    [waiting.update_state, waiting.was_published, waiting.is_approved, waiting.mine],
    ["waiting", true, true, false],
    "an approved record waits for the website update",
  );
  ok(!("payload" in waiting) && !("updated_by" in waiting), "the summary leaves out the story");
  const jobOf = async (id) =>
    (
      await one(
        "select id from ops.publication_job where record_id = $1 order by id desc limit 1",
        [id],
      )
    ).id;
  await sql("select ops.record_job($1, 'failure', 'Synthetic')", [await jobOf(draft.id)]);
  eq((await item(ed, draft.id)).update_state, "failed", "a failed update is reported as failed");
  await sql("select ops.record_job($1, 'success', 'Synthetic')", [await jobOf(draft.id)]);
  eq(await item(ed, draft.id), undefined, "a completed update needs no attention");
  eq(
    (await call("get_content", ed, draft.id)).update_state,
    "done",
    "only a recorded success counts as live",
  );
  eq(await call("get_content", ed, "00000000-0000-4000-8000-000000000000"), null, "unknown record");
  const own = await call(
    "save_content",
    ed,
    null,
    "article",
    "work-summary",
    "Work summary",
    json({ date: "2026-01-02", kicker: "News", excerpt: "Short.", body: ["Text."] }),
    [],
    null,
  );
  const mine = await item(ed, own.id);
  eq(
    [mine.status, mine.mine, mine.was_published, mine.update_state],
    ["draft", true, false, null],
    "a new draft belongs to the person who saved it",
  );
  eq((await item(T.owner, own.id)).mine, false, "other people see it as someone else's");
  const setDuties = async (duties) => {
    await su();
    await sql(
      `update app.staff set capabilities = $2 where user_id = (select "userId" from auth.session where token = $1)`,
      [ed, duties],
    );
  };
  const duties = (await call("session_status", ed)).capabilities;
  await setDuties([]);
  eq((await work(ed)).finance, null, "finance work stays out of an editor's summary");
  await setDuties(duties);
  ok(Array.isArray((await work(T.owner)).finance.items), "owners see finance work");
  await refused("42501", "owner_status", ed);
  const status = await call("owner_status", T.owner);
  ok(
    status.rebuilds.some((r) => r.title === "Spring gathering" && r.status === "success") &&
      Array.isArray(status.items),
    "owners see website updates and backups",
  );
  await su();
  await refused(
    "22023",
    "save_content",
    ed,
    draft.id,
    "event",
    "renamed",
    "Spring",
    json(eventPayload()),
    [mediaId],
    3,
  );

  const officer = {
    name: "A. Councilor",
    term: "2026 Term A",
    eventSlug: "not-yet-live",
    summary: "Served.",
    lesson: "Leadership.",
  };
  const off = await call(
    "save_content",
    ed,
    null,
    "officer",
    "a-councilor",
    "A. Councilor",
    json(officer),
    [],
    null,
  );
  await call("transition_content", ed, off.id, 1, "submit", "");
  await refused("23514", "transition_content", T.owner, off.id, 2, "publish", "Officer record");
  const fixed = await call(
    "save_content",
    ed,
    off.id,
    "officer",
    "a-councilor",
    "A. Councilor",
    json({ ...officer, eventSlug: "spring-gathering" }),
    [],
    2,
  );
  await call("transition_content", ed, off.id, fixed.version, "submit", "");
  const offLive = await call(
    "transition_content",
    T.owner,
    off.id,
    fixed.version + 1,
    "publish",
    "Officer record",
  );
  await refused("23514", "transition_content", T.owner, draft.id, 3, "archive", "Event cancelled");
  ok(true, "an officer needs a live event and keeps that event from being archived");
  await call(
    "transition_content",
    T.owner,
    off.id,
    offLive.version,
    "archive",
    "Officer record withdrawn",
  );
  eq(
    (await call("transition_content", T.owner, draft.id, 3, "archive", "Event cancelled")).status,
    "archived",
    "owner archives",
  );
  await as("app_publisher");
  eq(
    (await sql("select id from pub.media where id = $1", [mediaId])).rows.length,
    0,
    "archived images leave the publication view",
  );
  eq(
    (await sql("select id from pub.content where slug = 'spring-gathering'")).rows.length,
    0,
    "archived content leaves the publication view",
  );
  await su();
  eq(
    (
      await sql("select reason from ops.publication_job where record_id = $1 order by id", [
        draft.id,
      ])
    ).rows.map((r) => r.reason),
    ["content", "archive"],
    "publish and archive queue a website rebuild",
  );
  const listed = await call("list_content", ed, "event", "spring", 1);
  eq(
    [listed.total, listed.items[0].slug],
    [1, "spring-gathering"],
    "list filters by kind and text",
  );
  ok(!("updated_by" in listed.items[0]), "staff ids are not exposed");
  const states = ["draft", "submitted", "waiting", "live", "failed", "archived"];
  const byState = {};
  for (const state of states)
    byState[state] = (await call("list_content", ed, "event", "", 1, state)).items.map((r) => r.id);
  const every = await call("list_content", ed, "event", "", 1, null);
  eq(
    Object.values(byState).flat().sort(),
    every.items.map((r) => r.id).sort(),
    "every record has exactly one state",
  );
  ok(byState.waiting.includes(draft.id), "an archived record waits until it has left the website");
  const spring = await one("select slug from app.content where id = $1", [draft.id]);
  eq(
    (await call("list_content", ed, "event", spring.slug, 1, null)).items[0].slug,
    spring.slug,
    "an exact address is listed first",
  );
  eq((await call("list_content", ed, "article", "spring", 1, null)).total, 0, "kind still applies");
  ok(
    (await call("list_media", ed)).items.some((m) => m.id === mediaId),
    "media listed",
  );
  await fails("22023", "select app.list_content($1, 'event', '', 1, 'public')", [ed]);
  await as("app_publisher");
  await fails("42501", "select app.list_content('x', null, '', 1)");

  // ---- Finance API (Phase 5a) ----
  {
    const tr = "tok-treasurer-0000000001";
    const mc = "tok-mc-000000000002";
    await save("plain@example.test", "editor", true);
    await person("plain", "plain@example.test", "4010");
    await signIn("plain", "tok-plain-0000000001");
    await mfa("owner", T.owner);
    await mfa("mc", mc);
    await mfa("treasurer", tr);
    await refused("42501", "fin.overview", "tok-plain-0000000001", null);
    const overview = await call("fin.overview", tr, null);
    eq(overview.term_id, term2, "overview defaults to the latest term");
    ok(overview.terms.length >= 2 && overview.accounts.length === 1, "terms and accounts listed");

    await refused("42501", "fin.open_term", tr, "2028 term", "2028-01-01", null);
    await refused("23514", "fin.open_term", T.owner, "2028 term", "2028-01-01", null);
    ok(true, "only owners open terms, and only after the previous term is closed");
    const account = overview.accounts[0].id;
    eq(
      (
        await call(
          "fin.save_account",
          T.owner,
          account,
          "Chapter e-wallet (GCash)",
          "e_wallet",
          true,
        )
      ).name,
      "Chapter e-wallet (GCash)",
      "owner renames the account",
    );
    await refused("42501", "fin.save_account", tr, account, "Renamed", "e_wallet", true);

    // Projects link only to events inside their term.
    await su();
    const event2027 = (
      await one(
        "insert into app.content(kind,slug,title,payload,updated_by) values ('event','fair-2027','Fair',$1,$2) returning id",
        [json({ ...eventPayload(), iso: "2027-03-01" }), id.treasurer],
      )
    ).id;
    const project = await call(
      "fin.save_project",
      tr,
      null,
      term2,
      "Charity fair",
      event2027,
      "Chapter members",
    );
    ok(project.id && !("created_by" in project), "treasurer creates a project");
    await refused("23514", "fin.save_project", tr, null, term2, "Old event", draft.id, null);
    await refused("23514", "fin.save_project", tr, null, term1, "Closed term", null, null);
    await refused("42501", "fin.save_project", mc, null, term2, "Reviewer project", null, null);

    // Budgets: proposed by the treasurer, approved independently with a fresh authenticator.
    await call("fin.propose_budget", tr, project.id, 50000, "Venue and supplies");
    await refused("42501", "fin.approve_budget", tr, project.id, "Approved by MC");
    await call("fin.approve_budget", mc, project.id, "Approved by MC");
    await refused("23514", "fin.approve_budget", mc, project.id, "Approved twice");
    await call("fin.approve_attribution", mc, project.id);
    const p2 = (await call("fin.overview", tr, term2)).projects.find((p) => p.id === project.id);
    eq(
      [p2.approved_centavos, p2.proposal_pending, p2.attribution_approved],
      [50000, false, true],
      "budget and public wording approved",
    );

    // Entries: idempotent saves, term chosen by date, independent review.
    const income = await call(
      "fin.record_entry",
      tr,
      "key-income-000000001",
      "sponsor",
      "2027-02-01",
      10000,
      "Sponsor gift",
      null,
      null,
      project.id,
      null,
      null,
      null,
    );
    eq(
      [income.direction, income.account_id],
      ["in", account],
      "direction and the single account are inferred",
    );
    eq(
      (
        await call(
          "fin.record_entry",
          tr,
          "key-income-000000001",
          "sponsor",
          "2027-02-01",
          10000,
          "Sponsor gift",
          null,
          null,
          project.id,
          null,
          null,
          null,
        )
      ).id,
      income.id,
      "a retried save returns the same entry",
    );
    await refused(
      "40001",
      "fin.record_entry",
      T.owner,
      "key-income-000000001",
      "sponsor",
      "2027-02-01",
      10000,
      "Other",
      null,
      null,
      null,
      null,
      null,
      null,
    );
    await refused(
      "23514",
      "fin.record_entry",
      tr,
      "key-income-000000002",
      "sponsor",
      "1999-02-01",
      10000,
      "Too early",
      null,
      null,
      null,
      null,
      null,
      null,
    );
    await refused(
      "42501",
      "fin.record_entry",
      mc,
      "key-income-000000003",
      "sponsor",
      "2027-02-01",
      10000,
      "Reviewer entry",
      null,
      null,
      null,
      null,
      null,
      null,
    );
    await refused("42501", "fin.review_entry", tr, income.id, "verified", null);
    await call("fin.review_entry", mc, income.id, "verified", null);
    await refused("40001", "fin.review_entry", T.owner, income.id, "rejected", "Second opinion");
    await sql(
      `update app.session_assurance set mfa_verified_at = now() - interval '6 minutes'
     where session_id = (select id from auth.session where token = $1)`,
      [tr],
    );
    await refused(
      "42501",
      "fin.record_entry",
      tr,
      "key-reversal-0000001",
      "reversal",
      "2027-02-02",
      10000,
      "Reverse gift",
      null,
      null,
      null,
      income.id,
      null,
      "Recorded twice",
    );
    await mfa("treasurer", tr);
    const reversal = await call(
      "fin.record_entry",
      tr,
      "key-reversal-0000001",
      "reversal",
      "2027-02-02",
      10000,
      "Reverse gift",
      null,
      null,
      null,
      income.id,
      null,
      "Recorded twice",
    );
    eq(
      [reversal.direction, reversal.project_id],
      ["out", project.id],
      "reversal mirrors the original",
    );
    const ownEntry = await call(
      "fin.record_entry",
      T.owner,
      "key-owner-000000001",
      "donation",
      "2027-02-03",
      500,
      "Owner donation",
      null,
      null,
      null,
      null,
      null,
      null,
    );
    await refused("42501", "fin.review_entry", T.owner, ownEntry.id, "verified", null);
    ok(true, "owners record entries but cannot review their own");

    // Receipts count toward the storage ceiling and are visible to finance roles only.
    await call("fin.begin_receipt_upload", tr, 2000);
    await refused("22023", "fin.begin_receipt_upload", tr, 11000000);
    const receiptId = "33333333-3333-4333-8333-333333333333";
    eq(
      (
        await call(
          "fin.register_receipt",
          tr,
          receiptId,
          income.id,
          "application/pdf",
          "a".repeat(64),
          2000,
        )
      ).bytes,
      2000,
      "receipt registered",
    );
    eq(
      (await call("fin.receipt_object", mc, receiptId)).key,
      `receipts/${receiptId}`,
      "reviewer can open the receipt",
    );
    await refused("42501", "fin.receipt_object", "tok-plain-0000000001", receiptId);
    const entries = (await call("fin.overview", mc, term2)).entries;
    eq(entries.find((e) => e.id === income.id).receipts.length, 1, "overview lists receipts");
    eq(entries.find((e) => e.id === income.id).state, "verified", "overview shows review state");

    // ---- Reconciliation, closing and reports (Phase 5b) ----
    await refused("42501", "fin.set_independent_review", tr, false);
    await call("fin.set_independent_review", T.owner, true);
    eq((await call("fin.overview", mc, term2)).independent_review, true, "policy set by owner");
    for (const e of (await call("fin.overview", mc, term2)).entries.filter(
      (e) => e.state === "pending",
    ))
      await call("fin.review_entry", e.mine ? T.owner : mc, e.id, "verified", null);
    const closing = Number((await call("fin.overview", mc, term2)).terms[0].totals.closing);
    await refused("23514", "fin.close_term", T.owner, term2, "2027-06-30");
    const off = await call(
      "fin.record_reconciliation",
      tr,
      term2,
      null,
      "2027-06-30",
      closing + 1,
      null,
    );
    eq(off.difference_centavos, 1, "ledger figure computed by the database");
    await call("fin.review_reconciliation", mc, off.id);
    await refused("23514", "fin.close_term", T.owner, term2, "2027-06-30");
    ok(true, "a term closes only with a matching reviewed reconciliation");
    const rec = await call(
      "fin.record_reconciliation",
      tr,
      term2,
      null,
      "2027-06-30",
      closing,
      "Statement",
    );
    await refused("42501", "fin.review_reconciliation", tr, rec.id);
    await refused("23514", "fin.close_term", T.owner, term2, "2027-06-30");
    await call("fin.review_reconciliation", mc, rec.id);
    await refused("40001", "fin.review_reconciliation", T.owner, rec.id);
    await refused("42501", "fin.close_term", tr, term2, "2027-06-30");
    eq(
      (await call("fin.close_term", T.owner, term2, "2027-06-30")).status,
      "closed",
      "term closed",
    );

    await refused("42501", "fin.prepare_report", mc, term2, null);
    const report = await call("fin.prepare_report", tr, term2, null);
    await refused("22023", "fin.prepare_report", tr, term2, null);
    const payload = (await call("fin.overview", mc, term2)).reports[0].payload;
    eq(Number(payload.totals.closing), closing, "report totals come from the verified ledger");
    ok(
      payload.income.length > 0 && !JSON.stringify(payload).includes("account"),
      "report lists verified lines without accounts",
    );
    await refused("42501", "fin.approve_report", tr, report.id);
    await call("fin.approve_report", T.owner, report.id);
    await refused("40001", "fin.approve_report", mc, report.id);
    eq(
      (
        await one(
          "select count(*)::int as n from ops.publication_job where reason = 'finance' and record_id = $1",
          [report.id],
        )
      ).n,
      1,
      "approval queues the rebuild",
    );
    eq(
      (await one("select version from pub.finance_report where id = $1", [report.id])).version,
      report.version,
      "approved report is publishable",
    );
    await refused("PT409", "fin.withdraw_report", T.owner, report.id, "Not yet published");
    ok(true, "only a published report can be withdrawn");

    // ---- Public snapshot (Phase 6) ----
    await as("app_admin");
    await fails("42501", "select pub.public_snapshot()");
    await as("app_publisher");
    const snap = (await one("select pub.public_snapshot() as r")).r;
    await su();
    const published = snap.finance.find((r) => r.id === report.id);
    ok(
      financeReportSchema.safeParse(published).success,
      "snapshot report matches the visitor format",
    );
    eq(
      snap.content.map((r) => r.slug).sort(),
      (await sql("select slug from pub.content")).rows.map((r) => r.slug).sort(),
      "snapshot content is the live content only",
    );
    ok(
      !/receipts\/|@example\.test|account_id|e_wallet|prepared_by/.test(JSON.stringify(snap)),
      "no receipts, staff or accounts in the snapshot",
    );
  }

  return count;
}
