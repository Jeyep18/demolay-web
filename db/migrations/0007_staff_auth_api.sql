-- Phase 2 staff-authentication helpers for the admin Worker.

-- Fix: the last-owner check is a deferred constraint trigger, so it runs at commit as the application
-- login, outside any SECURITY DEFINER function, and was denied on real PostgreSQL (PGlite did not show it).
alter function app.require_active_owner() security definer;

-- Session state at any assurance level, so the sign-in screen can choose between enrolment and verification.
create function app.session_status(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a record; v_enrolled boolean; begin
  select * into a from app.authenticate(p_token);
  v_enrolled := app.mfa_enrolled((a.o_staff).user_id);
  update app.session_assurance set last_seen_at = now() where session_id = a.o_session_id;
  return jsonb_build_object('id', (a.o_staff).id, 'email', (a.o_staff).email, 'role', (a.o_staff).role,
    'capabilities', to_jsonb((a.o_staff).capabilities), 'active', true,
    -- A removed authenticator drops the session back to aal 1, matching require_staff.
    'aal', case when a.o_aal = 2 and v_enrolled then 'aal2' else 'aal1' end,
    'mfa_enrolled', v_enrolled, 'mfa_verified_at', a.o_mfa_at);
end $$;

-- Called before every authenticator check, in its own transaction, so failed codes still count.
create function app.mfa_attempt(p_token text) returns void
language plpgsql security definer set search_path='' as $$
declare a record; begin
  select * into a from app.authenticate(p_token);
  perform app.rate_limit((a.o_staff).id, 'mfa', 5);
end $$;

grant execute on function app.session_status(text), app.mfa_attempt(text) to app_admin;
