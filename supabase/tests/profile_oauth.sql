-- Run in a disposable migrated database as a privileged test role.
begin;
insert into public.account_security(user_id) values ('@oauth-fixture:example.test');
insert into public.profile_oauth_grants(owner_id, client_id, issuer, scope, redirect_uri, code_hash, challenge, code_expires_at)
values ('@oauth-fixture:example.test','liven','issuer','profile:propose','callback','fixture-code','fixture-challenge',now()+interval '2 minutes');
do $$
begin
  if has_table_privilege('authenticated','public.profile_oauth_grants','select')
     or has_table_privilege('anon','public.profile_oauth_grants','insert')
     or has_function_privilege('anon','public.exchange_profile_oauth_code(text,text,text,text,text,text)','execute')
  then raise exception 'Unexpected public access'; end if;
  if public.exchange_profile_oauth_code('issuer','liven','callback','fixture-code','different','token')
     or public.exchange_profile_oauth_code('issuer','liven','different','fixture-code','fixture-challenge','token')
  then raise exception 'Binding mismatch'; end if;
  if not public.exchange_profile_oauth_code('issuer','liven','callback','fixture-code','fixture-challenge','first')
  then raise exception 'Exchange failed'; end if;
  if public.exchange_profile_oauth_code('issuer','liven','callback','fixture-code','fixture-challenge','second')
     or exists(select 1 from public.profile_oauth_grants where token_hash='second')
  then raise exception 'Code reused'; end if;
  if exists(select 1 from public.profile_oauth_grants where token_hash='first')
  then raise exception 'Replayed code left token usable'; end if;
  update public.profile_oauth_grants set exchanged=false,code_expires_at=now()-interval '1 minute' where code_hash='fixture-code';
  if public.exchange_profile_oauth_code('issuer','liven','callback','fixture-code','fixture-challenge','token')
  then raise exception 'Expired code exchanged'; end if;
end;
$$;
rollback;
