-- The author device handles encrypted content. Only operation identifiers go here.
create table public.post_audience_operations (
  author text not null,
  post_id text not null,
  current_event text,
  operation_id uuid not null default gen_random_uuid(),
  device text not null,
  source_event text not null,
  target text not null check (target in ('connections','everyone')),
  pending boolean not null default true,
  primary key (author, post_id)
);
alter table public.post_audience_operations enable row level security;
revoke all on public.post_audience_operations from public, anon, authenticated;
grant select, insert, update on public.post_audience_operations to service_role;

create function public.claim_post_audience(p_author text, p_post text, p_source text, p_target text, p_device text)
returns uuid language plpgsql set search_path = '' as $$
declare
  op public.post_audience_operations%rowtype;
begin
  insert into public.post_audience_operations(author, post_id, device, source_event, target)
  values(p_author, p_post, p_device, p_source, p_target)
  on conflict do nothing;
  select * into strict op from public.post_audience_operations
    where author = p_author and post_id = p_post for update;
  if op.pending then
    if (op.device, op.source_event, op.target) = (p_device, p_source, p_target) then
      return op.operation_id;
    end if;
    return null;
  end if;
  if op.current_event <> p_source then return null; end if;
  update public.post_audience_operations set device = p_device, source_event = p_source,
    target = p_target, operation_id = gen_random_uuid(), pending = true
    where author = p_author and post_id = p_post returning operation_id into op.operation_id;
  return op.operation_id;
end;
$$;
revoke all on function public.claim_post_audience(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.claim_post_audience(text,text,text,text,text) to service_role;
