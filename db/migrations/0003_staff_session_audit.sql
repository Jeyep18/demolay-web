-- Staff membership, the server-side MFA contract and the audit log.
-- An app.staff row without user_id is an open invitation; the first Google sign-in binds it.
create table app.staff (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email)) and length(email) <= 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  user_id text unique references auth."user"(id),
  google_sub text unique check (google_sub ~ '^[0-9]{1,64}$'),
  role text not null check (role in ('owner','editor')),
  capabilities text[] not null default '{}' check (capabilities <@ array['treasurer','financial_reviewer']),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((user_id is null) = (google_sub is null))
);
-- Better Auth alone does not gate Google sign-in with 2FA. A session is useless until this row reaches aal 2.
create table app.session_assurance (
  session_id text primary key references auth.session(id) on delete cascade,
  staff_id uuid not null references app.staff(id),
  aal smallint not null default 1 check (aal in (1,2)),
  mfa_verified_at timestamptz,
  last_seen_at timestamptz not null default now(),
  check ((aal = 2) = (mfa_verified_at is not null))
);
create index session_assurance_staff_idx on app.session_assurance(staff_id);
-- Highest accepted TOTP time step per user, so an intercepted code cannot be replayed.
create table app.totp_step (
  user_id text primary key references auth."user"(id) on delete cascade,
  last_step bigint not null
);
create table app.quota (
  staff_id uuid not null references app.staff(id),
  action text not null,
  window_start timestamptz not null,
  count integer not null check (count > 0),
  primary key (staff_id, action)
);
create table app.audit (
  id bigint generated always as identity primary key,
  actor_staff_id uuid references app.staff(id),
  action text not null,
  record_id text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_actor_idx on app.audit(actor_staff_id);
create trigger immutable_history before update or delete on app.audit
  for each row execute function app.immutable_record();
create trigger immutable_history_truncate before truncate on app.audit
  for each statement execute function app.immutable_record();

-- Suspension takes effect immediately: every session of the suspended person is deleted.
create function app.revoke_suspended() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.user_id is not null then delete from auth.session where "userId" = new.user_id; end if;
  return null;
end $$;
create trigger staff_suspension_revokes_sessions after update on app.staff
  for each row when (old.active and not new.active) execute function app.revoke_suspended();

-- Checked at commit, after taking a lock, so concurrent demotions cannot both succeed.
create function app.require_active_owner() returns trigger language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(843021);
  -- An unbound invitation cannot sign in, so it does not count as an owner.
  if not exists(select from app.staff where role = 'owner' and active and user_id is not null) then
    raise exception 'Cannot remove last active owner' using errcode='23514';
  end if;
  return null;
end $$;
create constraint trigger staff_keeps_active_owner after update or delete on app.staff
  deferrable initially deferred for each row execute function app.require_active_owner();

create function app.rate_limit(p_staff uuid, p_action text, p_limit integer) returns void
language plpgsql set search_path='' as $$
declare v_count integer; begin
  insert into app.quota(staff_id, action, window_start, count) values (p_staff, p_action, now(), 1)
  on conflict (staff_id, action) do update set
    count = case when app.quota.window_start <= now() - interval '1 minute' then 1 else app.quota.count + 1 end,
    window_start = case when app.quota.window_start <= now() - interval '1 minute' then now() else app.quota.window_start end
  returning count into v_count;
  if v_count > p_limit then raise exception 'Rate limit exceeded' using errcode='P0001'; end if;
end $$;

create function app.has_permission(p_role text, p_capabilities text[], p_permission text) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  return case
    when p_permission = 'editor' then true
    when p_permission = 'owner' then p_role = 'owner'
    when p_permission in ('treasurer','financial_reviewer') then p_role = 'owner' or p_permission = any(p_capabilities)
    else null end;
end $$;

-- Shared session lookup. Callers decide which assurance level they need.
create function app.authenticate(p_token text, out o_staff app.staff, out o_session_id text,
  out o_aal smallint, out o_mfa_at timestamptz, out o_last_seen timestamptz)
language plpgsql security definer set search_path='' as $$
declare v_user text; v_created timestamptz; v_expires timestamptz; begin
  if p_token is null or length(p_token) not between 16 and 512 then
    raise exception 'Staff authentication required' using errcode='42501'; end if;
  select s.id, s."userId", s."createdAt", s."expiresAt" into o_session_id, v_user, v_created, v_expires
    from auth.session s where s.token = p_token;
  -- Eight-hour absolute limit counts from sign-in, regardless of Better Auth refresh settings.
  if o_session_id is null or v_expires <= now() or v_created < now() - interval '8 hours' then
    raise exception 'Session expired or revoked' using errcode='42501'; end if;
  select st.* into o_staff from app.staff st
    join auth."user" u on u.id = st.user_id and u."emailVerified" and lower(u.email) = st.email
    join auth.account a on a."userId" = u.id and a."providerId" = 'google' and a."accountId" = st.google_sub
    where st.user_id = v_user and st.active;
  if o_staff.id is null then raise exception 'Active staff membership required' using errcode='42501'; end if;
  select sa.aal, sa.mfa_verified_at, sa.last_seen_at into o_aal, o_mfa_at, o_last_seen
    from app.session_assurance sa where sa.session_id = o_session_id for update;
  if o_aal is null then raise exception 'Sign-in was not completed' using errcode='42501'; end if;
  if o_last_seen < now() - interval '30 minutes' then raise exception 'Session idle timeout' using errcode='42501'; end if;
end $$;

create function app.mfa_enrolled(p_user text) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from auth."twoFactor" t join auth."user" u on u.id = t."userId"
    where t."userId" = p_user and t.verified is true and u."twoFactorEnabled" is true)
