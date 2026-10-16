-- Operator authorization is enforced by the heard API before service-role access.
create table public.delivery_providers (
  provider text primary key check (provider in ('resend', 'kudosity')),
  sender text not null,
  encrypted_key text not null,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
create table public.admin_audit (
  id bigint generated always as identity primary key,
  actor text not null,
  action text not null,
  target text not null,
  created_at timestamptz not null default now()
);
create table public.delivery_checks (
  id uuid primary key,
  actor text not null,
  provider text not null check (provider in ('resend', 'kudosity')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'failed', 'unknown')),
  result text,
  created_at timestamptz not null default now()
);
create index delivery_checks_actor_time on public.delivery_checks(actor, created_at desc);
alter table public.delivery_providers enable row level security;
alter table public.admin_audit enable row level security;
alter table public.delivery_checks enable row level security;
revoke all on public.delivery_providers, public.admin_audit, public.delivery_checks from public, anon, authenticated;
grant select, insert, update, delete on public.delivery_providers, public.admin_audit, public.delivery_checks to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Keep the operation and its audit record in one transaction.
create function public.operator_action(p_actor text, p_action text, p_data jsonb)
returns void language plpgsql set search_path = public as $$
declare v_target text; v_count integer;
begin
  if p_action = 'provider.save' then
    v_target := p_data->>'provider';
    perform pg_advisory_xact_lock(hashtext('provider:' || v_target));
    insert into delivery_providers(provider, sender, encrypted_key, enabled)
    values (v_target, p_data->>'sender', coalesce(nullif(p_data->>'encrypted_key', ''),
      (select encrypted_key from delivery_providers where provider = v_target)), (p_data->>'enabled')::boolean)
    on conflict(provider) do update set sender = excluded.sender, encrypted_key = excluded.encrypted_key,
      enabled = excluded.enabled, updated_at = now();
  elsif p_action = 'invite.create' then
    v_target := p_data->>'code';
    insert into invites(code, created_by, uses_left, expires_at)
    values(v_target, p_actor, (p_data->>'uses')::integer, now() + interval '30 days');
  elsif p_action = 'invite.revoke' then
    v_target := p_data->>'code';
    update invites set uses_left = 0 where code = v_target;
    if not found then raise exception 'not_found'; end if;
  elsif p_action = 'report.resolve' then
    v_target := p_data->>'id';
    update reports set resolved_at = now(), resolution = p_data->>'resolution' where id = v_target::bigint and resolved_at is null;
    if not found then raise exception 'not_found'; end if;
  elsif p_action = 'account.lookup' then
    v_target := p_data->>'userId';
  elsif p_action = 'delivery.test' then
    v_target := p_data->>'provider';
    perform pg_advisory_xact_lock(hashtext('delivery-test:' || p_actor));
    select count(*) into v_count from delivery_checks where actor = p_actor and created_at > now() - interval '1 hour';
    if v_count >= 5 then raise exception 'rate_limited'; end if;
    insert into delivery_checks(id, actor, provider) values((p_data->>'id')::uuid, p_actor, v_target);
  else raise exception 'invalid_action';
  end if;
  insert into admin_audit(actor, action, target) values(p_actor, p_action, v_target);
end;
$$;
revoke all on function public.operator_action(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.operator_action(text, text, jsonb) to service_role;
