# Bhandar — submission pack

- **Prototype:** https://bhandar-kitchen-agent.vercel.app
- **Code:** GITHUB_URL
- **Track:** PS 02 — deskless, vernacular operational workflows

---

## 1. Prototype brief

**Problem.** In India's small cafés and restaurants, closing stock and reordering happen on paper at the end of a shift. A tired cook counts about 15 items, writes them down, tells the owner, and the owner orders from memory, usually from whoever is cheapest that day. It takes around 30 minutes, items get missed, and kitchens run out of paneer or milk mid-service because the cheap supplier turned up late again.

**User.** The kitchen cook or store-keeper (hands busy, speaks Hindi, Marathi or Hinglish, works next to a loud range and exhaust hood) and the café owner (approves spend, often off-site on a phone).

**Solution.** Bhandar is a voice agent on a kitchen tablet. The cook holds one button and says the counts in their own words. Gemini Live reads them back, accepts corrections mid-sentence, saves the stock, and says what is running low. It recommends a supplier using both **price and on-time delivery record** ("Sharma ₹340 a kilo, 9 of 10 on time; Gupta ₹320 but late twice this month"), drafts the order, and waits. Nothing is sent until the owner approves, by a tap on the manager panel or by saying "haan, bhej do". The order then goes to the supplier as a WhatsApp message. When goods arrive, the cook says whether they were on time, and that updates the supplier's record for the next decision.

**Gemini use.**
- **Gemini Live, native audio** — real-time speech in and speech out in code-mixed Hindi/Marathi/English, with transcripts of both sides.
- **Push-to-talk in noise** — automatic voice detection is switched off; the app sends explicit start and end of speech, so kitchen clatter never triggers or interrupts the agent, and pressing the button mid-reply is a clean interruption.
- **Function calling with guard rails** — 9 tools (`get_stock`, `update_stock`, `get_low_stock`, `compare_suppliers`, `draft_purchase_order`, `approve_order`, `place_order`, `mark_delivered`, `list_orders`). A read-back is required before any write; `place_order` is refused without owner approval; every write is idempotent because interruptions can cancel or repeat calls.
- **Ephemeral tokens** — single-use, short-lived tokens from a server endpoint, so the API key never reaches the tablet.
- **Session resumption and context compression** — a whole shift in one conversation.

**Impact.** Closing stock count plus the order goes from **about 30 minutes on paper to under 5 minutes by voice**. Fewer stock-outs during service, because low items are caught the same night. Better suppliers over time, because punctuality is recorded on every delivery and weighs 60% in the recommendation. The owner keeps control of every rupee spent. It needs no typing and no English, so it works for the people who actually run the kitchen.

---

## 2. Build journey

**Start: the wrong idea.** Our first shortlisted idea was consumer social networking with café table booking. The jury's feedback was direct: it did not fit the deskless, vernacular operations brief. They pointed us at a real frontline bottleneck, like café kitchen or inventory work, built around Gemini Live in a noisy environment with human approval gates.

**Choosing the pivot.** We wrote up 32 candidate ideas and scored them against the official criteria (Gemini capability 25%, product quality 25%, impact 20%, innovation and presentation 20%, posts 10%). The café kitchen supplies agent won: it is a daily, painful, spoken task; it needs real-time voice; and it has a natural approval gate (spending money).

**What reviewers taught us before we wrote code.**
- *Don't have a bot phone suppliers* — they hang up on robocalls. Suppliers in India live on WhatsApp, so the agent writes a WhatsApp order instead.
- *Kitchens are loud* — always-listening voice detection fires on every clang. We went push-to-talk, which also gives the cook a clear, physical way to interrupt.
- *Make the decision visible* — the supplier recommendation cites price and punctuality out loud, and punctuality is updated by real deliveries, so the loop closes.

