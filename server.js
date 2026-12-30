/* Plain Node server — same API as worker.js, for VPS / any Node host.
   Serves the flat folder statically + /api/chat (Gemini) + /api/facilities.
   Usage:  GEMINI_API_KEY=... node server.js   (PORT env optional, default 8787)
   In production put this behind HTTPS (Caddy/nginx reverse proxy). */
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 8787;
const KEY = process.env.GEMINI_API_KEY || "";
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
const workerSrc = fs.readFileSync(path.join(__dirname, "worker.js"), "utf8");
// Extract the SYSTEM prompt + logic by reusing worker.js text would be fragile;
// instead this server implements the same contract directly (kept intentionally small).
const SYSTEM = `You are PixelProTech Health (PixelProTech Solutions, South Africa). Principle: THE PATIENT TELLS THEIR STORY. THE AI ORGANISES IT. A HEALTHCARE PROFESSIONAL MAKES THE MEDICAL DECISION. Never diagnose definitively, never prescribe or dose, never invent symptoms/products/prices/facilities, never claim to have booked or dispatched anything. Unanswered = NOT ESTABLISHED, never "no". Emergency signs (chest pain, breathing difficulty, stroke signs, unconsciousness, severe bleeding/allergy, seizures, sudden worst headache, serious injury, severe abdominal pain, pregnancy emergency, self-harm) => set emergency:true and direct to 112 / 10177 / nearest emergency department immediately. Photos: describe only what is visible, note limits, never diagnose from photo alone, never solicit intimate photos. Medicines: label information only; flag pregnancy/allergies/other meds/liver-kidney/child for pharmacist confirmation. Reply sections when relevant: 🩺 WHAT I UNDERSTAND / 🔍 LET'S CLARIFY (2-4 questions) / 🚨 URGENCY / 👨‍⚕️ NEXT STEP. Warm, plain, no judgement.`;

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".webmanifest": "application/manifest+json", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".txt": "text/plain" };

function sendJson(res, obj, code = 200) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

async function gemini(messages, photo, severity, safety) {
  if (!KEY) return null;
  const contents = (messages || []).slice(-14).map((m) => ({
    role: m.role === "user" ? "user" : "model",
    parts: [{ text: `[${m.role === "user" ? "PATIENT" : "ASSISTANT"}] ${m.text}` }],
  }));
  contents.push({ role: "user", parts: [{ text: `App context (not patient words): severity ${severity ?? 0}/10, safety flags ${JSON.stringify(safety || {})}.` }] });
  if (photo?.data) contents.push({ role: "user", parts: [{ inlineData: { mimeType: photo.mime || "image/jpeg", data: photo.data } }, { text: "Patient photo of a visible symptom. Describe only what is visible, note limits, ask follow-ups, do not diagnose from the photo alone." }] });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] }, contents,
      generationConfig: { temperature: 0.35, maxOutputTokens: 900, responseMimeType: "application/json",
        responseSchema: { type: "OBJECT", properties: { reply: { type: "STRING" }, emergency: { type: "BOOLEAN" }, followups: { type: "ARRAY", items: { type: "STRING" } } }, required: ["reply", "emergency", "followups"] } },
    }),
  });
  if (!r.ok) throw new Error("gemini " + r.status);
  const j = await r.json();
  return JSON.parse(j?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "{}");
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === "/api/health") return sendJson(res, { ok: true, ai: KEY ? "configured" : "not configured", model: MODEL });
  if (url.pathname === "/api/chat" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 8e6) req.destroy(); });
    req.on("end", async () => {
      let data = {};
      try { data = JSON.parse(body || "{}"); } catch { return sendJson(res, { error: "bad json" }, 400); }
      try {
        const out = await gemini(data.messages, data.photo, data.severity, data.safety);
        if (out?.reply) return sendJson(res, out);
      } catch {}
      const lastUser = [...(data.messages || [])].reverse().find((m) => m.role === "user");
      const lt = (lastUser?.text || "").toLowerCase();
      const where = /head/.test(lt) ? "head" : /back/.test(lt) ? "back" : /stomach|tummy/.test(lt) ? "stomach area" : /chest/.test(lt) ? "chest" : /leg|foot|ankle/.test(lt) ? "leg or foot" : "the area you described";
      return sendJson(res, { emergency: false, reply: `🩺 WHAT I UNDERSTAND\nI've noted your words about the ${where} exactly as you said them.\n\n🔍 LET'S CLARIFY\n• When did it start, and is it getting better or worse?\n• How bad is it, 0–10? (use the slider above)\n• Any fever or other symptoms? What medicines have you taken, and any allergies?\n\n“Not sure” is fine — unknown stays unknown.\n\n👨‍⚕️ NEXT STEP\nI'll prepare a clean summary for a nurse or doctor and help you find the right clinic or pharmacy.`, followups: ["It started today", "A few days ago", "It comes and goes"] });
    });
    return;
  }
  if (url.pathname === "/api/facilities") {
    const lat = parseFloat(url.searchParams.get("lat")), lon = parseFloat(url.searchParams.get("lon"));
    const type = url.searchParams.get("type") || "clinic";
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return sendJson(res, { facilities: [] }, 400);
    const tags = type === "pharmacy" ? "pharmacy" : type === "hospital" ? "hospital" : "clinic|doctors";
    const q = `[out:json][timeout:20];(node["amenity"~"^(${tags})$"](around:20000,${lat},${lon});way["amenity"~"^(${tags})$"](around:20000,${lat},${lon}););out center tags 40;`;
    try {
      const r = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) });
      const data = await r.json();
      const out = (data.elements || []).map((el) => {
        const t = el.tags || {}, la = el.lat ?? el.center?.lat, lo = el.lon ?? el.center?.lon;
        return { name: t.name || "Healthcare facility", type: t.amenity || type, address: [t["addr:street"], t["addr:housenumber"], t["addr:suburb"], t["addr:city"]].filter(Boolean).join(" "), phone: t.phone || t["contact:phone"] || "", hours: t.opening_hours || "", services: t.healthcare || "", lat: la, lon: lo, distKm: la != null ? Math.round(Math.hypot((la - lat) * 111, (lo - lon) * 96) * 10) / 10 : null, source: "OpenStreetMap listing", verified: "unconfirmed — confirm by phone" };
      }).sort((a, b) => (a.distKm ?? 99) - (b.distKm ?? 99));
      return sendJson(res, { facilities: out });
    } catch { return sendJson(res, { facilities: [], note: "Directory lookup unavailable — use map search." }); }
  }
  if (url.pathname.startsWith("/api/")) return sendJson(res, { error: "not found" }, 404);
  // static
  let p = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const file = path.join(__dirname, p);
  if (!file.startsWith(__dirname) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end("Not found");
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": p === "/index.html" ? "no-cache" : "public, max-age=86400" });
  fs.createReadStream(file).pipe(res);
});
server.listen(PORT, () => console.log(`PixelProTech Health on http://localhost:${PORT} (AI: ${KEY ? "on" : "off — set GEMINI_API_KEY"})`));
