-- Better Auth 1.7.31 core tables plus the twoFactor plugin, matching getAuthTables() output.
-- Re-check against the pinned version before upgrading Better Auth.
create table auth."user" (
  id text primary key,
  name text not null,
  email text not null unique,
  "emailVerified" boolean not null,
  image text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  "twoFactorEnabled" boolean default false
);
create table auth.session (
  id text primary key,
  "expiresAt" timestamptz not null,
  token text not null unique,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" text not null references auth."user"(id) on delete cascade
);
create index session_user_idx on auth.session("userId");
create table auth.account (
  id text primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" text not null references auth."user"(id) on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  -- One Google identity can belong to one user only.
  unique("providerId","accountId")
);
create index account_user_idx on auth.account("userId");
create table auth.verification (
  id text primary key,
  identifier text not null,
  value text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index verification_identifier_idx on auth.verification(identifier);
create table auth."twoFactor" (
  id text primary key,
  secret text not null,
  "backupCodes" text not null,
  "userId" text not null references auth."user"(id) on delete cascade,
  verified boolean,
  "failedVerificationCount" integer,
  "lockedUntil" timestamptz
);
create index two_factor_user_idx on auth."twoFactor"("userId");
create index two_factor_secret_idx on auth."twoFactor"(secret);

grant select,insert,update,delete on all tables in schema auth to app_auth;

-- Better Auth does not know about our assurance levels, so its own 2FA routes could replace or
-- remove a verified authenticator from an aal 1 (Google-only) session. The database refuses that;
-- only owner-assisted reset and break-glass recovery (migration-owner functions) may do it.
create function auth.protect_verified_factor() returns trigger language plpgsql set search_path='' as $$
begin
  if app.is_migration_owner() then return coalesce(new, old); end if;
  if tg_op = 'INSERT' and exists(select from auth."twoFactor" where "userId" = new."userId" and verified is true) then
    raise exception 'An authenticator is already enrolled' using errcode='42501'; end if;
  if tg_op = 'UPDATE' and old.verified is true and (new.secret, new."backupCodes", new.verified, new."userId")
    is distinct from (old.secret, old."backupCodes", old.verified, old."userId") then
    raise exception 'An enrolled authenticator cannot be changed' using errcode='42501'; end if;
  if tg_op = 'DELETE' and old.verified is true then
    raise exception 'An enrolled authenticator cannot be removed' using errcode='42501'; end if;
  return coalesce(new, old);
end $$;
create trigger protect_verified_factor before insert or update or delete on auth."twoFactor"
  for each row execute function auth.protect_verified_factor();
create function auth.protect_two_factor_flag() returns trigger language plpgsql set search_path='' as $$
begin
  if old."twoFactorEnabled" is true and new."twoFactorEnabled" is not true and not app.is_migration_owner() then
    raise exception 'An enrolled authenticator cannot be disabled' using errcode='42501'; end if;
  return new;
end $$;
create trigger protect_two_factor_flag before update on auth."user"
  for each row execute function auth.protect_two_factor_flag();
grant usage on schema app to app_auth;
grant execute on function app.is_migration_owner() to app_auth;
-- Backups keep identities but never sessions, verification tokens, OAuth tokens or TOTP secrets.
grant select on auth."user" to app_backup;
grant select(id,"accountId","providerId","userId","createdAt","updatedAt") on auth.account to app_backup;
