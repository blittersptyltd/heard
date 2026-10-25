-- Rules are onboarding metadata shown to prospective members, never post content.
create table public.group_rules (
  room_id text primary key,
  owner_user_id text not null,
  rules text not null check (char_length(rules) <= 5000),
  version uuid not null default gen_random_uuid()
);
create table public.group_rule_acceptances (
  room_id text not null references public.group_rules(room_id) on delete cascade,
  user_id text not null,
  version uuid not null,
  accepted_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
alter table public.group_rules enable row level security;
alter table public.group_rule_acceptances enable row level security;
revoke all on public.group_rules, public.group_rule_acceptances from anon, authenticated;
grant select, insert, update, delete on public.group_rules, public.group_rule_acceptances to service_role;
