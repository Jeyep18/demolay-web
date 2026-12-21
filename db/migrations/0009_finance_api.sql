-- Phase 5a: finance ledger functions for the admin Worker. Integrity rules stay in the 0005 triggers;
-- these functions decide who may act, following the approval matrix in phase-1-database-security.md.
-- Owners hold every finance permission (owner decision); independent review still applies to them.

-- Finance pages are for the owner, the treasurer and the financial reviewers.
create function fin.require_finance(p_token text) returns uuid
language plpgsql security definer set search_path='' as $$
declare v jsonb := app.require_staff(p_token); begin
  if v->>'role' <> 'owner' and not (v->'capabilities' ?| array['treasurer','financial_reviewer']) then
    raise exception 'Finance access required' using errcode='42501'; end if;
  return (v->>'id')::uuid;
end $$;

create function fin.staff_for(p_token text, p_permission text, p_fresh boolean default false) returns uuid
language sql security definer set search_path='' as $$
  select (app.require_staff(p_token, p_permission, p_fresh)->>'id')::uuid
$$;

-- ---- Overview: everything the finance screens show, for one term ----
create function fin.overview(p_token text, p_term_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.require_finance(p_token); v_term uuid; begin
  v_term := coalesce(p_term_id, (select id from fin.term order by starts_on desc limit 1));
  return jsonb_build_object(
    'independent_review', fin.independent_review(),
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'kind', a.kind, 'active', a.active)
      order by a.name) from fin.account a), '[]'),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'starts_on', t.starts_on,
      'ends_on', t.ends_on, 'status', t.status, 'opening_centavos', t.opening_centavos, 'opening_basis', t.opening_basis,
      'totals', fin.term_totals(t.id)) order by t.starts_on desc) from fin.term t), '[]'),
    'term_id', v_term,
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'term_id', p.term_id, 'title', p.title,
      'event_content_id', p.event_content_id, 'public_attribution', p.public_attribution,
      'attribution_approved', p.attribution_approved_by is not null, 'mine', p.created_by = v_staff,
      'proposed_centavos', b.proposed_centavos, 'approved_centavos', b.approved_centavos,
      'proposal_pending', (select kind = 'proposed' from fin.budget_revision r where r.project_id = p.id order by revision desc limit 1),
      'proposed_by_me', (select created_by = v_staff from fin.budget_revision r where r.project_id = p.id and kind = 'proposed' order by revision desc limit 1))
      order by p.title) from fin.project p join fin.project_budget b on b.project_id = p.id where p.term_id = v_term), '[]'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'account_id', e.account_id, 'project_id', e.project_id,
      'entry_date', e.entry_date, 'direction', e.direction, 'kind', e.kind, 'amount_centavos', e.amount_centavos,
      'description', e.description, 'category', e.category, 'related_entry_id', e.related_entry_id, 'reason', e.reason,
      'state', e.state, 'mine', e.created_by = v_staff, 'reviewed_at', e.reviewed_at,
      'receipts', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'content_type', r.content_type, 'bytes', r.bytes)
        order by r.uploaded_at) from fin.receipt r where r.entry_id = e.id), '[]'))
      order by e.entry_date desc, e.created_at desc) from fin.entry_state e where e.term_id = v_term), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'title', c.title, 'date', c.payload->>'iso')
      order by c.payload->>'iso' desc) from app.content c where c.kind = 'event' and c.status <> 'archived'), '[]'),
    -- Phase 5b: reconciliations and report versions for the term.
    'reconciliations', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'account_id', r.account_id, 'as_of', r.as_of,
      'statement_centavos', r.statement_centavos, 'ledger_centavos', r.ledger_centavos, 'difference_centavos', r.difference_centavos,
      'note', r.note, 'mine', r.performed_by = v_staff, 'reviewed', r.reviewed_by is not null)
      order by r.as_of desc, r.performed_at desc) from fin.reconciliation r where r.term_id = v_term), '[]'),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'label', r.label, 'version', r.version,
      'payload', r.payload, 'correction_reason', r.correction_reason, 'prepared_at', r.prepared_at,
      'mine', r.prepared_by = v_staff, 'approved', r.approved_by is not null,
      'publication', (select status from fin.report_publication p where p.report_id = r.id order by p.id desc limit 1))
      order by r.version desc) from fin.report r where r.term_id = v_term), '[]'));
