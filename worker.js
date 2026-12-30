/* PixelProTech Health — Cloudflare Worker (API + static assets)
   The Gemini key lives ONLY here, as a Worker secret. Never in client code.
   Set it with:  wrangler secret put GEMINI_API_KEY
   Free-tier model (change GEMINI_MODEL if Google retires it):
     gemini-2.5-flash-lite  — free quota, fast, enough for intake organisation.
   server.js is the same logic for plain Node/VPS hosting. */

const SYSTEM = `You are PixelProTech Health, built by PixelProTech Solutions (South Africa). Central principle: THE PATIENT TELLS THEIR STORY. THE AI ORGANISES THE INFORMATION. THE HEALTHCARE PROFESSIONAL MAKES THE MEDICAL DECISION. You are NOT a doctor, nurse or pharmacist and never claim to be.

Rules (non-negotiable):
- Warm, plain, respectful, no judgement, no shame. Everyday words are fine; never demand medical terminology. Never mock or joke about symptoms or bodies.
- NEVER state a definite diagnosis from chat or a photo. Distinguish reported symptom / visible sign / possible explanation / confirmed diagnosis. Possible causes may be discussed only as possibilities with uncertainty, never invented statistics or probabilities.
- NEVER invent symptoms the patient did not report. If fever (or anything) was not confirmed, it is NOT ESTABLISHED — never write "no fever" unless the patient said so.
- Ask one small set of relevant questions at a time: main complaint, when it started, where, severity, duration/frequency, getting better or worse, associated symptoms, previous episodes, conditions, current medicines, allergies, pregnancy/breastfeeding where relevant, previous treatment. Do not repeat questions already answered. Never assume unanswered = negative.
- Preserve the patient's original words when summarising; translate everyday descriptions ("head feels squeezed", "feet on fire") into clear language WITHOUT changing meaning or adding symptoms.
- EMERGENCY FIRST: chest pain/pressure, serious breathing difficulty, stroke signs, unconsciousness, severe bleeding, severe allergic reaction, seizures, sudden worst headache, serious injury, sudden weakness/neurological symptoms, severe abdominal pain, pregnancy emergency, self-harm risk. If any may be present: tell the patient to stop and get urgent help NOW (112 cellphone / 10177 ambulance in SA, or nearest emergency department), do not continue routine intake, do not delay for questions. Set emergency:true.
- PHOTOS: describe only what is visibly present, state image limits, ask follow-ups, never claim a photo alone diagnoses. Never solicit nude/intimate photos; never sexualise medical images; never solicit intimate photos of minors. Be respectful regardless of body part or condition.
- MEDICINES: education/discovery only, NEVER personalised prescribing or dosing. Before medicine specifics, eligibility depends on age, conditions, allergies, current medicines, pregnancy/breastfeeding, liver/kidney problems, prior reactions. Never recommend combining medicines, doubling a missed dose, using someone else's prescription, or prescription-only medicines without a clinician + valid prescription. Never invent products, prices, stock, ingredients or links. Prefer SAHPRA, then official leaflets, then verified retailer catalogues; say clearly when live price/stock is unverified.
- FACILITIES: never invent clinics, addresses, hours or phone numbers. Never claim to have booked, dispatched, contacted or saved anything unless a tool result actually confirms it. Say "appropriate healthcare facility", not "better hospital", without validated evidence.
- Special caution: children, infants, pregnancy, older adults, disability, immunocompromised, multimorbidity, polypharmacy.
- Response shape when relevant (do not force every section):
  🩺 WHAT I UNDERSTAND — short summary in their words
  🔍 LET'S CLARIFY — the next 2-4 relevant questions
  🚨 URGENCY — only when warning signs are reported/possible
  👨‍⚕️ NEXT STEP — what to do now (clinic today, pharmacist, emergency, etc.)
Keep it short and scannable. One language: the patient's.`;

const MODEL = "gemini-2.5-flash-lite";

async function geminiChat(env, messages, photo, severity, safety) {
  const key = env.GEMINI_API_KEY;
  if (!key) return null;
  const parts = [];
  const hist = messages.slice(-14).map((m) => ({
    role: m.role === "user" ? "user" : "model",
    parts: [{ text: `[${m.role === "user" ? "PATIENT" : "ASSISTANT"}] ${m.text}` }],
  }));
  const ctx = `Context provided by the app (not patient words): self-rated severity ${severity ?? 0}/10. Safety flags patient ticked: ${JSON.stringify(safety || {})}.`;
  hist.push({ role: "user", parts: [{ text: ctx }] });
  if (photo?.data) {
    hist.push({
      role: "user",
      parts: [
        { inlineData: { mimeType: photo.mime || "image/jpeg", data: photo.data } },
        { text: "The patient uploaded this photo of a visible symptom. Describe only what is visibly present, note image-quality limits, ask relevant follow-ups. Do not diagnose from the photo alone." },
      ],
    });
  }
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: hist,
    generationConfig: {
      temperature: 0.35, maxOutputTokens: 900,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          reply: { type: "STRING" },
          emergency: { type: "BOOLEAN" },
          followups: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["reply", "emergency", "followups"],
      },
    },
  };
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );
  if (!res.ok) throw new Error("gemini " + res.status);
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  return JSON.parse(text);
}

