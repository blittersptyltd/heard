alter table public.security_challenges
  drop constraint security_challenges_purpose_check,
  add constraint security_challenges_purpose_check check (
    purpose in ('email','phone','totp','login_sms','reset','reset_sms','step_sms','openid_login','openid_sms')
  );

-- A provider can create a Matrix device before the person completes local MFA.
-- Queue its encrypted credential for logout if the challenge expires unused.
create table public.openid_device_revocations (
  id uuid primary key,
  payload text not null
);
alter table public.openid_device_revocations enable row level security;
revoke all on public.openid_device_revocations from public, anon, authenticated;
grant select, insert, delete on public.openid_device_revocations to service_role;

create function public.openid_challenge_lifecycle() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.used_at is null and old.payload is not null then
      insert into public.openid_device_revocations(id, payload) values (old.id, old.payload)
      on conflict do nothing;
    end if;
    return old;
  end if;
  if new.used_at is not null then new.payload := null; end if;
  return new;
end;
$$;
revoke all on function public.openid_challenge_lifecycle() from public, anon, authenticated;
create trigger openid_login_lifecycle before update of used_at or delete on public.security_challenges
for each row when (old.purpose = 'openid_login') execute function public.openid_challenge_lifecycle();
