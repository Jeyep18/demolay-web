# Phase 10 — Supabase-to-Neon import and cutover

Status: the cutover ran on 2026-12-22. The admin, publishing, media and backups run on Neon and Workers KV. Open
Phase 9 rows: a phone and screen reader pass of the public site, and a custom domain if one is added. Read
[phase-9-acceptance.md](phase-9-acceptance.md) first.

## Owner decisions

- The importer reads the encrypted Supabase backup, restored into the disposable local drill
  container. It needs no live Supabase credentials.
- Each term's live Supabase report is imported once, as version 1. Older versions stay in the Supabase
  archive.
- The Supabase publish queue and backup-run history are not imported; Neon starts its own.
- At cutover, Supabase edits are paused and a full fresh import replaces any separate catch-up pass.

## What changed

| Path                              | Change                                                                 |
| --------------------------------- | ---------------------------------------------------------------------- |
| `scripts/neon-import.mjs`         | Imports a Supabase recovery into an empty Neon database and KV         |
| `scripts/restore-local-drill.mjs` | Optional `afterRestore` hook, run on the verified copy before removal  |
| `scripts/media-store.mjs`         | Reads and writes KV media through wrangler, for all Neon scripts       |
| `tests/neon-import.test.mjs`      | Import, repeatability and refusal cases (PostgreSQL 17, PGlite source) |

## What the import does

Mapping follows the Phase 1 table in [phase-1-database-security.md](phase-1-database-security.md).

- **Staff** keep their former user ID as `app.staff.id`, so every author link holds. Nobody is linked to
  Google yet: each person is linked by email at first sign-in and enrols an authenticator again.
  Treasurer and reviewer duties start empty. Former staff who authored records are imported as inactive
  editors. The import stops if there is no active owner.
- **Content**, publications and live records keep their IDs. Payloads go through `upgradeContent`
  (events drop `termId`; officers get a term label). Every row must also pass `app.validate_content`.
- **Media** is uploaded to Workers KV as `originals/<id>` and `derivatives/<id>.webp` with SHA-256 and sizes.
  `ready` becomes `approved`. Photos that are `approved` (not yet promoted), `promoting` or `revoking`
  stop the import: finish or cancel them in Supabase first.
- **Finance**: each live report becomes an `imported_historical` report through `convertLegacyReport`,
  approved by its original publisher and recorded as published. Its events come from live publications.
  Every Supabase finance draft is kept as a read-only note, because a draft may hold edits made after
  its last publication.
- **Audit** rows keep their IDs; authors without a staff identity become empty.
- **Not imported:** sign-in sessions, MFA factors, quotas, upload receipts, the publish queue and
  backup runs.

## Checks before commit

Everything loads in one transaction with the table rules on, so the finance triggers check each report
and publication. Before it commits, the import:

1. re-reads every imported table and compares it row by row with the source;
2. parses the Neon public snapshot with the visitor schema and compares its content, photos and reports
   with the Supabase public snapshot converted by `upgradeSnapshot`;
3. uploads each media file and reads it back from KV, comparing SHA-256.

Any difference rolls the database back. It prints a checksum of the imported data, which must be the
same for two runs of the same backup.

Neon limits that Supabase did not have will stop the import with a named error, for example a photo
over 5 MiB, alt text over 500 characters or a publication reason under 5 characters. Fix those in
Supabase and take a new backup.

## Running the import (owner)

Needs Docker with the local Supabase stack (`supabase_db_demolay-local-test`, used for the schema
bootstrap, as in the restore drill), wrangler signed in with write access to the target namespace, and:

- `RESTORE_PRIVATE_KEY_FILE`, `RESTORE_INDEX_KEY_FILE`, `BACKUP_GOOGLE_*`, `BACKUP_DRIVE_FOLDER_ID`;
- `IMPORT_TARGET_URL`: the migration owner's connection string for an **empty** Neon branch, with
  `sslmode=require`.

`node scripts/neon-import.mjs --kv-namespace <id>` restores the newest Supabase backup into the drill
container, imports it and reports "Import verified" with the checksum and counts.

## Database logins

