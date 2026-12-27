-- Name search is opt-in. Exact ActivityPub discovery is independent.
create table public.heard_discovery (
  singleton boolean primary key default true check (singleton),
  discoverable boolean not null default false,
  peers text[] not null default '{}' check (cardinality(peers)<=4)
);
alter table public.heard_discovery enable row level security;
revoke all on public.heard_discovery from public, anon, authenticated;
grant select, insert, update on public.heard_discovery to service_role;
create policy discovery_service on public.heard_discovery to service_role using (true) with check (true);

create function public.save_heard_discovery(p_actor text,p_discoverable boolean,p_peers text[])
returns void language plpgsql security invoker set search_path='' as $$
begin
  insert into public.heard_discovery(singleton,discoverable,peers)
  values (true,p_discoverable,p_peers)
  on conflict(singleton) do update set discoverable=excluded.discoverable,peers=excluded.peers;
  insert into public.admin_audit(actor,action,target)
  values (p_actor,'discovery.save',case when p_discoverable then 'Discoverable' else 'Unlisted' end);
end;
$$;
revoke all on function public.save_heard_discovery(text,boolean,text[]) from public, anon, authenticated;
grant execute on function public.save_heard_discovery(text,boolean,text[]) to service_role;
