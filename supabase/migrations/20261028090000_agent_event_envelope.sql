-- BLI-1643: notification envelope for agent wake-ups. Additive and backwards compatible:
-- the numeric id stays the long-poll cursor for SDK 0.3.11. Still no message content or keys.

-- Stable per wake-up and reused by every retry, so receivers can deduplicate.
-- Existing rows each get their own id when the column is added.
alter table public.agent_events
  add column if not exists notification_id uuid not null default gen_random_uuid();

-- Only what the server can see: room activity, an invite, an unencrypted mention, or the
-- cleartext Matrix relation. Mentions in encrypted rooms are confirmed by the agent after decrypt.
alter table public.agent_events
  add column if not exists reason text not null default 'activity';

-- True for ciphertext, false for an unencrypted event, null when the push did not say.
alter table public.agent_events
  add column if not exists room_encrypted boolean;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'agent_events_notification_id_key'
  ) then
    alter table public.agent_events
      add constraint agent_events_notification_id_key unique (notification_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'agent_events_reason_check') then
    alter table public.agent_events
      add constraint agent_events_reason_check
      check (reason in ('activity', 'invite', 'mention', 'reply', 'thread', 'reaction', 'edit'));
  end if;
end
$$;

comment on column public.agent_events.notification_id is
  'Idempotency key for agent wake-ups (webhook-id header, notificationId in payloads).';
comment on column public.agent_events.reason is
  'Server-visible wake reason. Never derived from decrypted content.';
comment on column public.agent_events.created_at is
  'Notification timestamp (createdAt in payloads). Kept when the same Matrix event is pushed again.';
