-- Operator enrollment only. One shared lease across regions, cron retries and deployments.
create table public.agent_connectivity_monitor (
  id boolean primary key default true check (id),
  targets jsonb not null check (jsonb_typeof(targets) = 'array'),
  notifications_enabled boolean not null default false,
  lease_id uuid,
  lease_until timestamptz not null default '-infinity',
  checked_at timestamptz,
  observations jsonb not null default '{}',
  notified jsonb not null default '[]',
  delivery_failed boolean not null default false
);
alter table public.agent_connectivity_monitor enable row level security;
revoke all on public.agent_connectivity_monitor from public, anon, authenticated, service_role;
grant select on public.agent_connectivity_monitor to service_role;
grant update (lease_id, lease_until, checked_at, observations, notified, delivery_failed)
  on public.agent_connectivity_monitor to service_role;
