-- Phase 4: content and media functions for the admin Worker. Rules are carried over from the Supabase
-- schema (validate_content, save_content, transition_content, register_media). Publishing approves the
-- content's pending media in the same transaction; archiving removes the live record, so pub.media stops
-- listing its images without a separate retirement step.

-- Byte sizes back the 8 GB storage ceiling (R2 free allowance is 10 GB and is not capped by Cloudflare).
alter table app.media
  add column original_bytes integer not null check (original_bytes between 1 and 5242880),
  add column derivative_bytes integer not null check (derivative_bytes between 1 and 5242880);

-- Rate limits with a chosen window; the three-argument form keeps its one-minute window.
create function app.rate_limit(p_staff uuid, p_action text, p_limit integer, p_window interval) returns void
language plpgsql set search_path='' as $$
declare v_count integer; begin
  insert into app.quota(staff_id, action, window_start, count) values (p_staff, p_action, now(), 1)
  on conflict (staff_id, action) do update set
    count = case when app.quota.window_start <= now() - p_window then 1 else app.quota.count + 1 end,
    window_start = case when app.quota.window_start <= now() - p_window then now() else app.quota.window_start end
  returning count into v_count;
  if v_count > p_limit then raise exception 'Rate limit exceeded' using errcode='P0001'; end if;
end $$;
create or replace function app.rate_limit(p_staff uuid, p_action text, p_limit integer) returns void
language sql set search_path='' as $$ select app.rate_limit(p_staff, p_action, p_limit, interval '1 minute') $$;

-- ---- Payload validation (same rules as the Supabase private.validate_content) ----
create function app.json_keys(p_value jsonb, p_required text[]) returns void
language plpgsql immutable set search_path='' as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'object' or not (p_value ?& p_required)
    or exists(select from jsonb_object_keys(p_value) k where not k = any(p_required)) then
    raise exception 'Invalid object fields' using errcode='22023'; end if;
