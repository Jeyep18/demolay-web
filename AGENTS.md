# Working on this repository

- Read `design.md` before changing any screen, and `docs/admin-guide.md` before changing staff workflows.
- Never read, print or use values from `.env.local`, `private-notes` or recovery files.
- Do not change authentication, roles, CSRF, session limits, audit records, finance rules or the database schema unless the owner approves that change by name.
- Applied migrations are never edited. Add a new file in `db/migrations`.

## Try the admin locally

`npm run preview:admin`, then open http://127.0.0.1:5184/admin. It uses made-up records in memory and needs no accounts or settings. The authenticator code is 123456.

- The preview lives in `preview/`. Nothing in `src/` or `scripts/` may import it.
- Do not use `npm run dev` for admin practice. It loads the real database and sign-in settings.
- The preview does not prove Google sign-in, real authenticator codes, Cloudflare storage or image processing, production rate limits or simultaneous database connections.
- Import admin screens normally, not with `React.lazy`. The visitor package removes only files named `admin-*`.

## Check a change

`npm run lint`, `node node_modules/typescript/bin/tsc --noEmit`, `npm run test:neon`, `npm run build`, then `npm test`. `.github/workflows/verify.yml` is the full list. The build rewrites `src/data/static-manifest.json`; do not commit that by accident.

## Skills

Load a skill only for the task it fits, at most two at a time. Do not install skills or use paid or external ones without approval.
