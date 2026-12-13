# StockBolo: agent instructions

## Secrets: Infisical only
- Infisical (secrets.secarc.app, org AiFuels, project AiFuels, env prod) is the single source of truth.
  App secrets live in folder `/stockbolo`: TICKET_SECRET, GOOGLE_CLIENT_ID, GMAPS_KEY, ADMIN_EMAILS, PLACES_KEY
  (server-only key for Places API (New), used by /api/places; see the cost notes at the top of api/places.ts).
- Read with `personal-secret /stockbolo <NAME>`; write with `scripts/infisical-set.sh /stockbolo <NAME>` (value on stdin).
- Never put a secret in the repo, a dashboard, or a command line. Deploys pull them from Infisical.

## Hosting: Google Cloud only
- One Cloud Run service `stockbolo` (project aifuels-labs, us-central1) serves the one-page app at / (/owner redirects there), /admin,
  /demo, /posts, every /api route and the Gemini Live WebSocket proxy to Vertex AI (`server/server.mjs`).
- It runs as `bhandar-app@aifuels-labs.iam.gserviceaccount.com`; Vertex AI and Firestore use that identity,
  so no service-account key is used at runtime.
- Deploy with `scripts/deploy-gcp.sh` (Cloud Build + Cloud Run). gcloud must run with
  `CLOUDSDK_CONFIG=~/AiFuels/.gcloud` and `--account ericdpsg@gmail.com`; never the default gcloud login.
- stockbolo.com and www are Cloud Run domain mappings; Cloudflare is DNS only (no proxy, no Workers).
- No Vercel, no Cloudflare Workers. Anything that costs money (min-instances > 0, load balancers) needs Eric's OK.
- Preview a branch without touching production: `TAG=name scripts/deploy-gcp.sh` (no-traffic revision at https://name---stockbolo-yj47hrav5a-uc.a.run.app).

## Local dev and checks
- Node 22 (`.nvmrc`, `engines`), the same major as the `node:22-slim` image.
- `npm run dev:server` (bundles api/ and runs server/server.mjs on :8080) plus `npm run dev` (Vite on :5173,
  forwarding /api and the /live WebSocket to :8080). There is no separate dev API; dev runs the prod server code.
- Before pushing: `npm run typecheck`, `npm run lint`, `npm test` (no credentials), `npm run build` (runs typecheck first).
  CI (`.github/workflows/ci.yml`, required check `ci`) runs the same on every PR.
- `npm run test:int:emu` runs the role and places tests (tests/integration) against the Firestore emulator (needs Java 21);
  they refuse to run without it. Places replays tests/integration/fixtures/places; `test:places:live` calls the real API.
- `npm run test:e2e`: Playwright smoke test of the built page (tests/e2e). Lint is Biome (biome.json, formatter off).
- Runtime deps are only what server/server.mjs and the bundled api/ import (firestore, google-auth-library, ws).
  Everything the browser bundle uses (three, leaflet) and every tool is a devDependency, so the image stays lean.
