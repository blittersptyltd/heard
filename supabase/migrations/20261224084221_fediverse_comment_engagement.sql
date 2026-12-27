-- Keep attachment bytes out of timeline queries. Commit photos and the delivery
-- job together, so a timeout and retry can never publish a half-finished reply.
alter table public.activitypub_remote_actions
  add column photo_count smallint not null default 0 check (photo_count between 0 and 4),
  add column reply_parent text,
  drop constraint activitypub_remote_actions_check,
  add constraint remote_message_body check (
    case when kind='comment' then body is not null and length(trim(body)) <= 2000
       and (photo_count>0 or length(trim(body))>0)
    else body is null and photo_count=0 end
  ),
  add constraint remote_like_parent check (reply_parent is null or (kind='like' and object_id<>reply_parent));

create table public.activitypub_reply_photos (
  action_id uuid not null references public.activitypub_remote_actions(id) on delete cascade,
  position smallint not null check (position between 0 and 3),
  image bytea not null check (octet_length(image) between 1 and 524288),
  primary key(action_id,position)
);
alter table public.activitypub_reply_photos enable row level security;
revoke all on public.activitypub_reply_photos from public, anon, authenticated;
grant select, insert on public.activitypub_reply_photos to service_role;

create function public.activitypub_photo_reply(p_reader text,p_sub uuid,p_activity text,
  p_request uuid,p_body text,p_inbox text,p_photos text[]) returns uuid
  language plpgsql set search_path='' as $$
declare target public.activitypub_remote_posts; action uuid;
begin
  if coalesce(cardinality(p_photos),0) not between 1 and 4 then return null; end if;
  select p.* into target from public.activitypub_remote_posts p
    join public.activitypub_subscriptions s on s.id=p.subscription
    where s.reader=p_reader and s.state='accepted' and p.subscription=p_sub
      and p.activity_id=p_activity and not p.withdrawn for update of p,s;
  if not found then return null; end if;
  insert into public.activitypub_remote_actions(publisher,request_id,subscription,activity_id,object_id,author,kind,body,photo_count)
    values(p_reader,p_request,p_sub,p_activity,target.object_id,target.author,'comment',p_body,cardinality(p_photos))
    on conflict do nothing returning id into action;
  if action is null then
    select a.id into action from public.activitypub_remote_actions a
      where a.publisher=p_reader and a.request_id=p_request and a.object_id=target.object_id
        and not a.withdrawn and a.kind='comment' and a.body=p_body and a.photo_count=cardinality(p_photos)
        and not exists (select 1 from public.activitypub_reply_photos f where f.action_id=a.id
          and f.image<>decode(p_photos[f.position+1],'base64'));
    return action;
  end if;
  insert into public.activitypub_reply_photos(action_id,position,image)
    select action,i-1,decode(photo,'base64') from unnest(p_photos) with ordinality as x(photo,i);
  insert into public.activitypub_remote_deliveries(action_id,inbox) values(action,p_inbox);
  return action;
end$$;

-- The API validates public reply membership and resolves the recipient server-side.
-- Only remote authors need an outbound delivery. Undo uses the original inbox.
create function public.activitypub_reply_like(p_reader text,p_sub uuid,p_activity text,
 p_parent text,p_reply text,p_author text,p_inbox text,p_active boolean,p_request uuid)
 returns uuid language plpgsql set search_path='' as $$
declare action uuid;
begin
  perform 1 from public.activitypub_remote_posts p join public.activitypub_subscriptions s on s.id=p.subscription
    where s.reader=p_reader and s.state='accepted' and p.subscription=p_sub and p.activity_id=p_activity
    and p.object_id=p_parent and not p.withdrawn for update of p,s;
  if not found then return null; end if;
  if not p_active then
    update public.activitypub_remote_actions set withdrawn=true
      where publisher=p_reader and reply_parent=p_parent and object_id=p_reply and kind='like'
      and not withdrawn returning id into action;
    update public.activitypub_remote_deliveries set due_at=case when attempted and due_at>now()
      then now()+interval '15 seconds' else now() end,attempts=0 where action_id=action;
    return action;
  end if;
  insert into public.activitypub_remote_actions(publisher,request_id,subscription,activity_id,object_id,author,kind,reply_parent)
    values(p_reader,p_request,p_sub,p_activity,p_reply,p_author,'like',p_parent)
    on conflict do nothing returning id into action;
  if action is null then
    select id into action from public.activitypub_remote_actions where publisher=p_reader and object_id=p_reply
      and reply_parent=p_parent and kind='like' and not withdrawn;
  elsif p_inbox is not null then
    insert into public.activitypub_remote_deliveries(action_id,inbox) values(action,p_inbox);
  end if;
  return action;
end$$;
revoke all on function public.activitypub_photo_reply(text,uuid,text,uuid,text,text,text[]),
  public.activitypub_reply_like(text,uuid,text,text,text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.activitypub_photo_reply(text,uuid,text,uuid,text,text,text[]),
  public.activitypub_reply_like(text,uuid,text,text,text,text,text,boolean,uuid) to service_role;
