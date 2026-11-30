-- Each accepted reply is also its own durable delivery job. The client reuses
-- its UUID if the server response is lost.
create table public.activitypub_persona_replies (
  id uuid primary key,
  event_id text not null,
  parent_actor text not null,
  parent_object text not null,
  recipient_name text not null,
  inbox text not null,
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  attempted boolean not null default false,
  delivered boolean not null default false,
  withdrawn boolean not null default false,
  due_at timestamptz not null default now()
);
alter table public.activitypub_persona_replies enable row level security;
revoke all on public.activitypub_persona_replies from public, anon, authenticated;
grant select, insert, update on public.activitypub_persona_replies to service_role;
create index activitypub_persona_due on public.activitypub_persona_replies(due_at) where not withdrawn;
create index activitypub_persona_parent on public.activitypub_persona_replies(event_id,parent_actor,parent_object);

create view public.activitypub_reply_parents with (security_invoker=true) as
  select i.event_id,i.actor,i.object_id from public.activitypub_interactions i
  where i.kind='reply' and not i.withdrawn and i.body is not null
    and not exists (select 1 from public.activitypub_discussion_blocks b where b.actor=i.actor);
revoke all on public.activitypub_reply_parents from public, anon, authenticated;
grant select on public.activitypub_reply_parents to service_role;

create function public.activitypub_claim_replies()
returns setof public.activitypub_persona_replies language sql set search_path='' as $$
  update public.activitypub_persona_replies r set due_at=now()+interval '2 minutes'
  where r.id in (select id from public.activitypub_persona_replies
    where not withdrawn and due_at<=now() order by due_at limit 4 for update skip locked)
  returning r.*;
$$;
revoke all on function public.activitypub_claim_replies() from public, anon, authenticated;
grant execute on function public.activitypub_claim_replies() to service_role;

create or replace function public.activitypub_discussion(p_event text)
returns jsonb language sql stable set search_path='' as $$
  with visible as (
    select i.* from public.activitypub_interactions i where i.event_id=p_event and not i.withdrawn
    and not exists(select 1 from public.activitypub_discussion_blocks b where b.actor=i.actor)
  ), answers as (
    select r.id,r.parent_actor,r.parent_object,r.body,r.created_at,r.recipient_name from public.activitypub_persona_replies r
    join visible v on v.actor=r.parent_actor and v.object_id=r.parent_object and v.kind='reply' and v.body is not null
    where r.event_id=p_event and not r.withdrawn
  ), recent as (
    select actor,object_id,body,warning,created_at from visible
    where kind='reply' and body is not null order by created_at desc,object_id desc limit 100
  )
  select jsonb_build_object(
    'likes',(select count(distinct actor) from visible where kind='like'),
    'comments',(select count(*) from visible where kind='reply' and body is not null)+(select count(*) from answers),
    'replies',coalesce((select jsonb_agg(to_jsonb(recent) || jsonb_build_object('recipient_name',
      (select a.recipient_name from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id order by a.created_at desc limit 1),'answers',
      coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'body',a.body,'created_at',a.created_at) order by a.created_at,a.id)
       from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id),'[]'::jsonb))
      order by created_at,object_id) from recent),'[]'::jsonb));
$$;
