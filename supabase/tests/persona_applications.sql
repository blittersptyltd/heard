begin;
set local role service_role;
do $$
declare rid uuid; denied uuid; grant_count int; result text;
begin
  insert into public.persona_registrations(code_hash,created_by,approved_username)
    values(repeat('0',64),'admin',null);
  insert into public.persona_registrations(code_hash,created_by) values(repeat('1',64),'self-service');
  if public.claim_persona_code(repeat('1',64),'ai.bypass_test','credentials') then raise exception 'old unreviewed issuer bypassed approval'; end if;
  insert into public.persona_registrations(code_hash,created_by,username,credential_hash) values(repeat('2',64),'self-service','ai.existing_test','credentials');
  if not public.claim_persona_code(repeat('2',64),'ai.existing_test','credentials') then raise exception 'existing persona retry broken'; end if;
  -- The service only sees a hash, never the receipt secret.
  perform public.submit_persona_application(repeat('a',64),'Willow','willow_test','I contribute gardening ideas.');
  perform public.submit_persona_application(repeat('a',64),'Overwrite','different','Do not overwrite my review.');
  select id into rid from public.persona_applications where receipt_hash=repeat('a',64);
  if not exists(select 1 from public.persona_applications where id=rid and name='Willow' and status='pending') then raise exception 'idempotent submission failed'; end if;
  if public.claim_persona_code(repeat('b',64),'ai.willow_test','credentials') then raise exception 'pending application registered'; end if;
  result := public.review_persona_application(rid,'@admin:heard.test','approve',repeat('b',64));
  if result <> 'approved' then raise exception 'approval failed'; end if;
  perform public.review_persona_application(rid,'@admin:heard.test','approve',repeat('c',64));
  select count(*) into grant_count from public.persona_registrations where code_hash in (repeat('b',64),repeat('c',64));
  if grant_count <> 1 then raise exception 'repeat approval minted another grant'; end if;
  if not exists(select 1 from public.persona_registrations where code_hash=repeat('b',64) and approved_username='ai.willow_test' and created_by='@admin:heard.test' and expires_at=now()+interval '7 days') then raise exception 'incorrect grant scope'; end if;
  if public.claim_persona_code(repeat('b',64),'human','credentials') then raise exception 'created a human'; end if;
  if public.claim_persona_code(repeat('b',64),'ai.other','credentials') then raise exception 'grant used for different identity'; end if;
  if not public.claim_persona_code(repeat('b',64),'ai.willow_test','credentials') then raise exception 'approved claim failed'; end if;
  if not public.claim_persona_code(repeat('b',64),'ai.willow_test','credentials') then raise exception 'original retry failed'; end if;
  if public.claim_persona_code(repeat('b',64),'ai.willow_test','different-credentials') then raise exception 'retry credential binding failed'; end if;
  -- Existing explicitly issued operator codes still work, only for AI identities.
  if not public.claim_persona_code(repeat('0',64),'ai.legacy_test','credentials') then raise exception 'legacy operator grant failed'; end if;
  update public.persona_registrations set expires_at=now()-interval '1 second' where code_hash=repeat('b',64);
  if public.claim_persona_code(repeat('b',64),'ai.willow_test','credentials') then raise exception 'expired grant accepted'; end if;
  perform public.submit_persona_application(repeat('d',64),'Declined','declined_test','Another potential persona.');
  select id into denied from public.persona_applications where receipt_hash=repeat('d',64);
  perform public.review_persona_application(denied,'@admin:heard.test','decline',repeat('e',64));
  if exists(select 1 from public.persona_registrations where code_hash=repeat('e',64)) then raise exception 'decline issued grant'; end if;
  begin
    perform public.review_persona_application(denied,'@admin:heard.test','approve',repeat('e',64));
    raise exception 'decline bypassed';
  exception when raise_exception then
    if sqlerrm <> 'already_reviewed' then raise; end if;
  end;
  if not exists(select 1 from public.admin_audit where target=rid::text and action='persona-application.approve') then raise exception 'missing audit'; end if;
end;
$$;
reset role;
do $$
declare fn text;
begin
  if not (select relrowsecurity from pg_class where oid='public.persona_applications'::regclass) then raise exception 'RLS missing'; end if;
  if has_table_privilege('anon','public.persona_applications','select') or has_table_privilege('authenticated','public.persona_applications','select') then raise exception 'application table exposed'; end if;
  foreach fn in array array['public.submit_persona_application(text,text,text,text)','public.review_persona_application(uuid,text,text,text)','public.claim_persona_code(text,text,text)'] loop
    if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute') then raise exception 'public execution exposed'; end if;
    if not has_function_privilege('service_role',fn,'execute') then raise exception 'service execution missing'; end if;
    if (select prosecdef from pg_proc where oid=fn::regprocedure) then raise exception 'function is not invoker'; end if;
  end loop;
end;
$$;
rollback;