$$;

-- Better Auth databaseHooks.user.create.before: only open invitations with a verified email may create a user.
create function app.can_create_user(p_email text, p_email_verified boolean) returns boolean
language sql stable security definer set search_path='' as $$
  select p_email_verified is true and exists(select from app.staff
    where email = lower(trim(p_email)) and active and user_id is null)
$$;

-- Called once, right after the Google callback. Binds an invitation to the Google subject and starts at aal 1.
create function app.begin_session(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_sid text; v_user text; v_created timestamptz; v_email text; v_sub text; v_staff app.staff; begin
  select s.id, s."userId", s."createdAt" into v_sid, v_user, v_created
    from auth.session s where s.token = p_token and s."expiresAt" > now();
  if v_sid is null or v_created < now() - interval '5 minutes' then
    raise exception 'Sign-in expired' using errcode='42501'; end if;
  select lower(u.email), a."accountId" into v_email, v_sub from auth."user" u
    join auth.account a on a."userId" = u.id and a."providerId" = 'google'
    where u.id = v_user and u."emailVerified";
  if v_sub is null then raise exception 'Verified Google identity required' using errcode='42501'; end if;
  select * into v_staff from app.staff where email = v_email and active for update;
  -- Once bound, the Google subject decides; a matching email alone never grants access.
  if v_staff.id is null or v_staff.google_sub <> v_sub or v_staff.user_id <> v_user then
    raise exception 'Only invited Google accounts can sign in' using errcode='42501'; end if;
  if v_staff.user_id is null then
    update app.staff set user_id = v_user, google_sub = v_sub, updated_at = now() where id = v_staff.id;
    insert into app.audit(actor_staff_id, action, record_id) values (v_staff.id, 'staff.bound', v_staff.id::text);
  end if;
  insert into app.session_assurance(session_id, staff_id) values (v_sid, v_staff.id) on conflict do nothing;
  insert into app.audit(actor_staff_id, action) values (v_staff.id, 'auth.sign_in');
  return jsonb_build_object('id', v_staff.id, 'email', v_staff.email, 'role', v_staff.role,
    'aal', 1, 'mfa_enrolled', app.mfa_enrolled(v_user));
end $$;

-- True only while no verified authenticator exists, so a stolen Google account cannot replace one.
create function app.mfa_enrollment_allowed(p_token text) returns boolean
language plpgsql security definer set search_path='' as $$
declare a record; begin
  select * into a from app.authenticate(p_token);
  return not app.mfa_enrolled((a.o_staff).user_id);
end $$;

-- The Worker verifies the authenticator code (the secret is encrypted by Better Auth), then records the step here.
create function app.record_mfa(p_token text, p_step bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a record; v_rows integer; begin
  select * into a from app.authenticate(p_token);
  if not app.mfa_enrolled((a.o_staff).user_id) then
    raise exception 'Authenticator enrollment required' using errcode='42501'; end if;
  if p_step is null or abs(p_step - floor(extract(epoch from now()) / 30)::bigint) > 1 then
    raise exception 'Invalid authenticator time step' using errcode='22023'; end if;
  insert into app.totp_step(user_id, last_step) values ((a.o_staff).user_id, p_step)
    on conflict (user_id) do update set last_step = excluded.last_step where app.totp_step.last_step < excluded.last_step;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'Authenticator code already used' using errcode='42501'; end if;
  update app.session_assurance set aal = 2, mfa_verified_at = now(), last_seen_at = now() where session_id = a.o_session_id;
  insert into app.audit(actor_staff_id, action) values ((a.o_staff).id, 'auth.mfa_verified');
  return jsonb_build_object('aal', 2, 'mfa_verified_at', now());
end $$;

-- The single authorization gate for every administrative request.
create function app.require_staff(p_token text, p_permission text default 'editor', p_fresh boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a record; v_allowed boolean; begin
  select * into a from app.authenticate(p_token);
  if a.o_aal <> 2 or not app.mfa_enrolled((a.o_staff).user_id) then
    raise exception 'Verified authenticator required' using errcode='42501'; end if;
  v_allowed := app.has_permission((a.o_staff).role, (a.o_staff).capabilities, p_permission);
  if v_allowed is null then raise exception 'Unknown permission' using errcode='22023'; end if;
  if not v_allowed then raise exception 'Permission required' using errcode='42501'; end if;
  if p_fresh and a.o_mfa_at < now() - interval '5 minutes' then
    raise exception 'Recent authenticator verification required' using errcode='42501'; end if;
  update app.session_assurance set last_seen_at = now() where session_id = a.o_session_id;
  return jsonb_build_object('id', (a.o_staff).id, 'email', (a.o_staff).email, 'role', (a.o_staff).role,
    'capabilities', to_jsonb((a.o_staff).capabilities), 'aal', 2, 'mfa_verified_at', a.o_mfa_at);
end $$;

create function app.end_session(p_token text) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid; begin
  select sa.staff_id into v_staff from auth.session s join app.session_assurance sa on sa.session_id = s.id where s.token = p_token;
  delete from auth.session where token = p_token;
  if found then insert into app.audit(actor_staff_id, action) values (v_staff, 'auth.sign_out'); end if;
end $$;

create function app.list_staff(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform app.require_staff(p_token, 'owner', true);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'email', email, 'role', role,
    'capabilities', capabilities, 'active', active, 'bound', user_id is not null) order by email) from app.staff), '[]');
