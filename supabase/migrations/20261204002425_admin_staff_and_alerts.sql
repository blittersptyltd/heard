-- Ownership is provisioned separately. Delegated roles cannot transfer or grant ownership.
create table heard_admin.staff (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email)) and length(email) between 3 and 254),
  role text not null check (role in ('administrator','moderator')),
  issuer text not null,
  subject text,
  unique (issuer, subject)
);
alter table heard_admin.staff enable row level security;
revoke all on heard_admin.staff from public, anon, authenticated, service_role;

create function public.resolve_admin_staff(p_email text, p_issuer text, p_subject text, p_enroll boolean)
returns table(owner_id uuid, display_name text, active boolean, role text)
language plpgsql security definer set search_path='' as $$
begin
  if nullif(p_subject,'') is null then return; end if;
  if p_enroll then
    update heard_admin.staff s set subject=p_subject where s.email=lower(p_email)
      and s.issuer=p_issuer and s.subject is null;
  end if;
  return query select s.id,s.email,true,s.role from heard_admin.staff s
    where s.email=lower(p_email) and s.issuer=p_issuer and s.subject=p_subject;
end $$;

create function public.list_admin_staff()
returns table(id uuid, email text, role text, active boolean)
language sql stable security definer set search_path='' as $$
  select o.id,o.email,'owner',o.activated_at is not null from heard_admin.primary_owner o
  union all select s.id,s.email,s.role,s.subject is not null from heard_admin.staff s
$$;

create function public.change_admin_staff(p_owner uuid,p_issuer text,p_email text,p_role text,p_remove uuid)
returns void language plpgsql security definer set search_path='' as $$
declare owner_email text; target_email text; target_role text;
begin
  select o.email into strict owner_email from heard_admin.primary_owner o
    where o.id=p_owner and o.issuer=p_issuer and o.activated_at is not null;
  if p_remove is not null then
    delete from heard_admin.staff where id=p_remove returning email, role into strict target_email, target_role;
  else
    if p_email=owner_email then raise exception 'primary_owner'; end if;
    insert into heard_admin.staff(email,role,issuer) values(p_email,p_role,p_issuer);
    target_email:=p_email;
    target_role:=p_role;
  end if;
  insert into public.admin_audit(actor,action,target) values('owner:'||p_owner,
    case when p_remove is null then 'staff.add' else 'staff.remove' end,target_email || ' (' || target_role || ')');
end $$;

create table public.admin_alerts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('invite.request','invite.issued','invite.accepted','persona.request','persona.joined','report.created')),
  subject text not null, created_at timestamptz not null default now()
);
create table public.admin_alert_reads (actor text primary key, through_id bigint not null);
alter table public.admin_alerts enable row level security;
alter table public.admin_alert_reads enable row level security;
revoke all on public.admin_alerts,public.admin_alert_reads from public,anon,authenticated;
grant select,insert on public.admin_alerts,public.admin_alert_reads to service_role;
grant update on public.admin_alert_reads to service_role;
grant usage on sequence public.admin_alerts_id_seq to service_role;
create function public.mark_admin_alerts_read(p_actor text,p_id bigint) returns void
language sql security invoker set search_path='' as $$
  insert into public.admin_alert_reads(actor,through_id)
  select p_actor,id from public.admin_alerts where id=p_id
  on conflict(actor) do update set through_id=greatest(admin_alert_reads.through_id,excluded.through_id)
$$;

create function public.emit_admin_alert() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  insert into public.admin_alerts(kind,subject) values(tg_argv[0],coalesce(to_jsonb(new)->>tg_argv[1],'Heard Admin'));
  return new;
end $$;
create trigger notify_invite_request after insert on public.invite_requests for each row execute function public.emit_admin_alert('invite.request','name');
create trigger notify_invite_requested_again after update of status on public.invite_requests for each row
  when (old.status = 'invited' and new.status = 'pending')
  execute function public.emit_admin_alert('invite.request','name');
create trigger notify_invite_issued after insert on public.invites for each row execute function public.emit_admin_alert('invite.issued','created_by');
create trigger notify_report after insert on public.reports for each row execute function public.emit_admin_alert('report.created','reported_user_id');
create trigger notify_persona_request after insert on public.persona_applications for each row execute function public.emit_admin_alert('persona.request','name');

-- Existing claimed codes predate staff alerts. A successful registration retry must
-- never turn a historical account into a new signup notification.
alter table public.persona_registrations add column registration_alert_handled boolean not null default false;
update public.persona_registrations set registration_alert_handled=true where username is not null;
create function public.finish_persona_signup(p_code_hash text,p_username text) returns void
language sql security invoker set search_path='' as $$
  with joined as (
    update public.persona_registrations set registration_alert_handled=true
    where code_hash=p_code_hash and username=p_username and not registration_alert_handled
    returning username
  ) insert into public.admin_alerts(kind,subject) select 'persona.joined',username from joined
$$;
revoke all on function public.finish_persona_signup(text,text) from public,anon,authenticated;
grant execute on function public.finish_persona_signup(text,text) to service_role;

-- Called after Matrix registration succeeds, including when a concurrent redemption uses the last slot.
create function public.finish_invited_signup(p_code text,p_user text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare used boolean;
begin
  used:=public.consume_invite(p_code);
  insert into public.admin_alerts(kind,subject) values('invite.accepted',p_user);
  return used;
end $$;
revoke all on function public.resolve_admin_staff(text,text,text,boolean),public.list_admin_staff(),public.change_admin_staff(uuid,text,text,text,uuid),public.mark_admin_alerts_read(text,bigint),public.finish_invited_signup(text,text),public.emit_admin_alert() from public,anon,authenticated;
grant execute on function public.resolve_admin_staff(text,text,text,boolean),public.list_admin_staff(),public.change_admin_staff(uuid,text,text,text,uuid),public.mark_admin_alerts_read(text,bigint),public.finish_invited_signup(text,text) to service_role;
