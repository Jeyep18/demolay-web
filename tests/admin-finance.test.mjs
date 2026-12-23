import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closingChecks,
  parseAmount,
  peso,
  projectMoney,
  recordedBalance,
  uncorrected,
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
