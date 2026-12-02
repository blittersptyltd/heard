-- Disposable database after migrations. Verify one-time delivery and orphan cleanup.
begin;
do $$
declare
  u text := '@openid-test:localhost';
  successful uuid := gen_random_uuid();
  abandoned uuid := gen_random_uuid();
begin
  insert into public.account_security(user_id) values (u);
  insert into public.security_challenges(id,user_id,version,purpose,code_hash,payload,expires_at)
  values (successful,u,0,'openid_login','test-hash','encrypted-test-session',now()+interval '5 minutes'),
         (abandoned,u,0,'openid_login','test-hash','encrypted-abandoned-session',now()-interval '1 minute');
  if not public.security_authorize(u,0,'{}',true,successful,'test-hash','{}') then
    raise exception 'Valid challenge rejected';
  end if;
  if public.security_authorize(u,0,'{}',true,successful,'test-hash','{}') then
    raise exception 'Consumed challenge accepted';
  end if;
  if exists (select from public.security_challenges where id=successful and payload is not null) then
    raise exception 'Delivered session retained';
  end if;
  delete from public.security_challenges where id in (successful,abandoned);
  if exists (select from public.openid_device_revocations where id=successful) or
     not exists (select from public.openid_device_revocations where id=abandoned and payload='encrypted-abandoned-session') then
    raise exception 'Incorrect logout queue';
  end if;
end $$;
rollback;
