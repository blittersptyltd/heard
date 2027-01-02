-- Apply after 20270103000000_ai_automation.sql on each installation.
begin;
alter table public.reports add column label_request text check (label_request in ('ai','automated','incorrect')),
  drop constraint reports_outcome_check,
  add constraint reports_outcome_check check (outcome in (
    'dismiss','aiText','aiMedia','automated','restrict','suspend','restore','reinstate',
    'accountAI','accountAutomated','clearLabel'
  ));
-- Existing notify_report trigger creates the staff notification in this transaction.
create unique index reports_pending_account_label on public.reports
  (reporter_user_id, reported_user_id, label_request)
  where category='account' and resolved_at is null and appeal_of is null;

create table public.heard_account_labels (
  actor text primary key,
  kind text not null check (kind in ('ai','automated')),
  decision bigint not null references public.reports(id)
);
alter table public.heard_account_labels enable row level security;
revoke all on public.heard_account_labels from public, anon, authenticated;
grant select on public.heard_account_labels to service_role;

-- The queue may include long actor URLs. Pass these as data, not URL filters.
create function public.account_labels_for_review(p_actors text[])
returns table(actor text,kind text) language sql stable security invoker set search_path='' as $$
  select a.actor,a.kind from public.heard_account_labels a where a.actor=any(p_actors)
$$;
revoke all on function public.account_labels_for_review(text[]) from public,anon,authenticated;
grant execute on function public.account_labels_for_review(text[]) to service_role;

create function public.review_account_label(p_actor text,p_id bigint,p_outcome text,p_note text)
returns boolean language plpgsql security definer set search_path='' as $$
declare target text;
begin
  if p_outcome not in ('dismiss','accountAI','accountAutomated','clearLabel')
    or p_outcome is null or coalesce(length(trim(p_note)),0) < 5 then return false; end if;
  update public.reports set outcome=p_outcome,resolution=p_note,resolved_at=now()
    where id=p_id and category='account' and resolved_at is null
    returning reported_user_id into target;
  if not found then return false; end if;
  if p_outcome='clearLabel' then
    delete from public.heard_account_labels where actor=target;
  elsif p_outcome <> 'dismiss' then
    insert into public.heard_account_labels(actor,kind,decision)
      values(target,case when p_outcome='accountAI' then 'ai' else 'automated' end,p_id)
      on conflict(actor) do update set kind=excluded.kind, decision=excluded.decision;
  end if;
  insert into public.admin_audit(actor,action,target) values(p_actor,'label.'||p_outcome,p_id::text);
  return true;
end$$;
revoke all on function public.review_account_label(text,bigint,text,text) from public,anon,authenticated;
grant execute on function public.review_account_label(text,bigint,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
