# Phase 2 — Staff authentication (Better Auth on Neon)

Status: implemented locally. Tested against real PostgreSQL 17 (Docker) and PGlite with synthetic data only.
Nothing hosted was created or changed. Supabase stays the default backend until Phase 10.
Read [phase-1-database-security.md](phase-1-database-security.md) first: it defines the SQL contract used here.

## What exists

| Path                                    | Purpose                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------- |
| `src/server/staff-auth.ts`              | Admin Worker routes: Better Auth (Google only), MFA, staff management     |
| `src/server/totp.ts`                    | RFC 6238 verifier that returns the matched time step                      |
| `db/migrations/0007_staff_auth_api.sql` | `app.session_status`, `app.mfa_attempt`, last-owner trigger fix           |
| `db/tests/pg-setup.mjs`                 | Creates a throwaway database and per-run logins on a local server         |
| `db/tests/concurrency.mjs`              | Multi-connection races (`npm run test:neon:pg`)                           |
| `tests/staff-auth.test.mjs`             | End-to-end sign-in, MFA, gate, CSRF and blocked routes on real PostgreSQL |
| `src/worker.ts`, `src/server.ts`        | `ADMIN_BACKEND=neon` selects this module; anything else keeps Supabase    |

Dependencies (exact pins): `better-auth@1.7.31`, `@neondatabase/serverless@1.2.2`; dev only: `pg@8.23.1`.

## Routes

Only the routes below exist. Every other `/api/auth/*` path, including Better Auth's backup-code, enable,
disable, sign-up, link-social and get-session endpoints, returns 404. This is an allowlist, not a blocklist.

| Route                             | Who                  | Database calls                                                      |
| --------------------------------- | -------------------- | ------------------------------------------------------------------- |
| `GET /api/auth/google`            | Anyone               | Better Auth `signInSocial` (state cookie, PKCE)                     |
| `GET /api/auth/callback/google`   | Google redirect      | Better Auth callback → `app.can_create_user` hook → `begin_session` |
| `GET /api/admin/session`          | aal 1 or 2           | `app.session_status` (also issues the CSRF token)                   |
| `POST /api/auth/mfa/enroll`       | aal 1, no factor yet | `mfa_enrollment_allowed` → Better Auth `enableTwoFactor`            |
| `POST /api/auth/mfa/verify`       | aal 1 or 2           | `mfa_attempt` → decrypt secret → verify → `record_mfa(step)`        |
| `POST /api/auth/logout`           | Signed in            | `app.end_session`                                                   |
| `GET`/`POST /api/admin/staff`     | Owner, fresh MFA     | `list_staff`, `save_staff`                                          |
| `POST /api/admin/staff/reset-mfa` | Owner, fresh MFA     | `reset_mfa`                                                         |

Every POST requires the existing CSRF check: `Origin` equal to `APP_ORIGIN` and `X-CSRF-Token` equal to the
`demolay-csrf` cookie (`__Host-` prefixed on HTTPS). Better Auth's own origin checks stay on.

If `begin_session` refuses a sign-in (not invited, suspended, different Google subject), the Worker deletes the
new session, clears the cookies and redirects to `/admin?signin=denied`. Better Auth's own refusals (for
example, an uninvited email blocked by the hook) redirect to `/admin?signin=failed` without creating a user.

## Decisions

- **TOTP verification in the Worker.** Better Auth's verifier returns only true or false, so the Worker reads
  the encrypted secret through `app_auth`, decrypts it with Better Auth's `symmetricDecrypt`, and checks
  steps −1, 0 and +1 with WebCrypto. The matched step goes to `app.record_mfa`, which rejects replays. The first
  successful code also marks the factor verified (allowed only while unverified), so the enrolment code is
  burned too. Verified against the RFC 6238 SHA-1 test vectors.
- **The plugin is used only to create the factor.** `twoFactor({ allowPasswordless: true })` generates and
  encrypts the secret. It also generates backup codes because the table requires them; they are never returned
  or accepted. Better Auth's 2FA hook only gates password sign-in paths, confirmed in 1.7.31 source.
- **Better Auth settings:** `session.expiresIn = 8h`, `disableSessionRefresh`, `cookieCache` off,
  `accountLinking.disableImplicitLinking`, no `trustedProviders`, email/password off, telemetry off,
  in-memory rate limiter off (the `AUTH_LIMITER` binding and `app.rate_limit` replace it), cookie prefix
  `demolay`.
- **Two logins, two pools per request.** `DATABASE_URL_AUTH` (`app_auth`) serves Better Auth and the factor
  read; `DATABASE_URL_ADMIN` (`app_admin`) calls the SQL gate. Each pool is created lazily for one request and
  closed with `ctx.waitUntil(pool.end())`. Pools are not capped at one connection: Better Auth holds a
  transaction while the user-creation hook needs a second connection.
