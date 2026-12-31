-- Existing rows keep image grants only. Run after the Hermes artwork migration.
begin;
alter table public.hermes_image_grants
  add column permissions jsonb not null default '{}'::jsonb,
  drop constraint hermes_image_grants_room_ids_check,
  add constraint hermes_granted_rooms check (
    cardinality(room_ids) between 0 and 50 and
    jsonb_typeof(permissions) = 'object' and
    permissions - array['publish','edit','details','rules','members','moderate']::text[] = '{}'::jsonb
    and (cardinality(room_ids)>0 or permissions <> '{}'::jsonb)
  );
notify pgrst, 'reload schema';
commit;
