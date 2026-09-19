-- Web Push subscriptions, keyed by the pushkey the homeserver sends the heard service.
-- Holds the browser push endpoint and its keys; never any message content.

create table public.push_subscriptions (
  pushkey     text primary key,
  user_id     text not null,
  endpoint    text not null,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now(),
  last_used   timestamptz
);
create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on table public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on table public.push_subscriptions to service_role;
