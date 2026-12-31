-- Separate from managed agents. A reported harness or connector alone grants nothing.
create table public.hermes_image_grants (
  persona text not null,
  creator text not null,
  fingerprint text not null,
  room_ids text[] not null check (cardinality(room_ids) between 1 and 50),
  owner_ciphertext text not null,
  revision uuid not null default gen_random_uuid(),
  primary key (persona, creator)
);
alter table public.hermes_image_grants enable row level security;
create policy hermes_images_service on public.hermes_image_grants for all to service_role using (true) with check (true);
revoke all on public.hermes_image_grants from public, anon, authenticated;
grant select,insert,update,delete on public.hermes_image_grants to service_role;

-- The creator explicitly selects the account. Never follow a link to a sibling account.
create function public.hermes_image_identity(p_persona text)
returns table(creator text, fingerprint text)
language sql volatile security invoker set search_path = '' as $$
  select h.owner_user_id,h.fingerprint
  from public.agent_harness_identities h
  join public.persona_registrations r on r.username=split_part(substr(h.user_id,2),':',1)
  where h.user_id=p_persona and h.harness='hermes' and h.user_id like '@ai.%:%'
    and h.owner_user_id<>h.user_id
    and not exists(select 1 from public.agents a where a.matrix_user_id=h.user_id)
    and case when h.user_id ~ '^@ai[.]hm_[a-f0-9]{20}:' then
      exists(select 1 from public.liven_connector_bindings b where b.target_user_id=h.user_id
        and b.owner_user_id=h.owner_user_id and b.verified_until>clock_timestamp() for share)
    else
      exists(select 1 from public.liven_social_bindings b where b.target_user_id=h.user_id
        and b.owner_user_id=h.owner_user_id and b.verified_until>clock_timestamp() for share)
    end
  for share of h,r
$$;

create function public.set_hermes_herd_image(
  p_agent text,p_owner text,p_room text,p_previous text,p_image text,p_revision uuid
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.hermes_image_grants g
    join public.hermes_image_identity(p_agent) h on h.creator=g.creator and h.fingerprint=g.fingerprint
    where g.persona=p_agent and g.creator=p_owner and g.revision=p_revision
      and p_room=any(g.room_ids) for share of g;
  if not found then return false; end if;
  update public.group_directory set image_mxc=p_image
    where room_id=p_room and owner_user_id=p_owner and image_mxc is not distinct from p_previous;
  return found;
end;
$$;
revoke all on function public.hermes_image_identity(text),public.set_hermes_herd_image(text,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.hermes_image_identity(text),public.set_hermes_herd_image(text,text,text,text,text,uuid) to service_role;
