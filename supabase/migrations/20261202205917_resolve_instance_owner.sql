-- Runtime may verify a signed identity, but only infrastructure may bind it.
create function public.resolve_instance_owner(p_email text, p_issuer text, p_subject text)
returns table(owner_id uuid, display_name text, active boolean)
language sql stable security definer set search_path = '' as $$
  select o.id, o.display_name, o.activated_at is not null
  from heard_admin.primary_owner o
  where o.email = lower(p_email) and length(p_subject) > 0 and length(p_issuer) > 0
    and (o.activated_at is null or (o.issuer = p_issuer and o.subject = p_subject))
$$;
revoke all on function public.resolve_instance_owner(text,text,text) from public, anon, authenticated;
grant execute on function public.resolve_instance_owner(text,text,text) to service_role;
