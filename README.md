# Naga City Chapter No. 120 website

[View the live chapter website](https://nccdemolay.jeyep.workers.dev)

A public website for a local Order of DeMolay chapter. Visitors can learn about the chapter, browse event recaps and find out how to ask about membership.

- React and TanStack Start prerender the visitor pages for Cloudflare Workers.
- The visitor Worker (`nccdemolay`) serves self-contained pages and packaged approved media, a sitemap, a branded 404 and video byte ranges, with no runtime database or Supabase dependency.
- The chapter calendar uses Manila time. A separate, protected staff application manages approved content and publication.

The fonts are distributed under the included Open Font Licenses. Historical image credits appear on the History page.

## Local visitor build

Use Node.js 24.14.0 and the checked-in Bun lockfile. Approved public event photos are packaged in `public/images/cms/`.

1. Run `bun install --frozen-lockfile`.
2. Run `npm run build`.
3. Run `node --input-type=module -e "import { prepareVisitorPackage } from './scripts/visitor-package.mjs'; console.log(await prepareVisitorPackage())"`.
4. Pass the printed configuration path to `node scripts/verify-visitor.mjs` to verify the package locally, or to Wrangler's `dev --local --config` command to preview it.

## Publishing an owner-approved content update (static mode)

When the protected CMS is paused, owner-approved updates reach the public website through Git and Cloudflare Workers:

1. Place any newly approved, rights-confirmed WebP photo in `public/images/cms/<uuid>.webp`.
2. Update `src/data/published-content.json` (increment `revision`, update `content` / `media` / `finance` matching `src/lib/public-snapshot.ts`, and add descriptive `alt` and `caption` text).
3. Verify locally with `PUBLISH_SOURCE=static WEBSITE_PUBLISH_TARGET=visitor PUBLISH_DRY_RUN=true node scripts/publish.mjs` and `npm test`.
4. Commit and push to `main` (without rewriting published history), then trigger **Publish approved website updates** (`workflow_dispatch`) in GitHub Actions or run `PUBLISH_SOURCE=static WEBSITE_PUBLISH_TARGET=visitor node scripts/publish.mjs`.

## Manila-time event transitions

Client-side navigation updates event status at Asia/Manila midnight via `src/hooks/use-chapter-date.ts`. For no-JavaScript visitors, `.github/workflows/publish.yml` checks `/events` daily at `00:17 Asia/Manila` (`16:17 UTC`) via `scripts/check-visitor-calendar.mjs` and automatically rebuilds and redeploys `nccdemolay` from the committed snapshot whenever an upcoming event date has passed.

The tests cover public pages, visitor and staff routing boundaries, publication data, and the Manila calendar. Set `HOMEPAGE_TEST_URL` to the running preview before `npm test`. See the [staff admin guide](docs/admin-guide.md) and [media credits](docs/public-media.json).