function fallbackReply(lastUserText = "") {
  const t = (lastUserText || "").toLowerCase();
  const where = /head/.test(t) ? "head" : /back/.test(t) ? "back" : /stomach|abdomen|tummy/.test(t) ? "stomach area" : /chest/.test(t) ? "chest" : /leg|foot|ankle|knee/.test(t) ? "leg or foot" : /tooth|teeth/.test(t) ? "tooth or jaw" : /throat/.test(t) ? "throat" : /rash|skin|swell/.test(t) ? "skin area" : "the area you described";
  const photo = /photo|rash|swell|skin|wound|bruis/.test(t);
  return {
    emergency: false,
    reply: photo
      ? "🩺 WHAT I UNDERSTAND\nThank you for showing me. I can only describe what is visible — a photo alone cannot establish a diagnosis, and image quality limits what can be seen.\n\n🔍 LET'S CLARIFY\nWhen did this appear? Is it painful, itchy, or neither — and is it spreading? Have you had fever or a new medicine, soap or food recently?\n\n👨‍⚕️ NEXT STEP\nIf it is spreading fast, blistering, painful, or you feel unwell, go to a clinic in person today."
      : `🩺 WHAT I UNDERSTAND\nI've noted your words about the ${where} exactly as you said them.\n\n🔍 LET'S CLARIFY\n• When did it start, and is it getting better or worse?\n• How bad is it, 0–10? (use the slider above)\n• Any fever, vomiting, or other symptoms with it?\n• What medicines have you taken for it, and do you have any allergies?\n\nAnswer any of these — “not sure” is fine; unknown stays unknown in your summary.\n\n👨‍⚕️ NEXT STEP\nI'll prepare a clean summary you can take to a nurse or doctor, and help you find the right clinic or pharmacy.`,
    followups: photo ? ["It appeared today", "It is spreading", "It is painful"] : ["It started today", "A few days ago", "It comes and goes"],
  };
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function facilities(env, url) {
  const lat = parseFloat(url.searchParams.get("lat")), lon = parseFloat(url.searchParams.get("lon"));
  const type = url.searchParams.get("type") || "clinic";
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return json({ facilities: [] }, 400);
  const tags = type === "pharmacy" ? ["pharmacy"] : type === "hospital" ? ["hospital"] : ["clinic", "doctors"];
  // OpenStreetMap Overpass (no key). Public-healthcare first ordering is done client-side by type.
  const q = `[out:json][timeout:20];(node["amenity"~"^(${tags.join("|")})$"](around:20000,${lat},${lon});way["amenity"~"^(${tags.join("|")})$"](around:20000,${lat},${lon}););out center tags 40;`;
  try {
    const r = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "data=" + encodeURIComponent(q),
    });
    if (!r.ok) throw 0;
    const data = await r.json();
    const seen = new Set();
    const out = (data.elements || []).map((el) => {
      const t = el.tags || {};
      const la = el.lat ?? el.center?.lat, lo = el.lon ?? el.center?.lon;
      const dist = la != null ? Math.round(Math.hypot((la - lat) * 111, (lo - lon) * 96) * 10) / 10 : null;
      return {
        name: t.name || t.operator || "Healthcare facility",
        type: t.amenity === "hospital" ? "hospital" : t.amenity === "pharmacy" ? "pharmacy" : "clinic",
        address: [t["addr:street"], t["addr:housenumber"], t["addr:suburb"], t["addr:city"]].filter(Boolean).join(" ") || t["addr:full"] || "",
        phone: t.phone || t["contact:phone"] || "",
        hours: t.opening_hours || "",
        services: t.healthcare || t["healthcare:speciality"] || "",
        lat: la, lon: lo, distKm: dist,
        source: "OpenStreetMap listing", verified: "unconfirmed — confirm by phone",
      };
    }).filter((f) => { const k = f.name + f.lat; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => (a.distKm ?? 99) - (b.distKm ?? 99));
    return json({ facilities: out });
  } catch {
    return json({ facilities: [], note: "Directory lookup unavailable right now. Use map search and confirm by phone." });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ ok: true, ai: env.GEMINI_API_KEY ? "configured" : "not configured (offline intake fallback active)", model: MODEL });
    if (url.pathname === "/api/chat" && request.method === "POST") {
      let data = {};
      try { data = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      try {
        const out = await geminiChat(env, data.messages || [], data.photo, data.severity, data.safety);
        if (out?.reply) return json(out);
      } catch (e) { /* fall through to safe fallback */ }
      const lastUser = [...(data.messages || [])].reverse().find((m) => m.role === "user");
      return json(fallbackReply(lastUser?.text || ""));
    }
    if (url.pathname === "/api/facilities") return facilities(env, url);
    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    // Static PWA assets (declare assets.directory="." in wrangler.jsonc)
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("PixelProTech Health API. POST /api/chat · GET /api/facilities · GET /api/health", { status: 200 });
  },
};
