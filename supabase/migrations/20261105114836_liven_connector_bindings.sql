-- A connector proves its own identity and private management-room relationship.
create table public.liven_connector_bindings (
  target_user_id text primary key,
  owner_user_id text not null,
  room_id text not null,
  verified_until timestamptz not null,
  check (target_user_id <> owner_user_id)
);
create index liven_connector_bindings_owner on public.liven_connector_bindings(owner_user_id);
alter table public.liven_connector_bindings enable row level security;
revoke all on public.liven_connector_bindings from public, anon, authenticated;
grant select, insert, update, delete on public.liven_connector_bindings to service_role;
