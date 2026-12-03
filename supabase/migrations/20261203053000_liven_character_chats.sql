-- Keep delivery settings on the character link. Each authenticated chat identity
-- can receive context from exactly one link, including links created before this migration.
create table public.liven_character_chats (
  agent_id text primary key,
  connection_id uuid not null,
  character_id text not null,
  chat text not null check (chat in ('original','direct','social')),
  foreign key (connection_id, character_id)
    references public.liven_character_agents(connection_id, character_id) on delete cascade
);
create unique index liven_one_companion_chat on public.liven_character_chats(connection_id, character_id)
  where chat <> 'original';
alter table public.liven_character_chats enable row level security;
revoke all on public.liven_character_chats from public, anon, authenticated;
grant select, insert, delete on public.liven_character_chats to service_role;

create function public.add_original_liven_chat() returns trigger language plpgsql set search_path='' as $$
begin
  insert into public.liven_character_chats values (new.agent_id,new.connection_id,new.character_id,'original');
  return new;
end $$;
revoke all on function public.add_original_liven_chat() from public,anon,authenticated;
create trigger add_original_liven_chat after insert on public.liven_character_agents
  for each row execute function public.add_original_liven_chat();
insert into public.liven_character_chats select agent_id,connection_id,character_id,'original'
  from public.liven_character_agents;

-- Atomically reserve both identities. A conflict rolls back a newly created link.
create function public.link_liven_chats(p_connection uuid,p_character text,p_original text,
  p_companion text,p_chat text,p_existing boolean) returns void language plpgsql set search_path='' as $$
begin
  if p_existing then
    perform 1 from public.liven_character_agents where connection_id=p_connection
      and character_id=p_character and agent_id=p_original for update;
    if not found then raise exception 'Character link changed'; end if;
  else
    insert into public.liven_character_agents(connection_id,character_id,agent_id)
      values(p_connection,p_character,p_original);
  end if;
  if p_companion is not null then
    if p_chat is null or p_chat not in ('direct','social') then raise exception 'Invalid chat'; end if;
    insert into public.liven_character_chats values(p_companion,p_connection,p_character,p_chat);
    -- A former Direct-only link never gives a new Social chat implicit profile permission.
    if p_chat='social' then update public.liven_character_agents set sync_profile=false
      where connection_id=p_connection and character_id=p_character; end if;
  end if;
end $$;
revoke all on function public.link_liven_chats(uuid,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.link_liven_chats(uuid,text,text,text,text,boolean) to service_role;
