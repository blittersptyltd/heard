-- Private means Realtime checks RLS on join. Browsers can only receive
-- invalidations, never send them or read an ActivityPub table.
create policy heard_discussion_changes on realtime.messages
  for select to anon
  using (extension = 'broadcast' and (select realtime.topic()) = 'heard:discussion:v1');

create function public.activitypub_signal_discussion() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  ref text;
begin
  if tg_table_name = 'activitypub_remote_actions' then
    ref := case when tg_op = 'DELETE' then coalesce(old.reply_parent,old.object_id)
                else coalesce(new.reply_parent,new.object_id) end;
  else
    ref := case when tg_op = 'DELETE' then old.event_id else new.event_id end;
  end if;
  -- An out-of-order Undo may have no known parent. A regular Undo keeps
  -- the original event_id on the updated row, even if the RPC omits it.
  if ref is not null then
    perform realtime.send(
      jsonb_build_object('key',encode(sha256(convert_to(ref,'UTF8')),'hex')),
      'changed','heard:discussion:v1',true);
  end if;
  return null;
exception when others then
  -- Delivery is best effort. Never roll back an inbox write on a Realtime outage.
  raise warning 'Heard discussion signal failed (%)',sqlstate;
  return null;
end;
$$;
revoke all on function public.activitypub_signal_discussion() from public,anon,authenticated;
grant execute on function public.activitypub_signal_discussion() to service_role;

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
