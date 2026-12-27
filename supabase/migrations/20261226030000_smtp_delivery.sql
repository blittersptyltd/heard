-- Preserve existing encrypted credentials. Switching one channel leaves the other untouched.
alter table public.delivery_providers drop constraint delivery_providers_provider_check,
  add constraint delivery_providers_provider_check check (provider in ('resend','sendgrid','mailgun','smtp','email-relay','kudosity','twilio','sinch','sms-relay'));
alter table public.delivery_checks drop constraint delivery_checks_provider_check,
  add constraint delivery_checks_provider_check check (provider in ('resend','sendgrid','mailgun','smtp','email-relay','kudosity','twilio','sinch','sms-relay'));
drop index public.delivery_providers_one_enabled_per_channel;
create unique index delivery_providers_one_enabled_per_channel
  on public.delivery_providers ((provider in ('resend','sendgrid','mailgun','smtp','email-relay'))) where enabled;

create or replace function public.operator_action(p_actor text, p_action text, p_data jsonb)
returns void language plpgsql set search_path = public as $$
declare v_target text; v_count integer;
begin
  if p_action = 'provider.save' then
    v_target := p_data->>'provider';
    perform pg_advisory_xact_lock(hashtext('delivery-provider-settings'));
    if (p_data->>'enabled')::boolean then
      update delivery_providers set enabled=false, updated_at=now()
      where enabled and provider <> v_target and
        (provider in ('resend','sendgrid','mailgun','smtp','email-relay')) =
        (v_target in ('resend','sendgrid','mailgun','smtp','email-relay'));
    end if;
    insert into delivery_providers(provider, sender, encrypted_key, enabled, account_label)
    values (v_target, p_data->>'sender', coalesce(nullif(p_data->>'encrypted_key', ''),
      (select encrypted_key from delivery_providers where provider = v_target)), (p_data->>'enabled')::boolean, nullif(btrim(p_data->>'account_label'),''))
    on conflict(provider) do update set sender = excluded.sender, encrypted_key = excluded.encrypted_key,
      account_label = case when p_data ? 'account_label' or nullif(p_data->>'encrypted_key','') is not null
        then excluded.account_label else delivery_providers.account_label end,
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
