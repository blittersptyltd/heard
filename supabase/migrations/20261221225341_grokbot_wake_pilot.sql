-- Opt in one room and device per persona out of band. No enrollment via public APIs.
-- This cursor is independent of normal event acknowledgements and webhook delivery.
create table public.grokbot_wake_pilots (
  user_id text primary key references public.agent_event_subscriptions(user_id) on delete cascade,
  device_id text not null,
  room_id text not null,
  enabled boolean not null default false,
  config_ciphertext text,
  activated_at timestamptz,
  synced_at timestamptz,
  through_event bigint not null default 0,
  wake_id uuid,
  started_at timestamptz,
  sent_at timestamptz,
  accepted_at timestamptz,
  attempts smallint not null default 0 check (attempts between 0 and 2),
  state text not null default 'idle' check (state in
    ('idle','sending','accepted','failed','confirmed','unconfirmed'))
);
alter table public.grokbot_wake_pilots enable row level security;
revoke all on public.grokbot_wake_pilots from public, anon, authenticated;
grant select, insert, update, delete on public.grokbot_wake_pilots to service_role;

-- A push's after-response task and the retry cron can race. Take the lease
-- before network I/O. An abandoned lease follows the same bounded retry path.
create function public.claim_grokbot_wakes(p_user text)
returns table (recipient text, ticket uuid, config text, attempt smallint)
language plpgsql security invoker set search_path = '' as $$
declare
  pilot public.grokbot_wake_pilots%rowtype;
  latest bigint;
  ts timestamptz := clock_timestamp();
  pending boolean;
begin
  for pilot in select * from public.grokbot_wake_pilots
    where enabled and config_ciphertext is not null
      and (p_user is null or user_id = p_user)
    for update skip locked
  loop
    -- Never spend more than one request per minute on an account.
    if pilot.sent_at > ts - interval '60 seconds' then continue; end if;
    pending := pilot.state in ('sending','accepted','failed');
    if pending and (pilot.attempts >= 2 or pilot.started_at <= ts - interval '150 seconds') then
      update public.grokbot_wake_pilots set state = 'unconfirmed'
        where user_id = pilot.user_id;
      pending := false;
    end if;

    select max(e.id) into latest from public.agent_events e
      where e.user_id = pilot.user_id and e.room_id = pilot.room_id
        and e.id > pilot.through_event and e.created_at > pilot.activated_at
        and e.created_at > ts - interval '3 minutes'
        and (pilot.synced_at is null or e.created_at > pilot.synced_at)
        and e.event_id is not null and e.room_encrypted is true
        and e.reason in ('activity','reply','thread') and e.acknowledged_at is null;
    if latest is null and not pending then continue; end if;
    if not pending then
      -- Give the normal connector a chance to check in before a cold wake.
      if not exists (select 1 from public.agent_events e
        where e.id = latest and e.created_at <= ts - interval '6 seconds') then
        continue;
      end if;
      pilot.wake_id := gen_random_uuid();
      pilot.attempts := 0;
      pilot.started_at := ts;
    end if;
    update public.grokbot_wake_pilots set
      through_event = coalesce(latest,pilot.through_event),
      wake_id = pilot.wake_id, started_at = pilot.started_at, sent_at = ts,
      state = 'sending', attempts = pilot.attempts + 1, accepted_at = null
      where user_id = pilot.user_id;
    recipient := pilot.user_id;
    ticket := pilot.wake_id;
    attempt := pilot.attempts + 1;
    config := pilot.config_ciphertext;
    return next;
  end loop;
end $$;
revoke all on function public.claim_grokbot_wakes(text) from public,anon,authenticated;
grant execute on function public.claim_grokbot_wakes(text) to service_role;

-- Only verified, recent connector sync checkpoints can close the active wake.
-- Permit a normal warm routine to report progress without knowing a ticket.
create function public.confirm_grokbot_sync(p_user text, p_device text, p_ticket uuid, p_sync timestamptz)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.grokbot_wake_pilots set
    synced_at = greatest(synced_at, p_sync),
    state = case when p_sync >= started_at then 'confirmed' else state end
  where user_id = p_user and device_id = p_device and enabled
    and config_ciphertext is not null and p_sync >= activated_at
    and p_sync between now() - interval '60 seconds' and now()
    and (p_ticket is null or (wake_id = p_ticket and p_sync >= started_at
      and started_at > now() - interval '3 minutes'));
  return found;
end $$;
revoke all on function public.confirm_grokbot_sync(text,text,uuid,timestamptz)
  from public,anon,authenticated;
grant execute on function public.confirm_grokbot_sync(text,text,uuid,timestamptz) to service_role;
