-- Only explicitly published onboarding metadata. Private content stays in Matrix.
create table public.group_directory (
  room_id text primary key,
  owner_user_id text not null,
  name text not null check (char_length(name) between 1 and 64),
  description text not null default '' check (char_length(description) <= 1000),
  image_mxc text,
  listed boolean not null default false,
  join_mode text not null default 'approval' check (join_mode in ('approval', 'open'))
);
alter table public.group_directory enable row level security;
revoke all on public.group_directory from anon, authenticated;
grant select, insert, update, delete on public.group_directory to service_role;
create index group_directory_listed on public.group_directory (name, room_id) where listed;
