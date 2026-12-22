#!/usr/bin/env bash
# Deletes old Voxpery release images and keeps two: the deployed tag and the one before it
# (for a quick rollback). Images of other applications on the same host are never touched.
#
#   ./scripts/ops/prune_release_images.sh <deployed-tag> [previous-tag]
#
# Without a previous tag, or when it is the deployed one (a redeploy), the newest other image
# is kept instead. Nothing is forced: Docker refuses to delete an image a container still uses.
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib.sh"
require_command docker

DEPLOYED_TAG="${1:-}"
PREVIOUS_TAG="${2:-}"
[[ -n "$DEPLOYED_TAG" ]] || die "Usage: prune_release_images.sh <deployed-tag> [previous-tag]"

failed=0
for repository in voxpery/voxpery-server voxpery/voxpery-web; do
  # Newest first.
  tags="$(docker image ls "$repository" --format '{{.Tag}}' | tr -d '\r')"
  if ! grep -qxF -- "$DEPLOYED_TAG" <<<"$tags"; then
    echo "Keeping every $repository image: $DEPLOYED_TAG is not on this host."
    continue
  fi

  kept_previous="$PREVIOUS_TAG"
  if [[ -z "$kept_previous" || "$kept_previous" == "$DEPLOYED_TAG" ]] || ! grep -qxF -- "$kept_previous" <<<"$tags"; then
    kept_previous="$(grep -vxF -e "$DEPLOYED_TAG" -e '<none>' <<<"$tags" | head -n 1 || true)"
  fi

  while IFS= read -r tag; do
    case "$tag" in
      '' | '<none>' | "$DEPLOYED_TAG" | "$kept_previous") continue ;;
    esac
    if docker image rm "$repository:$tag" >/dev/null; then
      echo "Deleted $repository:$tag"
    else
      echo "Could not delete $repository:$tag" >&2
      failed=1
    fi
  done <<<"$tags"
done

exit "$failed"
