-- Apply after 20261231020751_hermes_manage_herds.sql, before updating the web app.
-- Use the same owner, credential, revision and connector fingerprint as the
-- existing grant. No existing account inherits personal publishing access.
begin;
alter table public.hermes_image_grants
  add column can_post_as_owner boolean not null default false,
  drop constraint hermes_granted_rooms,
  add constraint hermes_private_publisher check (
    not can_post_as_owner or persona ~ '^@ai[.]hm_[a-f0-9]{20}:'
  ),
  add constraint hermes_granted_rooms check (
    cardinality(room_ids) between 0 and 50 and
    jsonb_typeof(permissions) = 'object' and
    permissions - array['publish','edit','details','rules','members','moderate']::text[] = '{}'::jsonb
    and (can_post_as_owner or cardinality(room_ids)>0 or permissions <> '{}'::jsonb)
  );
notify pgrst, 'reload schema';
commit;
