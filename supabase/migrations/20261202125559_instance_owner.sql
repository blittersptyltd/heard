-- The infrastructure operator provisions this singleton. Social registration
-- and the application's service-role key cannot create or transfer ownership.
create schema heard_admin;
revoke all on schema heard_admin from public, anon, authenticated, service_role;

create table heard_admin.primary_owner (
  singleton boolean primary key default true check (singleton),
  id uuid not null unique default gen_random_uuid(),
  display_name text not null check (length(trim(display_name)) between 1 and 100),
  email text not null check (email = lower(trim(email)) and length(email) between 3 and 254),
  issuer text,
  subject text,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (issuer is null and subject is null and activated_at is null)
    or (issuer is not null and length(issuer) > 0 and subject is not null and length(subject) > 0 and activated_at is not null)
  )
);
alter table heard_admin.primary_owner enable row level security;
revoke all on heard_admin.primary_owner from public, anon, authenticated, service_role;
