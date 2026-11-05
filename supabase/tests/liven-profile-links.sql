-- Run after the Liven migration in an isolated/rolled-back local transaction.
do $$
declare t uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); r jsonb; first_attempt uuid;
begin
  if has_table_privilege('anon','public.liven_profile_intents','select') or has_table_privilege('authenticated','public.liven_profile_intents','select') then raise exception 'client grant leaked'; end if;
  if has_function_privilege('anon','public.claim_liven_profile_operation(uuid,text,uuid,text)','execute') then raise exception 'client execution leaked'; end if;
  insert into public.liven_profile_targets(id,matrix_user_id,version) values(t,'@test-'||t||':local',v);
  insert into public.liven_profile_intents(id,actor_user_id,target_id,expected_version,state_hash,browser_hash,status,expires_at) values(i,'actor',t,v,i::text,'browser','candidate',now()+interval '10 minutes');
  r:=public.claim_liven_profile_operation(o,'actor',i,'hash');
  if r->>'status'<>'applying' then raise exception 'claim failed'; end if;
  first_attempt:=(r->>'attemptId')::uuid;
  begin perform public.claim_liven_profile_operation(o,'actor',i,'hash'); raise exception 'duplicate allowed'; exception when others then if sqlerrm='duplicate allowed' then raise; end if; end;
  begin perform public.cancel_liven_profile_intent(i,'actor'); raise exception 'cancel allowed during apply'; exception when others then if sqlerrm='cancel allowed during apply' then raise; end if; end;
  perform public.finish_liven_profile_operation(o,'actor',false,(r->>'attemptId')::uuid);
  r:=public.claim_liven_profile_operation(o,'actor',i,'hash');
  if r->>'status'<>'applying' then raise exception 'retry failed'; end if;
  begin perform public.finish_liven_profile_operation(o,'actor',true,first_attempt); raise exception 'stale attempt allowed'; exception when others then if sqlerrm='stale attempt allowed' then raise; end if; end;
  update public.liven_profile_operations set lease_until=now()-interval '1 second' where id=o;
  r:=public.claim_liven_profile_operation(o,'actor',i,'hash');
  perform public.finish_liven_profile_operation(o,'actor',true,(r->>'attemptId')::uuid);
  if not exists(select 1 from public.liven_profile_targets where id=t and active_intent_id=i and version<>v) then raise exception 'completion not recorded'; end if;
  perform public.finish_liven_profile_operation(o,'actor',false,(r->>'attemptId')::uuid);
  if not exists(select 1 from public.liven_profile_operations where id=o and status='complete') then raise exception 'completion regressed'; end if;
  perform public.cancel_liven_profile_intent(i,'actor');
  if exists(select 1 from public.liven_profile_targets where id=t and active_intent_id is not null) then raise exception 'unlink failed'; end if;
end $$;
