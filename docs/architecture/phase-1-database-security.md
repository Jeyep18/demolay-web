# Phase 1 — Database and security foundation (Neon)

Status: implemented locally and tested on isolated PostgreSQL (PGlite) with synthetic data only.
Nothing hosted was created or changed. Supabase remains the live system until Phase 10.

## What exists

| Path                                         | Purpose                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `db/migrations/0001_schemas_roles.sql`       | Schemas `auth`, `app`, `fin`, `pub`, `ops`; NOLOGIN group roles; default-deny function execution |
| `db/migrations/0002_auth_better_auth.sql`    | Better Auth 1.7.31 tables (`user`, `session`, `account`, `verification`, `twoFactor`)            |
| `db/migrations/0003_staff_session_audit.sql` | Staff invitations, MFA enforcement contract, authorization gate, audit log, owner protection     |
| `db/migrations/0004_content_media.sql`       | Content, publications and private media (same UUIDs as Supabase)                                 |
| `db/migrations/0005_finance_ledger.sql`      | Append-only cash ledger, reviews, budgets, receipts, reconciliation, reports                     |
| `db/migrations/0006_publication_ops.sql`     | `pub` views for the publisher, publication jobs, backup runs                                     |
| `db/migrate.mjs`                             | Applies migrations in order, one transaction each, with checksums in `ops.schema_migration`      |
| `db/tests/foundation.mjs`                    | Synthetic security and finance assertions                                                        |
| `scripts/test-neon-schema.mjs`               | Runs the suite (`npm run test:neon`); also runs in CI                                            |

No new dependency was added. `better-auth` and `@neondatabase/serverless` arrive in Phase 2.

## Architecture

```mermaid
flowchart LR
  V[Visitor] --> VW[Visitor Worker<br/>static package, no DB, no secrets]
  S[Staff browser] --> AW[Admin Worker<br/>Better Auth + admin API]
  AW -->|app_auth| NA[(Neon auth schema)]
  AW -->|app_admin: EXECUTE only| NB[(Neon app / fin)]
  AW --> KV[(Private KV)]
  GA[GitHub Actions publish] -->|app_publisher: pub views| NB
  GA -->|deploy| VW
  GB[GitHub Actions backup] -->|app_backup: read-only| NB
```

The visitor website never talks to the database. An administrative or database outage cannot take it down.

## MFA enforcement contract

