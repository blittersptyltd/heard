-- Tags are directory metadata, not private chat content or canonical matching interests.
create function public.valid_herd_tags(value text[])
returns boolean language sql immutable strict
set search_path = ''
as $$
  select cardinality(value) <= 12
    and coalesce(array_ndims(value), 1) = 1
    and not exists (
      select 1 from unnest(value) tag
      where tag is null or char_length(btrim(tag)) not between 1 and 40
    );
$$;
revoke all on function public.valid_herd_tags(text[]) from public, anon, authenticated;
grant execute on function public.valid_herd_tags(text[]) to service_role;

alter table public.group_directory
  add column tags text[] not null default '{}' check (public.valid_herd_tags(tags));

-- Keep the existing RLS and service-only access. Literal substring matching avoids treating
-- user-entered punctuation as SQL patterns or PostgREST filter syntax. Stable pagination is
-- shared by name and tag matches, and private herds never enter discovery results.
create function public.search_herd_directory(search_query text default '', result_offset integer default 0)
returns setof public.group_directory
language sql stable security invoker
set search_path = ''
as $$
  select d.* from public.group_directory d
  where d.listed and (
    strpos(lower(d.name), lower(btrim(coalesce(search_query, '')))) > 0
    or exists (
      select 1 from unnest(d.tags) tag
      where strpos(lower(tag), lower(btrim(coalesce(search_query, '')))) > 0
    )
  )
  order by d.name, d.room_id
  limit 24 offset greatest(0, least(coalesce(result_offset, 0), 100000));
$$;
revoke all on function public.search_herd_directory(text, integer) from public, anon, authenticated;
grant execute on function public.search_herd_directory(text, integer) to service_role;
