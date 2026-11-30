alter table public.activitypub_pilot add column discussion_moderator text;
create table public.activitypub_discussion_blocks (
  actor text primary key,
  blocked_at timestamptz not null default now()
);
alter table public.activitypub_discussion_blocks enable row level security;
revoke all on public.activitypub_discussion_blocks from public, anon, authenticated;
grant select,insert,delete on public.activitypub_discussion_blocks to service_role;

-- Actor-scoped identities keep retries, withdrawals and out-of-order deliveries idempotent.
create table public.activitypub_interactions (
  actor text not null,
  object_id text not null,
  kind text not null check (kind in ('like','reply')),
  event_id text,
  body text,
  warning text,
  withdrawn boolean not null,
  changed_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (actor,object_id,kind)
);
create index activitypub_interactions_post on public.activitypub_interactions(event_id, kind, created_at)
  where not withdrawn and event_id is not null;
alter table public.activitypub_interactions enable row level security;
revoke all on public.activitypub_interactions from public, anon, authenticated;
grant select, insert, update, delete on public.activitypub_interactions to service_role;

create function public.activitypub_interact(p_actor text, p_object text, p_kind text,
  p_event text, p_body text, p_warning text, p_withdrawn boolean, p_changed timestamptz)
returns void language sql set search_path = '' as $$
  insert into public.activitypub_interactions as i
    (actor,object_id,kind,event_id,body,warning,withdrawn,changed_at)
  values (p_actor,p_object,p_kind,p_event,p_body,p_warning,p_withdrawn,p_changed)
  on conflict(actor,object_id,kind) do update set
    body=excluded.body, warning=excluded.warning, withdrawn=excluded.withdrawn,
    changed_at=excluded.changed_at
  where not i.withdrawn and (excluded.withdrawn or
    (excluded.kind='reply' and (excluded.event_id is null or i.event_id=excluded.event_id)
     and i.changed_at < excluded.changed_at));
$$;

create function public.activitypub_discussion(p_event text)
returns jsonb language sql stable set search_path = '' as $$
  with visible as (
    select * from public.activitypub_interactions
    where event_id=p_event and not withdrawn
      and not exists(select 1 from public.activitypub_discussion_blocks b where b.actor=activitypub_interactions.actor)
  ), recent as (
    select actor,object_id,body,warning,created_at from visible
    where kind='reply' and body is not null order by created_at desc,object_id desc limit 100
  )
  select jsonb_build_object(
    'likes',(select count(distinct actor) from visible where kind='like'),
    'comments',(select count(*) from visible where kind='reply' and body is not null),
    'replies',coalesce((select jsonb_agg(to_jsonb(recent) order by created_at,object_id) from recent),'[]'::jsonb));
$$;
revoke all on function public.activitypub_interact(text,text,text,text,text,text,boolean,timestamptz),
  public.activitypub_discussion(text) from public, anon, authenticated;
grant execute on function public.activitypub_interact(text,text,text,text,text,text,boolean,timestamptz),
  public.activitypub_discussion(text) to service_role;