end $$;

-- ---- Accounts and terms (owner, fresh authenticator) ----
create function fin.save_account(p_token text, p_id uuid, p_name text, p_kind text, p_active boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'owner', true); v_row fin.account; begin
  perform app.json_text(to_jsonb(p_name), 1, 100);
  if p_id is null then
    insert into fin.account(name, kind, active) values (trim(p_name), p_kind, coalesce(p_active, true)) returning * into v_row;
  else
    update fin.account set name = trim(p_name), active = coalesce(p_active, active) where id = p_id returning * into v_row;
    if not found then raise exception 'Unknown account' using errcode='22023'; end if;
  end if;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.account', v_row.id::text);
  return to_jsonb(v_row);
end $$;

-- The first term takes a verified initial balance; later terms carry the previous closing balance forward.
create function fin.open_term(p_token text, p_label text, p_starts_on date, p_opening_centavos bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'owner', true); v_prev uuid; v_row fin.term; begin
  perform app.json_text(to_jsonb(p_label), 1, 100);
  select id into v_prev from fin.term order by starts_on desc limit 1;
  insert into fin.term(label, starts_on, opening_centavos, opening_basis, created_by)
    values (trim(p_label), p_starts_on,
      case when v_prev is null then p_opening_centavos else (fin.term_totals(v_prev)->>'closing')::bigint end,
      case when v_prev is null then 'verified_initial' else 'carried_forward' end, v_staff)
    returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.term.open', v_row.id::text, jsonb_build_object('opening', v_row.opening_centavos, 'basis', v_row.opening_basis));
  return to_jsonb(v_row);
end $$;

-- ---- Projects and budgets ----
create function fin.save_project(p_token text, p_id uuid, p_term_id uuid, p_title text, p_event_content_id uuid,
  p_public_attribution text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); v_row fin.project; v_term uuid; begin
  perform app.rate_limit(v_staff, 'fin_save', 60);
  perform app.json_text(to_jsonb(p_title), 1, 200);
  if p_public_attribution is not null then perform app.json_text(to_jsonb(p_public_attribution), 1, 200); end if;
  v_term := coalesce((select term_id from fin.project where id = p_id), p_term_id);
  -- A linked event must take place inside the project's term.
  if p_event_content_id is not null and not exists(select from app.content c join fin.term t on t.id = v_term
      where c.id = p_event_content_id and c.kind = 'event' and c.status <> 'archived'
      and t.period @> (c.payload->>'iso')::date) then
    raise exception 'The linked event must take place within the term' using errcode='23514'; end if;
  if p_id is null then
    if (select status from fin.term where id = p_term_id) is distinct from 'open' then
      raise exception 'Choose an open term' using errcode='23514'; end if;
    insert into fin.project(term_id, title, event_content_id, public_attribution, created_by)
      values (p_term_id, trim(p_title), p_event_content_id, p_public_attribution, v_staff) returning * into v_row;
  else
    update fin.project set title = trim(p_title), event_content_id = p_event_content_id,
      public_attribution = p_public_attribution where id = p_id returning * into v_row;
    if not found then raise exception 'Unknown project' using errcode='22023'; end if;
  end if;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.project.save', v_row.id::text);
  return to_jsonb(v_row) - 'created_by' - 'attribution_approved_by';
end $$;

