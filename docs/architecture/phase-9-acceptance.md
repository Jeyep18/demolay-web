# Phase 9 — Production acceptance

Status: accepted locally, and most **Hosted** rows passed after the 2026-12-22 cutover. The rows still marked
**Hosted** are open. Read [phase-8-recovery.md](phase-8-recovery.md) first.

## Decisions

- The report payload names a linked event by its live publication (recommended fix, approved with the plan; migration 0012).
- The sign-in CPU overage on Workers Free is accepted (2026-12-22): stay on Free and monitor sign-in errors (see Limits).
- Media is stored in Workers KV instead of R2, which needs a payment method (2026-12-22, migration 0013).

## What changed

| Path                                                | Change                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| `db/migrations/0012_report_event_publication.sql`   | `fin.report_payload` reads the event from `app.live_content`, not drafts |
| `tests/finance-api.test.mjs`                        | An unpublished rename does not reach the report                          |
| `db/tests/foundation.mjs`, `test-neon-postgres.mjs` | Migration count 12                                                       |
| `src/public.css`                                    | 44 px phone targets for "In this story" and the "All events" back link   |

Before the fix, a project linked to a draft-only event put a link to a page that did not exist into the
public report, and an unpublished title edit changed the next report.

## Acceptance checklist

Evidence: **T** automated test, **S** script, **B** browser review (this phase), **R** code review.

| Area           | Requirement                                                                                   | Evidence                                                          | Status         |
| -------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------- |
| Visitor        | All pages build, prerender and verify; no private origins in the package                      | S `publish.mjs` dry run (12 pages), `verify-visitor.mjs`          | Local pass     |
| Visitor        | Only GET/HEAD; allowlisted paths; admin, OAuth and internal report paths return 404           | T `visitor-worker.test.mjs`; R                                    | Local pass     |
| Visitor        | Security headers and CSP without inline scripts; pages refuse framing                         | T `public-pages`, `security`; B (framing refused)                 | Local pass     |
| Visitor        | Reports and event finance summaries render from Neon-format reports                           | S `test-visitor-finance.mjs` (18 pages)                           | Local pass     |
| Visitor        | Same result on the hosted Worker                                                              | S 10 pages return 200; first Neon publish left the text unchanged | Hosted pass    |
| Visitor        | Same result on a custom domain                                                                | None configured; check if one is added                            | Not applicable |
| Accessibility  | `lang`, title, one `h1`, `main`, no heading skips, image alt, named links and fields          | B, 13 pages at 375 and 1280 px                                    | Local pass     |
| Accessibility  | No horizontal scroll on a phone                                                               | B, 375 px                                                         | Local pass     |
| Accessibility  | Tap targets: 44 px for standalone controls; nothing under the 24 px WCAG 2.2 AA minimum       | B; fixed two targets                                              | Local pass     |
| Accessibility  | Skip link, visible focus, reduced motion                                                      | R `PublicPage.tsx`, `public.css`; T `chapter-motion`              | Local pass     |
| Accessibility  | Real phone (iOS Safari and Android Chrome) and screen reader pass                             | Owner check of the public site, 2026-12-22                        | Hosted pass    |
| Admin          | Google-only sign-in; every other Better Auth route unreachable                                | T `staff-auth.test.mjs`; R                                        | Local pass     |
| Admin          | Mandatory authenticator; reuse refused; a Google-only session cannot remove a verified factor | T `staff-auth`, `test:neon`; R                                    | Local pass     |
| Admin          | 8 h absolute and 30 min idle sessions; staff bound to Google subject                          | T `test:neon`; R                                                  | Local pass     |
| Admin          | Exact `Origin` plus CSRF token on every POST                                                  | T `staff-auth`, `content-api`, `finance-api`                      | Local pass     |
| Admin          | Owner-only actions refused for other roles; owner cannot reset their own MFA                  | T `test:neon` (243), `staff-auth`                                 | Local pass     |
| Admin          | Signed-out screen: labelled, no phone overflow                                                | B (signed-in screens need Google sign-in)                         | Local pass     |
| Admin          | First owner sign-in and enrolment on the live admin; break-glass                              | S live audit; break-glass on a rehearsal branch                   | Hosted pass    |
| Admin          | Signed-in screens on a phone                                                                  | Owner check, 2026-12-22                                           | Hosted pass    |
| Content/media  | Upload type, size and hourly limits; 900 MB ceiling; private KV keys from the server          | T `content-api.test.mjs`; R                                       | Local pass     |
| Content/media  | Cloudflare Images conversion and KV bindings                                                  | S new photo uploaded, approved and published live                 | Hosted pass    |
| Finance        | Independent review of entries, budgets, reconciliations and reports                           | T `finance-api`, `test:neon`                                      | Local pass     |
| Finance        | A term closes only on a reviewed reconciliation that matches the ledger                       | T `finance-api`                                                   | Local pass     |
| Finance        | Visitors see approved, published reports with verified entries only; no receipts or accounts  | T `finance-api`, `test:neon`, `publisher`                         | Local pass     |
| Finance        | Reports name events by their live publication                                                 | T `finance-api` (new)                                             | Local pass     |
| Publication    | Jobs, retry on failure, reports stay pending until a build succeeds                           | T `publisher.test.mjs`                                            | Local pass     |
| Publication    | Publish run downloads KV media and deploys the visitor Worker                                 | S run 51007424383 (manual); all 9 photos load                     | Hosted pass    |
| Backup/restore | One consistent snapshot; secrets excluded; media deduplicated by hash                         | T `neon-backup.test.mjs`                                          | Local pass     |
| Backup/restore | Restore matches source table by table and public snapshot; MFA reset                          | T `neon-backup.test.mjs`                                          | Local pass     |
| Backup/restore | Health alerts for stalled backups and publication                                             | T `neon-backup.test.mjs`                                          | Local pass     |
| Backup/restore | First hosted backup and restore drill                                                         | S run 51004877506; see Phase 8                                    | Hosted pass    |
| Backup/restore | First scheduled publish, backup and health check                                              | S runs 51174394458, 51201539070, 51202848167 (2026-12-22 UTC)     | Hosted pass    |
| Security       | Review of the Neon work (below); `bun audit` clean                                            | R; S                                                              | Local pass     |

