// Multi-connection races against real PostgreSQL. PGlite has one connection, so these lock-based
// rules were reasoned in Phase 1; here two transactions genuinely overlap. Synthetic data only.
import pg from "pg";

export async function runConcurrencyTests(setup, assert) {
  let count = 0;
  const clients = [];
  const connect = async (url) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    clients.push(client);
    return client;
  };
  const owner = setup.owner;
  const one = async (db, text, params = []) => (await db.query(text, params)).rows[0];
  const step = () => Math.floor(Date.now() / 30000);
  // Runs `first` and `second` in overlapping transactions: `second` starts while `first` still holds its locks.
  const race = async (a, b, first, second) => {
    await a.query("begin");
    await b.query("begin");
    const r1 = await a.query(first.text, first.params).then(
      () => null,
      (e) => e,
    );
    const pending = b.query(second.text, second.params).then(
      () => null,
      (e) => e,
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    const c1 = r1
      ? (await a.query("rollback"), r1)
      : await a.query("commit").then(
          () => null,
          (e) => e,
        );
    const r2 = await pending;
    const c2 = r2
      ? (await b.query("rollback").catch(() => {}), r2)
      : await b.query("commit").then(
          () => null,
          (e) => e,
        );
    return [c1, c2];
  };
  const successes = (results) => results.filter((r) => r === null).length;

  const person = async (key, email, sub) => {
    await owner.query(
      `insert into auth."user"(id,name,email,"emailVerified") values ($1,$2,$3,true)`,
      [`u-${key}`, key, email],
    );
    await owner.query(
      `insert into auth.account(id,"accountId","providerId","userId") values ($1,$2,'google',$3)`,
      [`a-${key}`, sub, `u-${key}`],
    );
  };
  const session = (key, token) =>
    owner.query(
      `insert into auth.session(id,token,"userId","expiresAt") values ($1,$2,$3,now()+interval '8 hours')`,
      [`s-${token}`, token, `u-${key}`],
    );
  const enroll = async (key) => {
    await owner.query(
      `insert into auth."twoFactor"(id,secret,"backupCodes","userId",verified) values ($1,'x','x',$2,true)`,
      [`t-${key}`, `u-${key}`],
    );
    await owner.query(`update auth."user" set "twoFactorEnabled" = true where id = $1`, [
      `u-${key}`,
    ]);
  };
  const a = await connect(setup.adminUrl);
  const b = await connect(setup.adminUrl);
  const ownerA = await connect(setup.ownerUrl);
  const ownerB = await connect(setup.ownerUrl);

  try {
    // ---- Two owners deactivating each other: the commit-time lock lets exactly one through ----
    for (const [key, sub] of [
      ["oa", "100001"],
      ["ob", "100002"],
    ]) {
      await person(key, `${key}@example.test`, sub);
      await owner.query(
        "insert into app.staff(email, role, user_id, google_sub) values ($1, 'owner', $2, $3)",
        [`${key}@example.test`, `u-${key}`, sub],
      );
    }
    const owners = await race(
      ownerA,
      ownerB,
      { text: "update app.staff set active = false where email = 'oa@example.test'" },
      { text: "update app.staff set active = false where email = 'ob@example.test'" },
    );
    assert.equal(successes(owners), 1, "only one concurrent owner removal commits");
    count++;
    assert.equal(
      (await one(owner, "select count(*)::int as n from app.staff where role = 'owner' and active"))
        .n,
      1,
      "one active owner remains",
    );
    count++;

    // ---- Concurrent first sign-ins bind the invitation once ----
    await person("inv", "inv@example.test", "200001");
    await owner.query("insert into app.staff(email, role) values ('inv@example.test', 'editor')");
    await session("inv", "token-invite-session-1");
    await session("inv", "token-invite-session-2");
    const binds = await race(
      a,
      b,
      { text: "select app.begin_session($1)", params: ["token-invite-session-1"] },
      { text: "select app.begin_session($1)", params: ["token-invite-session-2"] },
    );
    assert.equal(
      successes(binds),
      2,
      `both sessions of the invited user start: ${binds.map((e) => e?.message)}`,
    );
    count++;
    assert.equal(
      (await one(owner, "select count(*)::int as n from app.audit where action = 'staff.bound'")).n,
      1,
      "the invitation is bound exactly once",
    );
    count++;

    // ---- The same authenticator step submitted from two sessions at once ----
    await enroll("inv");
    const now = step();
    const replay = await race(
      a,
      b,
      { text: "select app.record_mfa($1, $2)", params: ["token-invite-session-1", now] },
      { text: "select app.record_mfa($1, $2)", params: ["token-invite-session-2", now] },
    );
    assert.equal(successes(replay), 1, "a concurrent replay of one code is rejected");
    count++;
    assert.equal(
      replay.find((r) => r)?.code,
      "42501",
      "the replay fails as an authorization error",
    );
    count++;

    // ---- Finance: two refunds that together exceed the original ----
    const staffId = async (email) =>
      (
        await one(owner, "insert into app.staff(email, role) values ($1, 'editor') returning id", [
          email,
        ])
      ).id;
    const treasurer = await staffId("treasurer@example.test");
    const reviewer = await staffId("reviewer@example.test");
    const account = (
      await one(
        owner,
        "insert into fin.account(name,kind) values ('Chapter e-wallet','e_wallet') returning id",
      )
    ).id;
    const term = (
      await one(
        owner,
        "insert into fin.term(label,starts_on,opening_centavos,opening_basis,created_by) values ('Synthetic term','2026-01-01',0,'verified_initial',$1) returning id",
        [treasurer],
      )
    ).id;
    let key = 0;
    const entrySql = (direction, kind, amount, related = null, date = "2026-02-01") => ({
      text: `insert into fin.entry(term_id,account_id,entry_date,direction,kind,amount_centavos,description,related_entry_id,idempotency_key,created_by)
             values ($1,$2,$3,$4,$5,$6,'Synthetic entry',$7,$8,$9)`,
      params: [
        term,
        account,
        date,
        direction,
        kind,
        amount,
        related,
        `synthetic-race-key-${String(++key).padStart(6, "0")}`,
        treasurer,
      ],
    });
    const income = entrySql("in", "sponsor", 1000);
    const incomeId = (await one(owner, `${income.text} returning id`, income.params)).id;
    await owner.query(
      "insert into fin.entry_review(entry_id,decision,reviewer_id) values ($1,'verified',$2)",
      [incomeId, reviewer],
    );
    const refunds = await race(
      ownerA,
      ownerB,
      entrySql("out", "refund", 600, incomeId),
      entrySql("out", "refund", 600, incomeId),
    );
    assert.equal(successes(refunds), 1, "concurrent refunds cannot exceed the original amount");
    count++;
    assert.equal(refunds.find((r) => r)?.code, "23514", "the second refund is a rule violation");
    count++;

    // ---- Finance: closing a term while an entry is being recorded ----
    await owner.query(
      "insert into fin.entry_review(entry_id,decision,reviewer_id) select id,'verified',$1 from fin.entry e where not exists(select from fin.entry_review r where r.entry_id = e.id)",
      [reviewer],
    );
    const closing = await race(ownerA, ownerB, entrySql("in", "sponsor", 500, null, "2026-03-01"), {
      text: "update fin.term set ends_on = '2026-12-31', status = 'closed', closed_by = $1, closed_at = now() where id = $2",
      params: [reviewer, term],
    });
    assert.equal(closing[0], null, "the in-flight entry commits");
    count++;
    assert.equal(closing[1]?.code, "23514", "the term cannot close over an unreviewed entry");
    count++;
    assert.equal(
      (await one(owner, "select status from fin.term where id = $1", [term])).status,
      "open",
    );
    count++;
  } finally {
    await Promise.all(clients.map((client) => client.end()));
  }
  return count;
}
