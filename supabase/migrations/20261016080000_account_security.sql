create table public.account_security (
  user_id text primary key,
  version bigint not null default 0,
  email text unique,
  phone text unique,
  totp_secret text,
  totp_last_step bigint not null default -1,
  sms_enabled boolean not null default false,
  backup_hashes text[] not null default '{}',
  updated_at timestamptz not null default now(),
  check (not sms_enabled or phone is not null)
);
create table public.security_challenges (
  id uuid primary key,
  user_id text not null references public.account_security(user_id),
  version bigint not null,
  purpose text not null check (purpose in ('email','phone','totp','login_sms','reset','reset_sms','step_sms')),
  code_hash text not null,
  payload text,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index security_challenges_expiry on public.security_challenges(expires_at);
create table public.security_rate_limits (
  bucket text primary key,
  window_start timestamptz not null,
  attempts integer not null
);
create index security_rate_limits_window on public.security_rate_limits(window_start);
alter table public.account_security enable row level security;
alter table public.security_challenges enable row level security;
alter table public.security_rate_limits enable row level security;
revoke all on public.account_security, public.security_challenges, public.security_rate_limits from public, anon, authenticated;
grant all on public.account_security, public.security_challenges, public.security_rate_limits to service_role;

create function public.security_rate_limit(p_bucket text, p_limit integer, p_seconds integer)
returns boolean language plpgsql set search_path = public as $$
declare n integer;
begin
  -- Bounded retention cleanup on activity; no scheduled service or secret needed.
  delete from security_rate_limits where bucket in (select bucket from security_rate_limits where window_start < now() - interval '1 day' limit 100);
  delete from security_challenges where id in (select id from security_challenges where expires_at < now() - interval '1 day' limit 100);
  insert into security_rate_limits(bucket,window_start,attempts) values(p_bucket,now(),1)
  on conflict(bucket) do update set
    attempts = case when security_rate_limits.window_start < now() - make_interval(secs=>p_seconds) then 1 else security_rate_limits.attempts+1 end,
    window_start = case when security_rate_limits.window_start < now() - make_interval(secs=>p_seconds) then now() else security_rate_limits.window_start end
  returning attempts into n;
  return n <= p_limit;
end; $$;

-- Only the service role can submit validated TOTP steps. All proofs are consumed
-- under the account row lock: concurrent requests cannot replay a code or use stale policy.
create function public.security_authorize(p_user text, p_version bigint, p_proof jsonb,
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
  if p_require_mfa and (a.totp_secret is not null or a.sms_enabled) then
    if a.totp_secret is not null and p_proof ? 'totp_step' then
      step := (p_proof->>'totp_step')::bigint;
      valid := step > a.totp_last_step and abs(step-floor(extract(epoch from now())/30)) <= 1;
    elsif p_proof ? 'backup_hash' then
      backup := p_proof->>'backup_hash';
      valid := backup = any(a.backup_hashes);
    elsif a.sms_enabled and p_proof ? 'sms_id' then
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
  if p_change ? 'sms_enabled' then update account_security set sms_enabled=(p_change->>'sms_enabled')::boolean where user_id=p_user; end if;
  if p_change ? 'backup_hashes' then update account_security set backup_hashes=array(select jsonb_array_elements_text(p_change->'backup_hashes')) where user_id=p_user; end if;
  if p_change->>'disable'='true' then update account_security set totp_secret=null,totp_last_step=-1,sms_enabled=false,backup_hashes='{}' where user_id=p_user; end if;
  if p_change <> '{}'::jsonb then
    update account_security set version=version+1,updated_at=now() where user_id=p_user;
    insert into admin_audit(actor,action,target) values(p_user,'security.updated',p_user);
  end if;
  return true;
end; $$;
revoke all on function public.security_rate_limit(text,integer,integer) from public, anon, authenticated;
revoke all on function public.security_authorize(text,bigint,jsonb,boolean,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.security_rate_limit(text,integer,integer) to service_role;
grant execute on function public.security_authorize(text,bigint,jsonb,boolean,uuid,text,jsonb) to service_role;
