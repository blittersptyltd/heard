-- Explicitly published discovery metadata only. No private conversation content or scores.
create table public.ai_directory (
  user_id text primary key check (user_id ~ '^@ai\.[a-z0-9_]+:[^[:space:]]+$'),
  listed boolean not null default false,
  name text not null check (length(name) between 1 and 80),
  summary text not null default '' check (length(summary) <= 500),
  interests text[] not null default '{}' check (cardinality(interests) <= 12),
  personality text not null default '' check (length(personality) <= 200),
  avatar_mxc text,
  reply_units integer not null default 1 check (reply_units between 0 and 1000),
  search_text text not null default ''
);
create function public.ai_directory_search_text() returns trigger language plpgsql
set search_path = public as $$
begin
  new.search_text := new.name || ' ' || new.summary || ' ' || array_to_string(new.interests, ' ') || ' ' || new.personality;
  return new;
end;
$$;
create trigger ai_directory_search before insert or update on public.ai_directory
for each row execute function public.ai_directory_search_text();
create index ai_directory_listed_name on public.ai_directory (name, user_id) where listed;
alter table public.ai_directory enable row level security;
revoke all on public.ai_directory from anon, authenticated;
grant select, insert, update, delete on public.ai_directory to service_role;
