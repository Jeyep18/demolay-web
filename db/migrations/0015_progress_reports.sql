-- Progress reports: the public snapshot of a term that is still open, frozen on its 'as_of' date
-- (Asia/Manila). The same preparation, independent approval and versions apply as for final reports.
-- Adds rules only; stored reports are not changed.

create or replace function fin.report_payload(p_term_id uuid) returns jsonb
language sql stable set search_path='' as $$
  with v as (
    select e.* from fin.entry e join fin.entry_review r on r.entry_id = e.id and r.decision = 'verified'
    where e.term_id = p_term_id)
  select jsonb_build_object(
    'term', (select jsonb_build_object('label', label, 'starts_on', starts_on, 'ends_on', ends_on) from fin.term where id = p_term_id),
    'totals', fin.term_totals(p_term_id),
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title,
        'attribution', case when p.attribution_approved_by is not null then p.public_attribution end,
        'approved_budget_centavos', b.approved_centavos,
        'net_spent_centavos', coalesce((select sum(case direction when 'out' then amount_centavos else -amount_centavos end)
          from v where v.project_id = p.id), 0),
        'event', (select jsonb_build_object('id', cp.content_id, 'slug', cp.slug, 'title', cp.title, 'date', cp.payload->>'iso')
          from app.live_content lc join app.content_publication cp on cp.id = lc.publication_id
          where lc.content_id = p.event_content_id))
      order by p.title) from fin.project p join fin.project_budget b on b.project_id = p.id where p.term_id = p_term_id), '[]'),
    'income', coalesce((select jsonb_agg(jsonb_build_object('date', entry_date, 'kind', kind, 'description', description,
        'category', category, 'amount_centavos', amount_centavos, 'project_id', project_id)
      order by entry_date, created_at) from v where direction = 'in'), '[]'),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('date', entry_date, 'kind', kind, 'description', description,
        'category', category, 'amount_centavos', amount_centavos, 'project_id', project_id)
      order by entry_date, created_at) from v where direction = 'out'), '[]'))
    || (select case when status = 'open' then jsonb_build_object('as_of', (now() at time zone 'Asia/Manila')::date)
      else '{}' end from fin.term where id = p_term_id)
$$;

create or replace function fin.check_report() returns trigger language plpgsql set search_path='' as $$
declare v_latest fin.report; v_totals jsonb; v_term fin.term; begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(843031);
    new.content_sha256 := encode(sha256(convert_to(new.payload::text, 'UTF8')), 'hex');
    -- Only imported history arrives already approved (its original publisher); new reports are approved separately.
    if new.approved_by is not null and new.basis <> 'imported_historical' then
      raise exception 'Approval is a separate step' using errcode='23514'; end if;
    select * into v_latest from fin.report where label = new.label order by version desc limit 1;
    if new.version <> coalesce(v_latest.version, 0) + 1 or new.previous_report_id is distinct from v_latest.id then
      raise exception 'Report version conflict' using errcode='PT409'; end if;
    if v_latest.id is not null and (new.basis, new.term_id) is distinct from (v_latest.basis, v_latest.term_id) then
      raise exception 'A correction keeps the term and basis' using errcode='23514'; end if;
    if new.basis = 'verified_ledger' then
      select * into v_term from fin.term where id = new.term_id for share;
      if (v_term.status = 'open') <> (new.payload ? 'as_of') then
        raise exception 'Only an open term has a progress report' using errcode='23514'; end if;
      if v_term.status = 'open' and (v_term.starts_on > (new.payload->>'as_of')::date or exists(
          select from fin.entry e join fin.entry_review r on r.entry_id = e.id and r.decision = 'verified'
          where e.term_id = new.term_id and e.entry_date > (new.payload->>'as_of')::date)) then
        raise exception 'The term or a verified entry is dated after this report' using errcode='23514'; end if;
      v_totals := fin.term_totals(new.term_id);
      if new.payload->'totals' is distinct from v_totals then
        raise exception 'Report totals differ from the verified ledger' using errcode='23514'; end if;
    end if;
    return new;
  end if;
  if old.approved_by is not null or new.approved_by is null
    or (new.id, new.basis, new.term_id, new.label, new.version, new.payload, new.content_sha256, new.previous_report_id,
        new.correction_reason, new.prepared_by, new.prepared_at)
      is distinct from (old.id, old.basis, old.term_id, old.label, old.version, old.payload, old.content_sha256, old.previous_report_id,
        old.correction_reason, old.prepared_by, old.prepared_at) then
    raise exception 'Reports are immutable once prepared' using errcode='23514'; end if;
  if new.payload ? 'as_of' and (select status from fin.term where id = new.term_id for share) <> 'open' then
    raise exception 'The term has closed; prepare its final report' using errcode='23514'; end if;
  if fin.independent_review() and new.approved_by = old.prepared_by then
    raise exception 'Independent review required' using errcode='42501'; end if;
  return new;
end $$;

-- A progress update and the first final report explain themselves; other later versions need a reason.
create or replace function fin.prepare_report(p_token text, p_term_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); v_term fin.term; v_last fin.report; v_row fin.report;
  v_reason text := p_reason; begin
  perform app.rate_limit(v_staff, 'fin_save', 60);
  select * into v_term from fin.term where id = p_term_id for share;
  if not found then raise exception 'Unknown term' using errcode='22023'; end if;
  select * into v_last from fin.report where label = v_term.label order by version desc limit 1;
  if v_last.payload ? 'as_of' then
    v_reason := coalesce(p_reason, case v_term.status when 'open' then 'Progress update' else 'Final report' end); end if;
  if v_last.id is not null then perform app.json_text(to_jsonb(v_reason), 5, 1000); end if;
  insert into fin.report(basis, term_id, label, version, payload, content_sha256, previous_report_id, correction_reason, prepared_by)
    values ('verified_ledger', p_term_id, v_term.label, coalesce(v_last.version, 0) + 1, fin.report_payload(p_term_id), '',
      v_last.id, case when v_last.id is not null then v_reason end, v_staff)
    returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.report.prepare', v_row.id::text, jsonb_build_object('version', v_row.version));
  return jsonb_build_object('id', v_row.id, 'version', v_row.version);
end $$;

-- As before, a failed or withdrawn correction falls back to the previous good version. A progress report
-- never comes back that way: once a later version was withdrawn, it stays off the website.
create or replace view pub.finance_report with (security_barrier) as
  select id, label, basis, version, payload, content_sha256, approved_at, publication_status from (
    select r.*, s.status as publication_status,
      row_number() over (partition by r.label order by r.version desc) as rank
    from fin.report r
    cross join lateral (select status from fin.report_publication p where p.report_id = r.id order by p.id desc limit 1) s
    where r.approved_by is not null and s.status in ('pending','published')
      and not (r.payload ? 'as_of' and exists(select from fin.report n where n.label = r.label and n.version > r.version
        and (select status from fin.report_publication p where p.report_id = n.id order by p.id desc limit 1) = 'withdrawn'))) ranked
  where rank = 1;
