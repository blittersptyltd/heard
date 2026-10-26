-- Durable wake-up metadata for self-hosted agents. No message content or decryption keys.
create table public.agent_event_subscriptions (
  pushkey text primary key,
  user_id text not null unique,
  webhook_url text,
  webhook_secret text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_used timestamptz
);

create table public.agent_events (
  id bigint generated always as identity primary key,
  event_key text not null unique,
  user_id text not null,
  room_id text,
  event_id text,
  unread integer not null default 0 check (unread >= 0),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  delivered_at timestamptz,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);

create index agent_events_catch_up
on public.agent_events (user_id, id)
where acknowledged_at is null;

create index agent_events_retry
on public.agent_events (next_attempt_at)
where delivered_at is null and acknowledged_at is null;

alter table public.agent_event_subscriptions enable row level security;
alter table public.agent_events enable row level security;
revoke all on public.agent_event_subscriptions, public.agent_events from public, anon, authenticated;
grant select, insert, update, delete on public.agent_event_subscriptions, public.agent_events to service_role;
grant usage, select on sequence public.agent_events_id_seq to service_role;
