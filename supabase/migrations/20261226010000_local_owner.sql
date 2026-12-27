-- Only the infrastructure operator can arm setup. A new link replaces the previous one.
create table heard_admin.owner_setup (
  singleton boolean primary key default true check (singleton),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null
);
create table heard_admin.local_owner (
  singleton boolean primary key default true check (singleton),
  owner_id uuid unique not null references heard_admin.primary_owner(id),
  username text not null,
  mobile text,
  password_hash text not null,
  factor text not null,
  recovery text[] not null,
  last_step bigint not null,
  attempts integer not null default 0,
  window_start timestamptz not null default now(),
  site jsonb not null
);
alter table heard_admin.owner_setup enable row level security;
alter table heard_admin.local_owner enable row level security;
revoke all on heard_admin.owner_setup, heard_admin.local_owner from public, anon, authenticated, service_role;

create function heard_admin.arm_setup(p_digest text) returns boolean
language plpgsql set search_path = '' as $$
begin
  lock table heard_admin.owner_setup in exclusive mode;
  if exists(select 1 from heard_admin.primary_owner where activated_at is not null)
    or exists(select 1 from heard_admin.local_owner) then return false; end if;
  insert into heard_admin.owner_setup(digest,expires_at) values(p_digest,now()+interval '30 minutes')
    on conflict(singleton) do update set digest=excluded.digest, expires_at=excluded.expires_at;
  return true;
end $$;
revoke all on function heard_admin.arm_setup(text) from public, anon, authenticated, service_role;

create function public.owner_setup_info(p_digest text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('email',o.email,'name',o.display_name)
    from heard_admin.owner_setup s left join heard_admin.primary_owner o on true
    where s.digest=p_digest and s.expires_at>now() and o.activated_at is null
$$;

create function public.finish_owner_setup(p_digest text,p_owner jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  perform 1 from heard_admin.owner_setup where digest=p_digest and expires_at>clock_timestamp() for update;
  if not found or exists(select 1 from heard_admin.local_owner) then return null; end if;
  insert into heard_admin.primary_owner(display_name,email,issuer,subject,activated_at)
    values(p_owner->>'name',p_owner->>'email',p_owner->>'issuer',gen_random_uuid()::text,now())
    on conflict(singleton) do update set display_name=excluded.display_name, issuer=excluded.issuer,
      subject=excluded.subject, activated_at=excluded.activated_at
    where primary_owner.activated_at is null and primary_owner.email=excluded.email
    returning id into target;
  if target is null then return null; end if;
  insert into heard_admin.local_owner(owner_id,username,mobile,password_hash,factor,recovery,last_step,site)
    values(target,p_owner->>'username',p_owner->>'mobile',p_owner->>'password_hash',p_owner->>'factor',
    array(select jsonb_array_elements_text(p_owner->'recovery')),(p_owner->>'step')::bigint,p_owner->'site');
  delete from heard_admin.owner_setup;
  return (select jsonb_build_object('sub',subject,'email',email) from heard_admin.primary_owner where id=target);
end $$;

-- Reserve one attempt before the expensive KDF. The window is shared across web replicas.
create function public.begin_owner_login(p_login text) returns jsonb
language sql security definer set search_path = '' as $$
  update heard_admin.local_owner l set
    attempts=case when l.window_start <= now()-interval '5 minutes' then 1 else l.attempts+1 end,
    window_start=case when l.window_start <= now()-interval '5 minutes' then now() else l.window_start end
  from heard_admin.primary_owner o where o.id=l.owner_id and o.activated_at is not null
    and (o.email=p_login or l.username=p_login)
    and (l.attempts<8 or l.window_start <= now()-interval '5 minutes')
  returning jsonb_build_object('password_hash',l.password_hash,'factor',l.factor,'subject',o.subject)
$$;

create function public.finish_owner_login(p_subject text,p_step bigint,p_code text) returns jsonb
language sql security definer set search_path = '' as $$
  update heard_admin.local_owner l set attempts=0,
    last_step=coalesce(p_step,l.last_step), recovery=array_remove(l.recovery,p_code)
  from heard_admin.primary_owner o where o.id=l.owner_id and o.activated_at is not null and o.subject=p_subject
    and ((p_code is null and p_step>l.last_step) or (p_step is null and p_code=any(l.recovery)))
  returning jsonb_build_object('sub',o.subject,'email',o.email)
$$;

create function public.heard_site() returns jsonb
language sql stable security definer set search_path = '' as $$
  select site from heard_admin.local_owner
$$;
revoke all on function public.owner_setup_info(text),public.finish_owner_setup(text,jsonb),
  public.begin_owner_login(text),public.finish_owner_login(text,bigint,text),public.heard_site()
  from public,anon,authenticated;
grant execute on function public.owner_setup_info(text),public.finish_owner_setup(text,jsonb),
  public.begin_owner_login(text),public.finish_owner_login(text,bigint,text),public.heard_site()
  to service_role;
notify pgrst, 'reload schema';
