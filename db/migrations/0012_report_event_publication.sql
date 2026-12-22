-- Phase 9: a report names a linked event by its live publication, not the editable content record,
-- so an unpublished title or a draft-only event (no visitor page) never reaches a report.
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
$$;
