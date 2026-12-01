#!/bin/sh
# Package the committed operator build inputs without Git history or workstation files.
set -eu
output=${1:?Usage: scripts/package-server.sh /absolute/path/heard-server.tar.gz}
case "$output" in /*) ;; *) echo "Choose an absolute output path." >&2; exit 2 ;; esac
if [ -e "$output" ]; then echo "The output file already exists." >&2; exit 1; fi
cd "$(git rev-parse --show-toplevel)"
temporary=$(mktemp "${output}.XXXXXX")
trap 'rm -f "$temporary"' EXIT
git archive --prefix=heard-server/ --format=tar.gz --output="$temporary" HEAD -- \
  LICENSE .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json \
  apps/web/src apps/web/public apps/web/package.json apps/web/next.config.ts \
  apps/web/postcss.config.mjs apps/web/tsconfig.json \
  apps/auth-gateway/Dockerfile apps/auth-gateway/package.json apps/auth-gateway/gateway.ts \
  apps/auth-gateway/server.ts apps/homeserver/scripts/register.ts \
  packages/core/src packages/core/test/fixtures packages/core/package.json \
  packages/core/tsconfig.json packages/core/tsconfig.build.json packages/config \
  supabase/config.toml supabase/migrations deploy docs/operations/federated-servers.md docs/operations/profile-plugins.md \
  scripts/check-federation.mjs
mv "$temporary" "$output"
