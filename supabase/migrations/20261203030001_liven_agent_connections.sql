create table public.liven_account_attempts (
 owner_id text primary key, state_hash text not null unique, verifier text not null, expires_at timestamptz not null
);
create table public.liven_account_connections (
 id uuid primary key default gen_random_uuid(), owner_id text unique not null,
 liven_account uuid not null, credentials text not null, expires_at timestamptz not null,
 refresh_lease timestamptz not null default '-infinity'
);
create table public.liven_character_agents (
 connection_id uuid not null references public.liven_account_connections on delete cascade,
 character_id text not null, agent_id text not null unique,
 mode text not null default 'compact' check(mode in ('compact','on-demand')),
 sync_profile boolean not null default false, last_read timestamptz,
 primary key(connection_id, character_id)
);
alter table public.liven_account_attempts enable row level security;
alter table public.liven_account_connections enable row level security;
alter table public.liven_character_agents enable row level security;
revoke all on public.liven_account_attempts, public.liven_account_connections, public.liven_character_agents from public, anon, authenticated;
grant select, insert, update, delete on public.liven_account_attempts, public.liven_account_connections, public.liven_character_agents to service_role;

create function public.connect_liven_account(p_owner text,p_account uuid,p_credentials text,p_expires timestamptz,p_pairs jsonb)
returns void language plpgsql set search_path='' as $$
declare connected_id uuid;
begin
  insert into public.liven_account_connections(owner_id,liven_account,credentials,expires_at)
    values (p_owner,p_account,p_credentials,p_expires) returning id into connected_id;
  insert into public.liven_character_agents(connection_id,character_id,agent_id)
    select connected_id,character_id,agent_id from jsonb_to_recordset(p_pairs) as p(character_id text,agent_id text);
end $$;
revoke all on function public.connect_liven_account(text,uuid,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.connect_liven_account(text,uuid,text,timestamptz,jsonb) to service_role;
