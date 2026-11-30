begin;
do $$
declare
  a text := 'https://social.example/users/a';
  b text := 'https://social.example/users/b';
  t timestamptz := now();
begin
  perform public.activitypub_interact(a,'boost1','repost','photo',null,null,false,t);
  perform public.activitypub_interact(a,'boost1','repost','photo',null,null,false,t);
  perform public.activitypub_interact(a,'boost2','repost','photo',null,null,false,t);
  perform public.activitypub_interact(b,'other','repost','photo',null,null,false,t);
  assert public.activitypub_discussion('photo')->>'reposts'='2';
  assert public.activitypub_discussion('photo')->>'likes'='0';
  assert public.activitypub_discussion('photo')->>'comments'='0';
  insert into public.activitypub_discussion_blocks(actor) values (b);
  assert public.activitypub_discussion('photo')->>'reposts'='1';
  perform public.activitypub_interact(a,'boost1','repost',null,null,null,true,t);
  assert public.activitypub_discussion('photo')->>'reposts'='1';
  perform public.activitypub_interact(a,'boost2','repost',null,null,null,true,t);
  perform public.activitypub_interact(a,'late','repost',null,null,null,true,t);
  perform public.activitypub_interact(a,'late','repost','photo',null,null,false,t);
  assert public.activitypub_discussion('photo')->>'reposts'='0';
  perform public.activitypub_interact(a,'new','repost','photo',null,null,false,t);
  assert public.activitypub_discussion('photo')->>'reposts'='1';
end $$;
rollback;
