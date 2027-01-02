#!/usr/bin/env bash
# Exercise actual PostgREST, RLS grants and RPCs in an isolated, disposable database.
set -euo pipefail
cd "$(dirname "$0")/../.."
n="heard-policy-$(openssl rand -hex 6)"
docker network create "$n" >/dev/null
cleanup() {
  docker stop -t 4 "$n-rest" "$n-db" >/dev/null 2>&1 || true
  docker network rm "$n" >/dev/null
}
trap cleanup EXIT
docker run --rm -d --network "$n" --name "$n-db" --network-alias db \
  --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
for i in {1..30}; do
  if docker exec "$n-db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
(
  cd supabase/migrations
  echo "create role anon; create role authenticated; create role service_role bypassrls;
        create table public.activitypub_pilot(username text primary key);"
  # Dependency slices of the existing federation and audit migrations.
  sed -n '/^create table public.activitypub_subscriptions (/,/^\$\$;$/p' 20261130220448_federated_post_actors.sql
  sed -n '/^create function public.activitypub_remote_event(/,/^\$\$;$/p' 20261130220448_federated_post_actors.sql
  sed -n '/^create table public.admin_audit (/,/^);$/p' 20261016060000_operator_admin.sql
  cat 0002_agents.sql 0003_reports.sql ../../docs/operations/20270103000000_ai_automation.sql
  sed -n '/^create table public.admin_alerts (/,/^create trigger notify_invite_request/{ /^create trigger notify_invite_request/!p; }; /^create trigger notify_report /p' 20261204002425_admin_staff_and_alerts.sql
  cat ../../docs/operations/20270104000000_account_labels.sql
  echo "insert into public.activitypub_pilot values('alex');
        insert into public.activitypub_subscriptions(id,reader,actor,inbox,handle,state)
        values('00000000-0000-4000-8000-000000000001','alex','https://town.example/a','inbox','a@town.example','accepted');"
) | docker exec -i "$n-db" psql -q -U postgres -v ON_ERROR_STOP=1
docker run --rm -d --network "$n" --name "$n-rest" -p 127.0.0.1::3000 \
  -e PGRST_DB_URI=postgres://postgres@db/postgres -e PGRST_DB_ANON_ROLE=service_role \
  postgrest/postgrest:v12.2.12 >/dev/null
addr=$(docker port "$n-rest" 3000/tcp)
[[ "$addr" =~ ^127\.0\.0\.1:[0-9]+$ ]]
for i in {1..30}; do
  if curl -fs "http://$addr/heard_automation" >/dev/null; then break; fi
  sleep 1
done
HEARD_DISPOSABLE_REST_PORT="${addr##*:}" pnpm --filter web test automation.integration

