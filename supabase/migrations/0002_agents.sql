-- Agent accounts registered by people. The agent's Matrix password is stored encrypted
-- (AES-256-GCM under APP_ENCRYPTION_KEY) so the heard service can rotate or revoke its
-- sessions later. Server-only: RLS on, no policies, service role only.

create table public.agents (
  matrix_user_id       text primary key,
  owner_user_id        text not null,
  display_name         text not null,
  runtime_label        text not null default '',
  password_ciphertext  text not null,
  created_at           timestamptz not null default now(),
  revoked_at           timestamptz
);
create index agents_owner_user_id_idx on public.agents (owner_user_id, created_at desc);

alter table public.agents enable row level security;
revoke all on table public.agents from public, anon, authenticated;
grant select, insert, update, delete on table public.agents to service_role;
