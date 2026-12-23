# Phase 8 — Backups, recovery and alerts on Neon

Status: live since 2026-12-22. The first hosted backup and restore drill passed, and `BACKUPS_ENABLED=true`. Read
[phase-7-publication.md](phase-7-publication.md) first.

## Owner decisions

- Every backup includes all stored files: photo originals, public derivatives and receipts.
- The owner runs a restore drill every three months and after any schema migration.
- Alerts only (GitHub failure emails and the existing heartbeat service); no admin screen change.

## What changed

| Path                                 | Change                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------- |
| `scripts/neon-backup.mjs`            | Daily encrypted backup of the database and KV media as `app_backup`         |
| `scripts/neon-restore.mjs`           | Restore into an empty database, with built-in verification; media to folder |
| `scripts/neon-health.mjs`            | Fails when backups or publication stall for 30 hours                        |
| `.github/workflows/backup.yml`       | Runs the Neon backup daily or on request                                    |
| `.github/workflows/backup-stale.yml` | Adds the Neon health check                                                  |
| `db/tests/pg-setup.mjs`              | A per-run `app_backup` login; empty databases for restore tests             |
| `tests/neon-backup.test.mjs`         | The restore drill and failure cases                                         |

No migration was needed: `app_backup` already reads every table it must back up.

## Backup

