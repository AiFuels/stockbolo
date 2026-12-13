<div align="center">

<img src="docs/icon.svg" width="88" alt="StockBolo icon" />

# StockBolo

### Just say it. We'll stock it.

**Voice-first kitchen inventory, low-stock alerts, and WhatsApp supplier ordering** for café and restaurant kitchens — **in any language your team speaks**, powered by **Gemini Live**.

[![Live demo](https://img.shields.io/badge/Live_demo-stockbolo.com-FFB23F?style=for-the-badge)](https://stockbolo.com)
![Cloud Run](https://img.shields.io/badge/Cloud_Run-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white)
![Gemini Live](https://img.shields.io/badge/Gemini_Live-native_audio-4285F4?style=for-the-badge&logo=googlegemini&logoColor=white)
![Vertex AI](https://img.shields.io/badge/Vertex_AI-4285F4?style=for-the-badge&logo=googlecloud&logoColor=white)
![Google Cloud](https://img.shields.io/badge/Google_Cloud-34A853?style=for-the-badge&logo=googlecloud&logoColor=white)
![PS 02](https://img.shields.io/badge/PS_02-deskless_%26_vernacular-EA4335?style=for-the-badge)

## [▶ Try it live at stockbolo.com](https://stockbolo.com)

<sub>Built for <i>Build with Gemini</i> (YourStory × Google Cloud × Hack2skill), PS 02 — Deskless & Vernacular AI.</sub>

<img src="docs/screenshot-desktop.png" alt="StockBolo kitchen dashboard: stock cards, conversation, approvals and the push-to-talk mascot" />

</div>

## Who it's for

- **Café, restaurant, bakery, and cloud-kitchen teams:** Speak closing stock counts hands-free, in whatever language you work in, instead of typing into spreadsheets after a long shift.
- **Kitchen owners and managers:** Catch low-stock items early, compare suppliers on both price and on-time delivery history, and keep a strict approval gate before any WhatsApp order is sent.
- **Voice AI and Gemini Live developers:** A working reference for Vertex AI native audio streaming, always-on listening with interruptions in noisy rooms, a ticket-gated Live proxy on Cloud Run, and idempotent function calling with human-in-the-loop approval.

## How it works

| | Step | The cook or owner says |
|---|---|---|
| 🗣️ | **Count**: speak the closing stock | *"Paneer 2 kilo bacha, doodh khatam, tamatar 5 kilo"* |
| 🔁 | **Read back and correct**: nothing is saved until confirmed | *"Nahi, paneer 3 kilo"* … *"Haan"* |
| 🚩 | **Low-stock flag**: items under reorder level are named | *"Kya kya kam hai?"* |
| 🏪 | **Supplier pick**: ranked on price **and** punctuality | *"Haan, Sharma ko draft karo"* |
| ✅ | **Owner approval → WhatsApp order → delivery tracking** | *"Haan, bhej do"* … *"Sharma ka maal aa gaya, late aaya"* |

A late delivery lowers that supplier's on-time score, which changes the next recommendation.

## Real-world café kitchen examples

How [stockbolo.com](https://stockbolo.com) fits real day-to-day kitchen workflows:

1. **Closing stock count with wet hands and kitchen clatter**
   At 10:45 PM after service, a café cook has wet or busy hands and background pan noise. Instead of unlocking a phone to type counts, they hold push-to-talk (so clatter never triggers false inputs) and say: *"Paneer do kilo bacha, doodh khatam, tamatar paanch kilo."* StockBolo reads the counts back first. If they catch a mistake mid-sentence, they press and interrupt — *"Nahi, paneer teen kilo"* → *"Haan"* — and only confirmed numbers are saved.

2. **Any language, local words and everyday fractions**
   Kitchen staff naturally speak local ingredient names and Indian fractions (*kanda*, *batata*, *dedh kilo*, *aadha litre*, *khatam*) rather than English catalog terms. A cook can say *"Kanda paanch kilo bacha, batata khatam, doodh aadha litre"* or approve in Marathi (*"Ho, pathva"*). Because Gemini Live processes native audio directly, there is no brittle translation step, and the same works in any language Gemini speaks. StockBolo answers each person in the language they use, so a cook and an owner who speak different languages are each answered in their own.

3. **Picking reliable suppliers over "cheapest on paper"**
   When milk, paneer, or vegetables drop below reorder level before the morning rush, the cheapest vendor is not always the safest choice. Asking *"Kya kya kam hai?"* triggers `compare_suppliers`, ranking vendors by **40% on-time record, 30% price, 15% delivery time, and 15% availability**. For example, it can recommend Sharma (₹340/kg, 9/10 on-time deliveries) over Gupta (₹320/kg, 2 late deliveries this month), and split vegetable items to a produce vendor like Patil.

4. **Owner approval gate before WhatsApp ordering**
   Staff can draft restock orders at closing time without being able to send supplier messages unapproved. `draft_purchase_order` creates a **pending** order, while `place_order` refuses to execute until the owner either taps **Approve & send on WhatsApp** on their screen or gives spoken confirmation (*"Haan, bhej do"*).

5. **Morning delivery check-in that updates tomorrow's ranking**
   When the morning delivery arrives, a single voice update — *"Sharma ka maal aa gaya, time pe"* or *"Sharma ka maal aa gaya, late aaya"* — adds the delivered stock back into inventory and updates that supplier's punctuality score for future orders.

## More voice phrases to try

| Scenario | Example spoken input | What StockBolo does |
|---|---|---|
| **Count with fractions** | *"Aata dedh kilo bacha, ghee aadha kilo, cheeni khatam"* | Reads back `1.5 kg`, `0.5 kg`, `0`, then asks *"Sahi hai?"* |
| **Local item names** | *"Kanda paanch kilo baki aahe, batata khatam"* | Maps *kanda* → onion and *batata* → potato, reads back before saving |
| **Owner in another language** | *"Yes, send the Sharma order"* | Records the approval in those words and answers in English, while the cook keeps hearing their own language |
| **Mid-reply correction** | *"Nahi nahi, paneer teen kilo, baaki sahi"* | Stops audio immediately, updates paneer to `3 kg`, saves confirmed items |
| **Single-item check** | *"Doodh kitna bacha hai?"* | Calls `get_stock` and replies with the current litre count |
| **Low-stock & supplier check** | *"Kya kya kam hai? Jaldi kaun bhejega?"* | Calls `get_low_stock` and `compare_suppliers` (including delivery time & score) |
| **Draft & approve** | *"Haan, Sharma ko draft karo"* → *"Haan, bhej do"* (or *"Ho, pathva"*) | Drafts pending PO, records owner's exact approval words, builds WhatsApp preview |
| **Delivery logging** | *"Patil ka maal aa gaya, time pe"* | Adds ordered quantities to stock and records an on-time delivery |

## Try it in 30 seconds

Open **[stockbolo.com](https://stockbolo.com)** in Chrome or Safari, tap the mascot, and allow the mic. It listens all the time, so just speak:

1. **"Paneer 2 kilo bacha, doodh khatam, tamatar 5 kilo"** → it reads the counts back.
2. **"Nahi, paneer 3 kilo"**, then **"Haan"** → stock updates, doodh turns red, it recommends a supplier.
3. **"Haan, bhej do"** (or tap *Approve & send on WhatsApp*) → the WhatsApp order preview appears.

Turn on **Kitchen noise** to see that clatter never triggers it. **Reset** restores the demo kitchen.

<p align="center"><img src="docs/screenshot-tablet.png" width="420" alt="StockBolo on a kitchen tablet" /></p>

## Architecture

```mermaid
flowchart LR
  mic["🎙️ Browser mic<br/>always on, 16 kHz"] -->|"POST /api/token"| run["Cloud Run service<br/>one-page app, /api, Live proxy"]
  run -->|"signed 2-min ticket"| mic
  mic <==>|"WebSocket + ticket"| run
  run <==>|"service identity, no key file"| gemini["Gemini Live<br/>native audio<br/>on Vertex AI"]
  gemini -->|function calls| tools["Tools in the browser<br/>stock · suppliers · orders"]
  tools --> gate{"Owner<br/>approved?"}
  gate -->|yes| wa["📲 WhatsApp order<br/>(preview, mocked)"]
  gate -->|no| refused["Refused"]
  run --> fs[("Firestore<br/>cafés, team, orders")]
```

The browser never holds a Google credential, and the proxy pins the model.

## Tools (Gemini function calling)

| Tool | What it does | Needs approval |
|---|---|---|
| `get_stock` | Current stock, one item or all | No |
| `update_stock` | Saves counted quantities (absolute, safe to repeat) | Read-back "haan" from the cook |
| `get_low_stock` | Items at or below reorder level, with suggested quantity | No |
| `compare_suppliers` | Ranks: 40% on-time, 30% price, 15% delivery time, 15% availability | No |
| `draft_purchase_order` | Creates a **pending** order; repeats don't duplicate | No (creates a draft only) |
| `approve_order` | Records the owner's spoken yes, word for word | **Owner** |
| `place_order` | Sends an approved order on WhatsApp, never twice | **Yes**, refused otherwise |
| `mark_delivered` | Adds the stock and updates the supplier's punctuality | No |
| `list_orders` | Recent orders and status | No |

Every call shows in the **Log** tab with time, arguments and result.

## Impact

**~30 minutes** of closing count and phone-call ordering → **under 5 minutes** by voice *(our estimate, not a measured study)*.
Orders go to whoever turns up on time, not just whoever is cheapest today.

<details>
<summary><b>Why voice, and why Gemini Live</b></summary>

- Cooks have wet, busy hands at a hot range; speaking a count beats typing it.
- They think in their own language. A multilingual native-audio model understands *"dedh kilo"*, *"khatam"*, *"kanda"* directly, with no translation step.
- Gemini Live does audio in, audio out, transcripts and function calling in one session, so a correction mid-sentence just works.
- Low latency: the header badge shows time from releasing the button to the first audio of the reply.

</details>

<details>
<summary><b>Design decisions</b></summary>

- **Push-to-talk, not always-on.** Kitchens are loud. Automatic voice detection is off; the app marks speech start and end itself.
- **Pressing while it talks is the interruption.** Audio stops instantly and the cook's correction takes over.
- **Read-back before every write.** `update_stock` refuses unless the counts were read back and confirmed.
- **Human approval gate.** `place_order` refuses anything the owner has not approved, in the panel or by voice.
- **WhatsApp, not robocalls.** Suppliers ignore bot calls; they answer WhatsApp.
- **Idempotent tools.** An interruption can cancel or repeat a call, so every write is safe to repeat.
- **Session resumption and context compression** keep a long shift alive across reconnects.

</details>

<details>
<summary><b>What's real vs. mocked</b></summary>

**Real:** Gemini Live on Vertex AI (project `aifuels-labs`), live voice in and out, function calling, the ticket-gated proxy, the approval gate, the credits meter.

**Mocked:**
- **WhatsApp sending.** The order message is built and previewed on screen; nothing is sent to a real number.
- **Kitchen and suppliers.** 16 demo items and 3 made-up suppliers (Sharma, Gupta, Patil) with seeded prices and on-time history.
- **Storage.** Data lives in your browser (`localStorage`, synced across tabs), so each visitor gets their own demo kitchen. No backend database.
- **Kitchen noise** is synthetic Web Audio, for demoing in a quiet room.

</details>

<details>
<summary><b>Run locally</b></summary>

Node 22 (see `.nvmrc`; Cloud Run runs `node:22-slim`).

```bash
npm ci
npm run dev:server   # server/server.mjs on :8080, the same server Cloud Run runs (/api, /live)
npm run dev          # http://localhost:5173, Vite forwards /api and the /live WebSocket to :8080
```

Dev and prod share one backend: there is no separate dev API. Signed-in features and `/api/places` need
`GCP_SA_JSON` (`personal-secret /gemini AIFUELS_LABS_SA_JSON`) and `PLACES_KEY` in the `dev:server` environment.
The Live proxy gets its Vertex AI token from the Cloud Run metadata server, so live voice works only on Cloud Run
(a tagged preview revision is the way to try it, see `scripts/deploy-gcp.sh`).

Checks: `npm run typecheck`, `npm test` (unit tests, no credentials), `npm run lint`, `npm run build`
(type-checks first, so a type error fails the build and the image). `npm run test:int:emu` runs the
role and places tests against the Firestore emulator (needs Java 21, no credentials). `npm run test:e2e` is
the Playwright smoke test of the built page.

Code map: `src/live.ts` (Live session, tools, prompt) · `src/store.ts` (data, tools, approval gate) · `src/audio.ts` (mic, playback, noise) · `src/app.ts` (the one page: 3D café, stations, books, sign-in) · `src/voice.ts` (voice dock) · `src/panels.ts` (orders, suppliers, actions, activity) · `src/cloud.ts` (signed-in café: Firestore sync) · `api/` (accounts, admin, config, places; bundled into `server/api/`) · `server/server.mjs` (Cloud Run server and Live proxy).

</details>

<details>
<summary><b>Environment variables</b></summary>

Everything runs as one Cloud Run service (`stockbolo`, project `aifuels-labs`, `us-central1`) under the `bhandar-app` service account, so Vertex AI and Firestore need no key file. Secrets live in Infisical (folder `/stockbolo`) and `scripts/deploy-gcp.sh` passes them in at deploy time.

| Variable | Purpose |
|---|---|
| `TICKET_SECRET` | Signs the short-lived Live tickets |
| `GOOGLE_CLIENT_ID` | Google sign-in on / and /admin |
| `ADMIN_EMAILS` | Who can open /admin |
| `VITE_GMAPS_KEY` | Maps key baked into the frontend (referrer-restricted) |
| `PLACES_KEY` | Server-only key for Places API (New), used by `/api/places` |
| `CREDIT_BUDGET` | Credits meter budget in USD (default 100) |
| `GCP_PROJECT`, `GCP_REGION`, `LIVE_MODEL` | Plain settings |

</details>

<sub>Item images: [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) by Microsoft (MIT). Maps: Google Maps, falling back to [Leaflet](https://leafletjs.com) with © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.</sub>
