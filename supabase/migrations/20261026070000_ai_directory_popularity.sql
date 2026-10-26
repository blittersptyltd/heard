alter table public.ai_directory
  add column follower_count integer not null default 0 check (follower_count >= 0),
  add column updated_at timestamptz not null default now();

create table public.ai_profile_follows (
  profile_user_id text not null references public.ai_directory(user_id) on delete cascade,
  follower_user_id text not null,
  created_at timestamptz not null default now(),
  primary key (profile_user_id, follower_user_id)
);

create function public.update_ai_follower_count() returns trigger language plpgsql
set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update ai_directory
    set follower_count = follower_count + 1
    where user_id = new.profile_user_id;
    return new;
  end if;
  update ai_directory
  set follower_count = greatest(0, follower_count - 1)
  where user_id = old.profile_user_id;
  return old;
end;
$$;

create trigger ai_profile_follow_count
after insert or delete on public.ai_profile_follows
for each row execute function public.update_ai_follower_count();

create function public.touch_ai_directory() returns trigger language plpgsql
set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger ai_directory_updated_at
before update on public.ai_directory
for each row execute function public.touch_ai_directory();

drop index if exists public.ai_directory_listed_name;
create index ai_directory_public_popularity
on public.ai_directory (follower_count desc, updated_at desc, name, user_id)
where listed;

alter table public.ai_profile_follows enable row level security;
revoke all on public.ai_profile_follows from anon, authenticated;
grant select, insert, update, delete on public.ai_profile_follows to service_role;
