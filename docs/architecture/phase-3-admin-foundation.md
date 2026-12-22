# Phase 3 — Admin foundation

Status: implemented locally; screens exercised on a throwaway hosted Worker with synthetic data.
Supabase remains the default backend. Read [phase-2-staff-authentication.md](phase-2-staff-authentication.md) first.

## What changed

| Path                                  | Change                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------- |
| `src/server/http.ts`                  | New: `json`, `HttpError`, `cookiesFrom`, `validMutation`, `boundedJson`, `limitedBody` |
| `src/server/admin-api.ts`             | Imports the helpers above and re-exports the four used by existing callers             |
| `src/server/staff-auth.ts`            | `requireStaff` check, `StaffRoute` handlers, `backend: "neon"` in the session          |
| `src/components/admin/MfaPanel.tsx`   | New `NeonMfaPanel`: enrol (QR + setup key) and verify                                  |
| `src/components/admin/qr.ts`          | New `totpSecret`: reads the setup key from an `otpauth://totp` URI                     |
| `src/components/admin/OwnerTools.tsx` | Staff screen on Neon: financial responsibilities, sign-in status, reset authenticator  |
| `src/routes/admin.tsx`                | Chooses the Neon or Supabase authenticator panel from `session.backend`                |

New dependency (exact pin): `uqr@0.1.3`, MIT, no dependencies. It renders the QR code as SVG in the browser,
so the authenticator secret is never sent to another service. The SVG still passes `safeQrDataUri`.

## Adding admin routes (Phases 4–5)

`handleStaffApi(request, env, ctx, makePool, routes)` accepts a list of `StaffRoute` handlers. A handler
receives `{ request, path, method, token, call }` only after:

1. a valid signed Better Auth session cookie (otherwise 401),
2. `GET` or `POST` (otherwise 405),
3. for `POST`, `Origin` equal to `APP_ORIGIN` and a matching `X-CSRF-Token` (otherwise 403).

It returns a `Response`, or `undefined` to let the next handler try. Unmatched paths end in 404. Role,
capability and fresh-MFA checks stay in the SQL function the handler calls through `call(fn, token, ...)`;
handlers must not make authorisation decisions themselves. Responses are given `Cache-Control: no-store`
and any pending cookies.

The existing staff routes are now registered the same way.

## Authenticator screens (Neon)

- Enrolment state comes from `session.mfa_enrolled`; there is one authenticator per person.
- Setting up again before the first successful code replaces the unfinished key (the SQL allows enrolment
  until a factor is verified).
- The setup key is shown once, beside the QR code, for manual entry.
- Owners reset another member's authenticator from the staff screen. That member is signed out. Owners
  cannot reset their own; that remains the break-glass procedure in the Phase 1 document.

## Verification

Hands-on check (2026-12-21): Google sign-in, enrolment by QR code, verification, staff invitation with a
financial responsibility, re-verification, sign-out and a second sign-in all worked on a throwaway
`workers.dev` Worker backed by a throwaway Neon project (Singapore, PostgreSQL 17) with synthetic data.
This also exercised the Neon WebSocket driver for the first time.

### Hosted CPU time (Workers, from `wrangler tail`)

| Route                           | First sign-in (cold) | Second sign-in (warm) |
| ------------------------------- | -------------------- | --------------------- |
| `GET /api/auth/google`          | 78 ms                | 16 ms                 |
| `GET /api/auth/callback/google` | 73 ms                | 61 ms                 |
| `POST /api/auth/mfa/enroll`     | 51 ms                | not repeated          |
| `POST /api/auth/mfa/verify`     | 21 ms                | 9–10 ms               |
| `GET /api/admin/session`        | 5 ms                 | 3–6 ms                |
| `GET /api/admin/staff`          | 4 ms                 | 5–7 ms                |
| `POST /api/admin/staff`         | 14 ms                | not repeated          |
| `POST /api/auth/logout`         | 4 ms                 | not repeated          |

Every request finished with outcome `ok`; none was stopped for exceeding a CPU limit, although several used
more than the Workers Free figure of 10 ms. Ordinary signed-in requests stay close to or under 10 ms. The
sign-in callback (61–73 ms) and enrolment (51 ms) are well over it. These are infrequent, but if Cloudflare
ever enforces the limit strictly they would fail and staff could not sign in. Watch for error 1102 or
`exceededCpu` outcomes after go-live.

- `tests/staff-auth.test.mjs`: registered routes reject missing sessions (401), missing CSRF and foreign
  origins (403) before running; unmatched paths return 404; session reports `backend: "neon"`; the
  admin screen can read Better Auth's real `totpURI`.
- `tests/admin-ui-helpers.test.mjs`: `totpSecret` accepts only `otpauth://totp` URIs with a Base32 key;
  the `uqr` SVG passes the QR sanitiser.
