-- Additive and default-off. Existing grants and service-role-only RLS are unchanged.
alter table public.agents
  add column can_post_in_any_herd boolean not null default false;
