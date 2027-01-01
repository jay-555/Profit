#!/usr/bin/env bash
# Puts the newest code of the current branch live, or goes back one release.
#   deploy/release.sh        build and release; goes back by itself if the new one does not start
#   deploy/release.sh back   go back to the release before this one
set -euo pipefail
cd "$(dirname "$0")"
image=hospitality-os

[ -f .env ] || { echo "deploy/.env is missing. Copy deploy/.env.example and fill it in." >&2; exit 1; }

healthy() {
  for _ in $(seq 30); do
    [ "$(docker compose exec -T caddy wget -qO- http://app:8080/health 2>/dev/null)" = ok ] && return 0
    sleep 2
  done
  return 1
}

go_back() {
  docker image inspect "$image:previous" >/dev/null 2>&1 || { echo "There is no earlier release to go back to." >&2; return 1; }
  docker tag "$image:previous" "$image:current"
  docker compose up -d --no-build
  healthy && echo "The earlier release is running."
}

case "${1:-}" in
  back) go_back; exit ;;
  "") ;;
  *) echo "Usage: deploy/release.sh [back]" >&2; exit 2 ;;
esac

git pull --ff-only
# Built under its own name, so a failed build leaves the running release and the way back untouched.
IMAGE_TAG=next docker compose build --pull app
id() { docker image inspect -f '{{.Id}}' "$image:$1" 2>/dev/null || true; }
if [ -n "$(id current)" ] && [ "$(id current)" != "$(id next)" ]; then docker tag "$image:current" "$image:previous"; fi
docker tag "$image:next" "$image:current"

docker compose up -d --no-build
if healthy; then
  docker image prune -f >/dev/null
  echo "Released $(git log -1 --format='%h %s')"
else
  docker compose logs --tail 40 app >&2
  echo "The new release did not start. Going back." >&2
  go_back || true
  exit 1
fi
