begin;
insert into heard_admin.primary_owner (display_name,email,issuer,subject,activated_at)
values ('Fixture owner','owner@example.test','fixture-issuer','owner-sub',now())
on conflict(singleton) do update set email=excluded.email, issuer=excluded.issuer,
 subject=excluded.subject, activated_at=excluded.activated_at;
set local role service_role;
do $$
declare owner_id uuid; member_id uuid; alert_id bigint;
begin
  select id into strict owner_id from public.list_admin_staff() where role='owner';
  assert not has_function_privilege('authenticated','public.change_admin_staff(uuid,text,text,text,uuid)','execute');
  assert not has_table_privilege('anon','public.admin_alerts','select');
  assert not has_schema_privilege('service_role','heard_admin','usage');
  perform public.change_admin_staff(owner_id,'fixture-issuer','moderator@example.test','moderator',null);
  assert not exists(select 1 from public.resolve_admin_staff('moderator@example.test','fixture-issuer','user-sub',false));
  assert not exists(select 1 from public.resolve_admin_staff('moderator@example.test','other-issuer','user-sub',true));
  select s.owner_id into strict member_id from public.resolve_admin_staff('moderator@example.test','fixture-issuer','user-sub',true) s where role='moderator';
  assert not exists(select 1 from public.resolve_admin_staff('moderator@example.test','fixture-issuer','another-sub',true));
  begin
    perform public.change_admin_staff(member_id,'fixture-issuer','x@example.test','administrator',null);
    raise exception 'staff modified roster';
  exception when no_data_found then null; end;
  perform public.change_admin_staff(owner_id,'fixture-issuer',null,null,member_id);
  assert not exists(select 1 from public.resolve_admin_staff('moderator@example.test','fixture-issuer','user-sub',false));
  assert (select count(*)=2 from public.admin_audit where target='moderator@example.test (moderator)' and action in ('staff.add','staff.remove'));
  perform public.submit_invite_request('staff-alert-test','New member','member@example.test','A sample application reason.');
  insert into public.invites(code,created_by,uses_left) values('staff-alert-fixture','sample issuer',1);
  assert public.finish_invited_signup('staff-alert-fixture','@joined:example.test');
  assert exists(select 1 from public.admin_alerts where kind='invite.request' and subject='New member');
  assert exists(select 1 from public.admin_alerts where kind='invite.issued' and subject='sample issuer');
  select id into strict alert_id from public.admin_alerts where kind='invite.accepted' and subject='@joined:example.test';
  perform public.mark_admin_alerts_read('fixture-reader',alert_id);
  perform public.mark_admin_alerts_read('fixture-reader',alert_id-1);
  assert (select through_id=alert_id from public.admin_alert_reads where actor='fixture-reader');
  assert not exists(select 1 from public.admin_alert_reads where actor='another-fixture-reader');
  insert into public.persona_registrations(code_hash,created_by,username)
    values('fixture-persona','fixture issuer','ai.example');
  perform public.finish_persona_signup('fixture-persona','ai.example');
  perform public.finish_persona_signup('fixture-persona','ai.example');
  assert (select count(*)=1 from public.admin_alerts where kind='persona.joined' and subject='ai.example');
  insert into public.reports(reporter_user_id,reported_user_id,reason,room_id)
    values('reporter-example','reported-example','Reported by member','sample room');
  assert exists(select 1 from public.admin_alerts where kind='report.created' and subject='reported-example');
end $$;
rollback;
