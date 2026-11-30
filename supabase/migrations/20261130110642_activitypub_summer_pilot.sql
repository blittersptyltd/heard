-- Server-only pilot. Enrolment is an explicit operator action for the consenting owner.
create table public.activitypub_pilot (
  username text primary key check (username = 'ai.summerhamilton'),
  room_id text not null,
  enabled_at timestamptz not null default now(),
  enabled boolean not null default true,
  signing_key text
);

-- The Matrix cursor is a durable per-follow delivery queue. Revoked follow IDs are
-- retained so a retried Follow cannot resurrect an Undo, even when it arrived first.
create table public.activitypub_follows (
  follow_id text primary key,
  actor text not null,
  inbox text not null,
  state text not null check (state in ('pending','accepted','revoked')),
  cursor_token text not null,
  followed_at timestamptz not null default now(),
  due_at timestamptz not null default now()
);
create unique index activitypub_active_actor on public.activitypub_follows(actor)
  where state <> 'revoked';
create index activitypub_due on public.activitypub_follows(due_at);

create table public.activitypub_receipts (
  follow_id text not null references public.activitypub_follows(follow_id),
  event_id text not null,
  revision text,
  check_at timestamptz not null default now() + interval '10 minutes',
  primary key(follow_id,event_id)
);

create index activitypub_receipt_check on public.activitypub_receipts(follow_id,check_at);

create function public.activitypub_follow_change(
  p_follow text, p_actor text, p_inbox text, p_cursor text, p_undo boolean
) returns void language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_actor, 0));
  if p_undo then
    insert into public.activitypub_follows(follow_id,actor,inbox,state,cursor_token)
    values(p_follow,p_actor,p_inbox,'revoked','')
    on conflict(follow_id) do update set state='revoked'
      where activitypub_follows.actor = excluded.actor;
  elsif not exists(select 1 from public.activitypub_follows where follow_id=p_follow) then
    update public.activitypub_follows set state='revoked' where actor=p_actor and state <> 'revoked';
    insert into public.activitypub_follows(follow_id,actor,inbox,state,cursor_token)
    values(p_follow,p_actor,p_inbox,'pending',p_cursor);
  end if;
end $$;

-- Independent cron invocations cannot work on the same subscription simultaneously.
create function public.activitypub_claim() returns setof public.activitypub_follows
language sql set search_path = '' as $$
  update public.activitypub_follows set due_at=now() + interval '3 minutes'
  where follow_id in (
    select f.follow_id from public.activitypub_follows f where due_at <= now()
      and (state <> 'revoked' or exists (
        select 1 from public.activitypub_receipts r where r.follow_id=f.follow_id and r.check_at<=now()
      ))
    order by due_at limit 4 for update skip locked
  ) returning *;
$$;

alter table public.activitypub_pilot enable row level security;
alter table public.activitypub_follows enable row level security;
alter table public.activitypub_receipts enable row level security;
revoke all on public.activitypub_pilot, public.activitypub_follows, public.activitypub_receipts from public, anon, authenticated;
grant select, insert, update, delete on public.activitypub_pilot, public.activitypub_follows, public.activitypub_receipts to service_role;
revoke all on function public.activitypub_follow_change(text,text,text,text,boolean), public.activitypub_claim() from public, anon, authenticated;
grant execute on function public.activitypub_follow_change(text,text,text,text,boolean), public.activitypub_claim() to service_role;
