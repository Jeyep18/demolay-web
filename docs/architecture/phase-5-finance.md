# Phase 5 — Financial management on Neon

Status: implemented locally (steps 5a and 5b) and tested on PGlite and real PostgreSQL 17 with synthetic
data. No hosted resource exists. Supabase remains the default backend.
Read [phase-4-content-media.md](phase-4-content-media.md) first.

## What changed

| Path                                          | Change                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `db/migrations/0009_finance_api.sql`          | 5a `fin.*` API functions; the overview also lists reconciliations and reports             |
| `db/migrations/0010_finance_reports.sql`      | 5b reconciliation, closing, report, withdrawal and policy functions                       |
| `db/migrations/0008_content_media_api.sql`    | `app.stored_bytes()` for the 900 MB ceiling; event rules for finance projects and reports |
| `src/server/finance-api.ts`                   | `financeRoutes(env)`: overview, changes, receipt upload and download                      |
| `src/server/staff-auth.ts`                    | Calls accept schema-qualified names; constraint errors return 400; `PT409` → 409          |
| `src/worker.ts`, `src/server.ts`              | Pass `financeRoutes(env)` to `handleStaffApi`                                             |
| `src/components/admin/NeonFinanceManager.tsx` | Ledger, Projects, Reconciliation, Reports, and Terms and accounts screens                 |
| `src/routes/admin.tsx`                        | Uses the Neon screen on Neon; hides Finances for staff without a finance role             |

## Who may do what

The owner role includes both finance capabilities. When independent review is on (`fin.policy`), nobody
verifies an entry, reviews a reconciliation, or approves a budget, attribution or report they created.

| Route (`/api/admin/finance…`)       | Permission                                         | Database call                                          |
| ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| `GET ?term=`                        | Owner, treasurer, reviewer                         | `fin.overview`                                         |
| `POST /account`                     | Owner, fresh MFA                                   | `fin.save_account`                                     |
| `POST /term`                        | Owner, fresh MFA                                   | `fin.open_term`                                        |
| `POST /term/close`                  | Owner, fresh MFA                                   | `fin.close_term`                                       |
| `POST /policy`                      | Owner, fresh MFA                                   | `fin.set_independent_review`                           |
| `POST /project`                     | Treasurer                                          | `fin.save_project`                                     |
| `POST /project/approve-attribution` | Reviewer, fresh MFA                                | `fin.approve_attribution`                              |
| `POST /budget`                      | Treasurer                                          | `fin.propose_budget`                                   |
| `POST /budget/approve`              | Reviewer, fresh MFA                                | `fin.approve_budget`                                   |
| `POST /entry`                       | Treasurer; fresh MFA for reversals and adjustments | `fin.record_entry`                                     |
| `POST /entry/review`                | Reviewer, fresh MFA                                | `fin.review_entry`                                     |
| `POST /receipt`                     | Treasurer, open term                               | `fin.begin_receipt_upload`, KV, `fin.register_receipt` |
| `GET /receipt?id=`                  | Owner, treasurer, reviewer                         | `fin.receipt_object`, then KV                          |
| `POST /reconciliation`              | Treasurer, fresh MFA, open term                    | `fin.record_reconciliation`                            |
| `POST /reconciliation/review`       | Reviewer, fresh MFA                                | `fin.review_reconciliation`                            |
| `POST /report`                      | Treasurer                                          | `fin.prepare_report`                                   |
| `POST /report/approve`              | Reviewer, fresh MFA                                | `fin.approve_report`                                   |
| `POST /report/withdraw`             | Owner, fresh MFA                                   | `fin.withdraw_report`                                  |

## Ledger rules

- Entries are append-only. Only verified entries count toward balances (Option A).
- The term is chosen from the entry date. Dates outside every term are refused.
- Refunds and reversals take their account, project and opposite direction from the verified entry they
  correct. Adjustments stand alone and need a reason.
- Each entry carries an idempotency key, so a retried save returns the first result instead of a duplicate.
- The first term opens with a verified initial balance; later terms carry the previous closing balance.
- A project's linked event must take place within the project's term.
- Simultaneous reviews of one entry: one succeeds, the other gets 409.

## Reconciliation and closing (5b)

A reconciliation records the statement balance on a date; the database computes the ledger figure from
verified entries up to that date and stores the difference. Owner decision: a term closes only when a
reviewed reconciliation dated on the end date matches the live closing balance exactly, so an entry
verified after the reconciliation is caught. The 0005 trigger also requires every entry to be reviewed,
earlier terms to be closed, and a closing balance of zero or more. A closed term cannot change.

## Reports (5b)

The treasurer prepares a report for a closed term. Its snapshot is built in SQL (`fin.report_payload`) from
verified entries only: term dates, totals, projects (approved budget, net spending, approved attribution,
linked event) and income and expense lines. Accounts and staff are not included. A later version is a
correction and needs a reason; only the latest version can be approved.

A reviewer other than the preparer approves it. Approval sets publication to `pending`, queues an
`ops.publication_job('finance')`, and makes the report visible in `pub.finance_report`. The publisher
(Phase 7) confirms `published` or `failed`. An owner can withdraw a published report; the public view
then falls back to the previous good version, if any.

Event rules in `app.transition_content`: an event linked to a finance project cannot be published with a
date outside the project's term, and an event named in a pending or published report cannot be archived.

## Receipts

PDF, JPEG, PNG or WebP, at most 10 MiB, recognised from the file contents. Stored privately in Workers KV as
`receipts/<id>` and counted toward the 900 MB ceiling. Downloads are always attachments with
`Content-Security-Policy: sandbox`, so a PDF never opens as a page on the admin origin. Receipts can be
attached only while the term is open. Without the `MEDIA` binding, uploads return 503.

## Verification

- `npm run test:neon`: 239 assertions (PGlite), including the finance API sections for 5a and 5b.
- `npm run test:neon:pg`: 10 migrations and 11 concurrency assertions on PostgreSQL 17.
- `tests/finance-api.test.mjs`: the Worker handler end to end on PostgreSQL 17 with an in-memory KV —
  role refusals, budget approval, idempotent entries, receipts, the two-reviewer race, a reversal,
  an event moved outside its project's term refused at publication, reconciliation and closing, report
  preparation, the two-approver race, the publication job, the archive refusal, withdrawal and fallback.
- `npm test`: 143 passed, 0 failed, 2 skipped. `npm run test:database`: 388. Lint: 0 errors. `tsc`: clean.
  Bundle: 658.0 KiB gzip.

## Known limits

- The Neon finance screen has not been used in a browser; it is checked by types and lint only.
- Retrying a failed publication and confirming success belong to the publisher (Phase 7). The public
  transparency page that reads `pub.finance_report` is Phase 6.
- Phase 6 replaced the event and officer `YYYY-A` / `YYYY-B` term id ([phase-6-public-transparency.md](phase-6-public-transparency.md)).
- The responsible officer is not recorded on projects until officer profiles exist on Neon.
- Reconciliation compares total chapter funds, which equals the single e-wallet today; it must be split
  per account if a second account is opened.
