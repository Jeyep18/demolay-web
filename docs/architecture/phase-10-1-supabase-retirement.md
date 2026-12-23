# Phase 10.1 — Supabase retirement

Status: retired on 2026-12-22. Both hosted Supabase projects were deleted before the new privacy notices went live.

## Owner decisions (2026-12-22)

- Keep the last Supabase backup as an encrypted archive for one year, then delete it. The privacy notices say so.
- Remove the Supabase code, its tests and both `@supabase` packages. A rollback to Supabase is no longer possible.

## Archive

The backup of 2026-12-22 06:26 UTC (workflow run 50990241955) was copied from Google Drive, still encrypted, to
`supabase-archive-2026-12-22` in the owner's private backups folder: 27 files, each matching its recorded SHA-256.

Restore check, 2026-12-22: reading only the local copy, the full database (3 staff, 3 content records, 58 audit
rows) and 34 media objects were restored into a disposable container and verified.

- Delete the folder after **22 December 2027**.
- Older Supabase recovery points in Google Drive expire under the normal 30-day retention, by 21 January 2027.
- To read the archive, check out commit `53f412f`, the last one with the Supabase restore scripts. Pass
  `recover()` in `scripts/restore.mjs` a reader over the folder (`INDEX.json`, then `<file id>.enc`) with the
  offline private key and index key. `extractRecovery()` then writes plain SQL and photos, without Docker.

## What changed

| Path                                                    | Change                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| `supabase/`, `src/server/admin-api.ts`, `admin-edge.ts` | Removed: schema, functions, certificates and the old admin API     |
| `src/worker.ts`, `src/server.ts`                        | Always use staff authentication on Neon; `ADMIN_BACKEND` is gone   |
| `src/server/image-validation.mjs`                       | Moved from the Supabase image function                             |
| `src/components/admin/`                                 | Old finance screen and authenticator panel removed                 |
| `scripts/backup-lib.mjs`                                | Keeps encryption, index, Drive, retention and the media path check |
| `scripts/publish.mjs`, publish and backup workflows     | Neon only; `CMS_MODE` is no longer read                            |
| `src/data/published-content.json`                       | Converted once; `tests/legacy-fixtures.ts` converts test fixtures  |
| `src/routes/privacy.tsx`, `public/oauth/privacy.html`   | The paused copy is replaced by the archive and its deletion date   |

The content security policy no longer allows images from `supabase.co`.

## Hosted steps

1. Owner: delete the Supabase projects `naga-demolay-web` and `naga-demolay-recovery-test` (the October restore
   test, also paused and holding a copy) in the dashboard. Leave the other projects alone.
2. Merge, run the publish workflow, build and deploy the admin Worker, then check the notices and sign-in.
3. Delete the unused settings:
   - GitHub repository variables: `SUPABASE_URL`, `CMS_MODE`.
   - `production` environment: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
   - `backup` environment: `BACKUP_DATABASE_URL`, `BACKUP_SUPABASE_URL`, `BACKUP_SUPABASE_SERVICE_KEY`.
   - Admin Worker secrets: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SESSION_SECRET`.
4. Owner: remove the old Supabase callback address, if listed, from the Google sign-in client.
5. Run the backup workflow once and confirm it passes.

### Results (2026-12-22)

- Steps 1 to 3 are done. Neither deleted project address resolves any more.
- The admin Worker was deployed as `c1e3d089-a6c0-4cf9-94fb-124fb194b893`; removing its unused secrets created later
  versions of the same code. `/admin` loads and the signed-out session check returns 401.
- Step 5: backup run 51043687008 passed after the old settings were removed.
- Publish runs 51042684617 and 51043054900 deployed the site but were marked failed. Cloudflare was still serving
  some old pages when the check gave up after about 8 seconds. `scripts/publish.mjs` now allows two minutes.
- Step 4: the owner confirmed that the Google sign-in client has no `supabase.co` redirect.
- The owner signed in to the new admin and checked content and finance.
