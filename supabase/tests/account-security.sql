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
