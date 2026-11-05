-- Backend-only identity link state. Matrix remains the source of caller identity.
create table public.liven_profile_targets (
  id uuid primary key default gen_random_uuid(),
  matrix_user_id text not null unique,
  version uuid not null default gen_random_uuid()
);
create table public.liven_profile_intents (
  id uuid primary key,
  actor_user_id text not null,
  target_id uuid not null references public.liven_profile_targets(id),
  expected_version uuid not null,
  state_hash text not null unique,
  browser_hash text not null,
  secret_ciphertext text,
  status text not null check (status in ('pending', 'exchanging', 'candidate', 'refreshing', 'cancelled', 'failed')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index liven_profile_intents_expiry on public.liven_profile_intents(expires_at);
alter table public.liven_profile_targets enable row level security;
alter table public.liven_profile_intents enable row level security;
revoke all on public.liven_profile_targets, public.liven_profile_intents from public, anon, authenticated;
grant select, insert, update, delete on public.liven_profile_targets, public.liven_profile_intents to service_role;

create table public.liven_profile_operations (
  id uuid primary key,
  actor_user_id text not null,
  target_id uuid not null references public.liven_profile_targets(id),
  intent_id uuid not null references public.liven_profile_intents(id),
  request_hash text not null,
  attempt_id uuid not null default gen_random_uuid(),
  lease_until timestamptz not null default (now()+interval '2 minutes'),
  status text not null check (status in ('applying','complete','partial')),
  created_at timestamptz not null default now()
);
create unique index liven_profile_one_operation on public.liven_profile_operations(target_id) where status <> 'complete';
alter table public.liven_profile_operations enable row level security;
revoke all on public.liven_profile_operations from public, anon, authenticated;
grant select, insert, update, delete on public.liven_profile_operations to service_role;
alter table public.liven_profile_targets add column active_intent_id uuid references public.liven_profile_intents(id);

create function public.claim_liven_profile_operation(p_id uuid, p_actor text, p_intent uuid, p_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare i public.liven_profile_intents; t public.liven_profile_targets; o public.liven_profile_operations;
begin
  select * into i from public.liven_profile_intents where id=p_intent and actor_user_id=p_actor and status='candidate' and expires_at>now();
  if not found then raise exception 'candidate unavailable'; end if;
  select * into t from public.liven_profile_targets where id=i.target_id for update;
  if not exists(select 1 from public.liven_profile_intents where id=p_intent and status='candidate' and expires_at>now()) then raise exception 'candidate unavailable'; end if;
  select * into o from public.liven_profile_operations where id=p_id;
  if found then
    if o.actor_user_id<>p_actor or o.intent_id<>p_intent or o.request_hash<>p_hash then raise exception 'operation conflict'; end if;
    if o.status='applying' and o.lease_until>now() then raise exception 'operation in progress'; end if;
    if o.status<>'complete' then
      update public.liven_profile_operations set status='applying',attempt_id=gen_random_uuid(),lease_until=now()+interval '2 minutes' where id=p_id returning * into o;
    end if;
    return jsonb_build_object('status',o.status,'attemptId',o.attempt_id);
  end if;
  if t.version<>i.expected_version and t.active_intent_id is distinct from i.id then raise exception 'profile changed'; end if;
  insert into public.liven_profile_operations(id,actor_user_id,target_id,intent_id,request_hash,status) values(p_id,p_actor,t.id,p_intent,p_hash,'applying') returning * into o;
  return jsonb_build_object('status','applying','attemptId',o.attempt_id);
end $$;
create function public.finish_liven_profile_operation(p_id uuid, p_actor text, p_success boolean, p_attempt uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare o public.liven_profile_operations;
begin
  select * into o from public.liven_profile_operations where id=p_id and actor_user_id=p_actor for update;
  if not found then raise exception 'operation unavailable'; end if;
  if o.attempt_id<>p_attempt then raise exception 'stale operation attempt'; end if;
  if o.status='complete' then return; end if;
  if p_success then
    update public.liven_profile_targets set version=gen_random_uuid(),active_intent_id=o.intent_id where id=o.target_id;
    update public.liven_profile_operations set status='complete' where id=p_id;
  else
    update public.liven_profile_operations set status='partial' where id=p_id;
  end if;
end $$;
revoke all on function public.claim_liven_profile_operation(uuid,text,uuid,text) from public,anon,authenticated;
revoke all on function public.finish_liven_profile_operation(uuid,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.claim_liven_profile_operation(uuid,text,uuid,text) to service_role;
grant execute on function public.finish_liven_profile_operation(uuid,text,boolean,uuid) to service_role;

create function public.cancel_liven_profile_intent(p_id uuid,p_actor text)
returns void language plpgsql security invoker set search_path = '' as $$
declare i public.liven_profile_intents;
begin
  select * into i from public.liven_profile_intents where id=p_id and actor_user_id=p_actor for update;
  if not found then raise exception 'intent unavailable'; end if;
  perform 1 from public.liven_profile_targets where id=i.target_id for update;
  if exists(select 1 from public.liven_profile_operations where target_id=i.target_id and status<>'complete') then raise exception 'profile operation pending'; end if;
  update public.liven_profile_intents set status='cancelled' where id=p_id;
  update public.liven_profile_targets set active_intent_id=null,version=gen_random_uuid() where id=i.target_id and active_intent_id=p_id;
end $$;
revoke all on function public.cancel_liven_profile_intent(uuid,text) from public,anon,authenticated;
grant execute on function public.cancel_liven_profile_intent(uuid,text) to service_role;