The Drive storage, encryption (the offline owner's RSA public key plus AES-GCM), authenticated index,
30-day retention and heartbeat are shared helpers in `scripts/backup-lib.mjs`. `backup-stale.mjs` checks
the newest recovery point twice a day.

- **One snapshot.** All tables, the migration list and the media list are read in one repeatable-read,
  read-only transaction. The data is exported as JSON rather than with `pg_dump`, so no Postgres client is
  needed and column-restricted tables work. A pooled connection is fine.
- **Not backed up:** sign-in sessions, verification tokens, authenticator secrets, OAuth tokens (only the
  identity columns of `auth.account`), rate counters and the migration table. A table `app_backup` cannot
  read fails the backup; it is never skipped silently.
- **Media.** Each file is named in Drive from a keyed hash of its recorded SHA-256, so unchanged files are
  neither downloaded from KV nor uploaded again. A downloaded file must match its recorded hash.
- **Records.** Each run calls `ops.record_backup` (success or failure). A run's own success row is written
  after its snapshot, so it appears in the next backup.

## Restore

`neon-restore.mjs` refuses a database that is not empty. It applies this checkout's migrations and
refuses to continue if they differ from the backup's (check out the revision in the manifest). It then
loads every table in one transaction with table rules switched off, in foreign-key order, resets the ID
counters, and re-reads every table to compare with the backup. Authenticator sign-in is switched off for
all staff, who enrol again on first sign-in.

## Quarterly restore drill (owner)

From the matching checkout, run `npm run restore:drill` in an interactive terminal with Node 24,
Docker Desktop and a locally cached `postgres:17` image. Confirm with `y` to allow Drive reads and
automatic removal of this run's temporary database, volume and media. The command can start Docker
Desktop. It never pulls an image, creates a backup or accepts a target URL or KV namespace.

The default kit is `Documents/07 Backups/Demolay Web Backups` under your home directory. Set
`DEMOLAY_RECOVERY_DIR` to use another folder. Keep these files outside the checkout:

- `recovery-keys/backup-private.pem` and `recovery-keys/backup-index.key`
- `backup-drive-production.env.local` containing `BACKUP_GOOGLE_CLIENT_ID`,
  `BACKUP_GOOGLE_CLIENT_SECRET`, `BACKUP_GOOGLE_REFRESH_TOKEN` and `BACKUP_DRIVE_FOLDER_ID`

The drill uses the newest authenticated completion index within the existing 30-hour freshness
window. After a migration, wait for a matching backup or separately authorize a new snapshot.
The restore compares migration checksums before loading rows. A mismatch stops the drill.
Record the terminal summary below only after verification and cleanup succeed. Time includes
backup selection, Docker startup, recovery and cleanup. No report file is saved.

Keep the terminal open until cleanup finishes. A forced shutdown can leave sensitive local copies.
If cleanup fails, use the reported resource names to identify this run before removing anything.
Never remove the kit itself. The automated command still needs an owner-run acceptance drill.

### Manual fallback

1. Start an empty local database:
   `docker run -d --name demolay-drill -e POSTGRES_PASSWORD=<local> -p 127.0.0.1:55433:5432 postgres:17`
2. Set `RESTORE_TARGET_URL=postgres://postgres:<local>@127.0.0.1:55433/postgres`,
   `RESTORE_PRIVATE_KEY_FILE`, `RESTORE_INDEX_KEY_FILE` and the `BACKUP_GOOGLE_*` and
   `BACKUP_DRIVE_FOLDER_ID` values.
3. Find the newest index file (`<id>-complete.json`) in the Drive backup folder and run
   `node scripts/neon-restore.mjs <index file id> <private media folder>`.
4. It must report "Database restored and verified". Note the date, then delete the container and the
   media folder.

| Drill date | Backup                                         | Result                                                                |
| ---------- | ---------------------------------------------- | --------------------------------------------------------------------- |
| 2026-12-22 | 2026-12-22 07:55 UTC, workflow run 51004877506 | Every table matched; 26 media files; 28 seconds                       |
| 2026-12-23 | 2026-12-23 04:45 UTC, workflow run 51249708307 | After migration 0015: every table matched; 28 media files; 36 seconds |
| 2026-12-23 | Encrypted daily backup #80 (`85d7a76`) | Owner verified the local restore after migration 0016 with 28 media files and exit code 0. |

Next drill: March 2027, or after any migration.

For a real recovery, the target is a new Neon branch or project; add `--kv-namespace <id>` to upload the
media. Both need separate authorization.

## Recovery targets

At most 24 hours of data lost (daily backup); about 4 hours to restore. Neon Free keeps 6 hours of
history, which helps with recent mistakes but does not replace the backups.

## Alerts

- `neon-health.mjs` (twice daily, as `app_backup`): no successful backup in 30 hours, or a publication
  job pending or failed for more than 30 hours, fails the workflow.
- A failed workflow emails the owner through GitHub; missed heartbeats alert through the heartbeat
  service.

## Hosted setup checklist (done 2026-12-22)

1. Neon: create a login role in `app_backup` with a generated password. Store its connection string, with
   `sslmode=require`, as `BACKUP_NEON_URL` in the GitHub `backup` environment.
2. Cloudflare: create a Workers KV Storage read token as `BACKUP_KV_READ_TOKEN` in the `backup`
   environment; set `KV_MEDIA_NAMESPACE_ID` and `CLOUDFLARE_ACCOUNT_ID` there.
3. Reuse the existing backup key, index key, Drive and heartbeat secrets.
4. After `CMS_MODE=neon`, run the backup workflow manually with "create snapshot", then run the first
   restore drill.

## Limits

- The backup is limited to 64 MiB per encrypted file, which is far above the chapter's database size.
- Media downloads run one at a time through wrangler.
- A restore into a hosted Neon branch and KV has not been tested; the drill used a local database.

## Verification

- `tests/neon-backup.test.mjs` (PostgreSQL 17): 5 tests.
  - The backup excludes secrets and unchanged media is not downloaded again.
  - A changed stored file stops the backup and is recorded as a failure.
  - The restore matches the source table by table, with the same public snapshot and term totals; MFA is
    reset and the ID counters continue.
  - A wrong key, a tampered file and different migrations are refused.
  - The health check catches stalled publication and missing backups.
- `npm test`: 153 passed, 0 failed, 2 skipped (includes the unchanged Supabase backup tests).
  `test:neon`: 243. `test:neon:pg`: 11 migrations. `test:database`: 388. Lint and `tsc`: clean.
