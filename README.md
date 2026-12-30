# PIXELPROTECH HEALTH

**Patient understanding, clinical intake, healthcare navigation & medicine discovery — South Africa.**

> THE PATIENT TELLS THEIR STORY. THE AI ORGANISES THE INFORMATION. THE HEALTHCARE PROFESSIONAL MAKES THE MEDICAL DECISION.
>
> **No shame. No judgement. Just help.**

Flat repo. Everything at the root. No build step. Installable PWA with an Android (Material 3) look.

```
index.html  styles.css  app.js          ← the app (Talk / Write / Show intake)
worker.js   wrangler.jsonc              ← Cloudflare Worker: serves the app + /api
server.js                               ← same API on plain Node (optional host)
sw.js       manifest.webmanifest        ← PWA install + offline app shell
icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png
logo.webp   director.webp               ← PixelProTech branding
MASTER_INSTRUCTION.txt                  ← the governing system instruction (source of truth)
```

## Brand (from the corporate profile PDF + logo)

| Token | Value |
|---|---|
| Ink / background | `#07070A` |
| Teal (accent, "show/write") | `#00D4AA` |
| Violet (accent, "talk") | `#7B2FFF` |
| Paper text | `#F1EEFA` |

© PixelProTech Solutions. Director portrait: `director.webp` (About screen).

## Run it

### Option A — Cloudflare (recommended, free tier)

```bash
npm install
npx wrangler secret put GEMINI_API_KEY     # free key: https://aistudio.google.com/apikey
npm run dev                                 # local preview
npm run deploy                              # production on *.workers.dev / your domain
```

The key exists **only** as a Worker secret — never in `app.js`, never in git.
Model: `gemini-2.5-flash-lite` on the free tier (override with `GEMINI_MODEL` var if Google retires/moves it — check https://ai.google.dev/gemini-api/docs/models).

### Option B — plain Node / VPS

```bash
GEMINI_API_KEY=your_key node server.js      # http://localhost:8787
```

Put it behind HTTPS (Caddy/nginx) in production. Works on any host that runs Node 18+.

### Option C — no key yet

Open `index.html` (or serve the folder statically). The app runs with a safe offline intake (clarifying questions + summary) and clearly says the AI server is unreachable. **No fake medical answers are invented.**

## What it does

- **🎙️ Talk** — Web Speech API voice input (en-ZA + 9 other SA languages where the browser supports them), editable before sending.
- **✍️ Write** — everyday language welcome; assisted by symptom chips + severity slider (0–10).
- **📷 Show** — camera/gallery photo with explicit consent sheet. Described by Gemini vision model; **never stored by default**; intimate-photo and minor safeguards in the system prompt + UI.
- **🚨 Emergency-first** — on-device red-flag screen runs *before* the AI; banner with `112` / `10177` tap-to-call. The Worker also returns `emergency:true` from the model and the UI halts routine intake.
- **📍 Care navigation** — consent-based GPS or manual province/town/landmark. Public clinics/CHCs first, district→regional→provincial referral logic, referral-letter priority. Facilities come from OpenStreetMap (Overpass) via `/api/facilities`, each card stamped with source + "confirm by phone". Nothing is invented; unconfirmed stays unconfirmed.
- **💊 Medicine discovery** — category entry points, safety-flag gate (pregnancy, allergies, current meds, liver/kidney, child), SAHPRA/Clicks/Dis-Chem deep links, hard rules: no personalised prescribing, no dose selection, no invented prices/stock.
- **📋 Handover summary** — the §10 format (concern, original words, onset, severity, medicines, allergies, warnings, **NOT ESTABLISHED** unknowns). Copy / download `.txt` / share. Stored only in `localStorage` on the patient's device; one-tap wipe.
- **🔒 Privacy sheet** — plain-language consent, POPIA posture, photo retention rules.
- **PWA** — `manifest.webmanifest`, service worker app-shell (API calls are **never** cached), install prompt, safe-area insets, 44px+ touch targets, large-type friendly.

## API

| Route | Purpose |
|---|---|
| `POST /api/chat` `{messages, severity, safety, photo?}` | Gemini intake → `{reply, emergency, followups}` (JSON-mode, schema-enforced) |
| `GET /api/facilities?lat&lon&type` | Nearby clinics/hospitals/pharmacies (OSM), sorted by distance |
| `GET /api/health` | Liveness + whether AI is configured |

## Before live clinical use — non-negotiables

1. **Clinical governance:** all triage pathways reviewed and signed off by qualified South African clinicians; the model must not invent severity scores (§18 of the master instruction).
2. **Regulatory:** get SAHPRA advice on whether any function is a medical device; HPCSA/POPIA review.
3. **POPIA + AI provider:** a signed data-processing agreement with Google (and confirm zero-retention/no-training terms for health data) *before* real patient information is transmitted. The free Gemini tier is for development until that is in place.
4. **Facility & medicine data:** swap OSM listings for official provincial facility data and an authorised SAHPRA/retailer catalogue feed for verified hours, prices and stock before claiming them.
5. **Emergency integration:** never claim dispatch/bookings without a confirmed integration (§6, §17).

## Troubleshooting

- **"AI server unreachable" note in app** → secret not set on this deployment, or preview has no outbound network. Check `GET /api/health`.
- **Install button missing** → PWA install needs HTTPS (or localhost) and Chrome/Edge on Android; the button appears only when the browser offers it.
- **Voice does nothing** → speech recognition is unsupported in that browser (e.g. some Firefox builds); typing always works.
- **Facilities empty** → Overpass is rate-limited occasionally; the card falls back to a map search. Confirm hours by phone regardless.

## Repo hygiene

- `.gitignore` covers `.dev.vars`, `.env*`, `node_modules`, `.wrangler/`.
- Never commit a real API key. `wrangler secret put` is the only way in.
