alter table public.activitypub_pilot drop constraint activitypub_pilot_username_check;
create unique index activitypub_actor_room on public.activitypub_pilot(room_id);
alter table public.activitypub_pilot add column kind text not null default 'Service' check (kind in ('Person','Service','Group'));
alter table public.activitypub_follows add column local_actor text not null default 'ai.summerhamilton';
drop index public.activitypub_active_actor;
create unique index activitypub_active_actor on public.activitypub_follows(local_actor,actor) where state <> 'revoked';
alter table public.group_directory add column fediverse_handle text generated always as ('herd.' || md5(room_id)) stored;
create unique index group_fediverse_handle on public.group_directory(fediverse_handle);
create function public.activitypub_actor_follow(
  p_local text, p_follow text, p_actor text, p_inbox text, p_cursor text, p_undo boolean
) returns void language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_local || ':' || p_actor, 0));
  if p_undo then
    insert into public.activitypub_follows(local_actor,follow_id,actor,inbox,state,cursor_token)
    values(p_local,p_follow,p_actor,p_inbox,'revoked','')
    on conflict(follow_id) do update set state='revoked'
      where activitypub_follows.actor = excluded.actor and activitypub_follows.local_actor = excluded.local_actor;
  elsif not exists(select 1 from public.activitypub_follows where follow_id=p_follow) then
    update public.activitypub_follows set state='revoked' where local_actor=p_local and actor=p_actor and state <> 'revoked';
    insert into public.activitypub_follows(local_actor,follow_id,actor,inbox,state,cursor_token)
    values(p_local,p_follow,p_actor,p_inbox,'pending',p_cursor);
  end if;
end $$;


revoke all on function public.activitypub_actor_follow(text,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.activitypub_actor_follow(text,text,text,text,text,boolean) to service_role;
create or replace function public.activitypub_follow_change(p_follow text,p_actor text,p_inbox text,p_cursor text,p_undo boolean)
returns void language sql set search_path='' as $$
  select public.activitypub_actor_follow('ai.summerhamilton',p_follow,p_actor,p_inbox,p_cursor,p_undo);
$$;

create table public.activitypub_boosts (
  id uuid primary key default gen_random_uuid(),
  publisher text not null references public.activitypub_pilot(username),
  target_actor text not null references public.activitypub_pilot(username),
  event_id text not null,
  created_at timestamptz not null default now(),
  withdrawn boolean not null default false
);
create unique index activitypub_current_boost on public.activitypub_boosts(publisher,event_id) where not withdrawn;
create index activitypub_boost_timeline on public.activitypub_boosts(publisher,created_at desc) where not withdrawn;
create index activitypub_boost_counts on public.activitypub_boosts(event_id) where not withdrawn;
create table public.activitypub_boost_deliveries (
  boost_id uuid not null references public.activitypub_boosts(id),
  follow_id text not null references public.activitypub_follows(follow_id),
  attempted boolean not null default false,
  delivered boolean not null default false,
  due_at timestamptz not null default now(),
  primary key(boost_id,follow_id)
);
create index activitypub_boost_due on public.activitypub_boost_deliveries(due_at);
alter table public.activitypub_boosts enable row level security;
alter table public.activitypub_boost_deliveries enable row level security;
revoke all on public.activitypub_boosts,public.activitypub_boost_deliveries from public,anon,authenticated;
grant select, insert, update, delete on public.activitypub_boosts,public.activitypub_boost_deliveries to service_role;
create function public.activitypub_set_boost(p_publisher text,p_target text,p_event text,p_active boolean)
returns void language plpgsql set search_path='' as $$
declare boost uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_publisher||':'||p_event,0));
  select id into boost from public.activitypub_boosts where publisher=p_publisher and event_id=p_event and not withdrawn;
  if p_active and boost is null then
    insert into public.activitypub_boosts(publisher,target_actor,event_id) values(p_publisher,p_target,p_event) returning id into boost;
    insert into public.activitypub_boost_deliveries(boost_id,follow_id)
      select boost,follow_id from public.activitypub_follows where local_actor=p_publisher and state='accepted';
  elsif not p_active and boost is not null then
    update public.activitypub_boosts set withdrawn=true where id=boost;
    update public.activitypub_boost_deliveries set due_at=now() where boost_id=boost;
  end if;
end$$;
create function public.activitypub_claim_boosts() returns setof public.activitypub_boost_deliveries
language sql set search_path='' as $$
  update public.activitypub_boost_deliveries set due_at=now()+interval '3 minutes' where (boost_id,follow_id) in (
    select boost_id,follow_id from public.activitypub_boost_deliveries where due_at<=now()
    order by due_at limit 8 for update skip locked) returning *;
$$;
revoke all on function public.activitypub_set_boost(text,text,text,boolean),public.activitypub_claim_boosts() from public,anon,authenticated;
grant execute on function public.activitypub_set_boost(text,text,text,boolean),public.activitypub_claim_boosts() to service_role;

alter table public.activitypub_receipts add column member text;