The chain from admin to visitor is covered link by link rather than by one test: the admin API writes
on PostgreSQL and its snapshot is parsed by the visitor reader (`finance-api`), the publisher collects
and writes that snapshot (`publisher`), the visitor build is verified (`test-visitor-finance`), and a
restore reproduces the same public snapshot (`neon-backup`).

## Workers and free-tier limits

| Limit                              | Measured                                                                                                                  | Headroom               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Worker size, 3 MiB gzip (Free)     | Admin 3,636 KiB raw / 659 KiB gzip; visitor 8 KiB / 3 KiB                                                                 | 78% and ~100% free     |
| Static files, 20,000 per version   | 97 files in the visitor package                                                                                           | Ample                  |
| Static file size, 25 MiB each      | Largest: `installation-highlight.mp4`, 23.9 MB (22.8 MiB)                                                                 | **91% used**           |
| Subrequests, 50 per request (Free) | Admin: one Postgres pool per request, plus Google calls at sign-in                                                        | Under 10               |
| CPU, 10 ms per request (Free)      | Hosted (Phase 3): sign-in callback 61–73 ms, enrol 51 ms, verify 9–21 ms, other calls 3–7 ms; visitor serves static files | **Over on sign-in**    |
| GitHub Actions minutes             | Public repository: free on standard runners                                                                               | No limit               |
| Neon Free (0.5 GB, compute hours)  | Chapter data is far below; one daily publish and backup run                                                               | Ample (confirm hosted) |
| KV (1 GB free, then refused)       | 900 MB media ceiling (migration 0013)                                                                                     | Never billed on Free   |

## Security review

A read-only review of the uncommitted Neon work traced each admin route from the request to the
SECURITY DEFINER SQL function. No finding reached the confidence bar. Areas checked and found sound:

- SQL: constant function names, parameterised arguments; identifier quoting in backup and restore.
- Grants: EXECUTE revoked from PUBLIC; internal helpers granted to no application role;
  `search_path=''` on every definer function.