**Building it.**
1. *Data and tools first.* A small store with 15 items, 3 suppliers with delivery histories, and orders with a status machine (pending → approved → placed → delivered). Each tool was written to be safe to repeat: stock counts are absolute, a duplicate draft returns the existing order, and a sent order is never sent twice.
2. *Guard rails in the tools, not just the prompt.* The prompt asks for a read-back, but `update_stock` also refuses without `read_back_confirmed`, and `place_order` refuses anything unapproved. In the action log you can see a blocked attempt in red.
3. *Gemini Live in the browser.* A 16 kHz mic stream from an AudioWorklet, 24 kHz playback with instant flush on interruption, explicit activity start/end for push-to-talk, and transcripts of both sides. A tiny server endpoint mints single-use ephemeral tokens.
4. *Designing for the tablet on the counter.* One huge saffron button, a live waveform ring around it, stock rows that flash and count up as values change, an approvals panel with a WhatsApp preview, a supplier punctuality view, an action log, and a latency badge (time from releasing the button to the first word back).
5. *Demo realism.* A "kitchen noise" switch synthesises exhaust-hood rumble, tawa sizzle and steel clatter, so the noise story can be shown in any room.

**What we would do next.** Real WhatsApp Business API sending and supplier replies; a shared backend so the owner's phone and the kitchen tablet are separate devices; recipes linked to sales so the agent predicts tomorrow's needs; Vertex AI on Google Cloud behind a server proxy for enterprise customers.

---

## 3. Demo video script (90 seconds)

*Setup: laptop or tablet on a kitchen counter, kitchen noise on (or a real kitchen). Screen recording plus a phone camera on the cook's hands if possible. Start with a fresh demo (Reset).*

**Beat 1 — Noise and the count (0:00–0:20)**
- Caption: *"10:45 pm. Closing stock at a Pune café. Usually 30 minutes on paper."*
- Toggle **Kitchen noise** on; clatter is audible. Tap **Start shift**.
- Cook holds the button: *"Paneer do kilo bacha, doodh khatam, tamatar paanch kilo."*
- Bhandar: *"Paneer 2 kilo, doodh zero, tamatar 5 kilo — sahi hai?"*
- Point at: the noise didn't trigger anything; the latency badge.

**Beat 2 — Interruption and correction (0:20–0:35)**
- While Bhandar is still speaking, cook presses the button: *"Nahi nahi, paneer teen kilo."*
- Audio stops instantly ("interrupted" marker). Bhandar: *"Paneer 3 kilo — baaki sahi?"* Cook: *"Haan."*
- Stock rows flash and count down; doodh turns red **Out**. Caption: *"Nothing is saved until it's read back."*

**Beat 3 — Low stock and the supplier pick (0:35–0:55)**
- Bhandar: *"Doodh khatam hai aur paneer low hai. Sharma ₹340 kilo, 10 mein se 9 baar time pe; Gupta ₹320 sasta hai par is mahine 2 baar late. Sharma ko order draft karun?"*
- Cook: *"Haan, draft karo."* The order card slides into **Approvals** with a pending badge.
- Caption: *"Punctuality decides the order, not just price."*

**Beat 4 — Approval gate and WhatsApp (0:55–1:12)**
- Show the action log: a blocked `place_order` in red if attempted, or just the pending card. Caption: *"No approval, no order."*
- Owner taps **Approve & send on WhatsApp** (or says *"haan, bhej do"*). The WhatsApp preview appears: *"Namaste Sharma ji 🙏 … Total ₹…"*. Bhandar: *"WhatsApp pe bhej diya."*

**Beat 5 — Delivery updates punctuality (1:12–1:30)**
- Next morning (caption). Cook: *"Sharma ka maal aa gaya, par late aaya."*
- The Suppliers tab: Sharma's last dot turns red, ring drops 9 → 8; stock rows count back up.
- Closing caption: *"Count + order: 30 minutes → under 5. Built on Gemini Live."* Show URL and repo.

---

## 4. Checklist (team)

- [ ] Record the 90-second video using the script above (screen + audio; Chrome, mic allowed)
- [ ] Make the PDF deck (problem, user, demo screenshots, architecture, tools and guard rails, impact number, next steps)
- [ ] Two LinkedIn posts (build journey + demo clip)
- [ ] Submit on Hack2skill: brief (section 1), prototype link, GitHub link, video, build journey (section 2), deck PDF — before **13 Dec 2026, 11:59 PM IST**