end $$;
create function app.json_text(p_value jsonb, p_min integer default 1, p_max integer default 2000) returns void
language plpgsql immutable set search_path='' as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'string' or length(trim(p_value#>>'{}')) < p_min
    or length(p_value#>>'{}') > p_max or (p_value#>>'{}') ~ '[<>\x00-\x08\x0B\x0C\x0E-\x1F]' then
    raise exception 'Invalid plain text' using errcode='22023'; end if;
end $$;
create function app.json_text_array(p_value jsonb, p_min integer default 0, p_max integer default 80) returns void
language plpgsql immutable set search_path='' as $$
declare v jsonb; begin
  if p_value is null or jsonb_typeof(p_value) <> 'array'
    or jsonb_array_length(p_value) not between p_min and p_max then
    raise exception 'Invalid text array' using errcode='22023'; end if;
  for v in select value from jsonb_array_elements(p_value) loop perform app.json_text(v, 1, 5000); end loop;
end $$;
create function app.json_date(p_value jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare v date; begin
  if p_value is null or jsonb_typeof(p_value) <> 'string' or (p_value#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Invalid ISO date' using errcode='22023'; end if;
  begin v := (p_value#>>'{}')::date;
  exception when others then raise exception 'Invalid ISO date' using errcode='22023'; end;
  if v not between date '1900-01-01' and date '2200-12-31' then raise exception 'Date out of range' using errcode='22023'; end if;
end $$;

-- Phase 6 (owner decision): an event's term comes from its date; officers carry a plain-text term label.
create function app.validate_content(p_kind text, p_slug text, p_title text, p_payload jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare v jsonb; begin
  if p_kind is null or p_kind not in ('event','article','history','officer','settings','policy')
    or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 100
    or p_title is null or p_payload is null or octet_length(p_payload::text) > 262144 then
    raise exception 'Invalid content or payload exceeds 256 KiB' using errcode='22023'; end if;
  perform app.json_text(to_jsonb(p_title), 1, 200);
  case p_kind
  when 'event' then
    perform app.json_keys(p_payload, array['iso','time','place','state','host','lead','summary','sections']);
    perform app.json_date(p_payload->'iso');
    perform app.json_text(p_payload->'time', 1, 80); perform app.json_text(p_payload->'place', 1, 300);
    perform app.json_text(p_payload->'host', 1, 200); perform app.json_text(p_payload->'lead', 1, 200);
    perform app.json_text(p_payload->'summary', 1, 1500);
    perform app.json_text(p_payload->'state', 1, 20);
    if p_payload->>'state' not in ('planned','completed')
      or jsonb_typeof(p_payload->'sections') is distinct from 'array'
      or jsonb_array_length(p_payload->'sections') > 20 then
      raise exception 'Invalid event' using errcode='22023'; end if;
    for v in select value from jsonb_array_elements(p_payload->'sections') loop
      perform app.json_keys(v, array['id','title','paragraphs']);
      perform app.json_text(v->'id', 1, 100); perform app.json_text(v->'title', 1, 200);
      perform app.json_text_array(v->'paragraphs', 1, 80);
      if v->>'id' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then raise exception 'Invalid section id' using errcode='22023'; end if;
    end loop;
    if exists(select from jsonb_array_elements(p_payload->'sections') s group by s->>'id' having count(*) > 1) then
      raise exception 'Duplicate section id' using errcode='22023'; end if;
  when 'article' then
    perform app.json_keys(p_payload, array['date','kicker','excerpt','body']);
    perform app.json_date(p_payload->'date'); perform app.json_text(p_payload->'kicker', 1, 200);
    perform app.json_text(p_payload->'excerpt', 1, 1500); perform app.json_text_array(p_payload->'body', 1);
  when 'history' then
    perform app.json_keys(p_payload, array['year','label','snippet','body']);
    perform app.json_text(p_payload->'year', 1, 20); perform app.json_text(p_payload->'label', 1, 200);
    perform app.json_text(p_payload->'snippet', 1, 1500); perform app.json_text_array(p_payload->'body');
  when 'officer' then
    perform app.json_keys(p_payload, array['name','term','eventSlug','summary','lesson']);
    perform app.json_text(p_payload->'name', 1, 200); perform app.json_text(p_payload->'term', 1, 100);
    perform app.json_text(p_payload->'eventSlug', 1, 100);
    perform app.json_text(p_payload->'summary', 1, 5000); perform app.json_text(p_payload->'lesson', 1, 5000);
    if p_payload->>'eventSlug' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      raise exception 'Invalid officer references' using errcode='22023'; end if;
  else
    perform app.json_keys(p_payload, array['body']); perform app.json_text_array(p_payload->'body', 1);
    if (p_kind = 'settings' and p_slug not in ('chapter','contact','home','history-intro'))
      or (p_kind = 'policy' and p_slug not in ('privacy','cookies','terms')) then
      raise exception 'Reserved slug required' using errcode='22023'; end if;
  end case;
end $$;

-- Staff-facing shape: the media list replaces Supabase's media_ids column.
create function app.content_json(p_row app.content) returns jsonb
language sql stable security definer set search_path='' as $$
  select (to_jsonb(p_row) - 'updated_by') || jsonb_build_object('media_ids', coalesce(
    (select jsonb_agg(cm.media_id order by cm.ordinal) from app.content_media cm where cm.content_id = p_row.id), '[]'))
$$;

-- ---- Content ----
create function app.list_content(p_token text, p_kind text, p_query text, p_page integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_total integer; v_items jsonb; begin
  perform app.require_staff(p_token);
  if p_kind is not null and p_kind not in ('event','article','history','officer','settings','policy') then
    raise exception 'Invalid kind' using errcode='22023'; end if;
  if p_page is null or p_page not between 1 and 10000 or length(coalesce(p_query, '')) > 200 then
    raise exception 'Invalid pagination' using errcode='22023'; end if;
  select count(*) into v_total from app.content c where (p_kind is null or c.kind = p_kind)
    and (coalesce(p_query, '') = '' or position(lower(p_query) in lower(c.title || ' ' || c.slug)) > 0);
  select coalesce(jsonb_agg(app.content_json(c) order by c.updated_at desc, c.id), '[]') into v_items from (
    select * from app.content c where (p_kind is null or c.kind = p_kind)
      and (coalesce(p_query, '') = '' or position(lower(p_query) in lower(c.title || ' ' || c.slug)) > 0)
    order by c.updated_at desc, c.id limit 20 offset (p_page - 1) * 20) c;
  return jsonb_build_object('items', v_items, 'total', v_total);
end $$;

create function app.save_content(p_token text, p_id uuid, p_kind text, p_slug text, p_title text,
  p_payload jsonb, p_media_ids uuid[], p_expected_version integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := (app.require_staff(p_token)->>'id')::uuid; v_row app.content; begin
  perform app.rate_limit(v_staff, 'content_save', 30);
  perform app.validate_content(p_kind, p_slug, p_title, p_payload);
  if p_media_ids is null or cardinality(p_media_ids) > 20
    or cardinality(p_media_ids) <> (select count(distinct x) from unnest(p_media_ids) x)
    or exists(select from unnest(p_media_ids) x where x is null or not exists(select from app.media m where m.id = x)) then
    raise exception 'Invalid registered media' using errcode='22023'; end if;
  if p_id is null then
    if p_expected_version is not null then raise exception 'Unexpected version' using errcode='40001'; end if;
    insert into app.content(kind, slug, title, payload, updated_by)
      values (p_kind, p_slug, p_title, p_payload, v_staff) returning * into v_row;
  else
    select * into v_row from app.content where id = p_id for update;
    if not found or p_expected_version is distinct from v_row.version then
      raise exception 'Version conflict' using errcode='40001'; end if;
    if v_row.kind <> p_kind then raise exception 'Content kind cannot change' using errcode='22023'; end if;
    -- Published addresses stay stable for existing links and linked reports.
    if v_row.slug <> p_slug and exists(select from app.content_publication where content_id = p_id) then
      raise exception 'Published slug cannot change' using errcode='22023'; end if;
    update app.content set slug = p_slug, title = p_title, payload = p_payload, status = 'draft',
      version = version + 1, updated_at = now(), updated_by = v_staff where id = p_id returning * into v_row;
  end if;
  delete from app.content_media where content_id = v_row.id;
  insert into app.content_media(content_id, media_id, ordinal)
    select v_row.id, m, n from unnest(p_media_ids) with ordinality as ids(m, n);
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'content.save', v_row.id::text, jsonb_build_object('version', v_row.version));
  return app.content_json(v_row);
end $$;

create function app.transition_content(p_token text, p_id uuid, p_expected_version integer, p_action text,
  p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid; v_row app.content; v_pub uuid; begin
  if p_action is null or p_action not in ('submit','publish','archive') then
    raise exception 'Invalid action' using errcode='22023'; end if;
  v_staff := (app.require_staff(p_token, case when p_action = 'submit' then 'editor' else 'owner' end,
    p_action <> 'submit')->>'id')::uuid;
  perform app.rate_limit(v_staff, 'content_transition', 20);
  perform app.json_text(to_jsonb(p_reason), case when p_action = 'submit' then 0 else 5 end, 1000);
  -- Serialises publication and archive so linked-record checks cannot race.
  perform pg_advisory_xact_lock(843019);
  select * into v_row from app.content where id = p_id for update;
  if not found or p_expected_version is distinct from v_row.version then
    raise exception 'Version conflict' using errcode='40001'; end if;
  if (p_action = 'submit' and v_row.status <> 'draft') or (p_action = 'publish' and v_row.status <> 'submitted')
    or (p_action = 'archive' and v_row.status = 'archived') then
    raise exception 'Invalid transition' using errcode='23514'; end if;
  if p_action = 'publish' then
    perform app.validate_content(v_row.kind, v_row.slug, v_row.title, v_row.payload);
    -- Phase 5b: an event linked to a finance project must take place within that project's term.
    if v_row.kind = 'event' and exists(select from fin.project p join fin.term t on t.id = p.term_id
      where p.event_content_id = p_id and not t.period @> (v_row.payload->>'iso')::date) then
      raise exception 'The event date must fall within its finance project term' using errcode='23514'; end if;
    if v_row.kind = 'officer' and not exists(select from app.live_content lc
      where lc.kind = 'event' and lc.slug = v_row.payload->>'eventSlug') then
      raise exception 'Officer event reference is not live' using errcode='23514'; end if;
    -- The owner approving the publication approves its pending images in the same step.
    update app.media m set status = 'approved', approved_by = v_staff, approved_at = now()
      from app.content_media cm where cm.content_id = p_id and cm.media_id = m.id and m.status = 'pending';
    insert into app.content_publication(content_id, kind, slug, title, payload, version, published_by, reason)
      values (p_id, v_row.kind, v_row.slug, v_row.title, v_row.payload, v_row.version + 1, v_staff, p_reason)
      returning id into v_pub;
    insert into app.publication_media(publication_id, media_id, ordinal)
      select v_pub, media_id, ordinal from app.content_media where content_id = p_id;
    insert into app.live_content(content_id, publication_id, kind, slug) values (p_id, v_pub, v_row.kind, v_row.slug)
      on conflict (content_id) do update set publication_id = excluded.publication_id;
  elsif p_action = 'archive' then
    if v_row.kind = 'event' and exists(select from app.live_content lc join app.content_publication cp on cp.id = lc.publication_id
      where lc.kind = 'officer' and cp.payload->>'eventSlug' = v_row.slug) then
      raise exception 'Live records still reference this event' using errcode='23514'; end if;
    if v_row.kind = 'event' and exists(select from pub.finance_report r, jsonb_array_elements(r.payload->'projects') p
      where p->'event'->>'id' = p_id::text) then
      raise exception 'A published finance report references this event' using errcode='23514'; end if;
    delete from app.live_content where content_id = p_id;
  end if;
  update app.content set status = case p_action when 'submit' then 'submitted' when 'publish' then 'published' else 'archived' end,
    version = version + 1, updated_by = v_staff, updated_at = now() where id = p_id returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id, detail)
    values (v_staff, 'content.' || p_action, p_id::text, jsonb_build_object('version', v_row.version, 'reason', p_reason));
  if p_action <> 'submit' then
    insert into ops.publication_job(reason, record_id)
      values (case p_action when 'publish' then 'content' else 'archive' end, p_id::text);
  end if;
  return app.content_json(v_row);
end $$;

-- ---- Media ----
create function app.list_media(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform app.require_staff(p_token);
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'alt', m.alt,
    'caption', m.caption, 'width', m.width, 'height', m.height, 'status', m.status, 'created_at', m.created_at)
    order by m.created_at desc, m.id) from app.media m), '[]'));
end $$;

create function app.media_derivative_key(p_token text, p_id uuid) returns text
language plpgsql security definer set search_path='' as $$
declare v_key text; begin
  perform app.require_staff(p_token);
  select derivative_key into v_key from app.media where id = p_id;
  if v_key is null then raise exception 'Unknown media' using errcode='22023'; end if;
  return v_key;
end $$;

-- Everything kept in R2: images (original and derivative) and finance receipts.
create function app.stored_bytes() returns bigint language sql stable set search_path='' as $$
  select (select coalesce(sum(original_bytes + derivative_bytes), 0) from app.media)
    + (select coalesce(sum(bytes), 0) from fin.receipt)
$$;

-- Called before any storage or image work, so refused uploads cost nothing.
create function app.begin_media_upload(p_token text, p_bytes integer) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := (app.require_staff(p_token)->>'id')::uuid; begin
  perform app.rate_limit(v_staff, 'media_upload', 30, interval '1 hour');
  if p_bytes is null or p_bytes not between 1 and 5242880 then
    raise exception 'Invalid upload size' using errcode='22023'; end if;
  -- The derivative is never larger than the 5 MiB ceiling, so this is a safe upper estimate.
  if app.stored_bytes() + p_bytes + 5242880 > 8000000000 then
    raise exception 'Media storage limit reached' using errcode='23514'; end if;
end $$;

create function app.register_media(p_token text, p_id uuid, p_alt text, p_caption text, p_width integer,
  p_height integer, p_original_sha256 text, p_original_bytes integer, p_derivative_sha256 text,
  p_derivative_bytes integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := (app.require_staff(p_token)->>'id')::uuid; v_row app.media; begin
  perform app.json_text(to_jsonb(p_alt), 1, 500);
  perform app.json_text(to_jsonb(p_caption), 0, 1000);
  if p_id is null or p_width is null or p_height is null or p_width::bigint * p_height > 16000000 then
    raise exception 'Invalid image' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(843022);
  if app.stored_bytes() + p_original_bytes + p_derivative_bytes > 8000000000 then
    raise exception 'Media storage limit reached' using errcode='23514'; end if;
  insert into app.media(id, uploaded_by, alt, caption, width, height, original_key, original_sha256,
    original_bytes, derivative_key, derivative_sha256, derivative_bytes, rights_confirmed)
    values (p_id, v_staff, p_alt, p_caption, p_width, p_height, 'originals/' || p_id, p_original_sha256,
      p_original_bytes, 'derivatives/' || p_id || '.webp', p_derivative_sha256, p_derivative_bytes, true)
    returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'media.register', p_id::text);
  return jsonb_build_object('id', v_row.id, 'alt', v_row.alt, 'caption', v_row.caption, 'width', v_row.width,
    'height', v_row.height, 'status', v_row.status, 'created_at', v_row.created_at);
end $$;

grant execute on function app.list_content(text, text, text, integer),
  app.save_content(text, uuid, text, text, text, jsonb, uuid[], integer),
  app.transition_content(text, uuid, integer, text, text),
  app.list_media(text), app.media_derivative_key(text, uuid), app.begin_media_upload(text, integer),
  app.register_media(text, uuid, text, text, integer, integer, text, integer, text, integer)
  to app_admin;
