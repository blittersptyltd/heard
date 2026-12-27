-- Only the authenticated Heard API can access a reader's imported timeline.
create table public.activitypub_remote_actions (
 id uuid primary key default gen_random_uuid(),
 publisher text not null references public.activitypub_pilot(username),
 request_id uuid not null,
 subscription uuid not null,
 activity_id text not null,
 object_id text not null,
 author text not null,
 kind text not null check (kind in ('like','comment','repost')),
 body text,
 created_at timestamptz not null default now(),
 withdrawn boolean not null default false,
 unique(publisher,request_id),
 foreign key(subscription,activity_id) references public.activitypub_remote_posts(subscription,activity_id),
 check (case when kind='comment' then body is not null and length(trim(body)) between 1 and 2000 else body is null end)
);
create unique index remote_toggle on public.activitypub_remote_actions(publisher,object_id,kind)
 where not withdrawn and kind <> 'comment';
create index remote_discussion on public.activitypub_remote_actions(object_id,created_at) where not withdrawn;
create index remote_reposts on public.activitypub_remote_actions(publisher,created_at desc) where not withdrawn and kind='repost';

-- One delivery per recipient. Undo uses the original activity ID, even when
-- a previous attempt timed out after the destination received it.
create table public.activitypub_remote_deliveries (
 id uuid primary key default gen_random_uuid(),
 action_id uuid not null references public.activitypub_remote_actions(id),
 inbox text not null,
 follow_id text references public.activitypub_follows(follow_id),
 due_at timestamptz default now(),
 attempts int not null default 0,
 attempted boolean not null default false,
 unique(action_id,inbox)
);
create index remote_delivery_due on public.activitypub_remote_deliveries(due_at) where due_at is not null;
alter table public.activitypub_remote_actions enable row level security;
alter table public.activitypub_remote_deliveries enable row level security;
revoke all on public.activitypub_remote_actions,public.activitypub_remote_deliveries from public,anon,authenticated;
grant select,insert,update on public.activitypub_remote_actions,public.activitypub_remote_deliveries to service_role;

create function public.activitypub_remote_action(p_reader text,p_sub uuid,p_activity text,p_kind text,
 p_active boolean,p_request uuid,p_body text,p_inbox text) returns uuid language plpgsql set search_path='' as $$
declare target public.activitypub_remote_posts; action uuid;
begin
 select p.* into target from public.activitypub_remote_posts p
 join public.activitypub_subscriptions s on s.id=p.subscription
 where s.reader=p_reader and s.state='accepted' and p.subscription=p_sub and p.activity_id=p_activity and not p.withdrawn
 for update of p,s;
 if not found then return null; end if;
 if not p_active then
   if p_kind='comment' then raise exception 'Comment ID required'; end if;
   update public.activitypub_remote_actions set withdrawn=true
     where publisher=p_reader and object_id=target.object_id and kind=p_kind and not withdrawn returning id into action;
   update public.activitypub_remote_deliveries set due_at=case when attempted and due_at>now() then now()+interval '15 seconds' else now() end,attempts=0 where action_id=action;
   return action;
 end if;
 insert into public.activitypub_remote_actions(publisher,request_id,subscription,activity_id,object_id,author,kind,body)
 values(p_reader,p_request,p_sub,p_activity,target.object_id,target.author,p_kind,p_body)
 on conflict do nothing returning id into action;
 if action is null then
   select id into action from public.activitypub_remote_actions where publisher=p_reader and object_id=target.object_id
     and kind=p_kind and not withdrawn and (p_kind<>'comment' or (request_id=p_request and body=p_body));
   return action;
 end if;
 insert into public.activitypub_remote_deliveries(action_id,inbox) values(action,p_inbox);
 if p_kind='repost' then
   insert into public.activitypub_remote_deliveries(action_id,inbox,follow_id)
     select action,inbox,follow_id from public.activitypub_follows
     where local_actor=p_reader and state='accepted' and actor<>target.author on conflict do nothing;
 end if;
 return action;
end$$;

create function public.activitypub_claim_remote_actions(p_action uuid default null)
returns setof public.activitypub_remote_deliveries language sql set search_path='' as $$
 update public.activitypub_remote_deliveries d
 set due_at=now()+make_interval(secs=>least(3600,120*(1<<least(attempts,5)))),attempts=attempts+1
 where d.id in (select id from public.activitypub_remote_deliveries where due_at<=now()
   and (p_action is null or action_id=p_action) order by due_at limit 12 for update skip locked)
 returning d.*;
$$;

-- Aggregate the whole timeline in one call without disclosing who else liked a post.
create function public.activitypub_remote_counts(p_reader text,p_objects text[])
 returns table(object_id text,likes bigint,reposts bigint,comments bigint,liked boolean,reposted boolean,liked_at timestamptz)
 language sql stable set search_path='' as $$
 select a.object_id,count(*) filter(where kind='like'),count(*) filter(where kind='repost'),
 count(*) filter(where kind='comment'),bool_or(publisher=p_reader and kind='like'),
 bool_or(publisher=p_reader and kind='repost'),max(created_at) filter(where publisher=p_reader and kind='like') from public.activitypub_remote_actions a
 where not withdrawn and a.object_id=any(p_objects) group by a.object_id;
$$;
revoke all on function public.activitypub_remote_action(text,uuid,text,text,boolean,uuid,text,text),
 public.activitypub_claim_remote_actions(uuid),public.activitypub_remote_counts(text,text[]) from public,anon,authenticated;
grant execute on function public.activitypub_remote_action(text,uuid,text,text,boolean,uuid,text,text),
 public.activitypub_claim_remote_actions(uuid),public.activitypub_remote_counts(text,text[]) to service_role;
