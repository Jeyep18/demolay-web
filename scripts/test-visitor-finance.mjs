import { execFileSync } from "node:child_process";
import { cp, mkdtempDisposable, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { upgradeSnapshot } from "../tests/legacy-fixtures.ts";

// Keep synthetic money out of the working snapshot and all deployable build directories.
await using fixture = await mkdtempDisposable(join(tmpdir(), "chapter-finance-"));
const root = fixture.path;
for (const name of [
  "src",
  "public",
  "scripts",
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
  "wrangler.jsonc",
  "wrangler.visitor.jsonc",
]) {
  await cp(name, join(root, name), { recursive: true });
}
await symlink(resolve("node_modules"), join(root, "node_modules"), "junction");
const file = join(root, "src/data/published-content.json");
const snapshot = JSON.parse(await readFile(file, "utf8"));
const event = (slug, iso, legacyTermId) => {
  const record = {
    id: crypto.randomUUID(),
    kind: "event",
    slug,
    title: "Synthetic activity",
    media_ids: [],
    payload: {
      iso,
      time: "09:00",
      place: "Test hall",
      state: "completed",
      ...(legacyTermId ? { termId: legacyTermId } : {}),
      host: "Test chapter",
      lead: "Test officer",
      summary: "Synthetic event",
      sections: [],
    },
  };
  snapshot.content.push(record);
  return record;
};
// One imported historical report, written in the older half-year format, and one from the ledger.
event("synthetic-activity-0", "2026-01-01", "2026-A");
const neonEvent = event("synthetic-activity-1", "2026-07-01");
snapshot.finance = [
  {
    term: {
      id: "2026-A",
      year: 2026,
      half: "A",
      opening: 10000,
      proposedSponsors: 0,
      proposedFundraising: 0,
    },
    projects: [
      {
        id: "p1",
        title: "Test project",
        termId: "2026-A",
        eventSlug: "synthetic-activity-0",
        proposed: 2000,
        notes: "",
        responsible: "Treasurer",
      },
    ],
    income: [],
    expenses: [
      {
        id: "e1",
        projectId: "p1",
        date: "2026-01-01",
        category: "Supplies",
        description: "Test materials",
        amount: 1250,
        responsible: "Treasurer",
      },
    ],
  },
  {
    id: crypto.randomUUID(),
    label: "2026–2027 Term",
    basis: "verified_ledger",
    version: 1,
    approved_at: "2027-01-05T00:00:00Z",
    payload: {
      term: { label: "2026–2027 Term", starts_on: "2026-07-01", ends_on: "2027-06-30" },
      totals: { opening: 8750, income: 500, expenses: 1250, closing: 8000 },
      projects: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          title: "Test project",
          attribution: "Supported by a test sponsor",
          approved_budget_centavos: 2000,
          net_spent_centavos: 1250,
          event: {
            id: neonEvent.id,
            slug: neonEvent.slug,
            title: neonEvent.title,
            date: "2026-07-01",
          },
        },
      ],
      income: [
        {
          date: "2026-07-01",
          kind: "dues",
          description: "Member dues",
          category: null,
          amount_centavos: 500,
          project_id: null,
        },
      ],
      expenses: [
        {
          date: "2026-07-01",
          kind: "expense",
          description: "Test materials",
          category: "Supplies",
          amount_centavos: 1250,
          project_id: "11111111-1111-4111-8111-111111111111",
        },
      ],
    },
  },
];
// The next term, still in progress.
snapshot.finance.push({
  ...snapshot.finance[1],
  id: crypto.randomUUID(),
  label: "2027 Term in progress",
  payload: {
    ...snapshot.finance[1].payload,
    as_of: "2027-08-01",
    term: { label: "2027 Term in progress", starts_on: "2027-07-01", ends_on: null },
    totals: { opening: 8000, income: 0, expenses: 0, closing: 8000 },
    projects: [],
    income: [],
    expenses: [],
  },
});
await writeFile(file, JSON.stringify(upgradeSnapshot(snapshot)));
execFileSync(process.execPath, ["scripts/publish.mjs"], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    PUBLISH_SOURCE: "static",
    PUBLISH_DRY_RUN: "true",
  },
});
