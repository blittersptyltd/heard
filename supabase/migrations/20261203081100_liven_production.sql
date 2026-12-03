alter table public.liven_account_attempts add column upgrade_id uuid;
alter table public.liven_character_agents
  add column production_allowed boolean not null default false,
  add column production_pair_id uuid not null default gen_random_uuid() unique;
