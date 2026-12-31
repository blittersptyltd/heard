-- Independent of publishing and personal profile grants. Existing assistants start with no access.
alter table public.agents
  add column herd_image_ids text[] not null default '{}',
  add constraint agents_herd_image_limit check (cardinality(herd_image_ids) <= 50);

-- Recheck the grant after upload. Serialize with revocation and preserve concurrent manual edits.
create function public.set_assistant_herd_image(
  p_agent text, p_owner text, p_room text, p_previous text, p_image text
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.agents
   where matrix_user_id = p_agent and owner_user_id = p_owner
     and revoked_at is null and p_room = any(herd_image_ids)
   for share;
  if not found then return false; end if;
  update public.group_directory set image_mxc = p_image
   where room_id = p_room and owner_user_id = p_owner
     and image_mxc is not distinct from p_previous;
  return found;
end;
$$;
revoke all on function public.set_assistant_herd_image(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.set_assistant_herd_image(text,text,text,text,text) to service_role;
