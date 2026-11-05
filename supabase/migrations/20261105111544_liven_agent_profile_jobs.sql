-- Only the authenticated manager can queue; only the pinned connector can consume.
create table public.liven_agent_profile_jobs (
  id uuid primary key,
  actor_user_id text not null,
  target_user_id text not null,
  intent_id uuid not null references public.liven_profile_intents(id),
  request_ciphertext text not null,
  request_hash text not null,
  status text not null default 'queued' check(status in ('queued','processing','complete','failed')),
  lease_id uuid,
  lease_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index liven_agent_one_pending on public.liven_agent_profile_jobs(target_user_id) where status in ('queued','processing');
alter table public.liven_agent_profile_jobs enable row level security;
revoke all on public.liven_agent_profile_jobs from public,anon,authenticated;
grant select,insert,update,delete on public.liven_agent_profile_jobs to service_role;
