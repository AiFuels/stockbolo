#!/bin/sh
# Deploy StockBolo to Cloud Run (aifuels-labs, us-central1) as one service: app, pages, /api and the Live proxy.
# Secrets come only from Infisical (folder /stockbolo) via personal-secret; nothing is typed into a console.
# gcloud runs as Eric's personal account from ~/AiFuels/.gcloud, never the default gcloud login.
set -e
cd "$(dirname "$0")/.."
export CLOUDSDK_CONFIG="$HOME/AiFuels/.gcloud"
ACCOUNT=${GCLOUD_ACCOUNT:-ericdpsg@gmail.com}
PROJECT=aifuels-labs REGION=us-central1 SERVICE=stockbolo
RUNTIME_SA=bhandar-app@aifuels-labs.iam.gserviceaccount.com
IMAGE="$REGION-docker.pkg.dev/$PROJECT/cloud-run-source-deploy/$SERVICE:$(git rev-parse --short HEAD)$(git diff --quiet || echo -dirty)"
g() { gcloud --account "$ACCOUNT" --project "$PROJECT" --quiet "$@"; }

GMAPS_KEY=$(personal-secret /stockbolo GMAPS_KEY)
TICKET_SECRET=$(personal-secret /stockbolo TICKET_SECRET)
GOOGLE_CLIENT_ID=$(personal-secret /stockbolo GOOGLE_CLIENT_ID)
ADMIN_EMAILS=$(personal-secret /stockbolo ADMIN_EMAILS)
PLACES_KEY=$(personal-secret /stockbolo PLACES_KEY)   # server-only, restricted to Places API (New)

# Build with Cloud Build (the Maps browser key is baked into the frontend; it is referrer-restricted).
cfg=$(mktemp); trap 'rm -f "$cfg" "$envf"' EXIT
cat > "$cfg" <<YAML
steps:
- name: gcr.io/cloud-builders/docker
  args: [build, --build-arg, VITE_GMAPS_KEY=\$_GMAPS_KEY, -t, $IMAGE, .]
images: [$IMAGE]
substitutions: { _GMAPS_KEY: '' }
YAML
g builds submit --region "$REGION" --config "$cfg" --substitutions "_GMAPS_KEY=$GMAPS_KEY" .

# Runtime env from Infisical, passed as a file so values never appear on a command line.
envf=$(mktemp)
cat > "$envf" <<YAML
TICKET_SECRET: "$TICKET_SECRET"
GOOGLE_CLIENT_ID: "$GOOGLE_CLIENT_ID"
ADMIN_EMAILS: "$ADMIN_EMAILS"
PLACES_KEY: "$PLACES_KEY"
GCP_PROJECT: "$PROJECT"
GCP_REGION: "$REGION"
LIVE_MODEL: gemini-live-2.5-flash-native-audio
YAML
# TAG=name deploys a preview revision with no traffic at https://name---<service url>; stockbolo.com is unchanged.
PREVIEW=${TAG:+--no-traffic --tag $TAG}
g run deploy "$SERVICE" --region "$REGION" --image "$IMAGE" --service-account "$RUNTIME_SA" $PREVIEW \
  --env-vars-file "$envf" --allow-unauthenticated --timeout 3600 --min-instances 0 --max-instances 4 \
  --cpu 1 --memory 512Mi --concurrency 40
# A preview deploy pins traffic to the live revision; a normal deploy moves it back to the newest one.
[ -n "$TAG" ] || g run services update-traffic "$SERVICE" --region "$REGION" --to-latest >/dev/null
if [ -n "$TAG" ]; then g run services describe "$SERVICE" --region "$REGION" --format="value(status.traffic[].url)" | tr ';' '\n' | grep "$TAG---"; else g run services describe "$SERVICE" --region "$REGION" --format='value(status.url)'; fi
