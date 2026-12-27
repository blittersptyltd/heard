-- Independent from outbound Follow/Undo delivery. Existing subscriptions are
-- queued explicitly, never as a side effect of deploying the migration.
alter table public.activitypub_subscriptions
  add column history_due_at timestamptz,
  add column history_attempts integer not null default 0;
alter table public.activitypub_subscriptions
  alter column history_due_at set default now();
create index activitypub_history_jobs on public.activitypub_subscriptions(history_due_at)
  where state='accepted' and history_due_at is not null;
