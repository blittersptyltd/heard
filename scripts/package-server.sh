#!/bin/sh
# Only committed files. Build from a clean checkout or use a staged release commit.
set -eu
cd "$(git rev-parse --show-toplevel)"
revision=$(git rev-parse HEAD)
short=$(git rev-parse --short=12 HEAD)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

archive() {
  destination=$1
  profile=$2
  set -- LICENSE .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json \
    apps/web/src apps/web/public apps/web/package.json apps/web/next.config.ts \
    apps/web/postcss.config.mjs apps/web/tsconfig.json \
    apps/auth-gateway/Dockerfile apps/auth-gateway/package.json apps/auth-gateway/gateway.ts \
    apps/auth-gateway/server.ts apps/homeserver/scripts/register.ts \
    packages/core/src packages/core/test/fixtures packages/core/package.json \
    packages/core/tsconfig.json packages/core/tsconfig.build.json packages/config \
    ':(exclude,glob)apps/web/public/downloads/heard-server-*.tar.gz' \
    supabase/migrations scripts/check-federation.mjs \
    ':(exclude,glob)apps/web/src/**/*.test.ts' ':(exclude,glob)apps/web/src/**/*.test.tsx'
  case "$profile" in
    legacy)
      git archive --prefix=heard-server/ --format=tar.gz HEAD -- "$@" \
        supabase/config.toml deploy/compose.yaml deploy/compose.openid.yaml deploy/Caddyfile \
        deploy/scheduler.mjs deploy/Dockerfile deploy/Dockerfile.dockerignore deploy/server.env.example \
        docs/operations/federated-servers.md docs/operations/profile-plugins.md > "$destination"
      return ;;
    universal) set -- "$@" deploy/profiles docs/operations/server-packages.md
      lock=null ;;
    hosted|vps|local)
      set -- "$@" "deploy/profiles/$profile.json" "deploy/profiles/$profile.md"
      lock="\"$profile\"" ;;
    *) exit 2 ;;
  esac
  if [ "$profile" = hosted ] || [ "$profile" = universal ]; then
    set -- "$@" .vercelignore supabase/config.toml apps/web/vercel.json
  fi
  if [ "$profile" != hosted ]; then
    set -- "$@" deploy/compose.yaml deploy/compose.single.yaml deploy/scheduler.mjs \
      deploy/Dockerfile deploy/Dockerfile.dockerignore deploy/standalone
    if [ "$profile" != vps ]; then set -- "$@" deploy/Caddyfile.local; fi
    if [ "$profile" != local ]; then set -- "$@" deploy/Caddyfile; fi
  fi
  printf '{"format":1,"profile":%s,"revision":"%s"}\n' "$lock" "$revision" > "$scratch/release.json"
  touch -d "@$(git show -s --format=%ct HEAD)" "$scratch/release.json"
  git archive --prefix=heard-server/ --format=tar.gz --add-file="$scratch/release.json" HEAD -- \
    "$@" heard heard-server.mjs deploy/updates > "$destination"
}

case "${1:-}" in
  --profiles)
    case "${2:-}" in /*) output=$2 ;; *) echo 'Usage: scripts/package-server.sh --profiles /absolute/new-directory' >&2; exit 2 ;; esac
    mkdir "$output"
    for profile in universal hosted vps local; do
      name="heard-server-$profile-$short.tar.gz"
      archive "$scratch/$name" "$profile"
      mv "$scratch/$name" "$output/$name"
    done
    (cd "$output" && sha256sum ./*.tar.gz > SHA256SUMS)
    ;;
  /*)
    # Backward-compatible operator bundle for existing hybrid Compose installations.
    if [ -e "$1" ] || [ -L "$1" ]; then echo 'Choose a new output path.' >&2; exit 1; fi
    archive "$scratch/legacy.tar.gz" legacy
    mv "$scratch/legacy.tar.gz" "$1"
    ;;
  *) echo 'Use --profiles /absolute/new-directory or /absolute/new-file.tar.gz' >&2; exit 2 ;;
esac
