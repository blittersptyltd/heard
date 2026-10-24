-- Credentials and request metadata only. No profile text, source photos or private media keys.
create table public.avatar_animation_settings (
  id boolean primary key default true check (id),
  encrypted_key text not null,
  enabled boolean not null default false,
  per_user_daily integer not null default 2 check (per_user_daily between 1 and 10),
  global_daily integer not null default 20 check (global_daily between 1 and 100),
  updated_at timestamptz not null default now()
);
create table public.avatar_animation_jobs (
  id uuid primary key,
  user_id text not null,
  request_id text,
  status text not null default 'submitting' check (status in ('submitting','queued','ready','failed')),
  created_at timestamptz not null default now()
);
create index on public.avatar_animation_jobs (created_at);
create index on public.avatar_animation_jobs (user_id, created_at);
alter table public.avatar_animation_settings enable row level security;
alter table public.avatar_animation_jobs enable row level security;
revoke all on public.avatar_animation_settings, public.avatar_animation_jobs from public, anon, authenticated;
grant all on public.avatar_animation_settings, public.avatar_animation_jobs to service_role;

-- Serialize reservations so concurrent requests cannot exceed either daily budget.
create function public.reserve_avatar_animation(p_id uuid, p_user text)
returns void language plpgsql security definer set search_path = public as $$
declare config public.avatar_animation_settings; total integer; personal integer;
begin
  perform pg_advisory_xact_lock(hashtext('heard_avatar_animation'));
  select * into config from public.avatar_animation_settings where id = true for update;
  if not found or not config.enabled then raise exception 'disabled'; end if;
  select count(*), count(*) filter (where user_id = p_user) into total, personal
    from public.avatar_animation_jobs where created_at > now() - interval '24 hours';
  if total >= config.global_daily or personal >= config.per_user_daily then raise exception 'rate_limited'; end if;
  insert into public.avatar_animation_jobs (id, user_id) values (p_id, p_user);
end;
$$;
revoke all on function public.reserve_avatar_animation(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_avatar_animation(uuid, text) to service_role;
