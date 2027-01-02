-- One settings row per installation. Nothing is enqueued on receipt of a post.
create table public.heard_automation (
 singleton boolean primary key default true check(singleton),
 settings jsonb not null,
 changed_at timestamptz not null default now()
);
alter table public.heard_automation enable row level security;
revoke all on public.heard_automation from public,anon,authenticated;
grant select on public.heard_automation to service_role;
alter table public.reports add column category text,
 add column outcome text check (outcome in ('dismiss','aiText','aiMedia','automated','restrict','suspend','restore','reinstate')),
 add column media integer check(media between 0 and 11),
 add column appeal_of bigint references public.reports(id);
create index reports_action_target on public.reports(event_id,resolved_at desc) where outcome is not null;
create index reports_actor_actions on public.reports(reported_user_id,resolved_at desc) where outcome is not null;
create unique index reports_one_appeal on public.reports(appeal_of,reporter_user_id) where appeal_of is not null;
create function public.save_heard_automation(p_actor text,p_revision integer,p_settings jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(193823371);
 if coalesce((select (settings->>'revision')::int from public.heard_automation),0)<>p_revision then return false;end if;
 insert into public.heard_automation(settings) values(p_settings)
 on conflict(singleton) do update set settings=excluded.settings,changed_at=now();
 insert into public.admin_audit(actor,action,target) values(p_actor,'automation.save','revision '||(p_revision+1));
 return true;
end$$;
create function public.resolve_automation_report(p_actor text,p_id bigint,p_outcome text,p_media integer,p_note text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update public.reports set outcome=p_outcome,resolution=p_note,media=p_media,resolved_at=now()
 where id=p_id and category='automation' and resolved_at is null and event_id is not null
 and (p_outcome not in ('suspend','reinstate') or reported_user_id ~ '^@(ai|agent)\.' or reported_user_id like 'https://%');
 if not found then return false; end if;
 insert into public.admin_audit(actor,action,target) values(p_actor,'automation.'||p_outcome,p_id::text);
 return true;
end$$;
revoke all on function public.save_heard_automation(text,integer,jsonb),public.resolve_automation_report(text,bigint,text,integer,text) from public,anon,authenticated;
grant execute on function public.save_heard_automation(text,integer,jsonb),public.resolve_automation_report(text,bigint,text,integer,text) to service_role;

alter table public.activitypub_remote_posts add column disclosure jsonb;
-- Reuse the existing monotonic delivery and withdrawal rules. Changes to a copy
-- and its disclosure commit together. A redelivery cannot strip a known label.
create function public.heard_remote_disclosed(p_sub uuid,p_activity text,p_object text,p_author text,p_href text,p_body text,p_published timestamptz,p_changed timestamptz,p_withdrawn boolean,p_photos jsonb,p_disclosure jsonb)
returns void language plpgsql set search_path='' as $$
begin
 perform public.activitypub_remote_event(p_sub,p_activity,p_object,p_author,p_href,p_body,p_published,p_changed,p_withdrawn,p_photos);
 update public.activitypub_remote_posts set disclosure=jsonb_strip_nulls(jsonb_build_object(
  'aiText',coalesce((disclosure->>'aiText')::boolean,false) or coalesce((p_disclosure->>'aiText')::boolean,false),
  'aiMedia',(select jsonb_agg(distinct item) from jsonb_array_elements(coalesce(disclosure->'aiMedia','[]')||coalesce(p_disclosure->'aiMedia','[]')) item),
  'assistant',coalesce((disclosure->>'assistant')::boolean,false) or coalesce((p_disclosure->>'assistant')::boolean,false),
  'automated',coalesce((disclosure->>'automated')::boolean,false) or coalesce((p_disclosure->>'automated')::boolean,false)))
 where subscription=p_sub and activity_id=p_activity and object_id=p_object and author=p_author and changed=p_changed and not withdrawn;
end$$;
revoke all on function public.heard_remote_disclosed(uuid,text,text,text,text,text,timestamptz,timestamptz,boolean,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.heard_remote_disclosed(uuid,text,text,text,text,text,timestamptz,timestamptz,boolean,jsonb,jsonb) to service_role;
