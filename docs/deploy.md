# Deploying StockBolo

`scripts/deploy-gcp.sh` is the only way to ship. It stops at the first failure, and production
keeps serving the previous revision.

1. **Source.** The tree must be clean, and HEAD must be on `origin/main`. A preview
   (`TAG=name scripts/deploy-gcp.sh`) may come from any branch or from a dirty tree.
2. **Checks.** It runs `npm run typecheck`, `npm test` and `npm run build`.
3. **Secrets.** It reads `GMAPS_KEY`, `TICKET_SECRET`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS` and
   `PLACES_KEY` from Infisical `/stockbolo`. If any of them is empty, the deploy stops. Each value is
   JSON-encoded into the env file, so quotes or colons in a value cannot break it.
4. **Build.** Cloud Build builds the image, tagged with the commit (plus `-dirty` for a dirty preview).
5. **Revision with no traffic.** The new revision is created with these flags:
   - `--no-traffic --tag c-<sha>`, or the preview's own tag.
   - `--cpu-boost`, so cold starts get extra CPU while the instance starts.
   - `--no-session-affinity`, so there is no `GAESA` cookie and `/assets` responses can stay `public`.
   - A startup probe on `/health`.

   `/health` returns 503 while config, the API bundle or `dist` is missing. In production, the
   server also refuses to start without `TICKET_SECRET`, `GOOGLE_CLIENT_ID` and `PLACES_KEY`.
6. **Smoke test.** The script curls `/health` (it must say `"ok":true`) and `/` on the tagged URL.
7. **Traffic.** Only after step 6 passes does it move 100% of traffic to the new revision and drop the
   candidate tag. A preview stops at step 6 and prints its URL.

Cost note: startup CPU boost bills the extra CPU only while an instance starts. With `min-instances 0`,
that is a few seconds per cold start.

## Server behaviour worth knowing when you operate it

- **Live sessions.** A signed-in caller (the bearer Google ID token on `/api/token`) gets 15-minute
  sessions. An anonymous caller gets a demo: 3 sessions a day per IP, 5 minutes each. Each instance
  takes at most 20 sessions at once. Once this month's spend in Firestore `usage/{YYYY-MM}` reaches
  `CREDIT_BUDGET`, new sessions are refused.
  Override these with `LIVE_FULL_SESSION_S`, `LIVE_DEMO_SESSION_S`, `DEMO_SESSIONS_PER_DAY` and
  `MAX_LIVE_SESSIONS`.
- **Tickets.** A ticket lasts 30 s and works once. The record of used tickets is kept per instance, so
  with 4 instances one ticket could in theory open one session on each instance within those 30 s.
- **Spend.** Only admins (`ADMIN_EMAILS`, with a bearer ID token) can read it, at `/api/usage`. The
  public `/usage` alias is gone.
- **Shutdown.** On SIGTERM, every Live socket gets close code 1012 (service restart). The server then
  writes the usage it has not saved yet and exits within 8 s.
- **Logs.** Every log line is JSON with a `severity`. Errors carry the Error Reporting type. Each Live
  session ends with one `live session` line: duration, close codes, tokens and USD. That is enough
  for log-based metrics.
- **CSP.** The full policy runs in Report-Only mode. Violations show up as `csp report` warnings.
  Once a week of reports is clean, rename the header to `content-security-policy` in
  `server/security.mjs`.

## Edge cache (LP-1): proposed, not switched on

Today every static request goes to one `us-central1` container, which adds about 450 ms per request
and up to 4 s on a cold start. The server now sends the right headers for a shared cache:

- `/assets/*` (hashed): `public, max-age=31536000, immutable`
- Pictures and video: `public, max-age=86400, stale-while-revalidate=604800`
- Pages: `no-cache`, with an `ETag`, so a repeat visit gets a 304

There is no `Set-Cookie` once session affinity is off. What is missing is the edge itself.

**Option A: Cloudflare proxy (free plan).** Cloudflare already hosts the DNS. **This changes DNS: do
not do it without Eric's OK.** It also reverses the rule "Cloudflare is DNS only" in CLAUDE.md.

1. Try it on a test hostname first, such as `edge.stockbolo.com`, before touching the apex.
2. SSL/TLS mode: **Full (strict)**.
3. Cache Rule: when the URI path starts with `/assets/`, set *Eligible for cache* and *Edge TTL: use
   cache-control header*. Add a second rule for `*.webp`, `*.jpg`, `*.png` and `*.mp4` with the same
   settings. Everything else (`/`, `/api/*`, `/live`) bypasses the cache.
4. Network: WebSockets **on**, so `/live` keeps working through the proxy.
5. Check: `curl -sI https://edge.stockbolo.com/assets/<file>.js` shows `cf-cache-status: HIT` on the
   second request, and a voice session still connects.

Risk: stockbolo.com is a Cloud Run domain mapping with a Google-managed certificate. Google renews
that certificate by checking that the DNS points at `ghs.googlehosted.com`. A proxied record hides
that, so renewal can fail about 90 days later. Before you proxy the apex, confirm that renewal still
works on the test hostname, or move the origin to the `run.app` URL with an Origin Rule that
overrides the Host header.

**Option B: Firebase Hosting (free tier) in front of Cloud Run.** Hosting serves `dist/` from
Google's CDN and rewrites `/api/**` to the `stockbolo` service. This keeps hosting on Google Cloud
only. Hosting rewrites do not carry WebSockets, so `/live` has to go straight to the service on its own
hostname. It also needs a `firebase.json` and a DNS change, so it needs Eric's OK too.
