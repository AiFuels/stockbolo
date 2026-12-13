# StockBolo — demo video script

- **Prototype:** https://stockbolo.vercel.app
- Brief, build journey and deck live in `../submission/`.

## Demo video script (90 seconds)

*Setup: laptop or tablet on a kitchen counter, kitchen noise on (or a real kitchen). Screen recording plus a phone camera on the cook's hands if possible. Start with a fresh demo (Reset).*

**Beat 1 — Noise and the count (0:00–0:20)**
- Caption: *"10:45 pm. Closing stock at a Pune café. Usually 30 minutes on paper."*
- Toggle **Kitchen noise** on; clatter is audible. Tap **Start shift**.
- Cook holds the button: *"Paneer do kilo bacha, doodh khatam, tamatar paanch kilo."*
- StockBolo: *"Paneer 2 kilo, doodh zero, tamatar 5 kilo — sahi hai?"*
- Point at: the noise didn't trigger anything; the latency badge.

**Beat 2 — Interruption and correction (0:20–0:35)**
- While StockBolo is still speaking, cook presses the button: *"Nahi nahi, paneer teen kilo."*
- Audio stops instantly ("interrupted" marker). StockBolo: *"Paneer 3 kilo — baaki sahi?"* Cook: *"Haan."*
- Stock rows flash and count down; doodh turns red **Out**. Caption: *"Nothing is saved until it's read back."*

**Beat 3 — Low stock and the supplier pick (0:35–0:55)**
- StockBolo: *"Doodh khatam hai aur paneer low hai. Sharma ₹340 kilo, 10 mein se 9 baar time pe; Gupta ₹320 sasta hai par is mahine 2 baar late. Sharma ko order draft karun?"*
- Cook: *"Haan, draft karo."* The order card slides into **Approvals** with a pending badge.
- Caption: *"Punctuality decides the order, not just price."*

**Beat 4 — Approval gate and WhatsApp (0:55–1:12)**
- Show the action log: a blocked `place_order` in red if attempted, or just the pending card. Caption: *"No approval, no order."*
- Owner taps **Approve & send on WhatsApp** (or says *"haan, bhej do"*). The WhatsApp preview appears: *"Namaste Sharma ji 🙏 … Total ₹…"*. StockBolo: *"WhatsApp pe bhej diya."*

**Beat 5 — Delivery updates punctuality (1:12–1:30)**
- Next morning (caption). Cook: *"Sharma ka maal aa gaya, par late aaya."*
- The Suppliers tab: Sharma's last dot turns red, ring drops 9 → 8; stock rows count back up.
- Closing caption: *"Count + order: 30 minutes → under 5. Built on Gemini Live."* Show URL and repo.
