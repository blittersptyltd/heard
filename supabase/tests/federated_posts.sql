begin;
insert into public.activitypub_pilot(username,room_id,kind) values ('fixture.alice','!fixture-a','Person'),('fixture.bob','!fixture-b','Person');
select public.activitypub_actor_follow('fixture.alice','https://remote.example/f1','https://remote.example/reader','https://remote.example/inbox','at',false);
select public.activitypub_actor_follow('fixture.bob','https://remote.example/f2','https://remote.example/reader','https://remote.example/inbox','at',false);
select public.activitypub_actor_follow('fixture.bob','https://remote.example/f1','https://remote.example/reader','https://remote.example/inbox','at',true);
update public.activitypub_follows set state='accepted' where follow_id='https://remote.example/f1';
select public.activitypub_set_boost('fixture.alice','fixture.bob','$fixture',true);
select public.activitypub_set_boost('fixture.alice','fixture.bob','$fixture',true);
select public.activitypub_set_boost('fixture.alice','fixture.bob','$fixture',false);
select public.activitypub_set_boost('fixture.alice','fixture.bob','$fixture',true);
do $$
declare sub uuid;
begin
 assert (select state='pending' from public.activitypub_follows where follow_id='https://remote.example/f2');
 assert (select count(*)=2 from public.activitypub_boosts where publisher='fixture.alice');
 assert (select count(*)=1 from public.activitypub_boosts where publisher='fixture.alice' and not withdrawn);
 assert not has_table_privilege('anon','public.post_bookmarks','select');
 assert not has_table_privilege('authenticated','public.activitypub_remote_posts','select');
 insert into public.activitypub_subscriptions(reader,actor,inbox,handle,state) values ('fixture.alice','https://remote.example/reader','https://remote.example/inbox','reader@remote.example','accepted') returning id into sub;
 perform public.activitypub_remote_event(sub,'a','a','author',null,null,now(),now(),true);
 perform public.activitypub_remote_event(sub,'a','a','author','url','old body',now(),now(),false);
 assert (select withdrawn and body is null from public.activitypub_remote_posts where subscription=sub and activity_id='a');
end$$;
rollback;
