-- Security alerts contain device metadata only. Approval and keys stay in Matrix.
alter table public.push_subscriptions add column device_id text;

create table public.device_approval_requests (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  device_id text not null,
  display_name text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  resolved_at timestamptz,
  unique (user_id, device_id)
);
alter table public.device_approval_requests enable row level security;
revoke all on public.device_approval_requests from public, anon, authenticated;
grant all on public.device_approval_requests to service_role;

-- Retries cannot extend a pending request or generate another push identity.
create function public.request_device_approval(p_user text, p_device text, p_name text)
returns setof public.device_approval_requests language plpgsql set search_path = public as $$
begin
  delete from device_approval_requests where id in
    (select id from device_approval_requests where expires_at < now() - interval '1 day' limit 100);
  return query
    insert into device_approval_requests (user_id, device_id, display_name)
    values (p_user, p_device, p_name)
    on conflict (user_id, device_id) do update set
      id = case when device_approval_requests.expires_at <= now() then gen_random_uuid() else device_approval_requests.id end,
      created_at = case when device_approval_requests.expires_at <= now() then now() else device_approval_requests.created_at end,
      resolved_at = case when device_approval_requests.expires_at <= now() then null else device_approval_requests.resolved_at end,
      expires_at = case when device_approval_requests.expires_at <= now() then now() + interval '10 minutes' else device_approval_requests.expires_at end
    returning *;
end;
$$;
revoke all on function public.request_device_approval(text,text,text) from public, anon, authenticated;
grant execute on function public.request_device_approval(text,text,text) to service_role;
