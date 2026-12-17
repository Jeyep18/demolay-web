# Public interface refinement — October 16, 2026

The latest explicit user instruction supersedes the earlier requirement for visible sample labels. Fixture values remain internal verification content; no authenticity, publication permission, database, admin or security readiness is implied. The site retains noindex/nofollow and was not deployed.

## Changes

- Removed the duplicate left hero section CTA; retained the right chapter scroll action, including mobile.
- Fixed shared navigation at the top with a compact scrolled state and anchor offsets.
- Added shared individual text/photo reveals on public routes and newly mounted accordion reports. Existing homepage animation policy is preserved; server HTML remains readable before JavaScript enhancement.
- Finance cards use contrasting theme surfaces and borders. Links, buttons, selectors, galleries and carousel controls have focus/hover/press feedback.
- Transparency overview contains term filters, project budget/spending/variance, a single utilization bar, cash reconciliation, activity rows and an expandable funding ledger. Details live at `/transparency/:eventSlug`, with grouped expenses, project allocations, category totals, accountable officers and one story CTA.
- Article finance blocks aggregate supporting fundraising costs once and disappear entirely when financial records are absent.
- Homepage calendar uses the installed Embla dependency: automatic advance, loop, touch dragging, manual controls, progress and pause/resume. Hover pauses temporarily; keyboard/drag interaction stops automatic movement until explicitly resumed. No-JavaScript CSS exposes every card.
- Visible fixture labels and metatext removed across events, history/archive, journal, homepage, media and footer. Historical/media source credits retained.

## Verification performed

- **31/31 tests passed** using `node --test tests/*.test.mjs`. Includes direct SSR pages/assets, unknown routes, term URLs, cross-page financial totals, carryovers, overspending, absent/zero budgets, category reconciliation, missing finance blocks, dynamic reveal cleanup, theme and scroll regressions.
- **TypeScript passed** with `tsc --noEmit`.
- **Scoped ESLint passed** for all changed source components/routes/helpers/data, with no warnings/errors in that scope.
- **Production build passed**. No dependency or hosting configuration changes were made. Existing toolchain emits its tsconfig-path plugin advisory.
- Independent read-only review found three issues: toolbar focus allowing carousel movement, missing individual project budgets, and hidden accessible amount labels. All were corrected before final verification.
- Browser: dashboard activity → expense detail → event article, browser Back, year/term URL synchronization, mobile navigation via keyboard, carousel automatic progression and manual Next/pause controls, theme persistence across navigation, fixed header while scrolled, and heading opacity transitioning from 0 to 1.
- Responsive DOM checks: dark theme on homepage, dashboard, workshop expense page, Reading Day article and history at **320, 390, 768, 1024 and 1440 px**. Light theme on homepage/dashboard/workshop details at the same widths. No document horizontal overflow. Raw results: `responsive.json`.
- Dark card computed surface `rgb(25,41,64)` differs from page `rgb(9,18,34)`; borders remain visible. Desktop light/dark and mobile visual inspections performed. Screenshots accompany this file.
- Final Git status/diff checked; pre-existing uncommitted homepage/public work retained. No commits, pushes or deployment.

## Limits

Physical touch devices, real browser 200% zoom, and a screen-reader session were not tested. Embla touch behavior uses its existing drag implementation; keyboard controls were exercised. The unchanged installation film's speech/caption requirements and publication permissions remain subject to human review from the earlier checkpoint. This revision did not rerun the earlier blocked-storage browser proxy or full video playback test; their existing focused regressions and markup checks passed. No production records or security claims are established by these checks.

## Calendar follow-up

The homepage calendar now sits to the right of its introduction at desktop widths, stacks below it on mobile, and shows one full event at a time. Selection is capped at five existing records (currently four); the complete events page remains available through the introduction’s button. Replaced the flex gap with padded slides to keep loop spacing consistent. No records were added or removed. TypeScript, scoped lint, all 31 regressions and the production build passed again. Browser checks cover next/previous, first-to-last loop wrap, full-card visibility and responsive overflow. Physical touch hardware remains untested.

### Compact photo treatment

The homepage carousel now overlays date, title, summary and story link within each photograph, with a dark bottom gradient for legibility. This treatment is scoped to carousel slides; full event-index cards keep their existing layout. The events CTA aligns its text and circular arrow vertically. All 31 tests, TypeScript and production build pass after the CSS change.

## About, finance header and event archive refinement

The finance heading and year/term selectors now share a desktop row and stack on mobile. Narrow selectors use abbreviated selected labels while options retain complete term names. Navigation/footer and page metadata now say About, preserving `/chapter` URLs. The About virtues panel uses a compact three-part layout, retains pointer and keyboard selection, and ends with a six-image chapter collage using the existing viewer. Completed events now appear as compact thumbnail archive rows below the larger upcoming cards.

Verification: 32/32 tests, TypeScript, scoped lint, formatting and production build passed. Browser checks covered virtue selection, collage open/next/zoom/Escape and restored trigger focus, desktop filter placement, mobile selected-label fit, and no horizontal overflow across all three routes at 320/390/768/1440px in light mode and 320/768/1440px in dark mode. Evidence is in `about-events-responsive.json` and accompanying screenshots. An independent read-only review found no material issue; its narrow-selector concern was verified and corrected. Physical devices and screen-reader sessions remain untested.
