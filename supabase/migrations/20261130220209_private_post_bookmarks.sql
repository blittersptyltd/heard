-- Store references only. Reading the original still requires the original room's access.
create table public.post_bookmarks (
  user_id text not null,
  event_id text not null,
  room_id text not null,
  author text not null,
  herd boolean not null,
  saved_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
alter table public.post_bookmarks enable row level security;
revoke all on public.post_bookmarks from public, anon, authenticated;
grant select, insert, delete on public.post_bookmarks to service_role;
