-- Animated avatars are removed from Heard. Drops everything the avatar_animation and
-- google_avatar_animation migrations created: the reservation function, both tables (with their
-- indexes, constraints, RLS settings and grants) and the encrypted provider credential they hold.
-- No storage buckets or policies were ever created for this feature. Animation clips themselves
-- lived in Matrix (encrypted profile media), not in Supabase.
drop function if exists public.reserve_avatar_animation(uuid, text);
drop table if exists public.avatar_animation_jobs;
drop table if exists public.avatar_animation_settings;
