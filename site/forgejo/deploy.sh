#!/usr/bin/env bash
# Deploys the Githydra Forgejo customisation (home page, theme, logo) to the Forgejo container.
# Usage: FORGEJO_SSH=user@host ./deploy.sh      (run from site/forgejo)
# Forgejo caches templates, so the container is restarted afterwards (a few seconds of downtime).
set -euo pipefail
: "${FORGEJO_SSH:?set FORGEJO_SSH=user@host}"
C=${FORGEJO_CONTAINER:-forgejo-forgejo-1}
tar -C custom -c . | ssh "$FORGEJO_SSH" "docker exec -i $C tar -x -C /var/lib/gitea/custom"
ssh "$FORGEJO_SSH" "docker restart $C >/dev/null && echo restarted $C"
