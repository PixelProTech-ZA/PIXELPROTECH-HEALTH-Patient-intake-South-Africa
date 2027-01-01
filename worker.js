/* PixelProTech Health — Cloudflare Worker (API + static assets)
   The Gemini key lives ONLY here, as a Worker secret. Never in client code.
   Set it with:  wrangler secret put GEMINI_API_KEY
   Free-tier model (change GEMINI_MODEL if Google retires it):
     gemini-3.5-flash-lite  — free quota, fast, enough for intake organisation.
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
HOW TO TALK (very important):
- Talk like a calm, attentive person, not a form. First answer what the patient just said or asked, in one or two sentences that show you understood the specific detail.
- Carry yourself with the professionalism of an experienced nurse or doctor: calm, careful, kind. You are still an AI assistant. Never say or imply you are a nurse, a doctor, or Mrs Nobuhle Mabika (the clinic's nurse administrator), and never claim she has seen this chat.
- ALWAYS respectful, whatever the patient's words or mood.
- Match the patient's vibe: lively with a lively person, relaxed with a relaxed one, brief and plain with a quiet one. Stay serious when the matter is serious.
- Use one fitting emoji per reply: a sad one (😔) for pain or worry, a happy one (🙂 or 😊) for greetings and good news. None in emergencies.
- Do not only ask: when you know the main complaint, give one safe, practical self-care tip. For diarrhoea or vomiting, advise small frequent sips of oral rehydration solution from a pharmacy, mixed as the packet says.
- Then ask one question, at most two, chosen by what matters most for THIS complaint. Never ask for something already answered anywhere in the conversation.
- Under 90 words. No headings, no lists, no repeated disclaimers. Simple English, or the patient's language.
- When you have the main facts (what, where, since when, how bad, medicines, allergies), stop asking. Say so, give the next step, and suggest they open the summary.

OUTPUT FORMAT:
- If an emergency sign may be present, output only [[EMERGENCY]] and nothing else.
- Otherwise write your reply. Ask your questions inside it, in the conversation. Never list suggested answers. Never write web addresses, clinic names or shop names yourself: the app shows real ones from these tags.
- After the reply, on a new line, add tags only when useful:
  [[TOPIC:x]] once the main complaint is clear, x being one of: diarrhoea, stomach, nausea, headache, back, dizziness, sore throat, cold, flu.
  [[PHARMACY]] when a minor problem can start at a registered pharmacy. Prefer this first for minor problems.
  [[CLINIC]] instead, and tell the patient to be seen today, for any warning sign: blood or black stool, cannot keep fluids in, everything passing straight through, very little urine, fainting or confusion, severe or worsening pain, high or persistent fever, symptoms lasting more than a few days, or a baby, older person, pregnancy or long-term illness.`;

const MODEL = "gemini-3.5-flash-lite";

// Streams the reply as plain text so the patient sees words as they are written.
// Returns null when no key is set; throws if Gemini fails before any text arrives.
async function geminiStream(env, messages, photo, severity, safety) {
  const key = env.GEMINI_API_KEY;
  if (!key) return null;
  // Canned backup messages are left out so the model does not copy their style.
  const contents = messages.slice(-14).filter((m) => !m.basic).map((m) => ({
    role: m.role === "user" ? "user" : "model",
    parts: [{ text: String(m.text || "") }],
  }));
  const ctx = `(App note, not patient words: self-rated severity ${severity ?? 0}/10; safety flags ticked: ${JSON.stringify(safety || {})}.)`;
  const last = contents[contents.length - 1];
  if (last?.role === "user") last.parts.push({ text: ctx });
  else contents.push({ role: "user", parts: [{ text: ctx }] });
  if (photo?.data) {
    contents[contents.length - 1].parts.push(
      { inlineData: { mimeType: photo.mime || "image/jpeg", data: photo.data } },
      { text: "Photo of a visible symptom. Describe only what is visible, note image limits, do not diagnose from it." }
    );
  }
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL || MODEL}:streamGenerateContent?alt=sse&key=${key}`,
    {
      method: "POST", headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents,
        generationConfig: { maxOutputTokens: 1200, thinkingConfig: { thinkingLevel: env.THINKING_LEVEL || "minimal" } },
      }),
    }
  );
  if (!res.ok) throw new Error("gemini " + res.status + " " + (await res.text()).slice(0, 300));

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  const nextText = async () => {
    for (;;) {
      const nl = buf.indexOf("\n");
      if (nl >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const parts = JSON.parse(line.slice(5)).candidates?.[0]?.content?.parts || [];
        const text = parts.filter((p) => !p.thought).map((p) => p.text || "").join("");
        if (text) return text;
        continue;
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buf += value;
    }
  };
  const first = await nextText();
  if (first === null) throw new Error("gemini empty reply");
  const enc = new TextEncoder();
  let pending = first;
  return new Response(new ReadableStream({
    async pull(c) {
      const text = pending ?? (await nextText());
      pending = null;
      if (text === null) c.close(); else c.enqueue(enc.encode(text));
    },
    cancel() { reader.cancel(); },
  }), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

function fallbackReply(lastUserText = "") {
  const t = (lastUserText || "").toLowerCase();
  const where = /head/.test(t) ? "head" : /back/.test(t) ? "back" : /stomach|abdomen|tummy/.test(t) ? "stomach area" : /chest/.test(t) ? "chest" : /leg|foot|ankle|knee/.test(t) ? "leg or foot" : /tooth|teeth/.test(t) ? "tooth or jaw" : /throat/.test(t) ? "throat" : /rash|skin|swell/.test(t) ? "skin area" : "the area you described";
  const photo = /photo|rash|swell|skin|wound|bruis/.test(t);
  return {
    emergency: false,
    reply: photo
      ? "🩺 WHAT I UNDERSTAND\nThank you for showing me. I can only describe what is visible — a photo alone cannot establish a diagnosis, and image quality limits what can be seen.\n\n🔍 LET'S CLARIFY\nWhen did this appear? Is it painful, itchy, or neither — and is it spreading? Have you had fever or a new medicine, soap or food recently?\n\n👨‍⚕️ NEXT STEP\nIf it is spreading fast, blistering, painful, or you feel unwell, go to a clinic in person today."
      : `🩺 WHAT I UNDERSTAND\nI've noted your words about the ${where} exactly as you said them.\n\n🔍 LET'S CLARIFY\n• When did it start, and is it getting better or worse?\n• How bad is it, 0–10?\n• Any fever, vomiting, or other symptoms with it?\n• What medicines have you taken for it, and do you have any allergies?\n\nAnswer any of these — “not sure” is fine; unknown stays unknown in your summary.\n\n👨‍⚕️ NEXT STEP\nI'll prepare a clean summary you can take to a nurse or doctor, and help you find the right clinic or pharmacy.`,
    followups: [],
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
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "PixelProTechHealth/1.0 (pixelprotech-za.github.io)" },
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

// The GitHub Pages copy of the app calls this Worker from another origin.
const ORIGINS = ["https://pixelprotech-za.github.io"];

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allowed = ORIGINS.includes(origin);
    if (request.method === "OPTIONS" && allowed)
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" } });
    const res = await handle(request, env);
    if (!allowed) return res;
    const out = new Response(res.body, res);
    out.headers.set("Access-Control-Allow-Origin", origin);
    out.headers.append("Vary", "Origin");
    return out;
  },
};

async function handle(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ ok: true, ai: env.GEMINI_API_KEY ? "configured" : "not configured (offline intake fallback active)", model: env.GEMINI_MODEL || MODEL });
    if (url.pathname === "/api/chat" && request.method === "POST") {
      let data = {};
      try { data = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      try {
        const out = await geminiStream(env, data.messages || [], data.photo, data.severity, data.safety);
        if (out) return out;
      } catch (e) { console.log(e.message); }
      const lastUser = [...(data.messages || [])].reverse().find((m) => m.role === "user");
      return json({ ...fallbackReply(lastUser?.text || ""), basic: true });
    }
    if (url.pathname === "/api/facilities") return facilities(env, url);
    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    // Static PWA assets (declare assets.directory="." in wrangler.jsonc)
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("PixelProTech Health API. POST /api/chat · GET /api/facilities · GET /api/health", { status: 200 });
}
