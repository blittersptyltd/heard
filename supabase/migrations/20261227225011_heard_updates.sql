-- One outbound-only runner per installation. Only a hash of its reporting token is stored.
create table public.heard_updates (
  singleton boolean primary key default true check (singleton),
  runner_hash text check (runner_hash ~ '^[a-f0-9]{64}$'),
  heartbeat timestamptz,
  report jsonb,
  request jsonb
);
alter table public.heard_updates enable row level security;
revoke all on public.heard_updates from public, anon, authenticated, service_role;
grant select, update (report,heartbeat,request) on public.heard_updates to service_role;
create policy updates_service on public.heard_updates to service_role using (true) with check (true);
insert into public.heard_updates default values;

create function public.heard_update_audit() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.request is not null and old.request is null then
    insert into public.admin_audit(actor,action,target)
    values (new.request->>'actor','server.'||(new.request->>'action'),
      coalesce(new.request->>'version','Check')||' '||coalesce(new.request->>'digest',''));
  end if;
  return new;
end $$;
revoke all on function public.heard_update_audit() from public,anon,authenticated;
create trigger heard_update_approved after update of request on public.heard_updates
for each row execute function public.heard_update_audit();
notify pgrst, 'reload schema';
