-- Server-only queue. Matrix operator authorization is checked before service-role access.
create table public.invite_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  email text not null unique check (email = lower(trim(email)) and length(email) <= 254),
  reason text not null check (length(reason) between 10 and 2000),
  status text not null default 'pending' check (status in ('pending','sending','failed','invited','declined')),
  created_at timestamptz not null default now(),
  reviewed_by text,
  reviewed_at timestamptz,
  invite_code text references public.invites(code),
  attempt_id uuid,
  attempt_started_at timestamptz,
  sent_at timestamptz
);
create index invite_requests_status_created_idx on public.invite_requests(status, created_at);
create index invite_requests_invite_code_idx on public.invite_requests(invite_code);
create table public.invite_request_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index invite_request_attempts_ip_time_idx on public.invite_request_attempts(ip_hash, created_at);
create index invite_request_attempts_time_idx on public.invite_request_attempts(created_at);
alter table public.invite_requests enable row level security;
alter table public.invite_request_attempts enable row level security;
revoke all on public.invite_requests, public.invite_request_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.invite_requests, public.invite_request_attempts to service_role;
grant usage, select on sequence public.invite_request_attempts_id_seq to service_role;

-- Serialize each IP's quota and deduplicate emails without exposing an existing application.
create function public.submit_invite_request(p_ip_hash text, p_name text, p_email text, p_reason text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('invite-request:' || p_ip_hash, 0));
  delete from public.invite_request_attempts where created_at < now() - interval '1 day';
  if (select count(*) from public.invite_request_attempts where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from public.invite_request_attempts where ip_hash = p_ip_hash) >= 10 then
    return false;
  end if;
  insert into public.invite_request_attempts(ip_hash) values(p_ip_hash);
  insert into public.invite_requests(name, email, reason)
    values(trim(p_name), lower(trim(p_email)), trim(p_reason))
    on conflict (email) do update set name = excluded.name, reason = excluded.reason,
      status = 'pending', created_at = now(), reviewed_by = null, reviewed_at = null,
      invite_code = null, attempt_id = null, attempt_started_at = null, sent_at = null
    -- A missed/expired invitation may be requested again. Active requests and decisions
    -- cannot be overwritten by someone merely knowing the applicant's email address.
    where invite_requests.status = 'invited' and exists (
      select 1 from public.invites i where i.code = invite_requests.invite_code
        and i.uses_left > 0 and i.expires_at <= now()
    );
  return true;
end;
$$;

-- A lease prevents double approval/sending. The invitation and review audit are committed
-- before email delivery. Retries inside the provider's 24-hour window reuse the same token.
create function public.review_invite_request(p_id uuid, p_actor text, p_action text, p_token text, p_attempt uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r public.invite_requests; v_invite public.invites; v_code text;
begin
  select * into r from public.invite_requests where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_action = 'decline' then
    if r.status = 'declined' then return jsonb_build_object('result','declined'); end if;
    if r.status <> 'pending' then raise exception 'already_reviewed'; end if;
    update public.invite_requests set status = 'declined', reviewed_by = p_actor, reviewed_at = now() where id = p_id;
    insert into public.admin_audit(actor,action,target) values(p_actor,'invite-request.decline',p_id::text);
    return jsonb_build_object('result','declined');
  end if;
  if p_action <> 'approve' then raise exception 'invalid_action'; end if;
  if r.status = 'invited' then return jsonb_build_object('result','invited'); end if;
  if r.status = 'declined' then raise exception 'already_reviewed'; end if;
  if r.status = 'sending' and r.attempt_started_at > now() - interval '2 minutes' then raise exception 'sending'; end if;
  if r.invite_code is not null then
    select * into v_invite from public.invites where code = r.invite_code;
    -- Reuse even a consumed link in the short retry window: Resend replays the original
    -- response, avoiding a second registration when its first response was lost.
    if v_invite.created_at > now() - interval '23 hours' then v_code := r.invite_code; end if;
  end if;
  if v_code is null then
    if r.invite_code is not null then update public.invites set uses_left = 0 where code = r.invite_code; end if;
    v_code := p_token;
    insert into public.invites(code, created_by, uses_left, expires_at)
      values(v_code, coalesce(r.reviewed_by, p_actor), 1, now() + interval '7 days');
  end if;
  update public.invite_requests set status = 'sending', reviewed_by = coalesce(reviewed_by,p_actor),
    reviewed_at = coalesce(reviewed_at,now()), invite_code = v_code,
    attempt_id = p_attempt, attempt_started_at = now() where id = p_id;
  insert into public.admin_audit(actor,action,target) values(p_actor,'invite-request.approve',p_id::text);
  return jsonb_build_object('result','send','email',r.email,'code',v_code,'actor',coalesce(r.reviewed_by,p_actor));
end;
$$;
create function public.finish_invite_request(p_id uuid, p_attempt uuid, p_sent boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_actor text;
begin
  update public.invite_requests set status = case when p_sent then 'invited' else 'failed' end,
    sent_at = case when p_sent then now() else null end
    where id = p_id and attempt_id = p_attempt and status = 'sending' returning reviewed_by into v_actor;
  if not found then return false; end if;
  insert into public.admin_audit(actor,action,target)
    values(v_actor, case when p_sent then 'invite-request.sent' else 'invite-request.send-failed' end,p_id::text);
  return true;
end;
$$;
revoke all on function public.submit_invite_request(text,text,text,text), public.review_invite_request(uuid,text,text,text,uuid), public.finish_invite_request(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.submit_invite_request(text,text,text,text), public.review_invite_request(uuid,text,text,text,uuid), public.finish_invite_request(uuid,uuid,boolean) to service_role;
