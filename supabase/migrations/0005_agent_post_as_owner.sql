-- Lets an owned agent publish au.heard.post as the owner.
-- The publish token is an owner Matrix access token (a dedicated device when the
-- homeserver will mint one, otherwise the session that turned the grant on).
-- Encrypted like password_ciphertext. service role only; RLS stays on with no policies.

alter table public.agents
  add column can_post_as_owner boolean not null default false,
  add column owner_publish_token_ciphertext text,
  add column owner_publish_device_id text,
  add column owner_publish_dedicated boolean not null default false;
