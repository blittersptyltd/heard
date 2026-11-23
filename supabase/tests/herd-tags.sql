-- Run after migrations on a local/test database. All fixtures roll back.
begin;
insert into public.group_directory (room_id, owner_user_id, name, tags, listed) values
('!tag-test-a:local', '@test:local', 'Tag test alpha', array['tag-test-ai', 'c++', '100%'], true),
('!tag-test-b:local', '@test:local', 'Tag test beta', array['tag-test-ai'], false),
('!tag-test-c:local', '@test:local', 'Tag test gamma', array['tag-test-ai'], true);
do $$
begin
  if (select count(*) from public.search_herd_directory('TAG-TEST-AI')) <> 2 then
    raise exception 'Tag search must be case insensitive and exclude private herds';
  end if;
  if (select count(*) from public.search_herd_directory('Tag test alpha')) <> 1 then
    raise exception 'Name search regressed';
  end if;
  if (select count(*) from public.search_herd_directory('100%')) <> 1 then
    raise exception 'Punctuation must be literal';
  end if;
  if (select room_id from public.search_herd_directory('tag-test-ai', 1)) <> '!tag-test-c:local' then
    raise exception 'Pagination order changed';
  end if;
  if exists (select 1 from public.search_herd_directory('tag-test-ai', 2)) then
    raise exception 'Pagination duplicates results';
  end if;
  if public.valid_herd_tags(array[null]) or public.valid_herd_tags(array[' '])
    or public.valid_herd_tags(array[repeat('x',41)])
    or public.valid_herd_tags(array_fill('ai'::text,array[13])) then
    raise exception 'Invalid tags accepted';
  end if;
  if has_function_privilege('anon', 'public.search_herd_directory(text,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.search_herd_directory(text,integer)', 'execute') then
    raise exception 'Search RPC exposed outside authenticated API';
  end if;
  if not has_function_privilege('service_role', 'public.search_herd_directory(text,integer)', 'execute') then
    raise exception 'API cannot search';
  end if;
end $$;
set local role service_role;
select room_id from public.search_herd_directory('tag-test-ai');
rollback;
