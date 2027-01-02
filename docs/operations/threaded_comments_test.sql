begin;
insert into public.activitypub_pilot(username,room_id,kind) values ('fixture.alice','!fixture-a','Person');
do $$
declare sub uuid; answer uuid; req uuid:=gen_random_uuid(); root text:='https://town.example/p/1';
begin
 assert not has_function_privilege('anon','public.activitypub_thread_reply(text,uuid,text,uuid,text,text,text,text,text[],text,text)','execute');
 insert into public.activitypub_subscriptions(reader,actor,inbox,handle,state)
 values ('fixture.alice','https://town.example/a','inbox','a@town.example','accepted') returning id into sub;
 perform public.activitypub_remote_event(sub,'post',root,'https://town.example/a',root,'original',now(),now(),false);
 assert public.activitypub_thread_reply('wrong',sub,'post',req,root,'child','author','text','{}','inbox',null) is null;
 assert public.activitypub_thread_reply('fixture.alice',sub,'post',req,'wrong','child','author','text','{}','inbox',null) is null;
 answer:=public.activitypub_thread_reply('fixture.alice',sub,'post',req,root,'child','author','text','{YQ==}','inbox','other');
 assert answer is not null;
 assert answer=public.activitypub_thread_reply('fixture.alice',sub,'post',req,root,'child','author','text','{YQ==}','inbox','other');
 assert public.activitypub_thread_reply('fixture.alice',sub,'post',req,root,'sibling','author','text','{YQ==}','inbox','other') is null;
 assert (select count(*)=2 from public.activitypub_claim_remote_actions(answer));
 assert (select comments=1 from public.activitypub_remote_counts('fixture.alice',array[root]));
 perform public.activitypub_interact_nested('sam','child','reply','$demo','hello',null,false,now(),'parent');
 perform public.activitypub_interact_nested('sam','child','reply','$demo','changed',null,false,now()+interval '1 second','other');
 assert public.activitypub_discussion('$demo')#>>'{replies,0,reply_to}'='parent';
 assert public.activitypub_discussion('$demo')#>>'{replies,0,body}'='hello';
 perform public.activitypub_interact('sam','child','reply',null,null,null,true,now());
 perform public.activitypub_interact_nested('sam','child','reply','$demo','late',null,false,now()+interval '2 seconds','parent');
 assert public.activitypub_discussion('$demo')->>'comments'='0';
end$$;
rollback;
