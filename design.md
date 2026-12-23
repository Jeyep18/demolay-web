# Naga City Chapter No. 120 frontend design guide

Read this file before changing any visitor, staff, authentication or finance screen. It records the existing chapter design and defines how new work should extend it. Keep shared decisions here and executable values in CSS. When a design decision changes, update both in the same review.

## Identity and hierarchy

Use chapter photography, navy, restrained gold and clear typography. Let actual events, people and reports carry the page. Give each page one clear heading, a short introduction when needed and a visible next action. Reserve large imagery and expressive headings for visitor stories. Give staff work more space for fields, status, review and corrections.

Reuse the chapter header, footer, page introduction, cards, galleries and period selector before adding variants. Start with [PublicPage](src/components/PublicPage.tsx), [ChapterHomeHeader](src/components/ChapterHomeHeader.tsx), [SiteFooter](src/components/SiteFooter.tsx), [ContentCards](src/components/ContentCards.tsx) and [staff controls](src/components/admin/shared.tsx). Use existing [UI primitives](src/components/ui) and Lucide icons. Label icon-only controls for assistive technology.

## Visitor themes

[Home styles](src/home.css) define chapter values. [Public styles](src/public.css) adapt them to interior pages. Inherit the nearest chapter variables, including in dialogs and menus rendered outside the page. Preserve the existing data-chapter-theme behavior. [Base styles](src/styles.css) supply Tailwind and component defaults.

| Role | CSS variable | Light | Dark |
| --- | --- | --- | --- |
| Page | `--chapter-page` | #fafaf9 | #091222 |
| Section panel | `--chapter-panel` | #eef0f3 | #142239 |
| Card or menu | `--chapter-card` | #ffffff | #192940 |
| Primary text | `--chapter-text` | #0b1730 | #f0f3f8 |
| Supporting copy | `--chapter-muted` | #596271 | #b4c0d2 |
| Secondary emphasis | `--chapter-secondary` | #667184 | #a8b8ce |
| Accent text | `--chapter-accent` | #7d622c | #ddc385 |
| Divider | `--chapter-border` | #0b173018 | #ffffff24 |

Reserve brand gold `#d9bd7b` for highlights on suitable backgrounds. Check contrast at the actual text size. Give warnings and financial states a label or icon alongside color.

## Type, layout and interaction

- Use [locally bundled fonts](public/fonts/chapter-fonts.css). Chapter pages use DM Sans for body and headings. Body starts at 15px with 1.7 line height. Headings use weight 500 and tight spacing. Instrument Serif is a base option. Follow the rendered chapter selectors for new pages.
- Reuse fluid sizes. Public section headings use `clamp(32px, 3.3vw, 48px)` with responsive overrides. Keep the large hero on the homepage. Match the existing intro, gutters and section spacing on other routes.
- Use generous section spacing, rounded panels and subtle dividers to group related content. Keep a clear reading order when columns stack. The existing compact navigation starts at 1023px and below. Preserve its fallback without JavaScript.
- Match the 44px chapter touch controls. Keep visible keyboard focus, logical tab order and focus return after dialogs. Use hover effects only where hover is available. Supply meaningful alt text and preserve photo credits.
- Reuse [chapter motion](src/lib/chapter-motion.ts) and existing carousel controls. Keep reveals subtle and optional. With reduced motion, show content immediately, use manual navigation and avoid animated scrolling. Essential visitor content must remain readable without JavaScript.

## Staff screens

[Admin styles](src/admin.css) define a light workspace with navy `#173653`, gold `#d3b66b`, ink `#172b3a`, muted text `#536474`, borders `#d9e0e6`, white surfaces and a `#f4f6f8` background. Reuse the scoped admin variables. Body type is DM Sans 15px/1.6. Headings use weight 600 and line height 1.25.

The people who use these screens are often young and new to being an admin. Aim for the least they have to read.

- **One screen, one job.** Use few headings and one main action. Put rare or serious actions, such as archiving or stopping access, in a closed section at the bottom.
- **One person can finish.** Anyone with permission can go from writing to publishing without handing over. Never make a second person a hidden requirement.
- **Lists** are rows that open a record, with its status in words. Do not use tables that scroll sideways. Add search only where a list can grow.
- **Writing** uses one editor for every kind of page: [StoryEditor](src/components/admin/content/StoryEditor.tsx), then [ReviewScreen](src/components/admin/content/ReviewScreen.tsx). Add a field to [content-data](src/components/admin/content/content-data.ts) before building a new form. Ask only for what the website shows, and say where it appears.
- **Status** has one vocabulary, in [status](src/components/admin/status.ts). Say “Live” only after a recorded website update.
- **Errors** appear beside the field and in a linked list at the top. A refused save never clears what was typed.
- **Words** are everyday ones. Say “web address”, “What does it show?” and “Stop their access”, not slug, alternative text or deactivate.
- **Addresses** in the browser hold a section and a record id only, never a name, email or text.

Try every change in the local preview (`npm run preview:admin`), then with the [ten-minute trial](docs/admin-trial-checklist.md).

Keep desktop sidebar and compact navigation patterns. Order fields by task, show required and optional inputs clearly, and keep one primary action per step. Preserve input on errors. Explain conflicts and show when a save, approval or publication succeeded. Keep destructive actions separate. Show permission and session failures without exposing confidential data.

## Finance extensions

Use the current [transparency overview](src/routes/transparency.index.tsx), [project detail](src/routes/transparency.$slug.tsx) and [staff finances](src/components/admin/finance/FinanceManager.tsx) as starting points. Apply these rules to new work.

- Lead with the reporting period, verification date and balances. Separate proposed budget, approved allocation, actual spend and cash available. Use the shared [peso formatter](src/lib/finance.ts), tabular numerals and aligned amount columns.
- Show project purpose, approved officer attribution, itemized spending and variance in that order. Pair charts with exact amounts in accessible tables. Keep period and column labels visible on narrow screens.
- Distinguish zero, missing budget, no published report and a delayed update. Never fill missing records with sample money or imply that a draft is public.
- Staff see saved activity promptly. Public pages show the last approved, successfully published report and its timestamp. Keep receipts, internal identities and audit notes out of public views and downloads.

## Review before accepting frontend changes

Compare affected pages with the current site at 320px, a typical phone width, tablet and desktop. Check both visitor themes, staff light mode, keyboard, zoom, reduced motion and public pages without JavaScript. Test long names, large peso values, slow loads, empty data, errors and denied access. Check contrast and labels against WCAG 2.2 AA. Record what was tested and any exceptions.
