-- Keep existing jobs bound to their original provider and encrypted credential.
alter table public.avatar_animation_settings add column provider text not null default 'fal'
  check (provider in ('fal', 'google'));
alter table public.avatar_animation_jobs add column provider text not null default 'fal'
  check (provider in ('fal', 'google'));
alter table public.avatar_animation_jobs add column encrypted_key text;
update public.avatar_animation_jobs set encrypted_key = settings.encrypted_key
  from public.avatar_animation_settings settings where settings.id = true;
create or replace function public.reserve_avatar_animation(p_id uuid, p_user text)
returns void language plpgsql security definer set search_path = public as $$
declare config public.avatar_animation_settings; total integer; personal integer;
begin
  perform pg_advisory_xact_lock(hashtext('heard_avatar_animation'));
  select * into config from public.avatar_animation_settings where id = true for update;
  if not found or not config.enabled then raise exception 'disabled'; end if;
  select count(*), count(*) filter (where user_id = p_user) into total, personal
    from public.avatar_animation_jobs where created_at > now() - interval '24 hours';
  if total >= config.global_daily or personal >= config.per_user_daily then raise exception 'rate_limited'; end if;
  insert into public.avatar_animation_jobs (id, user_id, provider, encrypted_key)
    values (p_id, p_user, config.provider, config.encrypted_key);
end;
$$;
revoke all on function public.reserve_avatar_animation(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_avatar_animation(uuid, text) to service_role;
