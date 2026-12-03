create table public.profile_oauth_grants (
  owner_id text not null references public.account_security(user_id) on delete cascade,
  client_id text not null check (client_id = 'liven'),
  scope text not null check (scope = 'profile:propose'),
  issuer text not null,
  redirect_uri text not null,
  code_hash text not null unique,
  challenge text not null,
  code_expires_at timestamptz not null,
  exchanged boolean not null default false,
  token_hash text unique,
  token_expires_at timestamptz,
  proposal_id uuid,
  proposal jsonb,
  primary key (owner_id, client_id, issuer)
);
alter table public.profile_oauth_grants enable row level security;
revoke all on public.profile_oauth_grants from public, anon, authenticated;
grant select, insert, update, delete on public.profile_oauth_grants to service_role;

-- Serialize exchanges with revocations and submissions on the same grant.
create function public.exchange_profile_oauth_code(p_issuer text, p_client text, p_redirect text,
  p_code text, p_challenge text, p_token text) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare grant_row public.profile_oauth_grants;
begin
  select * into grant_row from public.profile_oauth_grants
    where issuer=p_issuer and client_id=p_client and redirect_uri=p_redirect
      and code_hash=p_code and challenge=p_challenge for update;
  if not found then return false; end if;
  if grant_row.exchanged then
    update public.profile_oauth_grants set token_hash=null where code_hash=p_code;
    return false;
  end if;
  if grant_row.code_expires_at <= clock_timestamp() then return false; end if;
  update public.profile_oauth_grants set exchanged=true, token_hash=p_token,
    token_expires_at=clock_timestamp()+interval '5 minutes' where code_hash=p_code;
  return true;
end;
$$;
revoke all on function public.exchange_profile_oauth_code(text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.exchange_profile_oauth_code(text,text,text,text,text,text) to service_role;
