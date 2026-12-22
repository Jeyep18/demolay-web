-- Content and media, carried over from the Supabase schema with the same UUIDs.
-- Actor columns reference app.staff; migrated staff keep their former auth.users id as staff.id.
-- Write functions arrive with Phase 4; until then only the migration owner can write here.
create table app.officer_profile (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(trim(display_name)) between 1 and 200),
  created_at timestamptz not null default now()
);
create table app.content (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('event','article','history','officer','settings','policy')),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 100),
  title text not null check (length(title) between 1 and 200),
  payload jsonb not null check (octet_length(payload::text) <= 262144),
  officer_profile_id uuid references app.officer_profile(id),
  version integer not null default 1 check (version > 0),
  status text not null default 'draft' check (status in ('draft','submitted','published','archived')),
  updated_by uuid not null references app.staff(id),
  updated_at timestamptz not null default now(),
  unique (kind, slug),
  check ((kind = 'officer') or officer_profile_id is null)
);
create table app.content_publication (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references app.content(id),
  kind text not null,
  slug text not null,
  title text not null,
  payload jsonb not null,
  version integer not null,
  published_by uuid not null references app.staff(id),
  published_at timestamptz not null default now(),
  reason text not null check (length(trim(reason)) between 5 and 1000),
  unique (content_id, version)
);
create table app.live_content (
  content_id uuid primary key references app.content(id),
  publication_id uuid not null unique references app.content_publication(id),
  kind text not null,
  slug text not null,
  unique (kind, slug)
);
-- Private R2 objects. Public copies are packaged into the visitor build, so no public bucket exists.
create table app.media (
  id uuid primary key default gen_random_uuid(),
  uploaded_by uuid not null references app.staff(id),
  alt text not null check (length(trim(alt)) between 1 and 500),
  caption text not null check (length(caption) <= 1000),
  width integer not null check (width between 1 and 4096),
  height integer not null check (height between 1 and 4096),
  original_key text not null unique,
  original_sha256 text not null check (original_sha256 ~ '^[0-9a-f]{64}$'),
  derivative_key text not null unique,
  derivative_sha256 text not null check (derivative_sha256 ~ '^[0-9a-f]{64}$'),
  rights_confirmed boolean not null check (rights_confirmed),
  status text not null default 'pending' check (status in ('pending','approved')),
  approved_by uuid references app.staff(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'approved') = (approved_by is not null and approved_at is not null))
);
create table app.content_media (
  content_id uuid not null references app.content(id),
  media_id uuid not null references app.media(id),
  ordinal integer not null check (ordinal > 0),
  primary key (content_id, media_id),
  unique (content_id, ordinal)
);
create table app.publication_media (
  publication_id uuid not null references app.content_publication(id),
  media_id uuid not null references app.media(id),
  ordinal integer not null check (ordinal > 0),
  primary key (publication_id, media_id),
  unique (publication_id, ordinal)
);
create index content_media_media_idx on app.content_media(media_id);
create index publication_media_media_idx on app.publication_media(media_id);
create index content_publication_content_idx on app.content_publication(content_id);

do $$ declare t text; begin
  foreach t in array array['content_publication','publication_media'] loop
    execute format('create trigger immutable_history before update or delete on app.%I for each row execute function app.immutable_record()', t);
  end loop;
end $$;
grant select on all tables in schema app to app_backup;
revoke select on app.session_assurance, app.totp_step, app.quota from app_backup;