- **Authenticator attempts** are limited to five per minute per staff member by `app.mfa_attempt`, which runs in
  its own transaction before verification so failed codes count.

## Fixed in this phase

`app.require_active_owner` is a deferred constraint trigger. Deferred triggers run at commit as the calling
login, outside the `SECURITY DEFINER` function that changed `app.staff`. On real PostgreSQL every staff change
made through the API (binding an invitation, `save_staff`) therefore failed with "permission denied". PGlite
did not show this. Migration 0007 makes the trigger function `SECURITY DEFINER`; the real-Postgres tests fail
without it.

Consequence of the same rule, now visible: until the first owner has signed in, no other staff member can be
bound, because that change would leave no active bound owner. **The first owner must sign in first.**

## Setup (when hosted work is authorised)

1. Create two Neon logins and grant the groups. Never commit passwords.
   ```sql
   create role <auth_login> login password '...' in role app_auth;
   alter role <auth_login> set search_path = auth;   -- group-role settings are not inherited
   create role <admin_login> login password '...' in role app_admin;
   ```
2. Worker secrets: `BETTER_AUTH_SECRET` (32+ random bytes), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `DATABASE_URL_AUTH`, `DATABASE_URL_ADMIN`. Variables: `APP_ORIGIN`, `ADMIN_BACKEND=neon`.
3. Google OAuth client redirect URI: `<APP_ORIGIN>/api/auth/callback/google`.
4. Seed the first owner invitation as the migration owner:
   `insert into app.staff(email, role) values ('<owner email>', 'owner');` The owner signs in and enrols first.

## Verification

| Check                                        | Result                                                     |
| -------------------------------------------- | ---------------------------------------------------------- |
| `npm run test:neon` (PGlite)                 | 146 assertions                                             |
| `npm run test:neon:pg` (PostgreSQL 17)       | 7 migrations over node-postgres; 11 concurrency assertions |
| `tests/staff-auth.test.mjs`                  | Full sign-in/MFA/gate flow, RFC vectors, flag routing      |
| Workers bundle (`wrangler deploy --dry-run`) | 3,611 KiB raw / 653 KiB gzip (Free limit 3 MB gzip)        |

Concurrency cases: two owners deactivating each other (one commits), two first sign-ins of one invitation
(bound once), one authenticator step from two sessions (one accepted), two refunds over the original amount
(one accepted), closing a term while an entry is being recorded (close refused).

Run locally:

```sh
docker run -d --rm --name demolay-pg17 -e POSTGRES_PASSWORD=localtest -p 127.0.0.1:55432:5432 postgres:17
NEON_TEST_DATABASE_URL=postgres://postgres:localtest@127.0.0.1:55432/postgres npm run test:neon:pg
NEON_TEST_DATABASE_URL=postgres://postgres:localtest@127.0.0.1:55432/postgres npm test
```

CI runs the same against a pinned `postgres:17` service container.

## CPU budget (Workers Free: 10 ms per request)

Measured in Node over 40 sign-ins (warm mean, includes the `pg` driver; Workers figures will differ):

| Route                           | Warm mean |
| ------------------------------- | --------- |
| `GET /api/auth/google`          | 7.6 ms    |
| `GET /api/auth/callback/google` | 29.6 ms   |
| `GET /api/admin/session`        | 5.9 ms    |
| `POST /api/auth/mfa/enroll`     | 17.4 ms   |
| `POST /api/auth/mfa/verify`     | 12.3 ms   |

Most of this is connection setup: each new PostgreSQL connection costs about 4.7 ms (SCRAM password hashing),
and the callback opens three. Building the Better Auth instance costs about 2.5 ms. The sign-in callback,
enrolment and verification are likely to exceed 10 ms on Workers Free. Ordinary admin requests (one connection)
are closer to the limit. This needs a hosted measurement before Phase 3 relies on it; options are listed in
the Phase 2 report.

## Known limits

- The Neon WebSocket driver itself is exercised only on a hosted Worker; local tests use `pg` with the same
  queries.
- Neon enrolment and verification screens were added in Phase 3 (see phase-3-admin-foundation.md).
- `/api/public/snapshot` and content, media and finance routes exist only on the Supabase backend until their
  phases.
- Five authenticator attempts per minute still allows slow guessing by someone who already controls a staff
  Google account (about 7,200 attempts a day against a one-in-~333,000 chance per attempt).
- The shared HTTP helpers moved to `src/server/http.ts` in Phase 3.
