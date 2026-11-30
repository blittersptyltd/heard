begin;
do $$
begin
  assert not has_table_privilege('authenticated','public.activitypub_pilot','select');
  assert not has_table_privilege('anon','public.activitypub_follows','insert');
  assert not has_function_privilege('authenticated','public.activitypub_claim()','execute');
  assert not has_function_privilege('anon','public.activitypub_follow_change(text,text,text,text,boolean)','execute');
end $$;
set local role service_role;
select public.activitypub_follow_change('first','remote','inbox','initial',false);
select public.activitypub_follow_change('first','remote','inbox','later',false);
do $$
begin
  assert (select cursor_token = 'initial' from public.activitypub_follows where follow_id='first');
  assert (select count(*)=1 from public.activitypub_claim() where follow_id='first');
  assert (select count(*)=0 from public.activitypub_claim() where follow_id='first');
end $$;
select public.activitypub_follow_change('first','remote','inbox','',true);
select public.activitypub_follow_change('first','remote','inbox','retry',false);
select public.activitypub_follow_change('second','remote','inbox','new',false);
select public.activitypub_follow_change('third','remote','inbox','',true);
select public.activitypub_follow_change('third','remote','inbox','stale',false);
do $$
begin
  assert (select count(*)=1 from public.activitypub_follows where actor='remote' and state<>'revoked');
  assert (select count(*)=1 from public.activitypub_claim() where follow_id='second');
end $$;
rollback;