- Sessions, MFA, CSRF and origin checks, and the owner, treasurer and reviewer separation.
- Storage keys built on the server; receipts served as attachments with `CSP: sandbox`; types from file bytes.
- The public snapshot reads only the three `security_barrier` views.
- Workflows: the pull-request workflow has no secrets; scheduled workflows sit behind an environment
  gate; scripts log fixed messages only (the repository and its logs are public).

Below the bar: authenticator guessing is limited to 5 tries a minute per staff member.

## Fixes after the cutover

- **Ended staff sessions (2026-12-22, PR #9).** After 30 idle minutes or 8 hours, the session check returned 403,
  so the admin showed "Administration unavailable" without the Google button. The public website link led back to
  the same screen. Ended sessions now return 401, which offers sign-in again; role, authenticator, CSRF and origin
  refusals stay 403. The admin Worker was deployed as `a3845968-ade0-44f9-a1c4-0abf53028a85`. The signed-out
  session check (401), the Google redirect and the public link were checked live. The owner still has to confirm
  the return after 30 idle minutes.

## Progress reports go live (2026-12-23, PR #12)

- Backup run 51248919468 succeeded, then migration 0015 was applied to the live database. It held no finance
  terms, entries or reports at the time.
- The admin Worker was deployed as `4306d62c-7535-4859-bada-eba00b22d372`. The admin page returns 200 and its
  finance API refuses signed-out requests (401). The new Reports screen still needs a signed-in check.
- Publish run 51249663984 succeeded and eight public pages return 200.
- The restore drill after the migration passed; see Phase 8.
- The first check of `main` failed once: the prerender got a redirect for `/transparency?term=…`. The same code
  passed on the pull request and on a second run. The cause is not confirmed.

## Staff admin redesign goes live (2026-12-23, PR #13)

- Backup run 51262700250 succeeded, then migration 0016 was applied to the live database at 06:10 UTC. It was the
  only one waiting. It adds and replaces functions only: row counts in all 26 tables were the same before and
  after, and none of its functions can be run by the public role.
- The admin Worker was deployed as `099a5276-4f92-49f8-b16f-a1a83e7341cd`. The admin page returns 200 with the
  new files, its API refuses signed-out requests (401), and six public pages return 200.
- On the deployed build: `npm test` 139 passed, 0 failed, 0 skipped; `test:neon` 260; `test:neon:pg` 11
  concurrency assertions; lint 0 errors.
- To go back, run `wrangler rollback` to `4306d62c-7535-4859-bada-eba00b22d372`. Migration 0016 can stay.
- Not checked yet: the new screens signed in on the live site, a photo upload to the real storage, a real phone,
  a screen reader, browser zoom and reduced motion.

- On 2026-12-23 the owner confirmed the local restore after migration 0016 passed with 28 media files
  and exit code 0. See the [Phase 8 drill log](phase-8-recovery.md#quarterly-restore-drill-owner).

## Still open

- Signed-in check of the redesigned admin, including one large phone photo.
- Second owner's sign-in and authenticator setup.
- Owner check that the sign-in screen returns after 30 idle minutes.

## Limits

- **Sign-in CPU.** The sign-in callback and enrolment exceed the Workers Free 10 ms CPU limit. The
  hosted test completed normally, but Cloudflare may stop such requests. The owner accepted this and
  monitors sign-in errors; Workers Paid is the fallback.
- **Video size.** A replacement video over 25 MiB would fail the deployment; keep it compressed or host
  it elsewhere.
- **Button size.** Admin buttons are 44 px high since PR #13. In-page story links are 30 px, which meets
  WCAG 2.2 AA (24 px).
- The browser review used a desktop browser at phone widths. The owner then checked the public site on phones
  and with a screen reader and reported no problems; device models were not recorded.
- The automated contrast check could not read `oklch` colours; those elements were checked by hand.

## Verification

- `npm test` (with the 5183 preview and PostgreSQL 17): 153 passed, 0 failed, 2 skipped.
- `test:neon`: 243. `test:neon:pg`: 12 migrations, 11 concurrency assertions. `test:database`: 388.
- Visitor dry run: 12 pages, 8 photos. `test-visitor-finance`: 18 pages.
- `bun audit`: no vulnerabilities (568 packages). `tsc`: clean. Lint: 0 errors (16 existing warnings in
  `src/components/ui` and theme files).
