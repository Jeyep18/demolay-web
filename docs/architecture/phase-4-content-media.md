# Phase 4 — Content and media on Neon

Status: implemented locally and tested on PGlite and real PostgreSQL 17 with synthetic data. No KV namespace,
Images configuration or other hosted resource exists yet. Supabase remains the default backend.
Read [phase-3-admin-foundation.md](phase-3-admin-foundation.md) first.

## What changed

| Path                                             | Change                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| `db/migrations/0008_content_media_api.sql`       | Content and media functions, byte sizes on `app.media`, windowed rate limits |
| `src/server/content-api.ts`                      | `contentRoutes(env)`: content, media list, preview and upload handlers       |
| `src/worker.ts`, `src/server.ts`                 | Pass `contentRoutes(env)` to `handleStaffApi` when `ADMIN_BACKEND=neon`      |
| `src/server/staff-auth.ts`                       | Database error `40001` (version conflict) now returns HTTP 409               |
| `src/components/admin/ContentManager.tsx`        | Hides "Retry public image cleanup" on the Neon backend                       |
| `supabase/functions/cms-images/validation.d.mts` | Types for the shared upload checks                                           |

## Routes

| Route                              | Permission                                            | Database call                                          |
| ---------------------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `GET /api/admin/content`           | Staff                                                 | `list_content`                                         |
| `POST /api/admin/content`          | Staff                                                 | `save_content`                                         |
| `POST /api/admin/content/action`   | Submit: staff. Publish, archive: owner with fresh MFA | `transition_content`                                   |
| `GET /api/admin/media`             | Staff                                                 | `list_media`                                           |
| `GET /api/admin/media/preview?id=` | Staff                                                 | `media_derivative_key`, then the WebP from KV          |
| `POST /api/admin/media/upload`     | Staff                                                 | `begin_media_upload`, conversion, KV, `register_media` |

## Rules carried over from Supabase

Content validation (fields per kind, plain text, ISO dates, reserved settings and policy slugs, 256 KiB),
optimistic versions, stable published slugs, officer records requiring a live event of the same term, and
events that a live officer record references cannot be archived. Publish and archive queue an
`ops.publication_job` for the website rebuild.

Event and officer `termId` keep the published `YYYY-A` / `YYYY-B` format. Phase 5 links events to the
flexible-date `fin.term` records; the Supabase check that an event's term matches live finance moves there.

## Simplified from Supabase

- **Approval:** publishing approves the content's pending images in the same transaction, by the same owner.
- **No retirement step:** the visitor package is built from `pub.media`, which only lists approved images of
  live publications. Archiving removes the live record, so its images leave the next build. The Supabase
  promote, retire and lease functions have no Neon equivalent.

## Uploads

1. The shared Supabase checks (`uploadFields`, `inspectImage`) validate the form, the file type from its
   header, 5 MiB and 20 megapixels. A refused file costs no conversion or storage.
2. `begin_media_upload` enforces 30 uploads per staff member per hour and the 900 MB storage ceiling.
3. The Images binding converts to WebP at quality 82 within 4096 px per side and 16 megapixels
   (`fit: "scale-down"`).
4. The binding has no metadata option, so `stripWebpMetadata` removes EXIF and XMP chunks before storage.
   The private original keeps its metadata.
5. Both objects are written to Workers KV (`originals/<id>`, `derivatives/<id>.webp`) and registered with their
   SHA-256 and byte sizes. If registration fails, both objects are deleted.

The 900 MB ceiling (`app.storage_limit()`, migration 0013) stays below the 1 GB KV free allowance. Over a free
limit, KV refuses the request instead of billing. KV replaced R2 on 2026-12-22 because R2 needs a payment
method. Free limits per day: 1,000 writes (two per photo, one per receipt), 1,000 deletes, 100,000 reads.
Images on the Free plan refuses conversions beyond 5,000 a month (error 9422) instead of billing.

## Hosted setup (when authorised)

1. Create a KV namespace: `npx wrangler kv namespace create demolay-media`.
2. Enable Images on the account.
3. Add to the admin Worker configuration, only when the namespace exists (a missing one fails deployment):
   ```jsonc
   "kv_namespaces": [{ "binding": "MEDIA", "id": "<namespace id>" }],
   "images": { "binding": "IMAGES" }
   ```
4. Upload a GPS-tagged photo with EXIF rotation and confirm the derivative is upright and has no metadata.

## Verification

| Check                                  | Result                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------- |
| `npm run test:neon` (PGlite)           | 186 assertions (40 new for content and media)                             |
| `npm run test:neon:pg` (PostgreSQL 17) | 8 migrations; 11 concurrency assertions                                   |
| `tests/content-api.test.mjs`           | Upload, preview, cleanup on failure, save, conflicting publishes, archive |

## Known limits

- The conversion and orientation behaviour of the real Images binding are unverified until hosted; tests
  use a stub.
- `content-api.ts` imports the upload checks from `supabase/functions/cms-images/validation.mjs`; move them
  into `src/server` before `supabase/` is removed at cutover.
- Content may reference images that are not yet approved; only publishing approves them.
