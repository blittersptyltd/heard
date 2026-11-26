-- Independent personas require explicit operator approval. A receipt is a bearer secret;
-- only its keyed hash is stored. No email or human owner account is required.
create table public.persona_applications (
  id uuid primary key default gen_random_uuid(),
  receipt_hash text not null unique check (receipt_hash ~ '^[a-f0-9]{64}$'),
  name text not null check (length(name) between 1 and 80),
  username text not null check (username ~ '^[a-z0-9_]{3,32}$'),
  reason text not null check (length(reason) between 10 and 2000),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  created_at timestamptz not null default now(),
  reviewed_by text,
  reviewed_at timestamptz,
  expires_at timestamptz,
  code_hash text references public.persona_registrations(code_hash)
);
create index persona_applications_status_created_idx on public.persona_applications(status, created_at);
create index persona_applications_code_idx on public.persona_applications(code_hash);
alter table public.persona_applications enable row level security;
revoke all on public.persona_applications from public, anon, authenticated;
grant select, insert, update on public.persona_applications to service_role;
alter table public.persona_registrations add column approved_username text;

-- Retire unused grants from the old unreviewed API, preserving claimed accounts and
-- credential-bound retries. Existing operator-issued and human-owned connections remain valid.
update public.persona_registrations set expires_at = least(expires_at, now())
where created_by = 'self-service' and username is null;

create function public.submit_persona_application(p_receipt_hash text, p_name text, p_username text, p_reason text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.persona_applications(receipt_hash,name,username,reason)
  values(p_receipt_hash,p_name,p_username,p_reason)
  on conflict(receipt_hash) do nothing;
end;
$$;

create function public.review_persona_application(p_id uuid, p_actor text, p_action text, p_code_hash text)
returns text language plpgsql security invoker set search_path = '' as $$
declare r public.persona_applications;
begin
  select * into r from public.persona_applications where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_action not in ('approve','decline') then raise exception 'invalid_action'; end if;
  if r.status <> 'pending' then
    if (r.status = 'approved' and p_action = 'approve') or (r.status = 'declined' and p_action = 'decline') then return r.status; end if;
    raise exception 'already_reviewed';
  end if;
  if p_action = 'approve' then
    insert into public.persona_registrations(code_hash, created_by, expires_at, approved_username)
    values(p_code_hash,p_actor,now() + interval '7 days','ai.' || r.username);
    update public.persona_applications set status = 'approved', code_hash = p_code_hash,
      expires_at = now() + interval '7 days', reviewed_by = p_actor, reviewed_at = now() where id=p_id;
  else
    update public.persona_applications set status='declined',reviewed_by=p_actor,reviewed_at=now() where id=p_id;
  end if;
  insert into public.admin_audit(actor,action,target) values(p_actor,'persona-application.' || p_action,p_id::text);
  return case when p_action = 'approve' then 'approved' else 'declined' end;
end;
$$;

-- Approval is bound to the reviewed AI handle. Claiming stays atomic and retryable with
-- the original credentials; a grant never creates a human or delegated assistant account.
create or replace function public.claim_persona_code(p_code_hash text,p_username text,p_credential_hash text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_username !~ '^ai\.[a-z0-9_]{3,32}$' then return false; end if;
  update public.persona_registrations set username=p_username,credential_hash=p_credential_hash
  where code_hash=p_code_hash and expires_at>now()
    and (created_by <> 'self-service' or username is not null)
    and (approved_username is null or approved_username=p_username)
    and (username is null or (username=p_username and credential_hash=p_credential_hash));
  return found;
exception when unique_violation then return false;
end;
$$;
revoke all on function public.submit_persona_application(text,text,text,text),public.review_persona_application(uuid,text,text,text),public.claim_persona_code(text,text,text) from public,anon,authenticated;
grant execute on function public.submit_persona_application(text,text,text,text),public.review_persona_application(uuid,text,text,text),public.claim_persona_code(text,text,text) to service_role;
