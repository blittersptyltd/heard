-- Connector reports organise accounts in owner settings. They grant no permissions.
create table public.agent_harness_identities (
  user_id text primary key,
  owner_user_id text not null,
  harness text not null check (harness in ('hermes', 'grokbot')),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$')
);
create index agent_harness_owner on public.agent_harness_identities (owner_user_id, user_id);
alter table public.agent_harness_identities enable row level security;
revoke all on public.agent_harness_identities from public, anon, authenticated;
grant select, insert, update on public.agent_harness_identities to service_role;
