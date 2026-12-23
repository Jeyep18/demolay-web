# Phase 6 — Public financial transparency

Status: implemented locally and tested on PGlite, real PostgreSQL 17 and a synthetic visitor build. The
live visitor package is still built from the Supabase snapshot, converted at build time. Read
[phase-5-finance.md](phase-5-finance.md) first.

## Owner decisions

- An event's term comes from its date; events no longer carry `termId`.
- Officers carry a plain-text `term` label (for example "2026–2027 term") instead of `termId`.
- The public page shows only what the verified ledger records. Responsible persons, project notes and
  term funding targets are no longer shown.
- Older Supabase reports are converted with Term A = 1 January–30 June and Term B = 1 July–31 December.

## What changed

| Path                                                                                                      | Change                                                                           |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `db/migrations/0011_public_snapshot.sql`                                                                  | `pub.public_snapshot()` for `app_publisher`, built only from the `pub.*` views   |
| `db/migrations/0008_content_media_api.sql`                                                                | Event payload without `termId`; officer `term` label; officer needs a live event |
| `src/lib/cms-schema.ts`                                                                                   | `payloadSchemas` (Neon), `legacyPayloadSchemas` (Supabase), report schemas       |
| `src/lib/legacy.ts`                                                                                       | Converts the Supabase snapshot: content, and reports as `imported_historical`    |
| `src/lib/public-snapshot.ts`                                                                              | Reads the Neon snapshot; returns `reports` instead of terms and ledger rows      |
| `src/lib/finance.ts`, `src/lib/report-period.ts`                                                          | Report summaries; report slugs and selection                                     |
| `src/routes/transparency.*.tsx`, `src/routes/history.tsx`                                                 | Pages rebuilt on the report format; officer term label                           |
| `src/worker.ts`, `src/static-response.ts`                                                                 | `?term=<slug>` routing; older `?year=&term=A` links still resolve                |
| `scripts/prerender.mjs`, `prepare-static.mjs`, `verify-visitor.mjs`, `publish.mjs`, `export-snapshot.mjs` | Report pages by slug; the snapshot is converted before reading                   |
| `src/components/admin/ContentManager.tsx`, `src/server/admin-api.ts`                                      | Neon forms use the new fields; the Supabase admin keeps the legacy format        |

## Snapshot contract

`pub.public_snapshot()` returns `{revision, content, media, finance}`. `finance` holds the latest good
version of each report (`pub.finance_report`): `{id, label, basis, version, payload, approved_at}` with the
payload built by `fin.report_payload`. The visitor validates it with `snapshotSchema`, and the report
totals must reconcile (closing = opening + income − expenses). Phase 7's publisher exports this function's
output to `src/data/published-content.json`.

A term that is still open can have a progress report (migration 0015). Its payload has `as_of`, the Manila
date it was prepared, and `term.ends_on` is null; a final report has an end date and no `as_of`. Withdrawing
a later version never brings a progress report back.

## Addresses

Reports are addressed by a slug of their label: `/transparency?term=2026-2027-term`. Without a selection
the latest report is shown. Older `?year=2026&term=A` links resolve to the converted "2026 Term A" report.
Anything else shows "Report unavailable". Event expense pages stay at `/transparency/<event-slug>`.

## Imported historical reports

`convertLegacyReport` turns a Supabase report into the new payload. The Phase 10 import stores the result
with `basis = 'imported_historical'`, so the visitor has one format. Converted reports have no
attributions, list income without categories, and use the half-year dates above.

## Verification

- `npm run test:neon`: 243 assertions, including the snapshot: publisher-only access, the report matches
  the visitor schema, live content only, and no receipts, staff or accounts.
- `tests/finance-api.test.mjs` (PostgreSQL 17): the publisher's snapshot is parsed by the visitor reader.
- `tests/public-data.test.mjs`: summaries, the conversion (dates, labels, idempotency) and report links.
- `scripts/test-visitor-finance.mjs`: a full visitor build with one converted Supabase report and one
  Neon-format report; 20 pages prerendered and verified.
- `npm test`: 144 passed, 0 failed, 2 skipped. `test:neon:pg`: 11 migrations. `test:database`: 388.
  Lint: 0 errors. `tsc`: clean. Bundle: 658.5 KiB gzip.

## Known limits

- The visitor package is still built from Supabase until Phase 7 switches the export to Neon.
- `fin.report_payload` took the event title from the current content record; fixed in Phase 9 (migration 0012).
- The pages have not been reviewed in a browser or on a phone.
