#!/bin/sh
# Fresh volumes only. Stop before serving a partially applied schema.
set -eu
export LC_ALL=C
{
cat <<'SQL'
\getenv password REST_PASSWORD
\getenv live_password HEARD_LIVE_PASSWORD
create role heard_live login connection limit 8 password :'live_password';
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create role heard_api login noinherit password :'password';
grant service_role to heard_api;
SQL
for file in /migrations/*.sql; do
  case "${file##*/}" in
    20261224120339_activitypub_live_discussions.sql)
      # Supabase-only broadcast triggers. The portable triggers are installed by the later feed migration.
      continue ;;
  esac
  printf '\\i %s\n' "$file"
done
cat <<'SQL'
-- Grant visibility only to the server role, still subject to each migration's
-- explicit table and function grants. Never expose the admin schema.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname='public' and rowsecurity loop
    execute format('create policy heard_service on public.%I to service_role using (true) with check (true)', t.tablename);
  end loop;
end $$;
SQL
} | psql -X -q -v ON_ERROR_STOP=1 -1 -U postgres -d postgres -f -
touch "$PGDATA/heard-ready"
