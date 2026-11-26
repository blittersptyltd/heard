begin;
set local role service_role;
do $$
declare r public.invite_requests; result jsonb; a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
begin
  assert public.submit_invite_request('ip-test','Alex','alex@example.test','I want to join the photography community.');
  assert public.submit_invite_request('ip-test','Overwrite','ALEX@example.test','This must not overwrite the original reason.');
  assert (select count(*) = 1 from public.invite_requests where email = 'alex@example.test');
  assert (select name = 'Alex' from public.invite_requests where email = 'alex@example.test');
  assert public.submit_invite_request('ip-test','Someone','someone@example.test','A reason for joining the community.');
  assert not public.submit_invite_request('ip-test','Blocked','blocked@example.test','A reason for joining the community.');
  select * into r from public.invite_requests where email = 'alex@example.test';
  result := public.review_invite_request(r.id,'@admin:heard.test','approve','test-token',a);
  assert result->>'result' = 'send';
  assert (select uses_left = 1 and expires_at > now() + interval '6 days' from public.invites where code = 'test-token');
  begin
    perform public.review_invite_request(r.id,'@other:heard.test','approve','duplicate-token',b);
    raise exception 'double approval should fail';
  exception when others then assert sqlerrm = 'sending'; end;
  assert public.finish_invite_request(r.id,a,false);
  result := public.review_invite_request(r.id,'@other:heard.test','approve','unused-token',b);
  assert result->>'code' = 'test-token';
  assert result->>'actor' = '@admin:heard.test';
  assert not public.finish_invite_request(r.id,a,true);
  assert public.finish_invite_request(r.id,b,true);
  result := public.review_invite_request(r.id,'@admin:heard.test','approve','unused-token',a);
  assert result->>'result' = 'invited';
  assert not exists(select 1 from public.invites where code in ('duplicate-token','unused-token'));
  assert public.submit_invite_request('repeat-ip','Overwrite','alex@example.test','A different reason that must not replace an active invite.');
  assert (select status = 'invited' from public.invite_requests where id = r.id);
  update public.invites set expires_at = now() - interval '1 day' where code = 'test-token';
  assert public.submit_invite_request('repeat-ip','Alex','alex@example.test','I missed the invitation and would like to try again.');
  assert (select status = 'pending' and invite_code is null from public.invite_requests where id = r.id);
  select * into r from public.invite_requests where email = 'someone@example.test';
  result := public.review_invite_request(r.id,'@admin:heard.test','decline','unused-token',a);
  assert result->>'result' = 'declined';
  begin
    perform public.review_invite_request(r.id,'@admin:heard.test','approve','unused-token',b);
    raise exception 'declined approval should fail';
  exception when others then assert sqlerrm = 'already_reviewed'; end;
  assert public.submit_invite_request('retry-ip','Retry','retry@example.test','Please invite me to the community.');
  select * into r from public.invite_requests where email = 'retry@example.test';
  perform public.review_invite_request(r.id,'@admin:heard.test','approve','old-token',a);
  update public.invite_requests set attempt_started_at = now() - interval '3 minutes' where id = r.id;
  result := public.review_invite_request(r.id,'@admin:heard.test','approve','unused-token',b);
  assert result->>'code' = 'old-token';
  assert public.finish_invite_request(r.id,b,false);
  update public.invites set created_at = now() - interval '25 hours' where code = 'old-token';
  result := public.review_invite_request(r.id,'@admin:heard.test','approve','renewed-token',a);
  assert result->>'code' = 'renewed-token';
  assert (select uses_left = 0 from public.invites where code = 'old-token');
end;
$$;
reset role;
do $$
begin
  assert not has_table_privilege('anon','public.invite_requests','SELECT');
  assert not has_table_privilege('authenticated','public.invite_requests','INSERT');
  assert not has_function_privilege('anon','public.submit_invite_request(text,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.review_invite_request(uuid,text,text,text,uuid)','EXECUTE');
  assert not has_function_privilege('authenticated','public.finish_invite_request(uuid,uuid,boolean)','EXECUTE');
  assert (select bool_and(relrowsecurity) from pg_class where oid in ('public.invite_requests'::regclass,'public.invite_request_attempts'::regclass));
  assert not exists (select 1 from pg_proc where proname in ('submit_invite_request','review_invite_request','finish_invite_request') and prosecdef);
end;
$$;
rollback;
