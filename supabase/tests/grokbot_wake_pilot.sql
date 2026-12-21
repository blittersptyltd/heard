-- Run against a disposable database. No production data or webhook calls.
begin;
insert into public.agent_event_subscriptions(user_id,pushkey) values ('@pilot:local','fakepilot');
insert into public.grokbot_wake_pilots(user_id,device_id,room_id,enabled,activated_at,config_ciphertext)
values ('@pilot:local','device','!pilot:local',true,now()-interval '1 minute','fake ciphertext');
insert into public.agent_events(event_key,user_id,room_id,event_id,created_at,room_encrypted,reason)
values
 ('old','@pilot:local','!pilot:local','$old',now()-interval '2 minutes',true,'activity'),
 ('room','@pilot:local','!different:local','$wrong',now()-interval '10 seconds',true,'activity'),
 ('reaction','@pilot:local','!pilot:local','$reaction',now()-interval '10 seconds',true,'reaction'),
 ('plain','@pilot:local','!pilot:local','$plain',now()-interval '10 seconds',false,'activity');
do $$
declare
  u text := '@pilot:local';
  job record;
  retry record;
begin
  assert not has_table_privilege('anon','public.grokbot_wake_pilots','select');
  assert not has_function_privilege('authenticated','public.claim_grokbot_wakes(text)','execute');
  assert not has_function_privilege('anon','public.confirm_grokbot_sync(text,text,uuid,timestamptz)','execute');
  assert (select count(*) from public.claim_grokbot_wakes(u))=0;
  insert into public.agent_events(event_key,user_id,room_id,event_id,created_at,room_encrypted,reason)
    select 'burst'||i,u,'!pilot:local','$'||i,now(),true,'activity' from generate_series(1,3) as i;
  assert (select count(*) from public.claim_grokbot_wakes(u))=0;
  update public.agent_events set created_at=now()-interval '10 seconds' where event_key like 'burst%';
  assert (select count(*) from public.claim_grokbot_wakes('@other:local'))=0;
  select * into strict job from public.claim_grokbot_wakes(u);
  assert job.attempt=1;
  assert (select count(*) from public.claim_grokbot_wakes(null))=0;
  assert not public.confirm_grokbot_sync(u,'wrong',job.ticket,clock_timestamp());
  assert not public.confirm_grokbot_sync(u,'device',gen_random_uuid(),now());
  assert not public.confirm_grokbot_sync(u,'device',job.ticket,now()-interval '5 minutes');
  update public.grokbot_wake_pilots set state='accepted',sent_at=now()-interval '65 seconds' where user_id=u;
  select * into strict retry from public.claim_grokbot_wakes(null);
  assert retry.ticket=job.ticket and retry.attempt=2;
  update public.grokbot_wake_pilots set sent_at=now()-interval '65 seconds' where user_id=u;
  assert (select count(*) from public.claim_grokbot_wakes(u))=0;
  assert (select state from public.grokbot_wake_pilots where user_id=u)='unconfirmed';
  update public.grokbot_wake_pilots set started_at=now()-interval '12 seconds' where user_id=u;
  assert public.confirm_grokbot_sync(u,'device',job.ticket,now());
  assert (select state from public.grokbot_wake_pilots where user_id=u)='confirmed';
  insert into public.agent_events(event_key,user_id,room_id,event_id,created_at,room_encrypted,reason)
    values ('warm',u,'!pilot:local','$warm',now()-interval '8 seconds',true,'reply');
  assert (select count(*) from public.claim_grokbot_wakes(u))=0;
  update public.grokbot_wake_pilots set enabled=false,synced_at=null where user_id=u;
  assert (select count(*) from public.claim_grokbot_wakes(u))=0;
  assert not exists(select 1 from public.agent_events where user_id=u and
    (delivered_at is not null or acknowledged_at is not null or attempts<>0));
end $$;
rollback;
