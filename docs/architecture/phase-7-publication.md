# Phase 7 — Publication on Neon

Status: implemented locally and tested on real PostgreSQL 17. Nothing hosted has changed: the live
workflow still runs in its current mode until the owner completes the checklist below and sets
`CMS_MODE=neon`. Read [phase-6-public-transparency.md](phase-6-public-transparency.md) first.

## Owner decisions

- Cadence: the existing daily run at 00:17 Manila time, plus a manual run from the Actions tab.
- A failed build marks its jobs `failure` (retried on the next run) and leaves reports `pending`, so a
  temporary error never takes a report off the website. Reports are marked `failed` only by staff action.

## What changed

| Path                            | Change                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `scripts/neon-publisher.mjs`    | `collect`, `writeSnapshot`, `fetchMedia`, `recordOutcome`                        |
| `scripts/publish.mjs`           | `PUBLISH_SOURCE=neon` branch; static and Supabase paths unchanged                |
| `.github/workflows/publish.yml` | `CMS_MODE=neon` wiring: `NEON_PUBLISHER_URL` secret, `KV_MEDIA_NAMESPACE_ID` var |
| `db/tests/pg-setup.mjs`         | A per-run `app_publisher` login for tests                                        |
| `tests/publisher.test.mjs`      | Export, photo hashes, success, failure, mid-run work, publisher restrictions     |

## How a run works

1. Connect as the `app_publisher` login. In one read-only, repeatable-read transaction, read the
   unfinished jobs (`ops.publication_job` with status other than `success`), `pub.public_snapshot()`,
   the approved photos (`pub.media`) and the reports still `pending`. All four describe the same moment.
2. No unfinished jobs and no forced run (manual run or Manila date rollover): stop without building.
3. Write the snapshot to `src/data/published-content.json` after checking it with the visitor reader.
4. Download each approved derivative from private KV into `public/images/cms/<id>.webp` with
   `wrangler kv key get --remote`, unless the packaged file already has the recorded SHA-256. A file
   whose hash differs from the one recorded at approval stops the run.
5. Build, package and verify the visitor site, deploy it, and verify the hosted site.
6. Success: mark the collected jobs `success` and the collected reports `published` (with the GitHub run
   id). Jobs and approvals created during the run are not in the collected set, so they stay pending
   for the next run. A report withdrawn during the run is skipped; its withdrawal job republishes.
7. Failure at any step: mark the collected jobs `failure` and leave reports `pending`.

The publisher login can only read the `pub.*` views and `ops.publication_job`, and call
`ops.record_job`, `ops.record_report_publication` and `pub.public_snapshot()`. It cannot read drafts,
receipts, accounts or staff, and cannot change content.

## Hosted setup checklist (not done; needs separate authorization)

1. Neon: create a login role in `app_publisher` (for example `publisher_login`) with a generated
   password. Store its pooled connection string, with `sslmode=require`, as the GitHub secret
   `NEON_PUBLISHER_URL` in the `production` environment.
2. Cloudflare: give the deploy token (`CLOUDFLARE_API_TOKEN`) Workers KV Storage read access, and
   set the variable `KV_MEDIA_NAMESPACE_ID` to the media namespace id.
3. Run the workflow manually once while `CMS_MODE` is still the current mode, to confirm nothing changed.
4. Set `CMS_MODE=neon` and run the workflow manually. Check the run log, the hosted pages, and that the
   jobs show `success` in the admin overview.
5. Keep Supabase live until the Phase 10 cutover is verified.

## Limits

- In Neon mode the workflow installs dependencies and runs the security checks every day, then exits if
  nothing is pending. This uses a few minutes of Actions time per day.
- Photo downloads run one at a time; fine for the chapter's volume.
- The full Neon publish path (KV download and deploy) has not run against hosted services.

## Verification

- `tests/publisher.test.mjs` (PostgreSQL 17, as the `app_publisher` login): 4 tests.
- `npm test`: 148 passed, 0 failed, 2 skipped. `test:neon`: 243. `test:neon:pg`: 11 migrations.
  `test:database`: 388. Static dry run: 12 pages, 8 photos. `test-visitor-finance`: 18 pages verified.
  Lint: 0 errors. `tsc`: clean.
