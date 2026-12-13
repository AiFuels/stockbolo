# Bhandar — the kitchen store-keeper you just talk to

*Bhandar* (भंडार) is Hindi for a store room. Voice stock counts and supplier orders for café kitchens, built on Gemini Live.

**Live:** https://bhandar-kitchen-agent.vercel.app · Built for *Build with Gemini* (YourStory × Google Cloud × Hack2skill), PS 02: deskless, vernacular operations.

The cook holds one big button and says, in Hindi, Marathi or Hinglish, *"paneer 2 kilo bacha, doodh khatam, tamatar 5 kilo"*. Gemini Live reads it back, takes a mid-sentence correction (*"nahi, paneer 3 kilo"*), updates stock, flags what is low, and recommends a supplier on **price and punctuality**. The owner approves with one tap (or says *"haan, bhej do"*), and the order goes to the supplier as a WhatsApp message. When the delivery arrives, marking it on time or late updates that supplier's record, which decides the next recommendation.

## The problem

Closing stock in a small Indian café kitchen is done on paper at the end of a 12-hour shift: count, write, phone the owner, the owner calls or WhatsApps a supplier from memory. It takes about 30 minutes, items get missed, and orders go to whoever is cheapest today rather than whoever actually turns up on time. The people doing it have wet hands, are standing at a hot range, and think in Hindi or Marathi, not in a spreadsheet.

## Why voice, and why push-to-talk

- **Hands are busy and dirty.** Speaking a count is faster than typing it, and needs no literacy in English UI.
- **Vernacular, code-mixed speech.** "Dedh kilo", "khatam", "kanda" (Marathi for onion) are understood directly by a native-audio model; no translation step.
- **Kitchens are loud.** Always-on voice detection fires on every pan clatter and exhaust hood. Bhandar turns automatic voice detection off and uses **push-to-talk**: the app marks the start and end of speech itself (`activityStart` / `activityEnd`), so noise never interrupts the agent, and pressing the button while it is speaking *is* the interruption.
- **Read-back before every write.** Nothing is saved until the agent has read the numbers back and heard "haan". The `update_stock` tool refuses unless `read_back_confirmed` is true.
- **Human approval gate.** `place_order` refuses any order the owner has not approved. Approval comes only from the manager panel or the owner's spoken yes, which is recorded word-for-word.
- **No bot phone calls to suppliers.** Suppliers ignore robocalls; they answer WhatsApp. Orders are sent as a WhatsApp message (mocked in this prototype, previewed on screen).

## Architecture

```
 Browser (kitchen tablet)            Vercel                 Cloudflare Worker        Google Cloud
 ┌───────────────────────────┐ POST ┌────────────────┐     ┌──────────────────┐     ┌─────────────────┐
 │ Push-to-talk, 16 kHz mic  │ ───► │ /api/token     │     │ bhandar-live     │     │ Vertex AI       │
 │ Live WebSocket            │ ◄─── │ signed 2-min   │     │ holds the        │ ──► │ Gemini Live     │
 │  audio in → audio out     │      │ ticket         │     │ service-account  │ ◄── │ native audio    │
 │  transcripts both ways    │      └────────────────┘     │ key, pins model  │     │ (aifuels-labs)  │
 │  function calls → tools   │ ═══════ WebSocket ════════► │                  │     └─────────────────┘
 │ Stock·Approvals·Suppliers │                             └──────────────────┘
 │ localStorage + Broadcast  │
 └───────────────────────────┘
```

- **Gemini on Google Cloud:** Gemini Live runs on **Vertex AI** in the `aifuels-labs` project. Vertex Live has no browser tokens, so a small **Cloudflare Worker** (`proxy/`) holds the service-account key, gets Google access tokens, opens the Vertex Live WebSocket and relays messages. It sets the model itself, so a browser can't pick another one.
- **No credentials in the browser:** `/api/token` hands out an HMAC-signed ticket valid for 2 minutes; the Worker refuses connections without one.
- **Gemini API fallback:** with `LIVE_BACKEND=gemini`, `/api/token` mints a single-use Gemini API ephemeral token instead and the browser connects straight to Gemini Live. The browser speaks the same Live protocol either way (`src/live.ts`, no SDK).
- **Model:** a Gemini Live native-audio model (`LIVE_MODEL`). Audio in, audio out, input and output transcription and function calling in one session.
- **Session resumption and context compression** are on, so a long shift survives reconnects.
- **State:** a small store in the browser (`src/store.ts`), saved in `localStorage` and synced between tabs with `BroadcastChannel`, so every visitor gets their own demo kitchen and a manager tab stays in sync with the kitchen tab. *Reset* restores the demo data. A production version would move the same store behind an API.
- **Latency badge:** time from releasing the talk button to the first audio chunk of the reply.
- **Kitchen noise toggle:** a synthetic kitchen (exhaust hood rumble, tawa sizzle, steel clatter) generated with Web Audio, for demoing in a quiet room.

