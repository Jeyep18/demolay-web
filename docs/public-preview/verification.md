# Public preview verification

Date: October 15, 2026, Asia/Manila. Local development origin: http://127.0.0.1:5173.

## Automated checks

- `node --test tests/*.test.mjs`: 29 tests. Includes original homepage/theme/scroll/reveal regressions plus fixture relationships, PHP centavos, cash reconciliation and carryovers, overspending/zero/missing budgets, explicit event lifecycle, all public SSR routes, unknown slugs, unavailable terms, real image/video assets, truthful labels, archive noscript fallback and favorable variance percentages.
- `./node_modules/.bin/tsc.cmd --noEmit`: pass.
- Scoped ESLint on changed public components/routes, content/finance and test files: zero errors; one `react-refresh/only-export-components` warning for the theme provider's colocated hook. No rule was disabled. Full repository lint's pre-existing untouched formatting failures remain outside this change.
- `npm.cmd run build`: client, SSR and Cloudflare/Nitro build pass. Existing vite-tsconfig-paths warning is unchanged. This is not deployment evidence.

## Browser checks

- `responsive-checks.json`: 25 checks across event listing/detail, transparency, history and contact at requested viewport widths 320, 390, 768, 1024, 1440. Measured client width excludes the 15px browser scrollbar. No page-level horizontal overflow. Tables retain their own horizontal scroll containers.
- Additional checks cover home, chapter, journal listing/detail, both palettes, mobile menu Enter navigation/closure, native contents disclosure, both leadership panels open, unique gallery IDs, photo zoom/fit/Arrow keys/Escape and restored trigger focus.
- A standalone localhost QA proxy rendered server HTML with scripts removed and noscript content exposed; no scripts remained, chapter styling loaded and full leader summary/lesson/photo fallback was present and visible. This tests the script-free rendering path; it does not claim that browser scripting preferences were changed.
- The isolated QA origin blocked localStorage before hydration. Changing from the system-dark palette to light and following the History link retained light mode, demonstrating the persistent provider rather than a storage-backed remount.
- Direct project deep links reach matching expenses. Selecting another term clears the old project hash and old report. Missing term selections show an unavailable state.
- Short-height 844×390 gallery controls remained within the viewport. A 720×500 CSS viewport checked layout corresponding to a 1440×1000 window at 200% zoom. Native browser zoom keys did not change this embedded browser's zoom; actual native 200% remains unverified.
- Native video playback advanced from 0 to over 30 seconds with no media error. Native timeline seeking reached 146.898 seconds while paused. Native fullscreen UI was entered and exited. Audio was unmuted and AAC decoding succeeded; audible speech and caption requirements were not verified.
- `contrast-checks.json`: 12 light/dark text/surface pairs meet 4.5:1. Photo overlays were visually checked; this numeric check is not a complete accessibility audit.

## Independent review

A separate read-only reviewer inspected data, routes, shared components and theme behavior, and independently ran 11 focused tests successfully. Their material findings—missing full leadership fallback without JavaScript and absent percentages for within-budget projects—were corrected with focused regression coverage. The final root pass also checked source relationships, naming, unsupported historical claims, media size, diff scope and preserved configuration.

The same reviewer accepted the correction pass and independently reran the targeted HTTP regression (1/1 passed). Final verification: 29/29 tests, TypeScript, changed-file formatting and production build passed; scoped lint, including stricter unused-variable checking for TypeScript files, had zero errors and the one disclosed Fast Refresh warning. Package declarations, Bun lockfile and Vite configuration match the saved pre-task baseline. All 13 new image hashes and the complete web-video hash/size were independently rechecked.

## Media and limits

See `../public-media.json` for exact source and output hashes, image dimensions, licensing and FFmpeg version/checksum. Source originals are unchanged. The 293.376-second web video is H.264/AAC, yuv420p, 1280×720, 23,899,615 bytes, faststart; full decoding has zero errors. Chapter photo display copies strip EXIF.

No physical-device, screen-reader, native 200% zoom, audible caption, production-hosting, authenticated admin, database, real message delivery or external account/security checks were performed. These are explicit limits, not passing results. This preview is for user review with fictional content and has not been committed, pushed or deployed.
