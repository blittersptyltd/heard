-- Codes authorize one independent AI identity; retries are bound to the same credentials.
create table public.persona_registrations (
  code_hash text primary key,
  created_by text not null,
  expires_at timestamptz not null default now() + interval '7 days',
  username text unique,
  credential_hash text,
  created_at timestamptz not null default now()
);
alter table public.persona_registrations enable row level security;
revoke all on public.persona_registrations from anon, authenticated;
grant select, insert, update on public.persona_registrations to service_role;
create function public.claim_persona_code(p_code_hash text, p_username text, p_credential_hash text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update persona_registrations set username = p_username, credential_hash = p_credential_hash
  where code_hash = p_code_hash and expires_at > now()
    and (username is null or (username = p_username and credential_hash = p_credential_hash));
  return found;
exception when unique_violation then return false;
end;
$$;
revoke all on function public.claim_persona_code(text,text,text) from public, anon, authenticated;
grant execute on function public.claim_persona_code(text,text,text) to service_role;
