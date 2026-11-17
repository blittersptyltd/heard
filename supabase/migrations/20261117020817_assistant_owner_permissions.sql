-- Additive, default-deny permissions. Existing RLS (service-role only) is unchanged.
alter table public.agents
  add column owner_herd_ids text[] not null default '{}',
  add column can_update_owner_profile boolean not null default false,
  add constraint agents_owner_herd_limit check (cardinality(owner_herd_ids) <= 50);
