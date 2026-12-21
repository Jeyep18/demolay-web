-- Publication boundary. The publisher role reads only these views, which expose
-- live content, approved media and approved finance reports — never drafts, receipts or staff.
-- Views run with the owner's privileges, so app_publisher needs no table grants.
create view pub.content with (security_barrier) as
  select cp.content_id as id, cp.kind, cp.slug, cp.title, cp.payload, cp.version, cp.published_at,
    coalesce((select jsonb_agg(pm.media_id order by pm.ordinal) from app.publication_media pm
      where pm.publication_id = cp.id), '[]') as media_ids
  from app.live_content lc join app.content_publication cp on cp.id = lc.publication_id;

create view pub.media with (security_barrier) as
  select m.id, m.alt, m.caption, m.width, m.height, m.derivative_key, m.derivative_sha256
  from app.media m
  where m.status = 'approved' and exists(select from app.publication_media pm
    join app.live_content lc on lc.publication_id = pm.publication_id where pm.media_id = m.id);

-- Latest approved version per report label whose publication is pending or confirmed.
-- A failed or withdrawn correction falls back to the previous good version.
create view pub.finance_report with (security_barrier) as
  select id, label, basis, version, payload, content_sha256, approved_at, publication_status from (
    select r.*, s.status as publication_status,
      row_number() over (partition by r.label order by r.version desc) as rank
    from fin.report r
    cross join lateral (select status from fin.report_publication p where p.report_id = r.id order by p.id desc limit 1) s
    where r.approved_by is not null and s.status in ('pending','published')) ranked
  where rank = 1;

-- Replaces Supabase rebuild_outbox.
create table ops.publication_job (
  id bigint generated always as identity primary key,
  reason text not null check (reason in ('content','finance','archive','manual')),
  record_id text,
  status text not null default 'pending' check (status in ('pending','success','failure')),
  detail text check (length(detail) <= 1000),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((status = 'pending') = (completed_at is null))
);
create table ops.backup_run (
  id uuid primary key,
  status text not null check (status in ('success','failure')),
  created_at timestamptz not null,
  manifest_id text check (manifest_id ~ '^[A-Za-z0-9_-]{1,200}$'),
  detail text not null check (length(detail) <= 1000),
  check (status = 'failure' or manifest_id is not null)
);
create trigger immutable_history before update or delete on ops.backup_run
  for each row execute function app.immutable_record();

create function ops.record_job(p_id bigint, p_status text, p_detail text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_status not in ('success','failure') or length(coalesce(p_detail, '')) > 1000 then
    raise exception 'Invalid job result' using errcode='22023'; end if;
  update ops.publication_job set status = p_status, detail = p_detail, completed_at = now()
    where id = p_id and status <> 'success';
  if not found then raise exception 'Unknown or completed job' using errcode='22023'; end if;
end $$;

-- The publisher confirms only build outcomes; approval and withdrawal stay with staff.
create function ops.record_report_publication(p_report_id uuid, p_status text, p_job_ref text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_status not in ('published','failed') then raise exception 'Invalid publication result' using errcode='22023'; end if;
  insert into fin.report_publication(report_id, status, job_ref) values (p_report_id, p_status, p_job_ref);
end $$;

create function ops.record_backup(p_id uuid, p_status text, p_created_at timestamptz, p_manifest_id text, p_detail text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if p_created_at is null or p_created_at > now() + interval '5 minutes' or p_created_at < now() - interval '30 days' then
    raise exception 'Invalid backup time' using errcode='22023'; end if;
  insert into ops.backup_run values (p_id, p_status, p_created_at, p_manifest_id, p_detail);
end $$;

grant select on pub.content, pub.media, pub.finance_report, ops.publication_job to app_publisher;
grant execute on function ops.record_job(bigint, text, text), ops.record_report_publication(uuid, text, text) to app_publisher;
grant select on all tables in schema ops to app_backup;
grant select on pub.content, pub.media, pub.finance_report to app_backup;
grant execute on function ops.record_backup(uuid, text, timestamptz, text, text) to app_backup;