Better Auth's two-factor plugin challenges password sign-ins only; Google OAuth is not gated
([docs](https://www.better-auth.com/docs/plugins/2fa)). The database therefore enforces MFA itself:

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Admin Worker
  participant BA as Better Auth
  participant DB as Neon
  B->>W: Sign in with Google
  W->>BA: OAuth callback
  BA->>DB: create user (hook: app.can_create_user) and session
  W->>DB: app.begin_session(token) → aal 1, invitation bound to Google sub
  B->>W: Authenticator code
  W->>W: verify TOTP, compute time step
  W->>DB: app.record_mfa(token, step) → aal 2 (replayed step rejected)
  B->>W: Any admin request
  W->>DB: app.require_staff(token, permission, fresh)
```

`app.require_staff` rejects the request unless every check passes:

| Check      | Rule                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| Session    | Exists, not expired, created less than 8 hours ago (absolute)                                       |
| Idle       | Last activity within 30 minutes; updated on success only                                            |
| Staff      | Active; bound user; verified email equal to the invitation; Google `sub` equal to the bound subject |
| MFA        | Session at aal 2 and an enrolled authenticator still exists                                         |
| Permission | `editor` (any staff), `owner`, `treasurer` or `financial_reviewer` (owners hold all)                |
| Fresh MFA  | For sensitive actions, authenticator verified within 5 minutes                                      |

Further rules:

- **Invitation only.** The Better Auth `databaseHooks.user.create.before` hook calls `app.can_create_user`, which only allows an open invitation with a verified email.
- **Account linking.** Use `disableImplicitLinking: true` with no `trustedProviders`. A matching email never replaces the bound Google subject.
- **Replacing an authenticator.** Once an authenticator is verified, triggers on `auth."twoFactor"` and `auth."user"` refuse any attempt by application logins to insert a replacement, change the secret, remove it or disable 2FA. This holds even if a Better Auth route is reached directly. Only `app.reset_mfa` and break-glass recovery, both running as the migration owner, may do so. `app.mfa_enrollment_allowed` lets the Worker hide enrolment once complete.
- **Suspension.** Deactivating staff deletes all their sessions in the same transaction.
- **Recovery.**
  - An owner with fresh MFA can reset someone else (`app.reset_mfa`), which also revokes their sessions.
  - A locked-out owner is recovered with `app.break_glass_reset_owner`, which is granted to no application role. See the runbook below.
  - There are no backup codes (owner decision).
- **Final active owner.** A deferred constraint trigger takes a lock at commit and refuses any change that leaves no active owner who has signed in at least once. An unused invitation does not count.
- **Audit.** `app.audit` is append-only: UPDATE, DELETE and TRUNCATE are blocked.

Phase 2 must configure Better Auth with `session.expiresIn = 8h` and `disableSessionRefresh`. `cookieCache` must stay off, because a cache would delay revocation.

### Break-glass runbook (last owner lost their authenticator)

1. A second owner, if one exists, uses `app.reset_mfa` instead. Recommended: keep two active owners.
2. Otherwise, the holder of the migration credential runs the following outside the Worker:
   `select app.break_glass_reset_owner('<owner email>', '<reason, at least 10 characters>');`
3. The owner signs in with Google and enrols a new authenticator.
4. Review the `staff.break_glass_reset` audit entry.

## Database roles

The migrations create NOLOGIN group roles only. In Neon, create one login per role and run `grant <group> to <login>`. Never store passwords in the repository.

| Role            | Can                                                                     | Cannot                                                    |
| --------------- | ----------------------------------------------------------------------- | --------------------------------------------------------- |
| migration owner | Own schemas, run migrations, break-glass                                | Be used by any Worker                                     |
| `app_auth`      | CRUD on `auth.*`; `app.can_create_user`                                 | Read `app`, `fin`, `ops`                                  |
| `app_admin`     | EXECUTE on granted `app` functions                                      | Read or write any table directly                          |
| `app_publisher` | `pub.content`, `pub.media`, `pub.finance_report`; record build outcomes | Drafts, receipts, staff, auth, unapproved reports         |
| `app_backup`    | Read application data, identities (no tokens), record backup results    | Sessions, verification tokens, OAuth tokens, TOTP secrets |

Limit: `app_auth` and `app_admin` credentials both live in the admin Worker. Separating them limits SQL-injection damage but not a fully compromised Worker.

Phase 2: set `search_path` on the `app_auth` login (`alter role <login> set search_path = auth`) or configure the Kysely schema. Group-role settings are not inherited.

## Financial model

The model is a single-entry, append-only cash ledger. The chapter currently holds funds in one e-wallet (`fin.account`). Terms follow the actual Master Councilor term, so dates are flexible: an open term may have no end date, and terms may never overlap.

```mermaid
erDiagram
  TERM ||--o{ PROJECT : ""
  TERM ||--o{ ENTRY : ""
  ACCOUNT ||--o{ ENTRY : ""
  PROJECT ||--o{ BUDGET_REVISION : "proposed / approved"
  PROJECT ||--o{ ENTRY : ""
  PROJECT }o--o| OFFICER_PROFILE : "responsible officer"
  PROJECT }o--o| CONTENT : "linked event"
  ENTRY ||--o| ENTRY : "refund / reversal of"
  ENTRY ||--o| ENTRY_REVIEW : "verified / rejected"
  ENTRY ||--o{ RECEIPT : "private KV + sha256"
  TERM ||--o{ RECONCILIATION : ""
  TERM ||--o{ REPORT : "frozen versions"
  REPORT ||--o| REPORT : "corrects"
  REPORT ||--o{ REPORT_PUBLICATION : "pending / published / failed / withdrawn"
```

```mermaid
stateDiagram-v2
  [*] --> Pending: treasurer records entry
  Pending --> Verified: reviewer (not the creator)
  Pending --> Rejected: reviewer, with reason
  Verified --> Verified: mistakes fixed by a new reversal or refund entry
```

| Rule                                                                                                                             | Enforced by                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Amounts are positive integer centavos; direction is a separate field                                                             | `fin.entry` checks                                                                                               |
| Official balance counts verified entries only (Option A)                                                                         | `fin.term_totals`                                                                                                |
| Nothing is edited or deleted; corrections are new entries                                                                        | Immutability triggers (UPDATE, DELETE, TRUNCATE)                                                                 |
| Reversal matches the full, uncorrected original amount, in the opposite direction, verified entries only                         | Trigger with row lock                                                                                            |
| Refunds and reversals together never exceed the original amount; rejected corrections do not count                               | Trigger with row lock                                                                                            |
| Project term is fixed; changed public wording loses its approval; closed-term projects are frozen                                | `fin.check_project`                                                                                              |
| Turning independent review off requires an actor and is audited                                                                  | `fin.audit_policy`                                                                                               |
| A report is never inserted already approved, except imported history (original publisher); corrections keep their term and basis | `fin.check_report`                                                                                               |
| Retried saves cannot duplicate                                                                                                   | `idempotency_key unique`                                                                                         |
| Reviewer differs from creator; approver differs from preparer                                                                    | Triggers, while `fin.policy.independent_review` is on (default on: Master Councilor and Senior Councilor review) |
| Entries only in open terms, inside the term dates                                                                                | Trigger, with `for share` lock against concurrent closing                                                        |
| Closing requires every entry reviewed, earlier terms closed, non-negative balance                                                | `fin.check_term`                                                                                                 |
| Opening equals previous verified closing; only the first term may use a verified initial balance                                 | `fin.check_term`                                                                                                 |
| Reconciliation ledger figure is computed, never typed in                                                                         | `fin.check_reconciliation`                                                                                       |
| Report totals must equal the verified ledger; the content hash is computed by the database                                       | `fin.check_report`                                                                                               |
| Visitors see approved, successfully published reports; failed corrections fall back to the previous version                      | `pub.finance_report` and the publication log                                                                     |
| Imported historical reports never become ledger entries                                                                          | `basis = 'imported_historical'`, no entries created                                                              |

Identities are kept separate. `app.staff` is the login account. `app.officer_profile` is the historical public officer. `fin.project.public_attribution` holds approved public wording.

**Approval matrix.** Enforced by the Phase 5 API functions, using the `require_staff` permissions:

| Action                                | Editor | Treasurer | Financial reviewer | Owner | Fresh MFA |
| ------------------------------------- | ------ | --------- | ------------------ | ----- | --------- |
| Record entry, attach receipt          | –      | ✔         | –                  | ✔     |           |
| Verify or reject an entry (not own)   | –      | –         | ✔                  | ✔     | ✔         |
| Reversal or adjustment with reason    | –      | ✔         | –                  | ✔     | ✔         |
| Propose budget / approve budget       | –      | ✔ / –     | – / ✔              | ✔     | approve ✔ |
| Reconcile / review reconciliation     | –      | ✔ / –     | – / ✔              | ✔     | ✔         |
| Prepare report / approve report       | –      | ✔ / –     | – / ✔              | ✔     | approve ✔ |
| Close term, set first opening balance | –      | –         | –                  | ✔     | ✔         |
| Manage staff and capabilities         | –      | –         | –                  | ✔     | ✔         |

## Supabase-to-Neon mapping (for Phase 10)

| Supabase                                                                                | Neon / Cloudflare                                                         | Notes                                       |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------- |
| `auth.users`, `auth.identities`                                                         | `auth."user"`, `auth.account` (`providerId='google'`, `accountId`=sub)    | Keep user UUIDs as ids                      |
| `private.staff`                                                                         | `app.staff`, with `id` = former `auth.users.id`                           | Keeps `updated_by` and `published_by` links |
| `auth.sessions`, `session_activity`, `mfa_factors`                                      | Not migrated                                                              | Everyone signs in and enrols again          |
| `content`, `content_publications`, `live_content`, `content_media`, `publication_media` | Same tables in `app`                                                      | Same UUIDs                                  |
| `upload_receipts`, `media`, `storage.objects`                                           | `app.media` with private KV keys and SHA-256                              | Old `ready` maps to `approved`              |
| `finance_publications` and child tables                                                 | `fin.report`, `basis='imported_historical'`                               | Never verified ledger entries               |
| `finance_drafts`                                                                        | `fin.legacy_draft_note`                                                   | Read-only reference (owner decision)        |
| `audit`                                                                                 | `app.audit` (insert ids with `overriding system value`)                   |                                             |
| `rebuild_outbox`, `backup_runs`                                                         | `ops.publication_job`, `ops.backup_run`                                   |                                             |
| Legacy `public.articles` and others                                                     | Not migrated                                                              | Kept in the final Supabase archive          |
| `require_staff` (JWT `aal`, `amr`)                                                      | `app.require_staff(token, …)`                                             |                                             |
| `before_user_created` hook                                                              | Better Auth `databaseHooks.user.create.before` with `app.can_create_user` |                                             |
| RLS and Storage policies                                                                | Function-only grants; private KV binding                                  | No public bucket                            |
| Edge functions `cms-admin`, `cms-upload`, `cms-images`                                  | Admin Worker                                                              | Cloudflare Images binding (Phase 4)         |

These code dependencies are replaced only at cutover:

- packages: `@supabase/ssr`, `@supabase/supabase-js`;
- `src/server/admin-edge.ts` (Edge bridge) and the `SUPABASE_*` variables;
- `.supabase.co` checks in `scripts/publish.mjs`, `scripts/export-snapshot.mjs`, `scripts/restore.mjs`, `scripts/check-hosted-access.mjs` and `src/lib/public-snapshot.ts`;
- the `img-src https://*.supabase.co` CSP in `src/worker.ts`;
- `supabase/certs`;
- the auth and storage SQL in `scripts/backup-lib.mjs`;
- the workflow secrets.

## Migration, rollback and recovery

- **Development** uses synthetic data only.
- **Rehearsal** (Phase 10) exports a Supabase snapshot, transforms it deterministically and loads it into a disposable Neon branch. It then verifies row counts, every foreign key, UUID preservation, imported report totals against their source, and the SHA-256 of every media object. The rehearsal must pass twice with identical results.
- **Cutover** freezes Supabase writes, runs a final delta, then switches the admin Worker version. **Rollback** redeploys the previous Worker version and unfreezes. Supabase is not deleted (Phase 10.1 needs separate authorization).
- **Recovery targets** are RPO 24 h (daily encrypted `pg_dump` plus a media manifest, independent copy) and RTO 4 h (scripted restore into a fresh Neon branch or project). Neon Free keeps only 6 hours of history ([pricing](https://neon.com/pricing), 2026-12-14), so it supplements the backups and does not replace them.

## Known limits and Phase 2 items

Phase 2 resolved the TOTP path, backup-code routes, the real-Postgres concurrency test and the node-postgres migration path, and fixed the last-owner trigger. See [phase-2-staff-authentication.md](phase-2-staff-authentication.md).

- TOTP verification happens in the Worker. The database trusts the reported time step but binds it to a real session token and rejects replays. Phase 2 decides whether to verify through the Better Auth plugin or a small WebCrypto RFC 6238 check that exposes the step.
- Better Auth's `twoFactor` table requires `backupCodes`. Backup codes stay unused, and their routes must be blocked.
- PGlite runs as one connection. The lock-based concurrency rules (last owner, refunds, term closing) are reasoned, not stress-tested; Phase 2 adds a multi-connection test against real Postgres.
- Neon Free may suspend a project that exceeds 100 CU-hours or 5 GB egress per month. Workers Free CPU headroom with Better Auth must be measured in Phase 2.
- There is no migration CLI for hosted databases yet. It comes with the Phase 2 driver and requires authorization before any hosted run. `applyMigrations` takes a session advisory lock, so it must use a direct, unpooled Neon connection. Its node-postgres path has not been exercised yet.
- Write rules in `fin` triggers apply to everything, including future API functions. Role checks (who may write) belong to the Phase 5 functions.
