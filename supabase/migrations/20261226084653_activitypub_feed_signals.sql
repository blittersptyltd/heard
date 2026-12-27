-- The browser already knows its own random subscription IDs. Never broadcast
-- names, account IDs, message content or remote object URLs.
create or replace function public.activitypub_signal_discussion() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  ref text;
  signal_key text;
begin
  if tg_table_name = 'activitypub_remote_posts' then
    ref := 'feed:' || case when tg_op = 'DELETE' then old.subscription else new.subscription end::text;
  elsif tg_table_name = 'activitypub_remote_actions' then
    ref := case when tg_op = 'DELETE' then coalesce(old.reply_parent,old.object_id)
                else coalesce(new.reply_parent,new.object_id) end;
  else
    ref := case when tg_op = 'DELETE' then old.event_id else new.event_id end;
  end if;
  if ref is null then return null; end if;
  signal_key := encode(sha256(convert_to(ref,'UTF8')),'hex');
  if to_regnamespace('realtime') is not null then
    perform realtime.send(jsonb_build_object('key',signal_key),'changed','heard:discussion:v1',true);
  else
    perform pg_notify('heard_discussion_v1',signal_key);
  end if;
  return null;
exception when others then
  raise warning 'Heard live signal failed (%)',sqlstate;
  return null;
end;
$$;
revoke all on function public.activitypub_signal_discussion() from public,anon,authenticated;
grant execute on function public.activitypub_signal_discussion() to service_role;

-- The previous Supabase-only migration was skipped on standalone servers.
do $$
begin
  if to_regnamespace('realtime') is null then
    create trigger heard_interaction_changed
      after insert or delete or update of withdrawn,body,warning on public.activitypub_interactions
      for each row execute function public.activitypub_signal_discussion();
    create trigger heard_boost_changed
      after insert or delete or update of withdrawn on public.activitypub_boosts
      for each row execute function public.activitypub_signal_discussion();
    create trigger heard_answer_changed
      after insert or delete or update of withdrawn,body on public.activitypub_persona_replies
      for each row execute function public.activitypub_signal_discussion();
    create trigger heard_remote_action_changed
      after insert or delete or update of withdrawn,body on public.activitypub_remote_actions
      for each row execute function public.activitypub_signal_discussion();
  end if;
end $$;

create trigger heard_feed_changed
  after insert or delete or update of withdrawn,body,photos,href,published on public.activitypub_remote_posts
  for each row execute function public.activitypub_signal_discussion();
