-- Media moved from R2 to Workers KV, whose free plan stops at 1 GB, so the shared ceiling is 900 MB.
-- fin.receipt.r2_key keeps its name; it now holds the KV key.
create function app.storage_limit() returns bigint language sql immutable set search_path='' as $$
  select 900000000::bigint
$$;

create or replace function app.begin_media_upload(p_token text, p_bytes integer) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := (app.require_staff(p_token)->>'id')::uuid; begin
  perform app.rate_limit(v_staff, 'media_upload', 30, interval '1 hour');
  if p_bytes is null or p_bytes not between 1 and 5242880 then
    raise exception 'Invalid upload size' using errcode='22023'; end if;
  -- The derivative is never larger than the 5 MiB ceiling, so this is a safe upper estimate.
  if app.stored_bytes() + p_bytes + 5242880 > app.storage_limit() then
    raise exception 'Media storage limit reached' using errcode='23514'; end if;
end $$;

create or replace function app.register_media(p_token text, p_id uuid, p_alt text, p_caption text, p_width integer,
  p_height integer, p_original_sha256 text, p_original_bytes integer, p_derivative_sha256 text,
  p_derivative_bytes integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := (app.require_staff(p_token)->>'id')::uuid; v_row app.media; begin
  perform app.json_text(to_jsonb(p_alt), 1, 500);
  perform app.json_text(to_jsonb(p_caption), 0, 1000);
  if p_id is null or p_width is null or p_height is null or p_width::bigint * p_height > 16000000 then
    raise exception 'Invalid image' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(843022);
  if app.stored_bytes() + p_original_bytes + p_derivative_bytes > app.storage_limit() then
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

create or replace function fin.begin_receipt_upload(p_token text, p_bytes integer) returns void
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); begin
  perform app.rate_limit(v_staff, 'receipt_upload', 30, interval '1 hour');
  if p_bytes is null or p_bytes not between 1 and 10485760 then
    raise exception 'Invalid upload size' using errcode='22023'; end if;
  if app.stored_bytes() + p_bytes > app.storage_limit() then
    raise exception 'Storage limit reached' using errcode='23514'; end if;
end $$;

create or replace function fin.register_receipt(p_token text, p_id uuid, p_entry_id uuid, p_content_type text, p_sha256 text,
  p_bytes integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_staff uuid := fin.staff_for(p_token, 'treasurer'); v_row fin.receipt; begin
  if (select t.status from fin.entry e join fin.term t on t.id = e.term_id where e.id = p_entry_id) is distinct from 'open' then
    raise exception 'Receipts are attached while the term is open' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(843022);
  if app.stored_bytes() + p_bytes > app.storage_limit() then
    raise exception 'Storage limit reached' using errcode='23514'; end if;
  insert into fin.receipt(id, entry_id, r2_key, sha256, content_type, bytes, uploaded_by)
    values (p_id, p_entry_id, 'receipts/' || p_id, p_sha256, p_content_type, p_bytes, v_staff) returning * into v_row;
  insert into app.audit(actor_staff_id, action, record_id) values (v_staff, 'fin.receipt', p_entry_id::text);
  return jsonb_build_object('id', v_row.id, 'content_type', v_row.content_type, 'bytes', v_row.bytes);
end $$;
