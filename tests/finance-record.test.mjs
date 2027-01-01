import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../src/components/admin/api-error.ts";
import {
  startRecord,
  validateRecord,
  recordSteps,
} from "../src/components/admin/finance/record-entry.ts";

const today = "2026-03-05";
const startsOn = "2026-01-01";
const date = "2026-03-02";
const cash = { id: "cash", active: true };
const bank = { id: "bank", active: true };
const overview = {
  accounts: [cash, { id: "closed", active: false }],
  entries: [],
  projects: [{ id: "camp" }],
};
const start = (options = {}) =>
  startRecord({
    type: "expense",
    overview,
    today,
    openTerm: { opening_centavos: 10000 },
    counts: { date, amounts: {} },
    ...options,
  });
const blank = {
  amount: "",
  description: "",
  kind: "",
  project: "",
  newProject: "",
  account: "cash",
  date: today,
  category: "",
  direction: "in",
  reason: "",
};

test("only active accounts count and only a known project is preselected", () => {
  assert.deepEqual(start({ project: "missing" }), { accounts: [cash], blank });
  assert.deepEqual(start({ project: "camp" }).blank, { ...blank, project: "camp" });
  for (const accounts of [[], [cash, bank]]) {
    assert.equal(start({ overview: { ...overview, accounts } }).blank.account, "");
  }
});

test("a copy keeps the original details ahead of defaults and only copies income kinds", () => {
  const copy = {
    id: "old",
    amount_centavos: 1201,
    description: "March",
    kind: "dues",
    account_id: "bank",
    project_id: "fair",
    entry_date: date,
    category: "Fees",
  };
  const copied = (entry) =>
    start({
      type: "income",
      from: "old",
      project: "camp",
      overview: { ...overview, entries: [entry] },
    }).blank;
  assert.deepEqual(copied(copy), {
    ...blank,
    amount: "12.01",
    description: "March",
    kind: "dues",
    account: "bank",
    project: "fair",
    date,
    category: "Fees",
  });
  assert.deepEqual(copied({ ...copy, kind: "expense", project_id: null, category: null }), {
    ...copied(copy),
    kind: "",
    project: "camp",
    category: "",
  });
});

test("corrections compare complete counts with the confirmed balance on the count date", () => {
  const out = { id: "old", entry_date: date, amount_centavos: 101, direction: "out" };
  const expense = { ...out, state: "verified" };
  const correction = (amounts, options = {}) =>
    start({
      type: "correction",
      counts: { date, amounts },
      overview: {
        ...overview,
        accounts: [...overview.accounts, bank],
        entries: [expense, { ...expense, state: "pending" }, { ...expense, entry_date: today }],
      },
      ...options,
    }).blank;
  const empty = { ...blank, account: "" };
  const low = { cash: "90", bank: "0" };
  assert.deepEqual(correction(low), {
    ...empty,
    date,
    amount: "8.99",
    direction: "out",
  });
  assert.deepEqual(correction({ cash: "90", bank: "9" }), { ...empty, date, amount: "0.01" });
  assert.deepEqual(correction({ cash: "90", bank: "8.99" }), empty);
  assert.deepEqual(correction({ cash: "90" }), empty);
  assert.deepEqual(correction(low, { openTerm: undefined }), empty);
  const noAccounts = { ...overview, accounts: [], entries: [expense] };
  assert.deepEqual(correction(low, { overview: noAccounts }), empty);
  assert.deepEqual(correction(low, { type: "expense" }), {
    ...empty,
    direction: "out",
  });
});

const form = { ...blank, amount: "1,250.51", description: "  Snacks  ", date };
const check = (type, fields, file) =>
  validateRecord({ type, form: { ...form, ...fields }, file, today, startsOn });
const limit = 10 * 1024 * 1024;
const receipt = new File(["sample"], "receipt.pdf");

test("missing fields show the exact errors for each record type", () => {
  const large = new File([new Uint8Array(limit + 1)], "large.pdf");
  const missing = { ...blank, amount: "0", account: "", date: "", project: "new" };
  assert.deepEqual(check("income", missing, large), {
    amount: null,
    errors: {
      amount: "Enter an amount above zero, such as 1250.50.",
      kind: "Choose where the money came from.",
      description: "Say what this money is.",
      newProject: "Enter a name for the new project.",
      account: "Choose one.",
      date: "Choose the date.",
      file: "Choose a file of at most 10 MB.",
    },
  });
  assert.deepEqual(check("expense", { project: "new", newProject: "  " }).errors, {
    newProject: "Enter a name for the new project.",
  });
  assert.deepEqual(check("expense", { description: " " }).errors, {
    description: "Say what the money was spent on.",
  });
  assert.deepEqual(check("correction", { description: "", reason: " four " }).errors, {
    reason: "Explain why in at least 5 characters.",
  });
  assert.deepEqual(check("correction", { description: "", reason: " 12345 " }).errors, {});
});

test("term dates and the 10 MB receipt limit are inclusive", () => {
  const file = new File([new Uint8Array(limit)], "exact.pdf");
  for (const date of [startsOn, today])
    assert.deepEqual(check("expense", { date }, file).errors, {});
  for (const date of ["2025-12-31", "2026-03-06"])
    assert.deepEqual(check("expense", { date }).errors, {
      date: "Choose a date from January 1, 2026, the first day of this term, up to today.",
    });
});