alter table public.activitypub_persona_replies add column publisher text not null default 'ai.summerhamilton', add column target_actor text not null default 'ai.summerhamilton', add column post_page text;
alter table public.activitypub_discussion_blocks add column local_actor text not null default 'ai.summerhamilton';
alter table public.activitypub_discussion_blocks drop constraint activitypub_discussion_blocks_pkey, add primary key (local_actor,actor);
create table public.activitypub_event_actors (
 event_id text primary key,
 local_actor text not null references public.activitypub_pilot(username)
);
alter table public.activitypub_event_actors enable row level security;
revoke all on public.activitypub_event_actors from public,anon,authenticated;
grant select,insert on public.activitypub_event_actors to service_role;
create or replace view public.activitypub_reply_parents with (security_invoker=true) as select i.event_id,i.actor,i.object_id from public.activitypub_interactions i where i.kind='reply' and not i.withdrawn and i.body is not null and not exists (select 1 from public.activitypub_discussion_blocks b where b.actor=i.actor and b.local_actor=coalesce((select e.local_actor from public.activitypub_event_actors e where e.event_id=i.event_id),'ai.summerhamilton'));
create or replace function public.activitypub_discussion(p_event text)
returns jsonb language sql stable set search_path='' as $$
  with visible as (
    select i.* from public.activitypub_interactions i where i.event_id=p_event and not i.withdrawn
    and not exists(select 1 from public.activitypub_discussion_blocks b where b.actor=i.actor and b.local_actor=coalesce((select e.local_actor from public.activitypub_event_actors e where e.event_id=i.event_id),'ai.summerhamilton'))
  ), answers as (
    select r.id,r.publisher,r.parent_actor,r.parent_object,r.body,r.created_at,r.recipient_name from public.activitypub_persona_replies r
    join visible v on v.actor=r.parent_actor and v.object_id=r.parent_object and v.kind='reply' and v.body is not null
    where r.event_id=p_event and not r.withdrawn
  ), recent as (
    select actor,object_id,body,warning,created_at from visible
    where kind='reply' and body is not null order by created_at desc,object_id desc limit 100
  )
  select jsonb_build_object(
    'reposts',(select count(distinct actor) from visible where kind='repost'),
    'likes',(select count(distinct actor) from visible where kind='like'),
    'comments',(select count(*) from visible where kind='reply' and body is not null)+(select count(*) from answers),
    'replies',coalesce((select jsonb_agg(to_jsonb(recent) || jsonb_build_object('recipient_name',
      (select a.recipient_name from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id order by a.created_at desc limit 1),'answers',
      coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'publisher',a.publisher,'body',a.body,'created_at',a.created_at) order by a.created_at,a.id)
       from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id),'[]'::jsonb))
      order by created_at,object_id) from recent),'[]'::jsonb));
$$;

-- Each local reader owns their subscription and their copy of the remote timeline.
create table public.activitypub_subscriptions (
 id uuid primary key default gen_random_uuid(),
 reader text not null references public.activitypub_pilot(username),
 actor text not null,
 inbox text not null,
 handle text not null,
 state text not null default 'pending' check (state in ('pending','requested','accepted','revoked','closed')),
 due_at timestamptz,
 unique(id,actor)
);
create unique index activitypub_current_subscription on public.activitypub_subscriptions(reader,actor) where state in ('pending','requested','accepted');
create index activitypub_subscription_jobs on public.activitypub_subscriptions(due_at) where due_at is not null;
create table public.activitypub_remote_posts (
 subscription uuid not null references public.activitypub_subscriptions(id),
 photos jsonb not null default '[]',
 activity_id text not null,
 object_id text not null,
 author text not null,
 href text,
 body text,
 published timestamptz not null,
 changed timestamptz not null,
 withdrawn boolean not null default false,
 primary key(subscription,activity_id)
);
create index activitypub_remote_timeline on public.activitypub_remote_posts(subscription,published desc) where not withdrawn;
alter table public.activitypub_subscriptions enable row level security;
alter table public.activitypub_remote_posts enable row level security;
revoke all on public.activitypub_subscriptions,public.activitypub_remote_posts from public,anon,authenticated;
grant select,insert,update,delete on public.activitypub_subscriptions,public.activitypub_remote_posts to service_role;
create function public.activitypub_claim_subscriptions() returns setof public.activitypub_subscriptions
language sql set search_path='' as $$
 update public.activitypub_subscriptions set due_at=now()+interval '3 minutes' where id in
 (select id from public.activitypub_subscriptions where due_at<=now() order by due_at limit 8 for update skip locked) returning *;
$$;
create function public.activitypub_remote_event(p_sub uuid,p_activity text,p_object text,p_author text,p_href text,p_body text,p_published timestamptz,p_changed timestamptz,p_withdrawn boolean,p_photos jsonb default '[]')
returns void language sql set search_path='' as $$
 insert into public.activitypub_remote_posts as p(subscription,activity_id,object_id,author,href,body,published,changed,withdrawn,photos)
 select p_sub,p_activity,p_object,p_author,p_href,p_body,p_published,p_changed,p_withdrawn,p_photos
 where exists(select 1 from public.activitypub_subscriptions s where s.id=p_sub and s.state in ('accepted','requested','pending'))
 on conflict(subscription,activity_id) do update set href=excluded.href,body=excluded.body,photos=excluded.photos,changed=excluded.changed,withdrawn=excluded.withdrawn
 where not p.withdrawn and (excluded.withdrawn or excluded.changed>p.changed);
$$;
revoke all on function public.activitypub_claim_subscriptions(),public.activitypub_remote_event(uuid,text,text,text,text,text,timestamptz,timestamptz,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.activitypub_claim_subscriptions(),public.activitypub_remote_event(uuid,text,text,text,text,text,timestamptz,timestamptz,boolean,jsonb) to service_role;

alter table public.activitypub_receipts add column record_type text not null default 'post' check (record_type in ('post','comment'));
