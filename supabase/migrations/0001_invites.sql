-- heard service tables: invites and signup rate limiting.
-- Server-only. RLS is enabled with no policies, so anon/authenticated cannot read or write;
-- the heard service uses the service role after validating the caller.

create table public.invites (
  code        text primary key,
  created_by  text,                      -- Matrix user id of the member who issued it; null for operator seeds
  uses_left   integer not null check (uses_left >= 0),
  expires_at  timestamptz,
  created_at  timestamptz not null default now()
);

create table public.signup_attempts (
  id          bigint generated always as identity primary key,
  ip_hash     text not null,
  created_at  timestamptz not null default now()
);
create index signup_attempts_ip_hash_created_at_idx on public.signup_attempts (ip_hash, created_at desc);

alter table public.invites enable row level security;
alter table public.signup_attempts enable row level security;

-- Atomically consume one use of a valid invite. Returns true when consumed.
create or replace function public.consume_invite(p_code text)
returns boolean
language plpgsql
as $$
declare
  updated integer;
begin
  update public.invites
     set uses_left = uses_left - 1
   where code = p_code
     and uses_left > 0
     and (expires_at is null or expires_at > now());
  get diagnostics updated = row_count;
  return updated = 1;
end;
$$;

-- Count attempts from one ip hash inside a window (rate limiting).
create or replace function public.count_signup_attempts(p_ip_hash text, p_since timestamptz)
returns integer
language sql
stable
as $$
  select count(*)::integer from public.signup_attempts where ip_hash = p_ip_hash and created_at >= p_since;
$$;

-- PostgREST exposes functions to anon/authenticated by default: revoke, service role only.
revoke all on function public.consume_invite(text) from public, anon, authenticated;
revoke all on function public.count_signup_attempts(text, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_invite(text) to service_role;
grant execute on function public.count_signup_attempts(text, timestamptz) to service_role;

-- Explicit table grants: migrations run as the Supabase admin role, so default
-- privileges for `postgres` do not apply. Service role only; anon/authenticated get nothing.
revoke all on table public.invites, public.signup_attempts from public, anon, authenticated;
grant select, insert, update, delete on table public.invites to service_role;
grant select, insert, delete on table public.signup_attempts to service_role;
grant usage, select on all sequences in schema public to service_role;
