-- Neon foundation: schemas and NOLOGIN group roles.
-- Login users and passwords are created outside the repository and granted one group role each.
do $$ declare r text; begin
  foreach r in array array['app_auth','app_admin','app_publisher','app_backup'] loop
    if not exists(select from pg_roles where rolname=r) then execute format('create role %I nologin',r); end if;
  end loop;
end $$;

create schema if not exists auth;  -- Better Auth tables
create schema if not exists app;   -- staff, sessions, content, media, audit
create schema if not exists fin;   -- financial ledger and reports
create schema if not exists pub;   -- approved, publishable read-only views
create schema if not exists ops;   -- publication jobs, backups, migration ledger
revoke all on schema public,auth,app,fin,pub,ops from public;

-- Functions created by the migration owner are never executable by PUBLIC unless granted explicitly.
alter default privileges revoke execute on functions from public;

grant usage on schema auth to app_auth;
grant usage on schema app,fin to app_admin;  -- EXECUTE on granted functions only; no table grants
grant usage on schema pub,ops to app_publisher;
grant usage on schema auth,app,fin,pub,ops to app_backup;

-- True inside SECURITY DEFINER functions and migration sessions; false for application logins.
create function app.is_migration_owner() returns boolean language sql stable set search_path='' as $$
  select current_user = (select pg_get_userbyid(nspowner) from pg_catalog.pg_namespace where nspname = 'app')
$$;

create function app.immutable_record() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Historical records are immutable' using errcode='23514'; end $$;
