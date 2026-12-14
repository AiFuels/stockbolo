#!/usr/bin/env bash
# Deploy StockBolo to Cloud Run (aifuels-labs, us-central1) as one service: app, pages, /api and the Live proxy.
# Secrets come only from Infisical (folder /stockbolo) via personal-secret; nothing is typed into a console.
# gcloud runs as Eric's personal account from ~/AiFuels/.gcloud, never the default gcloud login.
#
# Gate, in order: clean tree on a commit that is on origin/main -> build (typecheck + api bundle), tests -> every secret
# non-empty -> Cloud Build -> new revision with NO traffic (startup probe on /health) -> curl its /health
# and / -> only then move traffic to it. Any failure stops the script and production is untouched.
#
# TAG=name deploys a preview revision with no traffic at https://name---<service url>; stockbolo.com is
# unchanged. A preview may come from a dirty tree or any branch.
set -euo pipefail
cd "$(dirname "$0")/.."
export CLOUDSDK_CONFIG="$HOME/AiFuels/.gcloud"
ACCOUNT=${GCLOUD_ACCOUNT:-ericdpsg@gmail.com}
PROJECT=aifuels-labs REGION=us-central1 SERVICE=stockbolo
RUNTIME_SA=bhandar-app@aifuels-labs.iam.gserviceaccount.com
TAG=${TAG:-}
g() { gcloud --account "$ACCOUNT" --project "$PROJECT" --quiet "$@"; }
die() { echo "deploy: $*" >&2; exit 1; }

# ---- 1. Source gate: production only ships committed code that is on origin/main ----
DIRTY=""
[ -z "$(git status --porcelain)" ] || DIRTY=-dirty
if [ -z "$TAG" ]; then
  [ -z "$DIRTY" ] || die "the working tree has uncommitted changes; commit and merge to main first (or use TAG=name for a preview)"
  git fetch -q origin main
  git merge-base --is-ancestor HEAD origin/main || die "HEAD $(git rev-parse --short HEAD) is not on origin/main; merge it first (or use TAG=name for a preview)"
fi
SHA=$(git rev-parse --short HEAD)
IMAGE="$REGION-docker.pkg.dev/$PROJECT/cloud-run-source-deploy/$SERVICE:$SHA$DIRTY"

# ---- 2. Checks: the same ones as before a push ----
# build runs typecheck first and bundles api/ (build:api); the server tests import that bundle, so test after it.
npm run build
npm test

# ---- 3. Secrets: all present, never echoed ----
GMAPS_KEY=$(personal-secret /stockbolo GMAPS_KEY)
TICKET_SECRET=$(personal-secret /stockbolo TICKET_SECRET)
GOOGLE_CLIENT_ID=$(personal-secret /stockbolo GOOGLE_CLIENT_ID)
ADMIN_EMAILS=$(personal-secret /stockbolo ADMIN_EMAILS)
PLACES_KEY=$(personal-secret /stockbolo PLACES_KEY)   # server-only, restricted to Places API (New)
for name in GMAPS_KEY TICKET_SECRET GOOGLE_CLIENT_ID ADMIN_EMAILS PLACES_KEY; do
  [ -n "${!name}" ] || die "secret $name is empty in Infisical /stockbolo"
done

# ---- 4. Build with Cloud Build (the Maps browser key is baked into the frontend; it is referrer-restricted) ----
cfg=$(mktemp); envf=$(mktemp); trap 'rm -f "$cfg" "$envf"' EXIT
cat > "$cfg" <<YAML
steps:
- name: gcr.io/cloud-builders/docker
  args: [build, --build-arg, VITE_GMAPS_KEY=\$_GMAPS_KEY, -t, $IMAGE, .]
images: [$IMAGE]
substitutions: { _GMAPS_KEY: '' }
YAML
g builds submit --region "$REGION" --config "$cfg" --substitutions "_GMAPS_KEY=$GMAPS_KEY" .

# Runtime env from Infisical, passed as a file so values never appear on a command line.
# Each value is JSON-encoded (a JSON string is a valid YAML scalar), so quotes, colons or newlines are safe.
export TICKET_SECRET GOOGLE_CLIENT_ID ADMIN_EMAILS PLACES_KEY PROJECT REGION
python3 - "$envf" <<'PY'
import json, os, sys
env = {k: os.environ[k] for k in ('TICKET_SECRET', 'GOOGLE_CLIENT_ID', 'ADMIN_EMAILS', 'PLACES_KEY')}
env.update(GCP_PROJECT=os.environ['PROJECT'], GCP_REGION=os.environ['REGION'], LIVE_MODEL='gemini-live-2.5-flash-native-audio')
with open(sys.argv[1], 'w') as f:
    for k, v in env.items(): f.write(f'{k}: {json.dumps(v)}\n')
PY

# ---- 5. New revision with no traffic. The startup probe keeps a revision whose /health fails from ever serving. ----
# No session affinity: the WebSocket is one connection anyway, and the affinity cookie (GAESA) turns
# cache-control public into private, which stops any shared cache from storing static files.
CANDIDATE=${TAG:-c-$SHA}
g run deploy "$SERVICE" --region "$REGION" --image "$IMAGE" --service-account "$RUNTIME_SA" \
  --no-traffic --tag "$CANDIDATE" \
  --env-vars-file "$envf" --allow-unauthenticated --timeout 3600 --min-instances 0 --max-instances 4 \
  --cpu 1 --memory 512Mi --concurrency 40 --no-cpu-boost --no-session-affinity \
  --startup-probe "httpGet.path=/health,httpGet.port=8080,periodSeconds=2,timeoutSeconds=2,failureThreshold=30"
REV=$(g run services describe "$SERVICE" --region "$REGION" --format='value(status.latestCreatedRevisionName)')
URL=$(g run services describe "$SERVICE" --region "$REGION" --format='value(status.traffic[].url)' | tr ';' '\n' | grep "^https://$CANDIDATE---" || true)
[ -n "$URL" ] || die "no tagged URL for $CANDIDATE; traffic not moved"

# ---- 6. Smoke test the new revision itself ----
ok=""
for _ in 1 2 3 4 5; do
  if curl -fsS --max-time 10 "$URL/health" | grep -q '"ok":true'; then ok=1; break; fi
  sleep 3
done
[ -n "$ok" ] || die "$URL/health is not ok; revision $REV gets no traffic"
curl -fsS --max-time 10 "$URL/" | grep -qi '<!doctype html' || die "$URL/ did not return the app; revision $REV gets no traffic"
echo "revision $REV passed /health and /"

# ---- 7. Move traffic (production only) ----
if [ -n "$TAG" ]; then
  echo "$URL"
  exit 0
fi
g run services update-traffic "$SERVICE" --region "$REGION" --to-revisions "$REV=100" >/dev/null
g run services update-traffic "$SERVICE" --region "$REGION" --remove-tags "$CANDIDATE" >/dev/null || true
g run services describe "$SERVICE" --region "$REGION" --format='value(status.url)'
