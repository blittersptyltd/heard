-- Preserve the root for authorisation, counts, and realtime invalidation.
-- The additional links are only ever supplied by the authenticated server.
alter table public.activitypub_remote_actions
 add column reply_to text, add column reply_actor text,
 add constraint remote_thread_target check ((reply_to is null and reply_actor is null) or
   (kind='comment' and reply_to is not null and reply_to<>object_id and reply_actor is not null));
alter table public.activitypub_persona_replies
 add column reply_to_answer uuid references public.activitypub_persona_replies(id) on delete set null,
 add constraint answer_not_self check (reply_to_answer <> id);
alter table public.activitypub_interactions add column reply_to text;
create index activitypub_parent_lookup on public.activitypub_interactions(object_id)
 where kind='reply' and body is not null and not withdrawn;

create function public.activitypub_thread_reply(p_reader text,p_sub uuid,p_activity text,p_request uuid,
 p_root text,p_reply text,p_author text,p_body text,p_photos text[],p_inbox text,p_reply_inbox text)
 returns uuid language plpgsql set search_path='' as $$
declare action uuid;
begin
 perform 1 from public.activitypub_remote_posts p join public.activitypub_subscriptions s on s.id=p.subscription
 where s.reader=p_reader and s.state='accepted' and p.subscription=p_sub and p.activity_id=p_activity
 and p.object_id=p_root and not p.withdrawn for update of p,s;
 if not found or p_reply=p_root or cardinality(p_photos) not between 0 and 4 then return null; end if;
 insert into public.activitypub_remote_actions(publisher,request_id,subscription,activity_id,object_id,author,kind,body,photo_count,reply_to,reply_actor)
 select p_reader,p_request,p_sub,p_activity,p_root,p.author,'comment',p_body,cardinality(p_photos),p_reply,p_author
 from public.activitypub_remote_posts p where p.subscription=p_sub and p.activity_id=p_activity
 on conflict do nothing returning id into action;
 if action is null then
   select a.id into action from public.activitypub_remote_actions a
    where a.publisher=p_reader and a.request_id=p_request and a.object_id=p_root
    and a.reply_to=p_reply and a.reply_actor=p_author and not a.withdrawn and a.kind='comment'
    and a.body=p_body and a.photo_count=cardinality(p_photos)
    and not exists (select 1 from public.activitypub_reply_photos f where f.action_id=a.id
     and f.image<>decode(p_photos[f.position+1],'base64'));
   return action;
 end if;
 insert into public.activitypub_reply_photos(action_id,position,image)
   select action,i-1,decode(photo,'base64') from unnest(p_photos) with ordinality as x(photo,i);
 insert into public.activitypub_remote_deliveries(action_id,inbox)
   select distinct action,dest from unnest(array[p_inbox,p_reply_inbox]) dest where dest is not null;
 return action;
end$$;

-- Leave the original function available for direct comments and tombstones.
-- An edit or retry cannot move a signed reply to a different branch.
create function public.activitypub_interact_nested(p_actor text,p_object text,p_kind text,
 p_event text,p_body text,p_warning text,p_withdrawn boolean,p_changed timestamptz,p_parent text)
 returns void language sql set search_path='' as $$
 insert into public.activitypub_interactions as i
 (actor,object_id,kind,event_id,body,warning,withdrawn,changed_at,reply_to)
 select p_actor,p_object,p_kind,p_event,p_body,p_warning,p_withdrawn,p_changed,p_parent
 where p_kind='reply' and p_event is not null and p_parent<>p_object
 on conflict(actor,object_id,kind) do update set
 body=excluded.body,warning=excluded.warning,changed_at=excluded.changed_at
 where not i.withdrawn and i.event_id=excluded.event_id and i.reply_to=excluded.reply_to
 and i.changed_at<excluded.changed_at;
$$;
revoke all on function public.activitypub_thread_reply(text,uuid,text,uuid,text,text,text,text,text[],text,text),
 public.activitypub_interact_nested(text,text,text,text,text,text,boolean,timestamptz,text) from public,anon,authenticated;
grant execute on function public.activitypub_thread_reply(text,uuid,text,uuid,text,text,text,text,text[],text,text),
 public.activitypub_interact_nested(text,text,text,text,text,text,boolean,timestamptz,text) to service_role;

create or replace function public.activitypub_discussion(p_event text)
returns jsonb language sql stable set search_path='' as $$
  with visible as (
    select i.* from public.activitypub_interactions i where i.event_id=p_event and not i.withdrawn
    and not exists(select 1 from public.activitypub_discussion_blocks b where b.actor=i.actor and b.local_actor=coalesce((select e.local_actor from public.activitypub_event_actors e where e.event_id=i.event_id),'ai.summerhamilton'))
  ), answers as (
    select r.id,r.reply_to_answer,r.delivered,r.publisher,r.parent_actor,r.parent_object,r.body,r.created_at,r.recipient_name from public.activitypub_persona_replies r
    join visible v on v.actor=r.parent_actor and v.object_id=r.parent_object and v.kind='reply' and v.body is not null
    where r.event_id=p_event and not r.withdrawn
  ), recent as (
    select actor,object_id,body,warning,created_at,reply_to from visible
    where kind='reply' and body is not null order by created_at desc,object_id desc limit 100
  )
  select jsonb_build_object(
    'reposts',(select count(distinct actor) from visible where kind='repost'),
    'likes',(select count(distinct actor) from visible where kind='like'),
    'comments',(select count(*) from visible where kind='reply' and body is not null)+(select count(*) from answers),
    'replies',coalesce((select jsonb_agg(to_jsonb(recent) || jsonb_build_object('recipient_name',
      (select a.recipient_name from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id order by a.created_at desc limit 1),'answers',
      coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'reply_to_answer',a.reply_to_answer,'delivered',a.delivered,'publisher',a.publisher,'body',a.body,'created_at',a.created_at) order by a.created_at,a.id)
       from answers a where a.parent_actor=recent.actor and a.parent_object=recent.object_id),'[]'::jsonb))
      order by created_at,object_id) from recent),'[]'::jsonb));
$$;
