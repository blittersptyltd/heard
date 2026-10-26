-- Public post pointers only. Private post content and mentions remain in encrypted Matrix rooms.
create table public.public_post_mentions (
  tagged_user_id text not null check (tagged_user_id ~ '^@[^[:space:]:]+:[^[:space:]]+$'),
  author_user_id text not null check (author_user_id ~ '^@[^[:space:]:]+:[^[:space:]]+$'),
  room_id text not null,
  event_id text not null,
  post_ts bigint not null check (post_ts > 0),
  created_at timestamptz not null default now(),
  primary key (tagged_user_id, room_id, event_id)
);

create index public_post_mentions_target_time
on public.public_post_mentions (tagged_user_id, post_ts desc);

alter table public.public_post_mentions enable row level security;
revoke all on public.public_post_mentions from anon, authenticated;
grant select, insert, update, delete on public.public_post_mentions to service_role;
