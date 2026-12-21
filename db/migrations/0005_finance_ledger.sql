-- Append-only cash ledger with verified transparency (owner decision: Option A).
-- Staff see every saved entry; official balances count verified entries only;
-- visitors see approved reports that were successfully published.
-- Integrity rules live here so that no application path can bypass them.
-- Role checks (who may call what) belong to the Phase 5 API functions.

create table fin.policy (
  id boolean primary key default true check (id),
  -- Master Councilor and Senior Councilor act as independent financial reviewers.
  independent_review boolean not null default true,
  updated_by uuid references app.staff(id),
  updated_at timestamptz not null default now()
);
insert into fin.policy default values;

create function fin.independent_review() returns boolean language sql stable set search_path='' as $$
  select independent_review from fin.policy
$$;

-- The chapter currently holds funds in one e-wallet; the table allows more later.
create table fin.account (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 100),
  kind text not null check (kind in ('e_wallet','cash','bank')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Terms follow the Master Councilor's actual term, so dates are flexible.
-- An open term may have no end date yet; terms never overlap.
create table fin.term (
  id uuid primary key default gen_random_uuid(),
  label text not null unique check (length(trim(label)) between 1 and 100),
  starts_on date not null,
  ends_on date,
  period daterange generated always as (daterange(starts_on, ends_on, '[]')) stored,
  opening_centavos bigint not null check (opening_centavos between 0 and 9000000000000),
  opening_basis text not null check (opening_basis in ('carried_forward','verified_initial')),
  status text not null default 'open' check (status in ('open','closed')),
  created_by uuid not null references app.staff(id),
  created_at timestamptz not null default now(),
  closed_by uuid references app.staff(id),
  closed_at timestamptz,
  check (ends_on is null or ends_on >= starts_on),
  check (status = 'open' or ends_on is not null),
  check ((status = 'closed') = (closed_by is not null and closed_at is not null)),
  exclude using gist (period with &&)
);

create table fin.project (
  id uuid primary key default gen_random_uuid(),
  term_id uuid not null references fin.term(id),
  title text not null check (length(trim(title)) between 1 and 200),
  event_content_id uuid references app.content(id),
  -- Historical officer identity, never a login account.
  responsible_officer_id uuid references app.officer_profile(id),
  -- Public wording is shown only after approval.
  public_attribution text check (length(public_attribution) <= 200),
  attribution_approved_by uuid references app.staff(id),
  created_by uuid not null references app.staff(id),
  created_at timestamptz not null default now(),
  check (attribution_approved_by is null or public_attribution is not null)
);
create index project_term_idx on fin.project(term_id);

create table fin.budget_revision (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references fin.project(id),
  revision integer not null check (revision > 0),
  kind text not null check (kind in ('proposed','approved')),
  amount_centavos bigint not null check (amount_centavos between 0 and 9000000000000),
  reason text not null check (length(trim(reason)) between 5 and 1000),
  created_by uuid not null references app.staff(id),
  created_at timestamptz not null default now(),
  unique (project_id, revision)
);

create table fin.entry (
  id uuid primary key default gen_random_uuid(),
  term_id uuid not null references fin.term(id),
  account_id uuid not null references fin.account(id),
  project_id uuid references fin.project(id),
  entry_date date not null,
  direction text not null check (direction in ('in','out')),
  kind text not null check (kind in ('sponsor','fundraising','dues','donation','other_income',
    'expense','refund','reversal','adjustment')),
  amount_centavos bigint not null check (amount_centavos between 1 and 9000000000000),
  description text not null check (length(trim(description)) between 1 and 300),
  category text check (length(category) <= 100),
  -- Refunds and reversals point at the entry they correct.
  related_entry_id uuid references fin.entry(id),
  reason text check (length(reason) <= 1000),
  -- A retried save carries the same key and therefore cannot create a duplicate.
  idempotency_key text not null unique check (length(idempotency_key) between 16 and 100),
  created_by uuid not null references app.staff(id),
  created_at timestamptz not null default now(),
  check (kind not in ('sponsor','fundraising','dues','donation','other_income') or direction = 'in'),
  check (kind <> 'expense' or direction = 'out'),
  check ((kind in ('refund','reversal')) = (related_entry_id is not null)),
  check (kind not in ('reversal','adjustment') or length(trim(coalesce(reason, ''))) >= 5)
);
create index entry_related_idx on fin.entry(related_entry_id);
create index entry_term_idx on fin.entry(term_id);
create index entry_project_idx on fin.entry(project_id);

-- One final decision per entry. A verified mistake is corrected by a reversal, never by editing.
create table fin.entry_review (
  entry_id uuid primary key references fin.entry(id),
  decision text not null check (decision in ('verified','rejected')),
  reviewer_id uuid not null references app.staff(id),
  reason text check (length(reason) <= 1000),
  reviewed_at timestamptz not null default now(),
  check (decision = 'verified' or length(trim(coalesce(reason, ''))) >= 5)
);

create table fin.receipt (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references fin.entry(id),
  r2_key text not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  content_type text not null check (content_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  bytes integer not null check (bytes between 1 and 10485760),
  uploaded_by uuid not null references app.staff(id),
  uploaded_at timestamptz not null default now()
);
create index receipt_entry_idx on fin.receipt(entry_id);

create table fin.reconciliation (
  id uuid primary key default gen_random_uuid(),
  term_id uuid not null references fin.term(id),
  account_id uuid not null references fin.account(id),
  as_of date not null,
  statement_centavos bigint not null check (statement_centavos between 0 and 9000000000000),
  ledger_centavos bigint not null,
  difference_centavos bigint generated always as (statement_centavos - ledger_centavos) stored,
  note text check (length(note) <= 1000),
  performed_by uuid not null references app.staff(id),
  performed_at timestamptz not null default now(),
  reviewed_by uuid references app.staff(id),
  reviewed_at timestamptz,
  check ((reviewed_by is null) = (reviewed_at is null))
);

-- Reports are frozen snapshots. Corrections are new versions that point at the previous one.
create table fin.report (
  id uuid primary key default gen_random_uuid(),
  basis text not null check (basis in ('verified_ledger','imported_historical')),
  term_id uuid references fin.term(id),
  label text not null check (length(trim(label)) between 1 and 100),
  version integer not null check (version > 0),
  payload jsonb not null check (octet_length(payload::text) <= 1048576),
  content_sha256 text not null,
  previous_report_id uuid unique references fin.report(id),
  correction_reason text check (length(trim(correction_reason)) between 5 and 1000),
  prepared_by uuid references app.staff(id),
  prepared_at timestamptz not null default now(),
  approved_by uuid references app.staff(id),
  approved_at timestamptz,
  unique (label, version),
  check ((basis = 'verified_ledger') = (term_id is not null)),
  check (basis = 'imported_historical' or prepared_by is not null),
  check ((approved_by is null) = (approved_at is null)),
  check ((previous_report_id is null) = (correction_reason is null))
);

create table fin.report_publication (
  id bigint generated always as identity primary key,
  report_id uuid not null references fin.report(id),
  status text not null check (status in ('pending','published','failed','withdrawn')),
  job_ref text check (length(job_ref) <= 200),
  changed_by uuid references app.staff(id),
  changed_at timestamptz not null default now()
);
create index report_publication_report_idx on fin.report_publication(report_id, id);

-- Unpublished Supabase drafts, kept as read-only reference notes (owner decision).
create table fin.legacy_draft_note (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  payload jsonb not null,
  imported_at timestamptz not null default now()
);

-- Official figures: verified entries only.
create function fin.term_totals(p_term uuid) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('opening', t.opening_centavos, 'income', v.i, 'expenses', v.o,
    'closing', t.opening_centavos + v.i - v.o)
  from fin.term t, lateral (
    select coalesce(sum(e.amount_centavos) filter (where e.direction = 'in'), 0)::bigint as i,
           coalesce(sum(e.amount_centavos) filter (where e.direction = 'out'), 0)::bigint as o
    from fin.entry e join fin.entry_review r on r.entry_id = e.id and r.decision = 'verified'
    where e.term_id = t.id) v
  where t.id = p_term
$$;

create view fin.entry_state as
  select e.*, coalesce(r.decision, 'pending') as state, r.reviewer_id, r.reviewed_at
  from fin.entry e left join fin.entry_review r on r.entry_id = e.id;

create view fin.project_budget as
  select p.id as project_id,
    (select amount_centavos from fin.budget_revision b where b.project_id = p.id and b.kind = 'proposed' order by revision desc limit 1) as proposed_centavos,
    (select amount_centavos from fin.budget_revision b where b.project_id = p.id and b.kind = 'approved' order by revision desc limit 1) as approved_centavos
  from fin.project p;

create function fin.check_term() returns trigger language plpgsql set search_path='' as $$
declare v_prev fin.term; begin
  perform pg_advisory_xact_lock(843030);
  if tg_op = 'INSERT' then
    if new.status <> 'open' then raise exception 'New terms start open' using errcode='23514'; end if;
    if exists(select from fin.term where starts_on >= new.starts_on) then
      raise exception 'Terms are added in chronological order' using errcode='23514'; end if;
    select * into v_prev from fin.term order by starts_on desc limit 1;
    if new.opening_basis = 'verified_initial' and v_prev.id is not null then
      raise exception 'Only the first ledger term may use a verified initial balance' using errcode='23514'; end if;
    if new.opening_basis = 'carried_forward' and (v_prev.id is null or v_prev.status <> 'closed'
      or new.opening_centavos <> (fin.term_totals(v_prev.id)->>'closing')::bigint) then
      raise exception 'Opening balance must equal the previous closing balance' using errcode='23514'; end if;
    return new;
  end if;
  if old.status = 'closed' or (new.id, new.label, new.starts_on, new.opening_centavos, new.opening_basis, new.created_by, new.created_at)
    is distinct from (old.id, old.label, old.starts_on, old.opening_centavos, old.opening_basis, old.created_by, old.created_at) then
    raise exception 'Closed terms and opening balances cannot change' using errcode='23514'; end if;
  -- Generated columns are not recomputed yet inside BEFORE triggers, so build the range here.
  if exists(select from fin.entry where term_id = new.id and not daterange(new.starts_on, new.ends_on, '[]') @> entry_date) then
    raise exception 'Entries fall outside the term dates' using errcode='23514'; end if;
  if new.status = 'closed' then
    if exists(select from fin.entry e where e.term_id = new.id and not exists(select from fin.entry_review r where r.entry_id = e.id)) then
      raise exception 'Every entry must be verified or rejected before closing' using errcode='23514'; end if;
    if exists(select from fin.term where starts_on < new.starts_on and status = 'open') then
      raise exception 'Close earlier terms first' using errcode='23514'; end if;
    if (fin.term_totals(new.id)->>'closing')::bigint < 0 then
      raise exception 'Closing balance cannot be negative' using errcode='23514'; end if;
  end if;
  return new;
end $$;
create trigger term_rules before insert or update on fin.term for each row execute function fin.check_term();

create function fin.check_budget() returns trigger language plpgsql set search_path='' as $$
declare v_term text; v_proposer uuid; begin
  perform 1 from fin.project where id = new.project_id for update;
  select t.status into v_term from fin.project p join fin.term t on t.id = p.term_id where p.id = new.project_id;
  if v_term <> 'open' then raise exception 'Term is closed' using errcode='23514'; end if;
  if new.revision <> coalesce((select max(revision) from fin.budget_revision where project_id = new.project_id), 0) + 1 then
    raise exception 'Budget revision out of sequence' using errcode='PT409'; end if;
  if new.kind = 'approved' then
    select created_by into v_proposer from fin.budget_revision
      where project_id = new.project_id and kind = 'proposed' order by revision desc limit 1;
    if v_proposer is null then raise exception 'Approve a proposed budget' using errcode='23514'; end if;
    if fin.independent_review() and v_proposer = new.created_by then
      raise exception 'Independent review required' using errcode='42501'; end if;
  end if;
  return new;
end $$;
create trigger budget_rules before insert on fin.budget_revision for each row execute function fin.check_budget();

create function fin.check_entry() returns trigger language plpgsql set search_path='' as $$
declare v_term fin.term; v_rel fin.entry; v_rel_state text; v_project_term uuid; v_corrected bigint; begin
  select * into v_term from fin.term where id = new.term_id for share;
  if v_term.status <> 'open' then raise exception 'Term is closed' using errcode='23514'; end if;
  if not v_term.period @> new.entry_date then raise exception 'Entry date outside term' using errcode='23514'; end if;
  if not exists(select from fin.account where id = new.account_id and active) then
    raise exception 'Inactive account' using errcode='23514'; end if;
  if new.project_id is not null then
    select term_id into v_project_term from fin.project where id = new.project_id;
    if v_project_term <> new.term_id and new.kind not in ('refund','reversal') then
      raise exception 'Project belongs to another term' using errcode='23514'; end if;
  end if;
  if new.related_entry_id is not null then
    select * into v_rel from fin.entry where id = new.related_entry_id for update;
    select decision into v_rel_state from fin.entry_review where entry_id = v_rel.id;
    if v_rel_state is distinct from 'verified' or v_rel.kind = 'reversal' or v_rel.direction = new.direction then
      raise exception 'Only verified entries can be corrected, in the opposite direction' using errcode='23514'; end if;
    -- Refunds and reversals share one cap; rejected corrections do not count, so a mistake can be retried.
    select coalesce(sum(e.amount_centavos), 0) into v_corrected
      from fin.entry e left join fin.entry_review r on r.entry_id = e.id
      where e.related_entry_id = v_rel.id and r.decision is distinct from 'rejected';
    if new.kind = 'reversal' and (new.amount_centavos <> v_rel.amount_centavos or v_corrected > 0) then
      raise exception 'A reversal must match an uncorrected original amount' using errcode='23514'; end if;
    if new.kind = 'refund' and new.amount_centavos > v_rel.amount_centavos - v_corrected then
      raise exception 'Corrections exceed the original amount' using errcode='23514'; end if;
  end if;
  return new;
end $$;
create trigger entry_rules before insert on fin.entry for each row execute function fin.check_entry();

create function fin.check_project() returns trigger language plpgsql set search_path='' as $$
begin
  if (select status from fin.term where id = old.term_id for share) <> 'open' then
    raise exception 'Term is closed' using errcode='23514'; end if;
  if (new.id, new.term_id, new.created_by, new.created_at) is distinct from (old.id, old.term_id, old.created_by, old.created_at) then
    raise exception 'Project identity and term cannot change' using errcode='23514'; end if;
  -- Changed public wording needs fresh approval.
  if new.public_attribution is distinct from old.public_attribution
    and new.attribution_approved_by is not distinct from old.attribution_approved_by then
    new.attribution_approved_by := null; end if;
  return new;
end $$;
create trigger project_rules before update on fin.project for each row execute function fin.check_project();

create function fin.audit_policy() returns trigger language plpgsql set search_path='' as $$
begin
  if new.updated_by is null then raise exception 'Policy changes require an actor' using errcode='23514'; end if;
  new.updated_at := now();
  insert into app.audit(actor_staff_id, action, detail) values (new.updated_by, 'fin.policy',
    jsonb_build_object('independent_review', new.independent_review));
  return new;
end $$;
create trigger policy_audit before update on fin.policy for each row execute function fin.audit_policy();

create function fin.check_review() returns trigger language plpgsql set search_path='' as $$
declare v_entry fin.entry; begin
  select * into v_entry from fin.entry where id = new.entry_id;
  if (select status from fin.term where id = v_entry.term_id for share) <> 'open' then
    raise exception 'Term is closed' using errcode='23514'; end if;
  if fin.independent_review() and new.reviewer_id = v_entry.created_by then
    raise exception 'Independent review required' using errcode='42501'; end if;
  return new;
end $$;
create trigger review_rules before insert on fin.entry_review for each row execute function fin.check_review();

-- shortcut: compares total chapter funds, which equals the single e-wallet today; split per account when a second account opens.
create function fin.check_reconciliation() returns trigger language plpgsql set search_path='' as $$
declare v_term fin.term; begin
  if tg_op = 'INSERT' then
    select * into v_term from fin.term where id = new.term_id;
    if not v_term.period @> new.as_of then raise exception 'Date outside term' using errcode='23514'; end if;
    -- Never trust a client-supplied ledger figure.
    new.ledger_centavos := v_term.opening_centavos + coalesce((select sum(case e.direction when 'in' then e.amount_centavos else -e.amount_centavos end)
      from fin.entry e join fin.entry_review r on r.entry_id = e.id and r.decision = 'verified'
      where e.term_id = new.term_id and e.entry_date <= new.as_of), 0);
    if new.reviewed_by is not null then raise exception 'Review is a separate step' using errcode='23514'; end if;
    return new;
  end if;
  if old.reviewed_by is not null or new.reviewed_by is null
    or (new.id, new.term_id, new.account_id, new.as_of, new.statement_centavos, new.ledger_centavos, new.note, new.performed_by, new.performed_at)
      is distinct from (old.id, old.term_id, old.account_id, old.as_of, old.statement_centavos, old.ledger_centavos, old.note, old.performed_by, old.performed_at) then
    raise exception 'Reconciliations are immutable once recorded' using errcode='23514'; end if;
  if fin.independent_review() and new.reviewed_by = old.performed_by then
    raise exception 'Independent review required' using errcode='42501'; end if;
  return new;
end $$;
create trigger reconciliation_rules before insert or update on fin.reconciliation for each row execute function fin.check_reconciliation();

create function fin.check_report() returns trigger language plpgsql set search_path='' as $$
declare v_latest fin.report; v_totals jsonb; begin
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
      if (select status from fin.term where id = new.term_id) <> 'closed' then
        raise exception 'Close the term before preparing its report' using errcode='23514'; end if;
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
  if fin.independent_review() and new.approved_by = old.prepared_by then
    raise exception 'Independent review required' using errcode='42501'; end if;
  return new;
end $$;
create trigger report_rules before insert or update on fin.report for each row execute function fin.check_report();

create function fin.check_report_publication() returns trigger language plpgsql set search_path='' as $$
declare v_prev text; begin
  -- Serializes status changes per report without touching the report row.
  perform 1 from fin.report where id = new.report_id and approved_by is not null for update;
  if not found then raise exception 'Only approved reports can be published' using errcode='23514'; end if;
  select status into v_prev from fin.report_publication where report_id = new.report_id order by id desc limit 1;
  if (coalesce(v_prev, 'none'), new.status) not in (('none','pending'), ('pending','published'), ('pending','failed'),
      ('failed','pending'), ('published','withdrawn'), ('withdrawn','pending')) then
    raise exception 'Invalid publication transition' using errcode='PT409'; end if;
  return new;
end $$;
create trigger report_publication_rules before insert on fin.report_publication for each row execute function fin.check_report_publication();

do $$ declare t text; begin
  foreach t in array array['budget_revision','entry','entry_review','receipt','report_publication','legacy_draft_note'] loop
    execute format('create trigger immutable_history before update or delete on fin.%I for each row execute function app.immutable_record()', t);
  end loop;
  foreach t in array array['term','reconciliation','report','project','account','policy'] loop
    execute format('create trigger immutable_delete before delete on fin.%I for each row execute function app.immutable_record()', t);
  end loop;
  foreach t in array array['budget_revision','entry','entry_review','receipt','report_publication','legacy_draft_note','term','reconciliation','report','project','account','policy'] loop
    execute format('create trigger immutable_truncate before truncate on fin.%I for each statement execute function app.immutable_record()', t);
  end loop;
end $$;

grant select on all tables in schema fin to app_backup;