end $$;

create function app.save_staff(p_token text, p_email text, p_role text, p_active boolean, p_capabilities text[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_actor uuid := (app.require_staff(p_token, 'owner', true)->>'id')::uuid; v_email text := lower(trim(p_email)); v_row app.staff; begin
  perform app.rate_limit(v_actor, 'staff', 10);
  if v_email is null or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254
    or p_role is null or p_role not in ('owner','editor') or p_active is null or p_capabilities is null
    or not p_capabilities <@ array['treasurer','financial_reviewer'] then
    raise exception 'Invalid staff details' using errcode='22023'; end if;
  insert into app.staff(email, role, active, capabilities) values (v_email, p_role, p_active, p_capabilities)
    on conflict (email) do update set role = excluded.role, active = excluded.active,
      capabilities = excluded.capabilities, updated_at = now()
    returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id, detail) values (v_actor, 'staff.save', v_row.id::text,
    jsonb_build_object('email', v_email, 'role', p_role, 'active', p_active, 'capabilities', p_capabilities));
  return jsonb_build_object('id', v_row.id, 'email', v_row.email, 'role', v_row.role,
    'capabilities', v_row.capabilities, 'active', v_row.active, 'bound', v_row.user_id is not null);
end $$;

-- Owner-assisted recovery for someone else; the person re-enrolls on next sign-in.
create function app.reset_mfa(p_token text, p_staff_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_actor uuid := (app.require_staff(p_token, 'owner', true)->>'id')::uuid; v_user text; begin
  perform app.rate_limit(v_actor, 'staff', 10);
  if p_staff_id = v_actor then raise exception 'Use protected recovery for your own authenticator' using errcode='42501'; end if;
  select user_id into v_user from app.staff where id = p_staff_id;
  if v_user is null then raise exception 'Unknown or unbound staff member' using errcode='22023'; end if;
  delete from auth."twoFactor" where "userId" = v_user;
  update auth."user" set "twoFactorEnabled" = false, "updatedAt" = now() where id = v_user;
  delete from auth.session where "userId" = v_user;
  insert into app.audit(actor_staff_id, action, record_id) values (v_actor, 'staff.mfa_reset', p_staff_id::text);
end $$;

-- Break-glass recovery for a locked-out owner. Not granted to any application role:
-- run only by the migration owner, following docs/architecture/phase-1-database-security.md.
create function app.break_glass_reset_owner(p_email text, p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff app.staff; begin
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'Recovery reason required' using errcode='22023'; end if;
  select * into v_staff from app.staff where email = lower(trim(p_email)) and role = 'owner' and active;
  if v_staff.id is null then raise exception 'Active owner not found' using errcode='22023'; end if;
  if v_staff.user_id is not null then
    delete from auth."twoFactor" where "userId" = v_staff.user_id;
    update auth."user" set "twoFactorEnabled" = false, "updatedAt" = now() where id = v_staff.user_id;
    delete from auth.session where "userId" = v_staff.user_id;
  end if;
  insert into app.audit(action, record_id, detail) values ('staff.break_glass_reset', v_staff.id::text, jsonb_build_object('reason', p_reason));
end $$;

grant execute on function app.can_create_user(text, boolean) to app_auth;
grant execute on function app.begin_session(text), app.mfa_enrollment_allowed(text), app.record_mfa(text, bigint),
  app.require_staff(text, text, boolean), app.end_session(text), app.list_staff(text),
  app.save_staff(text, text, text, boolean, text[]), app.reset_mfa(text, uuid) to app_admin;
grant select on all tables in schema app to app_backup;
revoke select on app.session_assurance, app.totp_step, app.quota from app_backup;
