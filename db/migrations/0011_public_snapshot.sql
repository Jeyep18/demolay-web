-- Phase 6: the public snapshot the visitor build reads (src/lib/public-snapshot.ts, snapshotSchema).
-- Built only from the pub.* views, so drafts, receipts, accounts and staff can never appear in it.
-- Runs with the caller's rights; app_publisher already reads these views.
create function pub.public_snapshot() returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'revision', (select max(id) from ops.publication_job),
    'content', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'slug', c.slug,
        'title', c.title, 'payload', c.payload, 'media_ids', c.media_ids) order by c.kind, c.slug)
      from pub.content c), '[]'),
    'media', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'alt', m.alt, 'caption', m.caption,
        'width', m.width, 'height', m.height, 'public_path', m.id || '.webp') order by m.id)
      from pub.media m), '[]'),
    'finance', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'label', r.label, 'basis', r.basis,
        'version', r.version, 'payload', r.payload, 'approved_at', r.approved_at) order by r.label)
      from pub.finance_report r), '[]'))
$$;
grant execute on function pub.public_snapshot() to app_publisher;