create function fin.approve_attribution(p_token text, p_project_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'financial_reviewer', true); v_row fin.project; begin
  select * into v_row from fin.project where id = p_project_id for update;
  if not found or v_row.public_attribution is null then
    raise exception 'Nothing to approve' using errcode='23514'; end if;
  if fin.independent_review() and v_row.created_by = v_staff then
    raise exception 'Independent review required' using errcode='42501'; end if;
  update fin.project set attribution_approved_by = v_staff where id = p_project_id;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.attribution.approve', p_project_id::text);
end $$;

create function fin.propose_budget(p_token text, p_project_id uuid, p_amount_centavos bigint, p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); begin
  perform app.rate_limit(v_staff, 'fin_save', 60);
  insert into fin.budget_revision(project_id, revision, kind, amount_centavos, reason, created_by)
    values (p_project_id, coalesce((select max(revision) from fin.budget_revision where project_id = p_project_id), 0) + 1,
      'proposed', p_amount_centavos, p_reason, v_staff);
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.budget.propose', p_project_id::text, jsonb_build_object('amount', p_amount_centavos));
end $$;

-- Approves exactly the latest proposal; the trigger enforces independence from its proposer.
create function fin.approve_budget(p_token text, p_project_id uuid, p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'financial_reviewer', true); v_last fin.budget_revision; begin
  perform 1 from fin.project where id = p_project_id for update;
  select * into v_last from fin.budget_revision where project_id = p_project_id order by revision desc limit 1;
  if v_last.kind is distinct from 'proposed' then raise exception 'No proposal awaits approval' using errcode='23514'; end if;
  insert into fin.budget_revision(project_id, revision, kind, amount_centavos, reason, created_by)
    values (p_project_id, v_last.revision + 1, 'approved', v_last.amount_centavos, p_reason, v_staff);
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.budget.approve', p_project_id::text, jsonb_build_object('amount', v_last.amount_centavos));
end $$;

-- ---- Entries ----
-- One function for income, expenses and corrections. The term is the one containing the entry date.
-- Refunds and reversals take their account, project and direction from the entry they correct.
create function fin.record_entry(p_token text, p_idempotency_key text, p_kind text, p_entry_date date,
  p_amount_centavos bigint, p_description text, p_category text, p_account_id uuid, p_project_id uuid,
  p_related_entry_id uuid, p_direction text, p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_staff uuid := fin.staff_for(p_token, 'treasurer', p_kind in ('reversal','adjustment'));
  v_rel fin.entry; v_row fin.entry; v_account uuid := p_account_id; v_project uuid := p_project_id;
  v_direction text;
begin
  perform app.rate_limit(v_staff, 'fin_entry', 60);
  perform app.json_text(to_jsonb(p_description), 1, 300);
  if p_category is not null then perform app.json_text(to_jsonb(p_category), 1, 100); end if;
  if p_reason is not null then perform app.json_text(to_jsonb(p_reason), 1, 1000); end if;
  if p_kind in ('refund','reversal') then
    select * into v_rel from fin.entry where id = p_related_entry_id;
    if not found then raise exception 'Unknown entry to correct' using errcode='22023'; end if;
    v_account := v_rel.account_id; v_project := v_rel.project_id;
    v_direction := case v_rel.direction when 'in' then 'out' else 'in' end;
  elsif p_kind = 'adjustment' then
    if p_related_entry_id is not null then raise exception 'Adjustments stand alone' using errcode='22023'; end if;
    v_direction := p_direction;
  elsif p_kind = 'expense' then v_direction := 'out';
  else v_direction := 'in';
  end if;
  if v_account is null then
    select id into v_account from fin.account where active;
    if (select count(*) from fin.account where active) <> 1 then
      raise exception 'Choose an account' using errcode='22023'; end if;
  end if;
  if p_entry_date is null or not exists(select from fin.term where period @> p_entry_date) then
    raise exception 'No term covers this date' using errcode='23514'; end if;
  insert into fin.entry(term_id, account_id, project_id, entry_date, direction, kind, amount_centavos, description,
      category, related_entry_id, reason, idempotency_key, created_by)
    values ((select id from fin.term where period @> p_entry_date), v_account, v_project, p_entry_date, v_direction,
      p_kind, p_amount_centavos, trim(p_description), p_category, p_related_entry_id, p_reason, p_idempotency_key, v_staff)
    on conflict (idempotency_key) do nothing returning * into v_row;
  if v_row.id is null then
    -- A retried save returns the entry it already created; a key reused by someone else is refused.
    select * into v_row from fin.entry where idempotency_key = p_idempotency_key and created_by = v_staff;
    if not found then raise exception 'Duplicate request' using errcode='40001'; end if;
    return to_jsonb(v_row) - 'created_by' - 'idempotency_key';
  end if;
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'fin.entry.' || p_kind, v_row.id::text, jsonb_build_object('amount', p_amount_centavos));
  return to_jsonb(v_row) - 'created_by' - 'idempotency_key';
