-- Read-only additions for the admin Home, direct links to one record, and the website update and
-- backup screen. No table, permission or workflow rule changes.

-- Result of the latest website update that concerns a record: waiting, failed, done, or null when
-- nothing is recorded. Imported records have no job of their own, so any later successful update,
-- which always publishes the whole approved snapshot, counts as proof.
create function app.update_state(p_record_id text, p_since timestamptz) returns text
language sql stable security definer set search_path='' as $$
  select coalesce(
    (select case j.status when 'pending' then 'waiting' when 'failure' then 'failed' else 'done' end
      from ops.publication_job j where j.record_id = p_record_id order by j.id desc limit 1),
    (select 'done' from ops.publication_job j where j.status = 'success' and j.created_at >= p_since limit 1))
$$;

-- was_published: the address is fixed. is_approved: an approved version is on, or on its way to, the website.
-- update_state describes that public copy, not the working copy in the same record.
create or replace function app.content_json(p_row app.content) returns jsonb
language sql stable security definer set search_path='' as $$
  select (to_jsonb(p_row) - 'updated_by') || jsonb_build_object(
    'media_ids', coalesce(
      (select jsonb_agg(cm.media_id order by cm.ordinal) from app.content_media cm where cm.content_id = p_row.id), '[]'),
    'was_published', p.at is not null,
    'is_approved', exists(select from app.live_content lc where lc.content_id = p_row.id),
    'update_state', case when p.at is not null then app.update_state(p_row.id::text, p.at) end)
  from (select max(published_at) as at from app.content_publication where content_id = p_row.id) p
$$;

