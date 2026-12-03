alter table public.account_security
  add column email_enabled boolean not null default false,
  add check (not email_enabled or email is not null);

alter table public.security_challenges
  drop constraint security_challenges_purpose_check,
  add constraint security_challenges_purpose_check check (
    purpose in ('email','phone','totp','login_sms','reset','reset_sms','step_sms','openid_login','openid_sms',
                'emailFactor','login_email','step_email')
  );

-- Preserve the existing service-role-only grants and atomic proof consumption.
create or replace function public.security_authorize(p_user text, p_version bigint, p_proof jsonb,
  p_require_mfa boolean, p_challenge uuid, p_hash text, p_change jsonb)
returns boolean language plpgsql set search_path = public as $$
declare a account_security%rowtype; c security_challenges%rowtype; s security_challenges%rowtype;
  valid boolean := false; step bigint; backup text;
begin
  select * into a from account_security where user_id=p_user for update;
  if not found or a.version<>p_version then return false; end if;
  if p_challenge is not null then
    select * into c from security_challenges where id=p_challenge and user_id=p_user for update;
    if not found or c.used_at is not null or c.expires_at<=now() or c.attempts>=5 or c.version<>a.version then return false; end if;
    update security_challenges set attempts=attempts+1 where id=c.id;
    if c.code_hash is distinct from p_hash then return false; end if;
  end if;
  if p_require_mfa and (a.totp_secret is not null or a.sms_enabled or a.email_enabled) then
    if a.totp_secret is not null and p_proof ? 'totp_step' then
      step := (p_proof->>'totp_step')::bigint;
      valid := step > a.totp_last_step and abs(step-floor(extract(epoch from now())/30)) <= 1;
    elsif p_proof ? 'backup_hash' then
      backup := p_proof->>'backup_hash';
      valid := backup = any(a.backup_hashes);
    elsif a.email_enabled and p_proof ? 'email_id' and p_challenge is null
          and p_proof->>'email_purpose' in ('login_email','step_email') then
      select * into s from security_challenges where id=(p_proof->>'email_id')::uuid and user_id=p_user for update;
      if found and s.purpose=(p_proof->>'email_purpose') and s.version=a.version and s.used_at is null and s.expires_at>now() and s.attempts<5 then
        update security_challenges set attempts=attempts+1 where id=s.id;
        valid := s.code_hash=p_proof->>'email_hash';
      end if;
    elsif a.sms_enabled and p_proof ? 'sms_id' and p_proof->>'sms_purpose' in ('step_sms','login_sms','reset_sms','openid_sms') then
      select * into s from security_challenges where id=(p_proof->>'sms_id')::uuid and user_id=p_user for update;
      if found and s.purpose=(p_proof->>'sms_purpose') and s.version=a.version and s.used_at is null and s.expires_at>now() and s.attempts<5 then
        update security_challenges set attempts=attempts+1 where id=s.id;
        valid := s.code_hash=p_proof->>'sms_hash';
      end if;
    end if;
    if valid is not true then return false; end if;
  end if;
  if step is not null then update account_security set totp_last_step=step where user_id=p_user; end if;
  if backup is not null then update account_security set backup_hashes=array_remove(backup_hashes,backup) where user_id=p_user; end if;
  if s.id is not null then update security_challenges set used_at=now() where id=s.id; end if;
  if c.id is not null then update security_challenges set used_at=now() where id=c.id; end if;
  if p_change ? 'email' then update account_security set email=p_change->>'email' where user_id=p_user; end if;
  if p_change ? 'phone' then update account_security set phone=p_change->>'phone' where user_id=p_user; end if;
  if p_change ? 'totp_secret' then update account_security set totp_secret=p_change->>'totp_secret',totp_last_step=(p_change->>'totp_step')::bigint where user_id=p_user; end if;
  if p_change ? 'email_enabled' then update account_security set email_enabled=(p_change->>'email_enabled')::boolean where user_id=p_user; end if;
  if p_change ? 'sms_enabled' then update account_security set sms_enabled=(p_change->>'sms_enabled')::boolean where user_id=p_user; end if;
  if p_change ? 'backup_hashes' then update account_security set backup_hashes=array(select jsonb_array_elements_text(p_change->'backup_hashes')) where user_id=p_user; end if;
  if p_change->>'disable'='true' then update account_security set totp_secret=null,totp_last_step=-1,sms_enabled=false,email_enabled=false,backup_hashes='{}' where user_id=p_user; end if;
  if p_change <> '{}'::jsonb then
    update account_security set version=version+1,updated_at=now() where user_id=p_user;
    insert into admin_audit(actor,action,target) values(p_user,'security.updated',p_user);
  end if;
  return true;
end; $$;
