-- Reports carry ids and a reason only. Message content is encrypted on devices and never
-- reaches the heard service. Server-only: RLS on, no policies, service role only.

create table public.reports (
  id                 bigint generated always as identity primary key,
  reporter_user_id   text not null,
  reported_user_id   text not null,
  room_id            text not null,
  event_id           text,
  reason             text not null check (char_length(reason) <= 1000),
  created_at         timestamptz not null default now(),
  resolved_at        timestamptz,
  resolution         text
);
create index reports_created_at_idx on public.reports (created_at desc);

alter table public.reports enable row level security;
revoke all on table public.reports from public, anon, authenticated;
grant select, insert, update on table public.reports to service_role;
grant usage, select on all sequences in schema public to service_role;
