begin;
do $$
declare
  a text := 'https://mastodon.example/users/a';
  b text := 'https://mastodon.example/users/b';
  t timestamptz := now();
  d jsonb;
begin
  perform public.activitypub_interact(a,'like1','like','photo',null,null,false,t);
  perform public.activitypub_interact(a,'like1','like','photo',null,null,false,t);
  perform public.activitypub_interact(a,'like2','like',null,null,null,true,t);
  perform public.activitypub_interact(a,'like2','like','photo',null,null,false,t);
  perform public.activitypub_interact(a,'reply','reply','photo','first',null,false,t);
  perform public.activitypub_interact(a,'reply','reply','photo','edit',null,false,t+interval '1 second');
  perform public.activitypub_interact(a,'reply','reply','photo','first',null,false,t);
  perform public.activitypub_interact(b,'reply','reply',null,null,null,true,t);
  d := public.activitypub_discussion('photo');
  assert d->>'likes'='1' and d->>'comments'='1' and d#>>'{replies,0,body}'='edit';
  insert into public.activitypub_discussion_blocks(actor) values (a);
  assert public.activitypub_discussion('photo')->>'comments'='0';
  delete from public.activitypub_discussion_blocks where actor=a;
  perform public.activitypub_interact(a,'like1','like',null,null,null,true,t);
  perform public.activitypub_interact(a,'reply','reply',null,null,null,true,t);
  perform public.activitypub_interact(a,'reply','reply','photo','resend',null,false,t);
  d := public.activitypub_discussion('photo');
  assert d->>'likes'='0' and d->>'comments'='0';
  assert not has_table_privilege('anon','public.activitypub_interactions','select');
  assert not has_function_privilege('authenticated','public.activitypub_discussion(text)','execute');
end $$;
rollback;
