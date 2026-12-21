-- Phase 5b: reconciliation, term closing and financial reports. Immutability, independence and the
-- report totals check stay in the 0005 triggers; these functions decide who may act.

-- ---- Reconciliation (statement balance against the verified ledger) ----
create function fin.record_reconciliation(p_token text, p_term_id uuid, p_account_id uuid, p_as_of date,
  p_statement_centavos bigint, p_note text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer', true); v_account uuid := p_account_id; v_row fin.reconciliation; begin
  perform app.rate_limit(v_staff, 'fin_save', 60);
  if p_note is not null then perform app.json_text(to_jsonb(p_note), 1, 1000); end if;
  if (select status from fin.term where id = p_term_id) is distinct from 'open' then
    raise exception 'Choose an open term' using errcode='23514'; end if;
  if v_account is null then
    if (select count(*) from fin.account where active) <> 1 then
      raise exception 'Choose an account' using errcode='22023'; end if;
    select id into v_account from fin.account where active;
  end if;
  -- The trigger computes ledger_centavos; the value given here is ignored.
  insert into fin.reconciliation(term_id, account_id, as_of, statement_centavos, ledger_centavos, note, performed_by)
    values (p_term_id, v_account, p_as_of, p_statement_centavos, 0, p_note, v_staff) returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.reconciliation', v_row.id::text, jsonb_build_object('difference', v_row.difference_centavos));
  return to_jsonb(v_row) - 'performed_by' - 'reviewed_by';
end $$;

create function fin.review_reconciliation(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'financial_reviewer', true); begin
  update fin.reconciliation set reviewed_by = v_staff, reviewed_at = now() where id = p_id and reviewed_by is null;
  if not found then
    if exists(select from fin.reconciliation where id = p_id) then
      raise exception 'Reconciliation already reviewed' using errcode='40001'; end if;
    raise exception 'Unknown reconciliation' using errcode='22023';
  end if;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.reconciliation.review', p_id::text);
end $$;

-- ---- Closing (owner decision: needs a reviewed reconciliation on the end date that matches the ledger) ----
create function fin.close_term(p_token text, p_term_id uuid, p_ends_on date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'owner', true); v_row fin.term; begin
  select * into v_row from fin.term where id = p_term_id for update;
  if not found then raise exception 'Unknown term' using errcode='22023'; end if;
  if v_row.status <> 'open' then raise exception 'Term is closed' using errcode='23514'; end if;
  if p_ends_on is null or p_ends_on < v_row.starts_on then raise exception 'Invalid end date' using errcode='22023'; end if;
  -- Compared with the live closing balance, so an entry verified after the reconciliation is caught.
  if not exists(select from fin.reconciliation r where r.term_id = p_term_id and r.as_of = p_ends_on
      and r.reviewed_by is not null and r.statement_centavos = (fin.term_totals(p_term_id)->>'closing')::bigint) then
    raise exception 'Record and review a reconciliation on the end date that matches the ledger' using errcode='23514'; end if;
  update fin.term set ends_on = p_ends_on, status = 'closed', closed_by = v_staff, closed_at = now()
    where id = p_term_id returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.term.close', p_term_id::text, fin.term_totals(p_term_id));
  return to_jsonb(v_row) - 'created_by' - 'closed_by';
end $$;

-- ---- Reports ----
-- The public snapshot of a closed term, built only from verified entries. Accounts and staff are left out;
-- attributions appear only once approved.
create function fin.report_payload(p_term_id uuid) returns jsonb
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
        'event', (select jsonb_build_object('id', c.id, 'slug', c.slug, 'title', c.title, 'date', c.payload->>'iso')
          from app.content c where c.id = p.event_content_id))
      order by p.title) from fin.project p join fin.project_budget b on b.project_id = p.id where p.term_id = p_term_id), '[]'),
    'income', coalesce((select jsonb_agg(jsonb_build_object('date', entry_date, 'kind', kind, 'description', description,
        'category', category, 'amount_centavos', amount_centavos, 'project_id', project_id)
      order by entry_date, created_at) from v where direction = 'in'), '[]'),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('date', entry_date, 'kind', kind, 'description', description,
        'category', category, 'amount_centavos', amount_centavos, 'project_id', project_id)
      order by entry_date, created_at) from v where direction = 'out'), '[]'))
$$;

-- Prepares the next version for the term. Later versions are corrections and need a reason.
create function fin.prepare_report(p_token text, p_term_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); v_term fin.term; v_last fin.report; v_row fin.report; begin
  perform app.rate_limit(v_staff, 'fin_save', 60);
  select * into v_term from fin.term where id = p_term_id;
  if not found then raise exception 'Unknown term' using errcode='22023'; end if;
  select * into v_last from fin.report where label = v_term.label order by version desc limit 1;
  if v_last.id is not null then perform app.json_text(to_jsonb(p_reason), 5, 1000); end if;
  insert into fin.report(basis, term_id, label, version, payload, content_sha256, previous_report_id, correction_reason, prepared_by)
    values ('verified_ledger', p_term_id, v_term.label, coalesce(v_last.version, 0) + 1, fin.report_payload(p_term_id), '',
      v_last.id, case when v_last.id is not null then p_reason end, v_staff)
    returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.report.prepare', v_row.id::text, jsonb_build_object('version', v_row.version));
  return jsonb_build_object('id', v_row.id, 'version', v_row.version);
end $$;

-- Approval queues publication. Only the latest version of a report can be approved.
create function fin.approve_report(p_token text, p_report_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'financial_reviewer', true); v_row fin.report; begin
  select * into v_row from fin.report where id = p_report_id for update;
  if not found then raise exception 'Unknown report' using errcode='22023'; end if;
  if v_row.approved_by is not null then raise exception 'Report already approved' using errcode='40001'; end if;
  if exists(select from fin.report where label = v_row.label and version > v_row.version) then
    raise exception 'A newer version of this report exists' using errcode='23514'; end if;
  update fin.report set approved_by = v_staff, approved_at = now() where id = p_report_id;
  insert into fin.report_publication(report_id, status, changed_by) values (p_report_id, 'pending', v_staff);
  insert into ops.publication_job(reason, record_id) values ('finance', p_report_id::text);
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.report.approve', p_report_id::text);
end $$;

-- Takes a published report down; the public view falls back to the previous good version, if any.
create function fin.withdraw_report(p_token text, p_report_id uuid, p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'owner', true); begin
  perform app.json_text(to_jsonb(p_reason), 5, 1000);
  insert into fin.report_publication(report_id, status, changed_by) values (p_report_id, 'withdrawn', v_staff);
  insert into ops.publication_job(reason, record_id) values ('finance', p_report_id::text);
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.report.withdraw', p_report_id::text, jsonb_build_object('reason', p_reason));
end $$;

create function fin.set_independent_review(p_token text, p_on boolean) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'owner', true); begin
  if p_on is null then raise exception 'Choose on or off' using errcode='22023'; end if;
  update fin.policy set independent_review = p_on, updated_by = v_staff;
end $$;

grant execute on function fin.record_reconciliation(text, uuid, uuid, date, bigint, text),
  fin.review_reconciliation(text, uuid), fin.close_term(text, uuid, date), fin.prepare_report(text, uuid, text),
  fin.approve_report(text, uuid), fin.withdraw_report(text, uuid, text), fin.set_independent_review(text, boolean)
  to app_admin;