## Tools (Gemini function calling)

Every write is idempotent, because an interruption can cancel or repeat a tool call.

| Tool | What it does | Safety |
|---|---|---|
| `get_stock(item?)` | Current stock, one item or all | read |
| `update_stock(updates[], read_back_confirmed)` | Sets counted quantities (absolute, so repeats are harmless). Understands Hindi/Marathi/English names, g/ml | refused unless read back and confirmed |
| `get_low_stock()` | Items at or below reorder level, with a suggested order up to par | read |
| `compare_suppliers(items[])` | Ranks suppliers: 40% on-time record, 30% price, 15% delivery time (tracked), 15% availability today | read |
| `draft_purchase_order(supplier, items[], reason)` | Creates a **pending** order | same draft twice returns the existing one |
| `approve_order(po_id, spoken_by_owner)` | Records the owner's spoken approval, word for word | only on an explicit owner yes |
| `place_order(po_id)` | Sends the approved order as a WhatsApp message | refused unless approved; never sends twice |
| `mark_delivered(po_id, on_time)` | Records the delivery, adds stock, updates punctuality | second call changes nothing |
| `list_orders()` | Recent orders and status | read |

Every call appears in the **Action log** with a timestamp, its arguments and its result.

## Mock data

16 kitchen items (paneer, doodh, dahi, butter, ghee, cream, atta, maida, chawal, tamatar, pyaaz, aloo, adrak, hari mirch, oil, cheeni) with unit, quantity, reorder level and par. Three suppliers: **Sharma Dairy & Provisions** (pricier, 9 of 10 on time), **Gupta Wholesale Mart** (cheapest, late twice this month), **Patil Fresh Mandi** (vegetables only, punctual). Each has a location; the Suppliers tab maps them with road distance and typical delivery time, which the agent also uses to answer "how fast can it come?". Orders move pending → approved → placed → delivered.

## Run it

```bash
npm install
GEMINI_API_KEY=your-key npm run dev     # http://localhost:5173
```

Open in Chrome, tap **Start shift**, allow the microphone, then hold the button (or Space) and speak. Try:

1. "Paneer 2 kilo bacha, doodh khatam, tamatar 5 kilo" → it reads back
2. "Nahi, paneer 3 kilo" → corrected read-back → "haan"
3. It names what's low and recommends Sharma over Gupta, citing price and on-time record → "haan, draft karo"
4. Tap **Approve & send on WhatsApp** (or say "haan, bhej do") → WhatsApp preview
5. "Sharma ka maal aa gaya, late aaya" (or tap **Late**) → punctuality drops, next recommendation changes

**Vertex AI backend (production):** deploy the Worker in `proxy/` to Cloudflare, and give it two secrets: `GCP_SA_KEY` (a service-account JSON with the Vertex AI User role) and `TICKET_SECRET`. Project, region and model are in `proxy/wrangler.toml`. On the web app set `LIVE_BACKEND=vertex`, `LIVE_PROXY_URL` (the Worker URL) and the same `TICKET_SECRET`.

**Gemini API backend:** set only `GEMINI_API_KEY` (optionally `LIVE_MODEL`).

## Code map

- `api/token.ts` — proxy ticket / ephemeral token endpoint
- `proxy/` — Cloudflare Worker relaying Gemini Live on Vertex AI
- `src/live.ts` — Gemini Live session, tool declarations, system prompt
- `src/store.ts` — data, tools, idempotency, approval gate
- `src/audio.ts` — mic worklet, audio playback, kitchen noise
- `src/main.ts`, `src/style.css`, `index.html` — the kitchen-tablet UI

## Credits

Item images: [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) by Microsoft (MIT). Map: [Leaflet](https://leafletjs.com) with © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