The importer needs an empty database and runs the migrations itself, and the migrations create the group
roles. So create the logins (`app_auth`, `app_admin`, `app_publisher`, `app_backup`) after each import,
never before it. This replaces the order in the Phase 2, 7 and 8 checklists. Skip the Phase 2 step that
seeds the first owner: the import brings the staff list.

## Rehearsal (10b, needs authorization)

1. Prerequisites: an empty Neon project, the live and rehearsal KV namespaces, the KV tokens and the
   Google client. The storage and sign-in CPU decisions are made (see Phase 9).
2. Run the Supabase backup workflow, then import into a new disposable Neon branch and the rehearsal KV
   namespace.
3. Repeat into a second new branch. Both checksums must match.
4. Create the logins on the rehearsal branch and point a preview admin Worker at it; the owner signs in,
   enrols and checks content, media previews and reports.
5. Delete the rehearsal branches and namespace (owner, destructive).

## Cutover (10b, needs authorization)

1. Announce the pause. In the Supabase admin, set every editor inactive, so only the owner can sign in.
2. Run the Supabase backup workflow and confirm it succeeded.
3. Import into the production Neon branch and the live KV namespace. Record the checksum.
   Create the four logins, then store `NEON_PUBLISHER_URL`, `BACKUP_NEON_URL`, `DATABASE_URL_AUTH` and
   `DATABASE_URL_ADMIN`.
4. Set `CMS_MODE=neon` (GitHub variable) and `ADMIN_BACKEND=neon` (admin Worker variable); the publish
   workflow then uses `PUBLISH_SOURCE=neon`. Deploy the admin Worker.
5. The owner signs in, enrols an authenticator, adds the second owner and assigns treasurer and
   reviewer duties.
6. Run the publish workflow. Compare the new visitor site with the Supabase-built one, page by page.
7. Complete the Phase 9 **Hosted** rows, then run the Neon backup workflow and a restore drill.
8. Tell editors to sign in with Google and enrol.

## Cutover record (2026-12-22)

- Two rehearsal imports and the live import gave the same checksum:
  `2b44a99d63ad837ab7a3f77878b24c3e1b4f6a2e66aaa578c949e94703d375b3` (3 staff, 3 content records, 13 photos,
  58 audit rows, no finance reports; 26 files).
- The first publish from Neon left the text and images of all 8 public pages unchanged.
- Deploy the admin only with `npx wrangler deploy --config wrangler.jsonc`, after `npm run build`. A bare
  `wrangler deploy` follows the build tool's redirect and ships the wrong entry file.
- Versions before the cutover, for `wrangler rollback`: admin `93aef5dc-13c4-4f54-9bf7-cf4fa70f84bc`, visitor
  `adf182ad-797d-421d-8478-5773926cf566`.
- After the cutover: the first Neon backup and restore drill passed, daily backups were switched on, and the
  owner published a new photo from the live admin. The rehearsal branches, Worker and KV namespace were deleted.
- The Supabase project is paused, so a full rollback of the admin must resume it first.

## Rollback

Until editors resume work on Neon: set `CMS_MODE=supabase`, remove `ADMIN_BACKEND`, roll the admin and
visitor Workers back to their previous versions (`wrangler rollback`), and set the Supabase editors
active again. Supabase still holds every record. After editors resume on Neon, a rollback loses their
Neon changes unless they are entered again in Supabase. Supabase is retired only in Phase 10.1.

## Limits

- Media uploads run one at a time through wrangler; fine for the chapter's volume.
- Report history before the live version is not in Neon; it stays in the final Supabase archive.

## Verification

- `tests/neon-import.test.mjs`: 2 tests.
  - A full import: staff unbound with no duties, the former author inactive; `termId` removed; media
    approved and pending; the live report imported as published history with its event; two draft notes;
    audit kept; no sign-in state; a second import gives the same checksum; a non-empty target is refused.
  - A photo mid-promotion, missing files and a changed stored file each stop the import, and nothing is
    committed.
- `npm test`: 156 passed, 0 failed, 2 skipped. `test:neon`: 243. `test:neon:pg`: 13 migrations,
  11 concurrency assertions. `test:database`: 388. `tsc`: clean. Lint: 0 errors (16 existing warnings).