-- One record by id, so refreshed pages and shared links reopen it. Null when it does not exist.
create function app.get_content(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_row app.content; begin
  perform app.require_staff(p_token);
  select * into v_row from app.content where id = p_id;
  if v_row.id is null then return null; end if;
  return app.content_json(v_row);
end $$;

-- The one state a staff member sees for a record, matching contentStatus in the admin. An edited copy of
-- a public record counts as a draft; 'waiting' and 'failed' describe approved changes not yet public.
create function app.content_state(p_json jsonb) returns text
language sql immutable set search_path='' as $$
  select case
    when p_json->>'status' in ('draft','submitted') then p_json->>'status'
    when p_json->>'update_state' = 'failed' then 'failed'
    when p_json->>'update_state' = 'waiting' then 'waiting'
    when p_json->>'status' = 'archived' then 'archived'
    when p_json->>'update_state' = 'done' then 'live'
    else 'waiting' end
$$;

-- The list with a state filter. A record whose address is exactly the search text comes first, so the
-- editor can tell whether an address is taken.
create function app.list_content(p_token text, p_kind text, p_query text, p_page integer, p_state text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_total integer; v_items jsonb; v_query text := lower(coalesce(p_query, '')); begin
  perform app.require_staff(p_token);
  if p_kind is null or p_kind not in ('event','article','history','officer','settings','policy') then
    raise exception 'Invalid kind' using errcode='22023'; end if;
  if p_state not in ('draft','submitted','waiting','live','failed','archived') then
    raise exception 'Invalid state' using errcode='22023'; end if;
  if p_page is null or p_page not between 1 and 10000 or length(v_query) > 200 then
    raise exception 'Invalid pagination' using errcode='22023'; end if;
  with found as materialized (
    select c.id, c.slug, c.updated_at, app.content_json(c) as j from app.content c
      where c.kind = p_kind and (v_query = '' or position(v_query in lower(c.title || ' ' || c.slug)) > 0)
  ), matching as (
    select * from found where p_state is null or app.content_state(j) = p_state
  ), page as (
    select * from matching order by (slug = v_query) desc, updated_at desc, id limit 20 offset (p_page - 1) * 20
  )
  select (select count(*) from matching),
    coalesce((select jsonb_agg(j order by (slug = v_query) desc, updated_at desc, id) from page), '[]')
    into v_total, v_items;
  return jsonb_build_object('items', v_items, 'total', v_total);
end $$;

-- Everything that may need attention, complete rather than one page at a time. Finance work is
-- included only for people who can open the finance screens, across every term.
create function app.work_summary(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v jsonb := app.require_staff(p_token); v_staff uuid := (v->>'id')::uuid; v_content jsonb; v_finance jsonb; begin
  select coalesce(jsonb_agg((c.j - 'payload' - 'media_ids') || jsonb_build_object('mine', c.updated_by = v_staff)
      order by c.updated_at desc, c.id), '[]') into v_content
    from (select r.id, r.updated_at, r.updated_by, app.content_json(r) as j from app.content r) c
    where c.j->>'status' in ('draft','submitted') or c.j->>'update_state' in ('waiting','failed');
  if v->>'role' = 'owner' or v->'capabilities' ?| array['treasurer','financial_reviewer'] then
    v_finance := jsonb_build_object(
      'independent_review', fin.independent_review(),
      'items', coalesce((select jsonb_agg(jsonb_build_object('type', w.type, 'id', w.id, 'term_id', t.id,
          'term', t.label, 'title', w.title, 'amount_centavos', w.amount, 'mine', w.staff = v_staff, 'at', w.at)
          order by w.at desc, w.id) from (
        select 'entry' as type, e.id, e.term_id, e.description as title, e.amount_centavos as amount,
            e.created_by as staff, e.created_at as at
          from fin.entry_state e where e.state = 'pending'
        union all
        select 'budget', p.id, p.term_id, p.title, b.amount_centavos, b.created_by, b.created_at
          from fin.project p cross join lateral (select r.* from fin.budget_revision r
            where r.project_id = p.id order by r.revision desc limit 1) b where b.kind = 'proposed'
        union all
        select 'attribution', p.id, p.term_id, p.title, null, p.created_by, p.created_at
          from fin.project p where p.public_attribution is not null and p.attribution_approved_by is null
        union all
        select 'reconciliation', r.id, r.term_id, to_char(r.as_of, 'YYYY-MM-DD'), r.statement_centavos,
            r.performed_by, r.performed_at
          from fin.reconciliation r where r.reviewed_by is null
        union all
        select 'report', r.id, r.term_id, r.label || ' · version ' || r.version, null, r.prepared_by, r.prepared_at
          from fin.report r where r.approved_by is null and r.term_id is not null
            and not exists(select from fin.report n where n.label = r.label and n.version > r.version)
      ) w join fin.term t on t.id = w.term_id
        -- A closed term accepts no more reviews except of its final reports and reconciliations.
        where t.status = 'open' or w.type = 'reconciliation' or (w.type = 'report' and not exists(
          select from fin.report p where p.id = w.id and p.payload ? 'as_of'))), '[]'),
      'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'term_id', r.term_id,
          'title', r.label || ' · version ' || r.version, 'update_state', s.state, 'at', r.approved_at)
          order by r.approved_at desc) from fin.report r
        cross join lateral (select app.update_state(r.id::text, r.approved_at) as state) s
        where r.approved_by is not null and r.term_id is not null and s.state in ('waiting','failed')), '[]'));
  end if;
  return jsonb_build_object('content', v_content, 'finance', v_finance,
    'last_update_at', (select max(completed_at) from ops.publication_job where status = 'success'));
end $$;

-- Website updates and backup results for owners (this screen lost its data source with Supabase).
create function app.owner_status(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform app.require_staff(p_token, 'owner');
  return jsonb_build_object(
    'rebuilds', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'reason', j.reason, 'status', j.status,
        'created_at', j.created_at, 'completed_at', j.completed_at,
        'title', case when j.reason = 'finance' then (select r.label from fin.report r where r.id::text = j.record_id)
          else (select c.title from app.content c where c.id::text = j.record_id) end) order by j.id desc)
      from (select * from ops.publication_job order by id desc limit 30) j), '[]'),
    'items', coalesce((select jsonb_agg(to_jsonb(b) order by b.created_at desc)
      from (select id, status, created_at, manifest_id, detail from ops.backup_run order by created_at desc limit 30) b), '[]'));
end $$;

grant execute on function app.get_content(text, uuid), app.list_content(text, text, text, integer, text),
  app.work_summary(text), app.owner_status(text) to app_admin;
