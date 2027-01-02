import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closingChecks,
  isReplaced,
  parseAmount,
  peso,
  progressBlocked,
  projectMoney,
  recordedBalance,
  uncorrected,
  overviewPath,
} from "../src/components/admin/finance/finance-data.ts";

const entry = (extra) => ({
  id: "e",
  project_id: null,
  related_entry_id: null,
  entry_date: "2026-08-01",
  direction: "out",
  kind: "expense",
  amount_centavos: 100,
  state: "verified",
  ...extra,
});

test("amounts are read the way people write them, and unclear ones are refused", () => {
  assert.equal(parseAmount("1250.50"), 125050);
  assert.equal(parseAmount("₱1,250.50"), 125050);
  assert.equal(parseAmount(" 12,345,678 "), 1234567800);
  for (const wrong of ["", "0", "1,2", "12,50", "1.234", "-5", "five", "1,250,50"])
    assert.equal(parseAmount(wrong), null, wrong);
  assert.equal(parseAmount("0", { zero: true }), 0);
  assert.equal(parseAmount("", { zero: true }), null);
  assert.equal(peso(-125050), "−₱1,250.50");
});

test("only counted records up to the date reach the balance", () => {
  const entries = [
    entry({ direction: "in", amount_centavos: 5000 }),
    entry({ amount_centavos: 700 }),
    entry({ amount_centavos: 900, state: "pending" }),
    entry({ amount_centavos: 900, state: "rejected" }),
    entry({ amount_centavos: 50, entry_date: "2026-08-02" }),
  ];
  assert.equal(recordedBalance({ opening_centavos: 1000 }, entries, "2026-08-01"), 5300);
  assert.equal(recordedBalance({ opening_centavos: 1000 }, entries, "2026-08-02"), 5250);
});

test("project spending follows the public report", () => {
  const entries = [
    entry({ project_id: "p", amount_centavos: 3000 }),
    entry({ project_id: "p", amount_centavos: 400, direction: "in", kind: "sponsor" }),
    entry({ project_id: "p", amount_centavos: 100, direction: "in", kind: "refund" }),
    entry({ project_id: "p", amount_centavos: 999, state: "pending" }),
    entry({ amount_centavos: 999 }),
  ];
  assert.deepEqual(projectMoney({ id: "p", approved_centavos: 2000 }, entries), {
    spent: 2500,
    received: 400,
    budget: 2000,
    left: -500,
  });
  assert.equal(projectMoney({ id: "p", approved_centavos: null }, entries).left, null);
});

test("corrections use up a record, and rejected ones do not", () => {
  const original = entry({ id: "a", amount_centavos: 1000 });
  const back = (state) => entry({ related_entry_id: "a", amount_centavos: 300, state });
  assert.equal(uncorrected(original, [original, back("verified"), back("pending")]), 400);
  assert.equal(uncorrected(original, [original, back("rejected")]), 1000);
});

test("a term closes only on a confirmed check that equals its balance now", () => {
  const term = { totals: { closing: 500 } };
  const checks = [
    { reviewed: true, statement_centavos: 500 },
    { reviewed: false, statement_centavos: 500 },
    { reviewed: true, statement_centavos: 400 },
  ];
  assert.deepEqual(closingChecks(term, checks), [checks[0]]);
});

test("a newer report replaces the earlier ones, and a progress report never comes back", () => {
  const report = (version, publication, as_of) => ({ version, publication, payload: { as_of } });
  const progress = report(1, "published", "2026-08-01");
  const final = report(1, "published");
  for (const publication of ["pending", "published"]) {
    assert.equal(isReplaced(progress, [report(2, publication), progress]), true);
    assert.equal(isReplaced(final, [report(2, publication), final]), true);
  }
  assert.equal(isReplaced(progress, [report(2, "withdrawn"), progress]), true);
  assert.equal(isReplaced(final, [report(2, "withdrawn"), final]), false);
  assert.equal(isReplaced(progress, [report(2, null), progress]), false, "not approved yet");
});

test("progress is not shared before the term starts or past a future record", () => {
  const term = { label: "Term A", starts_on: "2026-07-01" };
  const later = entry({ entry_date: "2026-09-01" });
  assert.match(progressBlocked(term, [], "2026-06-30"), /not started/);
  assert.match(progressBlocked(term, [later], "2026-08-31"), /future/);
  assert.equal(progressBlocked(term, [later], "2026-09-01"), undefined);
  assert.equal(progressBlocked(term, [{ ...later, state: "pending" }], "2026-08-31"), undefined);
});

test("naming the newest term asks for the same records as naming none", () => {
  const terms = [{ id: "new" }, { id: "old" }];
  assert.equal(overviewPath(undefined, terms), "/api/admin/finance");
  assert.equal(overviewPath("new", terms), "/api/admin/finance");
  assert.equal(overviewPath("old", terms), "/api/admin/finance?term=old");
  assert.equal(overviewPath("new", []), "/api/admin/finance?term=new");
  assert.equal(overviewPath("new", [{ id: "newer" }, ...terms]), "/api/admin/finance?term=new");
});
