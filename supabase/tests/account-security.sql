-- Run against the local database after migrations. Assertions roll back test data.
begin;
do $$
declare u text := '@security-test:heardme.app'; c uuid := '00000000-0000-4000-8000-000000000001'; n bigint;
begin
insert into account_security(user_id,totp_secret,backup_hashes) values(u,'encrypted',array['backup']);
insert into security_challenges(id,user_id,version,purpose,code_hash,expires_at) values(c,u,0,'reset','correct',now()+interval '10 minutes');
if security_authorize(u,0,'{}',true,c,'correct','{}') then raise exception 'MFA bypass'; end if;
if security_authorize(u,0,'{"backup_hash":null}',true,c,'correct','{}') then raise exception 'NULL proof bypass'; end if;
if security_authorize(u,0,'{"backup_hash":"backup"}',true,c,null,'{}') then raise exception 'NULL code bypass'; end if;
if security_authorize(u,0,'{"backup_hash":"backup"}',true,c,'wrong','{}') then raise exception 'Wrong code accepted'; end if;
if not security_authorize(u,0,'{"backup_hash":"backup"}',true,c,'correct','{}') then raise exception 'Valid proofs rejected'; end if;
if security_authorize(u,0,'{"backup_hash":"backup"}',true,null,null,'{}') then raise exception 'Backup replay'; end if;
if security_authorize(u,0,'{}',false,c,'correct','{}') then raise exception 'Challenge replay'; end if;
n := floor(extract(epoch from now())/30);
if not security_authorize(u,0,jsonb_build_object('totp_step',n),true,null,null,'{}') then raise exception 'TOTP rejected'; end if;
if security_authorize(u,0,jsonb_build_object('totp_step',n),true,null,null,'{}') then raise exception 'TOTP replay'; end if;
if security_authorize(u,1,'{}',false,null,null,'{}') then raise exception 'Stale policy accepted'; end if;
if not security_rate_limit('test',1,900) or security_rate_limit('test',1,900) then raise exception 'Rate limiter failed'; end if;
if has_function_privilege('anon','security_authorize(text,bigint,jsonb,boolean,uuid,text,jsonb)','execute') then raise exception 'Public RPC access'; end if;
raise notice 'Security transaction assertions passed';
end $$;
rollback;

begin;
do $$
declare
  u text := '@email-code-test:example.test';
  c uuid := gen_random_uuid();
  reset_id uuid := gen_random_uuid();
  proof jsonb;
begin
  insert into account_security(user_id, email, email_enabled) values(u, 'email-code@example.test', true);
  insert into security_challenges(id,user_id,version,purpose,code_hash,expires_at)
    values(c,u,0,'login_email','correct',now()+interval '10 minutes'),
          (reset_id,u,0,'reset','reset-code',now()+interval '10 minutes');
  proof := jsonb_build_object('email_id',c,'email_hash','correct','email_purpose','login_email');
  if security_authorize(u,0,'{}',true,null,null,'{}') then raise exception 'Missing email proof accepted'; end if;
  if security_authorize(u,0,proof || '{"email_purpose":"step_email"}',true,null,null,'{}') then raise exception 'Wrong purpose accepted'; end if;
  if security_authorize(u,0,proof,true,reset_id,'reset-code','{"password_reset":true}') then raise exception 'Same inbox used for recovery'; end if;
  if not security_authorize(u,0,proof,true,null,null,'{}') then raise exception 'Valid email code rejected'; end if;
  if security_authorize(u,0,proof,true,null,null,'{}') then raise exception 'Email code reused'; end if;
end $$;
rollback;