const projectPath = "/api/admin/finance/project";
const entryPath = "/api/admin/finance/entry";
const receiptPath = "/api/admin/finance/receipt";
const reviewPath = "/api/admin/finance/entry/review";
const projectRequest = [
  projectPath,
  { termId: "term", title: "Camp", eventContentId: null, publicAttribution: null },
];
const entryRequest = (fields = {}) => [
  entryPath,
  {
    idempotencyKey: "form-key",
    kind: "expense",
    entryDate: date,
    amountCentavos: 125051,
    description: "Snacks",
    category: null,
    accountId: "cash",
    projectId: null,
    relatedEntryId: null,
    direction: null,
    reason: null,
    ...fields,
  },
];
const newProject = { project: "new", newProject: " Camp " };

function recording(options) {
  const { type = "expense", fields, file, solo = false, answer } = options;
  let { failOnce } = options;
  const requests = [];
  const saved = [];
  let current = { ...form, ...fields };
  async function api(path, body) {
    requests.push([path, body]);
    if (path === failOnce) {
      failOnce = undefined;
      throw new Error("Connection lost");
    }
    if (path === projectPath) return { id: "added" };
    if (path === entryPath)
      return {
        id: "saved-id",
        amount_centavos: 125051,
        entry_date: date,
        description: type === "correction" ? "Balance correction" : "Snacks",
        ...answer,
      };
  }
  function steps() {
    const { amount, errors } = check(type, current, file);
    assert.deepEqual(errors, {});
    return recordSteps({
      api,
      type,
      form: current,
      file,
      solo,
      amount,
      termId: "term",
      idempotencyKey: "form-key",
      onProjectAdded: (patch) => {
        current = { ...current, ...patch };
      },
      onSaved: (id) => saved.push(id),
    });
  }
  return { steps, requests, saved, fields: () => current };
}

test("a retry reuses the form key and the added project after a lost entry response", async () => {
  const attempt = recording({ fields: newProject, failOnce: entryPath });
  const [project, entry] = attempt.steps();
  await project.do();
  assert.deepEqual(attempt.fields(), { ...form, project: "added" });
  await assert.rejects(entry.do(), /Connection lost/);
  assert.deepEqual(attempt.saved, []);
  const retry = attempt.steps();
  assert.equal(retry.length, 1);
  await retry[0].do();
  const expected = entryRequest({ projectId: "added" });
  assert.deepEqual(attempt.requests, [projectRequest, expected, expected]);
  assert.deepEqual(attempt.saved, ["saved-id"]);
});

test("when a second person must confirm, income is sent in centavos and left unconfirmed", async () => {
  const attempt = recording({
    type: "income",
    fields: { kind: "dues", category: " Fees ", project: "camp" },
  });
  for (const step of attempt.steps()) await step.do();
  assert.deepEqual(attempt.requests, [
    entryRequest({ kind: "dues", category: "Fees", projectId: "camp" }),
  ]);
});

test("an expense is always sent as an expense, also when copied from income", async () => {
  const attempt = recording({ fields: { kind: "dues" } });
  for (const step of attempt.steps()) await step.do();
  assert.deepEqual(attempt.requests, [entryRequest()]);
});

test("a correction sends the direction and trimmed reason without a receipt", async () => {
  const attempt = recording({
    type: "correction",
    fields: { direction: "out", reason: " Missing cash " },
  });
  for (const step of attempt.steps()) await step.do();
  assert.deepEqual(attempt.requests, [
    entryRequest({
      kind: "adjustment",
      direction: "out",
      reason: "Missing cash",
      description: "Balance correction",
    }),
  ]);
});

for (const [field, value] of [
  ["amount_centavos", 125050],
  ["amount_centavos", 125052],
  ["description", "Other"],
  ["entry_date", "2026-03-01"],
  ["entry_date", today],
]) {
  test(`an answer with ${field} ${value} returns 409 without marking the entry saved`, async () => {
    const attempt = recording({ answer: { [field]: value } });
    await assert.rejects(attempt.steps()[0].do(), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(
        error.message,
        "An earlier try was already saved with different details. Open Money in and out to check it before recording again.",
      );
      return true;
    });
    assert.deepEqual(attempt.saved, []);
  });
}

test("each step keeps its failure sentence and project creation has none", () => {
  for (const type of ["expense", "income", "correction"]) {
    const attempt = recording({
      type,
      fields: { ...newProject, kind: "dues", reason: "Count" },
      file: receipt,
      solo: true,
    });
    const steps = attempt.steps();
    assert.deepEqual(
      steps.map((step) => step.failed),
      [
        undefined,
        `The project was added, but the ${type} was not saved.`,
        `The ${type} was saved, but the receipt was not added. You can add it below.`,
        `The ${type} was saved, but it does not count in the balance yet. Confirm it below.`,
      ],
    );
  }
});

test("project, entry, receipt and confirmation run in order with the saved entry id", async () => {
  const attempt = recording({ fields: newProject, file: receipt, solo: true });
  for (const step of attempt.steps()) await step.do();
  const data = attempt.requests[2][1];
  assert.ok(data instanceof FormData);
  assert.deepEqual(
    [...data],
    [
      ["file", receipt],
      ["entryId", "saved-id"],
    ],
  );
  assert.equal(data.get("file"), receipt);
  assert.deepEqual(attempt.requests, [
    projectRequest,
    entryRequest({ projectId: "added" }),
    [receiptPath, data],
    [reviewPath, { entryId: "saved-id", decision: "verified", reason: null }],
  ]);
});

for (const failOnce of [receiptPath, reviewPath]) {
  test(`entry is already saved before a failure at ${failOnce}`, async () => {
    const attempt = recording({
      file: failOnce === receiptPath ? receipt : undefined,
      solo: true,
      failOnce,
    });
    const [entry, next] = attempt.steps();
    assert.deepEqual(attempt.saved, []);
    await entry.do();
    assert.deepEqual(attempt.saved, ["saved-id"]);
    await assert.rejects(next.do(), /Connection lost/);
    assert.deepEqual(attempt.saved, ["saved-id"]);
  });
}
