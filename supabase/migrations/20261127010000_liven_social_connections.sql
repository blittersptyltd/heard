-- Social connector liveness is not a private management-room binding.
create table public.liven_social_bindings (
  target_user_id text primary key check (target_user_id like '@ai.%:%'),
  owner_user_id text not null check (owner_user_id like '@%:%' and owner_user_id <> target_user_id),
  verified_until timestamptz not null
);
alter table public.liven_social_bindings enable row level security;
revoke all on public.liven_social_bindings from anon, authenticated;
grant select, insert, update, delete on public.liven_social_bindings to service_role;
create index liven_social_bindings_owner on public.liven_social_bindings(owner_user_id, verified_until);
