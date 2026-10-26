-- Include public AI identity handles in discovery. Query tokens are matched independently,
-- so punctuation and token order do not prevent a display-name or handle match.
create or replace function public.ai_directory_search_text() returns trigger language plpgsql
set search_path = public as $$
begin
  new.search_text := lower(concat_ws(
    ' ',
    new.user_id,
    new.name,
    new.summary,
    array_to_string(new.interests, ' '),
    new.personality
  ));
  return new;
end;
$$;

update public.ai_directory
set search_text = lower(concat_ws(
  ' ',
  user_id,
  name,
  summary,
  array_to_string(interests, ' '),
  personality
));
