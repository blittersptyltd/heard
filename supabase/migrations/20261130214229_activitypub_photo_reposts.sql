alter table public.activitypub_interactions
  drop constraint activitypub_interactions_kind_check,
  add constraint activitypub_interactions_kind_check check (kind in ('like','reply','repost'));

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
    'reposts',(select count(distinct actor) from visible where kind='repost'),
    'likes',(select count(distinct actor) from visible where kind='like'),
    'comments',(select count(*) from visible where kind='reply' and body is not null)+(select count(*) from answers),
    'replies',coalesce((select jsonb_agg(to_jsonb(recent) || jsonb_build_object('recipient_name',
      (select a.recipient_name from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id order by a.created_at desc limit 1),'answers',
      coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'body',a.body,'created_at',a.created_at) order by a.created_at,a.id)
       from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id),'[]'::jsonb))
      order by created_at,object_id) from recent),'[]'::jsonb));
$$;