end $$;

create function fin.review_entry(p_token text, p_entry_id uuid, p_decision text, p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'financial_reviewer', true); begin
  perform app.rate_limit(v_staff, 'fin_review', 60);
  if p_reason is not null then perform app.json_text(to_jsonb(p_reason), 1, 1000); end if;
  begin
    insert into fin.entry_review(entry_id, decision, reviewer_id, reason) values (p_entry_id, p_decision, v_staff, p_reason);
  exception when unique_violation then raise exception 'Entry already reviewed' using errcode='40001';
  end;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.entry.' || p_decision, p_entry_id::text);
end $$;

-- ---- Receipts (private R2 objects under receipts/<id>) ----
create function fin.begin_receipt_upload(p_token text, p_bytes integer) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); begin
  perform app.rate_limit(v_staff, 'receipt_upload', 30, interval '1 hour');
  if p_bytes is null or p_bytes not between 1 and 10485760 then
    raise exception 'Invalid upload size' using errcode='22023'; end if;
  if app.stored_bytes() + p_bytes > 8000000000 then
    raise exception 'Storage limit reached' using errcode='23514'; end if;
end $$;

create function fin.register_receipt(p_token text, p_id uuid, p_entry_id uuid, p_content_type text, p_sha256 text,
  p_bytes integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); v_row fin.receipt; begin
  if (select t.status from fin.entry e join fin.term t on t.id = e.term_id where e.id = p_entry_id) is distinct from 'open' then
    raise exception 'Receipts are attached while the term is open' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(843022);
  if app.stored_bytes() + p_bytes > 8000000000 then
    raise exception 'Storage limit reached' using errcode='23514'; end if;
  insert into fin.receipt(id, entry_id, r2_key, sha256, content_type, bytes, uploaded_by)
    values (p_id, p_entry_id, 'receipts/' || p_id, p_sha256, p_content_type, p_bytes, v_staff) returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.receipt', p_entry_id::text);
  return jsonb_build_object('id', v_row.id, 'content_type', v_row.content_type, 'bytes', v_row.bytes);
end $$;

create function fin.receipt_object(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_result jsonb; begin
  perform fin.require_finance(p_token);
  select jsonb_build_object('key', r2_key, 'content_type', content_type) into v_result from fin.receipt where id = p_id;
  if v_result is null then raise exception 'Unknown receipt' using errcode='22023'; end if;
  return v_result;
end $$;

grant execute on function fin.overview(text, uuid), fin.save_account(text, uuid, text, text, boolean),
  fin.open_term(text, text, date, bigint), fin.save_project(text, uuid, uuid, text, uuid, text),
  fin.approve_attribution(text, uuid), fin.propose_budget(text, uuid, bigint, text),
  fin.approve_budget(text, uuid, text),
  fin.record_entry(text, text, text, date, bigint, text, text, uuid, uuid, uuid, text, text),
  fin.review_entry(text, uuid, text, text), fin.begin_receipt_upload(text, integer),
  fin.register_receipt(text, uuid, uuid, text, text, integer), fin.receipt_object(text, uuid)
  to app_admin;
