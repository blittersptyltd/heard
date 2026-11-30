begin;
do $$
declare
  remote text := 'https://social.example/users/brad';
  answer_id uuid := gen_random_uuid();
  discussion jsonb;
begin
  perform public.activitypub_interact(remote,'comment','reply','photo','Hello!',null,false,now());
  insert into public.activitypub_persona_replies(id,event_id,parent_actor,parent_object,recipient_name,inbox,body)
    values(answer_id,'photo',remote,'comment','@brad@social.example',remote||'/inbox','Hello back!');
  discussion := public.activitypub_discussion('photo');
  assert discussion->>'comments'='2' and discussion#>>'{replies,0,answers,0,id}'=answer_id::text;
  assert discussion#>>'{replies,0,recipient_name}'='@brad@social.example';
  assert exists(select 1 from public.activitypub_claim_replies() where id=answer_id);
  assert not exists(select 1 from public.activitypub_claim_replies() where id=answer_id);
  insert into public.activitypub_discussion_blocks(actor) values(remote);
  assert public.activitypub_discussion('photo')->>'comments'='0';
  assert not exists(select 1 from public.activitypub_reply_parents where actor=remote);
  assert not has_table_privilege('authenticated','public.activitypub_persona_replies','insert');
  assert not has_table_privilege('anon','public.activitypub_reply_parents','select');
  assert not has_function_privilege('anon','public.activitypub_claim_replies()','execute');
end $$;
rollback;
