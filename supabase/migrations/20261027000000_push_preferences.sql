-- Account-wide category choices. No content or crypto keys are stored here.
create table public.push_preferences (
  user_id text primary key,
  dms boolean not null default true,
  comments boolean not null default false,
  likes boolean not null default false
);
alter table public.push_preferences enable row level security;
revoke all on public.push_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.push_preferences to service_role;

-- Deduplicate homeserver retries separately for each device. A short lease lets
-- a retry recover if a gateway invocation dies before delivery completes.
create table public.push_deliveries (
  pushkey text not null references public.push_subscriptions(pushkey) on delete cascade,
  event_id text not null,
  leased_until timestamptz not null,
  delivered_at timestamptz,
  primary key (pushkey, event_id)
);
alter table public.push_deliveries enable row level security;
revoke all on public.push_deliveries from public, anon, authenticated;
grant select, insert, update, delete on public.push_deliveries to service_role;

create function public.claim_push_delivery(p_pushkey text, p_event_id text)
returns text language plpgsql security invoker set search_path = public as $$
declare claimed text;
begin
  -- Keep bounded retry history for this device.
  delete from push_deliveries where pushkey = p_pushkey
    and delivered_at < now() - interval '7 days';
  insert into push_deliveries (pushkey, event_id, leased_until)
    values (p_pushkey, p_event_id, now() + interval '1 minute')
    on conflict (pushkey, event_id) do update
      set leased_until = excluded.leased_until
      where push_deliveries.delivered_at is null
        and push_deliveries.leased_until < now()
    returning event_id into claimed;
  if claimed is not null then return 'claimed'; end if;
  if exists (select 1 from push_deliveries where pushkey = p_pushkey
      and event_id = p_event_id and delivered_at is not null) then
    return 'delivered';
  end if;
  return 'busy';
end;
$$;
revoke all on function public.claim_push_delivery(text,text) from public, anon, authenticated;
grant execute on function public.claim_push_delivery(text,text) to service_role;
