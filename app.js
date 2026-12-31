/* PixelProTech Health — patient intake PWA
   Principle: the patient tells their story, the AI organises it,
   a healthcare professional makes the medical decision. */
"use strict";
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

/* ---------- state (device only, never uploaded except the chat you send) ---------- */
const KEY = "ppt-health-v1";
let state = { messages: [], severity: 0, safety: {}, emergency: false, location: null, started: false };
try { state = Object.assign(state, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
let pendingPhoto = null; // {dataUrl, mime} — never persisted

const RED_FLAGS = [
  /chest pain|chest pressure|heart attack|crushing.*chest/i,
  /can'?t breathe|cannot breathe|difficulty breathing|struggling to breathe|shortness of breath.*severe|gasping/i,
  /stroke|face droop|arm weakness|slurred speech|sudden weakness|one side.*weak/i,
  /unconscious|passed out|fainted|not waking|loss of consciousness/i,
  /severe bleeding|won'?t stop bleeding|heavy bleeding/i,
  /seizure|fitting|convuls/i,
  /sudden.*worst headache|thunderclap/i,
  /swollen.*lips|tongue.*swell|throat.*clos|anaphyl|severe allergic/i,
  /kill myself|end my life|self[- ]harm|suicide/i,
  /severe abdominal pain|rigid abdomen/i,
  /pregnant.*(bleeding|severe pain|water broke)|labour.*emergency/i,
  /serious injur|car accident|stabbed|shot\b/i,
];
const isEmergencyText = (t) => RED_FLAGS.some((r) => r.test(t || ""));

const QUICK_SYMPTOMS = ["Headache", "Fever", "Back pain", "Stomach pain", "Cough", "Chest feels heavy", "Dizzy", "Skin rash", "Swollen ankle", "Toothache", "Body aches", "Burning when I urinate"];

const MED_CATS = [
  { icon: "🤕", name: "Headache & pain relief", q: "pain relief", note: "Painkillers differ by ingredient — paracetamol and ibuprofen are not interchangeable for everyone." },
  { icon: "💪", name: "Muscle aches & back pain", q: "muscle pain", note: "Ask a pharmacist about gels, heat and whether anti-inflammatories suit you." },
  { icon: "🌡️", name: "Fever", q: "fever", note: "Fever reducers have age, weight and dose limits — label and pharmacist first." },
  { icon: "🤧", name: "Allergies", q: "allergy", note: "Antihistamines vary (sedating vs not). Tell the pharmacist what else you take." },
  { icon: "😷", name: "Cough & cold", q: "cough cold", note: "Many cold products contain the same ingredients — doubling up is a real risk." },
  { icon: "🔥", name: "Heartburn & digestion", q: "heartburn digestion", note: "Ongoing heartburn needs medical review, not just repeat remedies." },
  { icon: "👃", name: "Nasal congestion", q: "nasal congestion", note: "Decongestant sprays are short-term only — usually a few days maximum." },
  { icon: "🧴", name: "Skin care", q: "skin care", note: "For rashes that spread, blister or do not settle, get examined in person." },
];

/* ---------- toast & sheets ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 3200);
}
function openSheet(title, html, actions) {
  $("#sheetTitle").textContent = title;
  $("#sheetBody").innerHTML = html;
  const box = $("#sheetActions"); box.innerHTML = "";
  (actions || [{ label: "Close", cls: "ghost" }]).forEach((a) => {
    const b = document.createElement("button");
    b.className = "btn " + (a.cls || "ghost"); b.textContent = a.label;
    b.onclick = () => { closeSheet(); a.fn && a.fn(); };
    box.appendChild(b);
  });
  $("#sheetBackdrop").hidden = false;
}
function closeSheet() { $("#sheetBackdrop").hidden = true; }
$("#sheetBackdrop").addEventListener("click", (e) => { if (e.target.id === "sheetBackdrop") closeSheet(); });

function privacySheet() {
  openSheet("🔒 Privacy, in plain language", `
    <p>Your health information is sensitive. Here is exactly how this app treats it:</p>
    <ul>
      <li><strong>On this device:</strong> your conversation is stored only in this browser, on this phone/computer.</li>
      <li><strong>Sent for answers:</strong> messages you send are processed by our server using Google Gemini to organise your intake. Do not type ID numbers or other secrets.</li>
      <li><strong>Photos:</strong> processed for this conversation only, <em>not stored by default</em>, never posted publicly.</li>
      <li><strong>Location:</strong> used only when you ask to find facilities. Exact GPS is not stored.</li>
      <li><strong>Never:</strong> no adverts from your symptoms, no selling health information, no training models on your medical records without separate lawful consent.</li>
      <li><strong>You stay in control:</strong> Summary → “Clear my conversation &amp; photo” deletes everything on this device.</li>
    </ul>
    <p>For live clinical use, a POPIA-compliant data agreement with the AI provider and qualified clinical review are required before real patient information is sent. See README in the repo.</p>`,
    [{ label: "I understand", cls: "primary" }]);
}
$("#privacyBtn").addEventListener("click", privacySheet);

/* ---------- navigation ---------- */
function showScreen(name) {
  $$(".screen").forEach((s) => s.classList.toggle("active", s.id === "screen-" + name));
  $$(".navitem").forEach((n) => n.classList.toggle("active", n.dataset.screen === name));
  if (name === "summary") renderSummary();
  window.scrollTo({ top: 0 });
}
$$(".navitem").forEach((n) => n.addEventListener("click", () => showScreen(n.dataset.screen)));
if (location.hash === "#care") showScreen("care");

/* ---------- chat rendering ---------- */
const chatEl = $("#chat");
function tagFor(text) {
  if (/^🩺/.test(text)) return "WHAT I UNDERSTAND";
  if (/^🔍/.test(text)) return "LET'S CLARIFY";
  if (/^🚨/.test(text)) return "URGENCY";
  if (/^👨‍⚕️/.test(text)) return "NEXT STEP";
  return "";
}
function addMsg(role, text, opts = {}) {
  const div = document.createElement("div");
  div.className = "msg " + role + (opts.typing ? " typing" : "");
  if (opts.html) div.innerHTML = opts.html;
  else {
    const tag = role === "bot" ? tagFor(text) : "";
    let body = text.replace(/^(?:🩺\s*WHAT I UNDERSTAND\s*|🔍\s*LET'S CLARIFY\s*|🚨\s*URGENCY\s*|👨‍⚕️\s*NEXT STEP\s*|🩺\s*|🔍\s*|🚨\s*|👨‍⚕️\s*)/, "");
    if (tag) {
      div.textContent = "";
      const s = document.createElement("span"); s.className = "msg-tag"; s.textContent = tag;
      div.appendChild(s); div.appendChild(document.createTextNode(body));
    } else {
      div.textContent = body;
    }
  }
  chatEl.appendChild(div);
  div.scrollIntoView({ behavior: "smooth", block: "end" });
  return div;
}
function addFollowups(list) {
  if (!list || !list.length) return;
  const row = document.createElement("div"); row.className = "followups";
  list.slice(0, 4).forEach((f) => {
    const b = document.createElement("button"); b.className = "followup"; b.textContent = f;
    b.onclick = () => sendText(f);
    row.appendChild(b);
  });
  chatEl.appendChild(row);
}
function renderHistory() {
  chatEl.innerHTML = "";
  state.messages.forEach((m) => addMsg(m.role, m.text));
  if (!state.started) greet();
}
function greet() {
  state.started = true;
  const g = "🩺 WHAT I UNDERSTAND\nI'm PixelProTech Health. Tell me how you feel — in your own words, by voice, writing, or photo. I'll organise it into a clear summary for a nurse or doctor, and help you find the right place for care.\n\nI don't diagnose and I don't prescribe. A healthcare professional makes the medical decision.\n\n🔍 LET'S CLARIFY\nWhat is troubling you most right now? When did it start?";
  state.messages.push({ role: "bot", text: g }); save();
  addMsg("bot", g);
  addFollowups(["It started today", "It started a few days ago", "It's been weeks", "I want to show a photo"]);
}

/* ---------- emergency ---------- */
function triggerEmergency(fromText) {
  state.emergency = true; save();
  $("#emergencyBanner").hidden = false;
  const msg = "🚨 URGENCY\nWhat you described can be an emergency. Please stop this chat and get urgent medical help now — call 112 from a cellphone or 10177 for an ambulance, or go straight to the nearest emergency department.\n\nDo not wait to finish this questionnaire. If someone is with you, tell them now.";
  state.messages.push({ role: "bot", text: msg }); save();
  addMsg("bot", msg);
  $("#emergencyBanner").scrollIntoView({ behavior: "smooth", block: "center" });
}

/* ---------- sending ---------- */
async function sendText(text, photo) {
  text = (text || "").trim();
  if (!text && !photo) return;
  const display = photo ? (text || "📷 Photo I uploaded") : text;
  state.messages.push({ role: "user", text: display }); save();
  if (photo) {
    const u = document.createElement("div"); u.className = "msg user";
    u.innerHTML = `<img src="${photo.dataUrl}" alt="Uploaded symptom photo"><span>${escapeHtml(display)}</span>`;
    chatEl.appendChild(u);
  } else addMsg("user", display);

  if (isEmergencyText(text)) { triggerEmergency(text); return; }

  $("#composerText").value = ""; autoGrow();
  const typing = addMsg("bot", "", { typing: true });
  // Backup questions are labelled, so they are never mistaken for the AI.
  const basic = (reply, options) => {
    typing.remove();
    state.messages.push({ role: "bot", text: reply, basic: true }); save();
    addMsg("bot", reply);
    addFollowups(options);
    $("#composerNote").textContent = "Basic mode: the AI is not answering right now. These are standard questions. Your answers are saved on this device.";
  };
  let bubble = null, raw = "";
  const visible = () => raw.split("[[")[0].replace(/\[$/, "").trim();
  try {
    const res = await fetch("/api/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        messages: state.messages.slice(-14),
        severity: state.severity,
        safety: state.safety,
        photo: photo ? { mime: photo.mime, data: photo.dataUrl.split(",")[1] } : null,
      }),
    });
    if (!res.ok) throw new Error("api " + res.status);
    if ((res.headers.get("content-type") || "").includes("json")) {
      const data = await res.json();
      if (data.emergency) { typing.remove(); triggerEmergency(text); return; }
      if (data.reply && !data.basic) { // server.js sends full AI replies this way
        typing.remove();
        state.messages.push({ role: "bot", text: data.reply }); save();
        addMsg("bot", data.reply);
        addFollowups(data.followups);
        return;
      }
      basic(data.reply || fallbackReply(text), data.followups || fallbackFollowups(text));
      return;
    }
    const reader = res.body.getReader(), decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      if (raw.includes("[[EMERGENCY]]")) break;
      if (!visible()) continue;
      if (!bubble) { typing.remove(); bubble = addMsg("bot", " "); }
      bubble.textContent = visible();
      bubble.scrollIntoView({ block: "end" });
    }
    typing.remove();
    if (raw.includes("[[EMERGENCY]]")) { bubble?.remove(); triggerEmergency(text); return; }
    if (!visible()) throw new Error("empty");
    state.messages.push({ role: "bot", text: visible() }); save();
    addFollowups((raw.split("[[OPTIONS]]")[1] || "").split("|").map((o) => o.trim()).filter(Boolean));
    $("#composerNote").textContent = "";
  } catch {
    if (bubble && visible()) {
      state.messages.push({ role: "bot", text: visible() }); save();
      $("#composerNote").textContent = "The reply was cut off. Please send that again.";
    } else basic(fallbackReply(text), fallbackFollowups(text));
  }
}

function escapeHtml(s) { return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

/* offline / no-key fallback: safe clarifying intake, never a diagnosis */
function fallbackReply(text) {
  const t = text.toLowerCase();
  if (/photo|rash|swell|skin|wound|bruis/.test(t))
    return "🩺 WHAT I UNDERSTAND\nThank you for showing me. I can only describe what is visible — a photo alone cannot establish a diagnosis, and image quality limits what can be seen.\n\n🔍 LET'S CLARIFY\nWhen did this appear? Is it painful, itchy, or neither — and is it spreading? Have you had fever or a new medicine, soap or food recently?\n\n👨‍⚕️ NEXT STEP\nIf it is spreading fast, blistering, painful, or you feel unwell, go to a clinic in person today.";
  const where = /head/.test(t) ? "head" : /back/.test(t) ? "back" : /stomach|abdomen|tummy/.test(t) ? "stomach area" : /chest/.test(t) ? "chest" : /leg|foot|ankle|knee/.test(t) ? "leg or foot" : /tooth|teeth/.test(t) ? "tooth or jaw" : /throat/.test(t) ? "throat" : "the area you described";
  return `🩺 WHAT I UNDERSTAND\nYou said: “${text.slice(0, 160)}”. I've noted it in your words — I won't change your words to fit a guess.\n\n🔍 LET'S CLARIFY\nAbout the ${where}:\n• When did it start, and is it getting better or worse?\n• How bad is it, 0–10? (use the slider above)\n• Any fever, vomiting, or other symptoms with it?\n• What medicines have you taken for it, and do you have any allergies?\n\nAnswer any of these — or tap Talk and just speak. “Not sure” is a perfectly good answer; unknown stays unknown in your summary.`;
}
function fallbackFollowups(text) {
  const t = text.toLowerCase();
  if (/today|started/.test(t)) return ["It is getting worse", "It is getting better", "It comes and goes"];
  if (/fever|hot/.test(t)) return ["I measured my temperature", "I feel weak too", "I have a cough too"];
  if (/pain|hurt|ache/.test(t)) return ["Sharp pain", "Dull ache", "Burning feeling"];
  return ["It started today", "A few days ago", "It comes and goes"];
}

$("#sendBtn").addEventListener("click", () => { const v = $("#composerText").value; sendFromComposer(v); });
$("#composerText").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendFromComposer(e.target.value); }
});
function sendFromComposer(v) {
  const photo = pendingPhoto;
  clearPhoto();
  sendText(v, photo);
}
function autoGrow() { const ta = $("#composerText"); ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 120) + "px"; }
$("#composerText").addEventListener("input", autoGrow);

/* chips + severity */
const chipsBox = $("#symptomChips");
QUICK_SYMPTOMS.forEach((s) => {
  const c = document.createElement("button"); c.className = "chip"; c.textContent = s;
  c.onclick = () => { $("#composerText").value = s + ": "; $("#composerText").focus(); autoGrow(); };
  chipsBox.appendChild(c);
});
const sevLabels = ["0 · none", "1", "2", "3", "4", "5 · moderate", "6", "7", "8", "9", "10 · worst"];
$("#severity").addEventListener("input", (e) => {
  state.severity = +e.target.value; save();
  $("#sevOut").textContent = sevLabels[state.severity];
  if (state.severity >= 9) toast("Severity 9–10: please get medical help today — tell a clinic or call 112 if you feel unsafe.");
});

/* ---------- voice (Talk) ---------- */
let recog = null, listening = false;
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast("Voice input isn't supported in this browser. Please type instead — ordinary words are fine."); return; }
  if (listening) { recog.stop(); return; }
  recog = new SR();
  recog.lang = $("#langSel").value;
  recog.interimResults = true; recog.continuous = false;
  const ta = $("#composerText"), base = ta.value;
  recog.onresult = (e) => {
    let txt = "";
    for (const r of e.results) txt += r[0].transcript;
    ta.value = base + txt; autoGrow();
  };
  recog.onend = () => { listening = false; $("#micBtn").classList.remove("on"); $("#entryTalk").classList.remove("recording"); $("#micLabel").textContent = "Talk"; };
  recog.onerror = () => toast("I couldn't hear that clearly. Please try again or type — check your microphone permission.");
  recog.start(); listening = true;
  $("#micBtn").classList.add("on"); $("#entryTalk").classList.add("recording"); $("#micLabel").textContent = "Stop";
  toast("Listening… speak naturally, in your own words.");
}
$("#micBtn").addEventListener("click", startVoice);
$("#entryTalk").addEventListener("click", () => { $("#composerText").focus(); startVoice(); });
$("#entryWrite").addEventListener("click", () => { $("#composerText").focus(); toast("Type in ordinary words — spelling does not need to be perfect."); });

/* ---------- photo (Show) ---------- */
function clearPhoto() {
  pendingPhoto = null;
  $("#photoWrap").hidden = true; $("#photoPreview").src = "";
  $("#photoInput").value = "";
}
$("#entryShow").addEventListener("click", () => $("#photoInput").click());
$("#photoInput").addEventListener("change", (e) => {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      openSheet("📷 Before we process this photo", `
        <p>This photo will be sent for processing in this conversation only and is <strong>not saved by default</strong>.</p>
        <ul>
          <li>Please do not upload intimate or nude photographs here — describe those symptoms in words instead, privately.</li>
          <li>For a child, we use written descriptions, not intimate photos.</li>
          <li>The AI can describe what is visible; a photo alone cannot confirm a diagnosis.</li>
        </ul>`,
        [
          { label: "Cancel", cls: "ghost", fn: clearPhoto },
          { label: "I consent — use photo", cls: "primary", fn: () => {
            const max = 1024, scale = Math.min(1, max / Math.max(img.width, img.height));
            const cv = document.createElement("canvas");
            cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
            cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
            const dataUrl = cv.toDataURL("image/jpeg", 0.82);
            pendingPhoto = { dataUrl, mime: "image/jpeg" };
            $("#photoPreview").src = dataUrl; $("#photoWrap").hidden = false;
            $("#composerText").placeholder = "Add anything about the photo (when itstarted, pain, spreading…) then press send.";
            toast("Photo ready — not saved. Add a sentence, then send.");
          }},
        ]);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});
$("#removePhoto").addEventListener("click", clearPhoto);

/* ---------- care navigation ---------- */
$("#manualLocBtn").addEventListener("click", () => { $("#manualLoc").hidden = !$("#manualLoc").hidden; });
$("#hasReferral").addEventListener("change", (e) => { $("#referralText").hidden = !e.target.checked; });
$("#gpsBtn").addEventListener("click", () => {
  const st = $("#locStatus");
  if (!navigator.geolocation) { st.textContent = "GPS isn't available on this device — type your location below."; $("#manualLoc").hidden = false; return; }
  st.textContent = "Asking for location permission… (used only to find nearby facilities)";
  navigator.geolocation.getCurrentPosition(
    (p) => {
      state.location = { lat: p.coords.latitude, lon: p.coords.longitude, src: "gps" }; save();
      st.textContent = "Location found. Now tap “Find facilities”. Exact coordinates are not stored with your summary.";
    },
    () => { st.textContent = "Location permission declined — no problem. Type your province, town or a nearby landmark instead."; $("#manualLoc").hidden = false; },
    { enableHighAccuracy: true, timeout: 10000 }
  );
});
$("#findCareBtn").addEventListener("click", findFacilities);
async function findFacilities() {
  const list = $("#facilityList"), st = $("#locStatus");
  const type = $("#facilityType").value;
  const manual = $("#locText").value.trim(), prov = $("#provinceSel").value;
  const referral = $("#referralText").value.trim();
  list.innerHTML = "";
  if (referral) {
    st.textContent = "Your referral names the receiving facility — that facility comes first.";
    list.appendChild(facilityCard({
      name: referral, type: "hospital", address: "Address as on your referral letter — open directions to confirm.",
      phone: "", services: "Receiving facility from your healthcare professional's referral. Carry your referral letter, ID and any test results.",
      query: referral, source: "Your referral", verified: "Not verified by us — follow your referral document",
    }));
  }
  let coords = state.location;
  if (!coords && (manual || prov)) {
    st.textContent = "Searching facilities near “" + (manual || prov) + "”…";
    try { coords = await geocode((manual ? manual + ", " : "") + prov + ", South Africa"); }
    catch { coords = null; }
  }
  if (!coords) {
    st.textContent = referral ? "Typed location could not be located precisely — use the search links below, or allow GPS." : "Add GPS or a manual location first, then tap Find facilities.";
    if (manual || prov) list.appendChild(facilityCard({
      name: "Search near " + (manual || prov), type, address: "Open the map search, then phone the facility to confirm hours and services before travelling.",
      phone: "", services: "", query: (type === "pharmacy" ? "pharmacy" : "public clinic hospital") + " near " + (manual || prov),
      source: "Map search (unverified listing)", verified: "Confirm by phone",
    }));
    return;
  }
  state.location = { lat: coords.lat, lon: coords.lon, src: state.location?.src || "manual" }; save();
  st.textContent = "Found facilities near you — public facilities first. Phone to confirm before travelling.";
  try {
    const r = await fetch(`/api/facilities?lat=${coords.lat}&lon=${coords.lon}&type=${type}`);
    if (!r.ok) throw 0;
    const data = await r.json();
    (data.facilities || []).slice(0, 8).forEach((f) => list.appendChild(facilityCard(f)));
    if (!data.facilities?.length) st.textContent = "No verified facilities returned for this area yet. Try a wider search below — phone first.";
  } catch {
    list.appendChild(facilityCard({
      name: "Search nearby " + (type === "pharmacy" ? "pharmacies" : "public facilities"), type, address: "Live directory lookup is unavailable on this network right now.",
      phone: type === "pharmacy" ? "" : "", services: "Use the map search, then confirm hours, services and fees with the facility by phone.",
      query: (type === "pharmacy" ? "pharmacy" : "public clinic") + " near " + coords.lat.toFixed(3) + "," + coords.lon.toFixed(3),
      source: "Map search fallback", verified: "Unconfirmed — confirm by phone",
    }));
  }
}
async function geocode(q) {
  const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(q));
  const j = await r.json();
  if (!j[0]) throw 0;
  return { lat: +j[0].lat, lon: +j[0].lon };
}
function facilityCard(f) {
  const d = document.createElement("article"); d.className = "facility";
  const mapsQ = encodeURIComponent(f.address && f.address !== "—" ? f.name + " " + f.address : f.name + " " + (f.query || ""));
  const dirQ = f.lat != null ? `${f.lat},${f.lon}` : mapsQ;
  d.innerHTML = `
    <div class="facility-head"><h3>${escapeHtml(f.name)}</h3><span class="fac-type ${f.type === "hospital" ? "hospital" : ""}">${escapeHtml(f.type || "facility")}</span></div>
    <p class="fac-meta">${f.address ? "📍 " + escapeHtml(f.address) + "<br>" : ""}${f.phone ? "☎ " + escapeHtml(f.phone) + "<br>" : ""}${f.hours ? "🕐 " + escapeHtml(f.hours) + "<br>" : ""}${f.services ? escapeHtml(f.services) : ""}</p>
    <div class="fac-actions">
      ${f.phone ? `<a href="tel:${f.phone.replace(/[^+0-9]/g, "")}">Call</a>` : ""}
      <a href="https://www.google.com/maps/search/?api=1&query=${mapsQ}" target="_blank" rel="noopener">View</a>
      <a href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dirQ)}" target="_blank" rel="noopener">Directions</a>
    </div>
    <p class="fac-source">Source: ${escapeHtml(f.source || "—")} · Last verified: ${escapeHtml(f.verified || "unconfirmed — confirm by phone")}</p>`;
  return d;
}

/* ---------- medicine ---------- */
const medCatsEl = $("#medCats");
MED_CATS.forEach((c) => {
  const b = document.createElement("button"); b.className = "medcat";
  b.innerHTML = `<span class="mc-ico">${c.icon}</span><strong>${c.name}</strong><small>${c.note}</small>`;
  b.onclick = () => showMedicine(c);
  medCatsEl.appendChild(b);
});
$$("#safetyGrid input").forEach((cb) => {
  cb.checked = !!state.safety[cb.dataset.safety];
  cb.addEventListener("change", () => {
    state.safety[cb.dataset.safety] = cb.checked; save(); updateSafetyNote();
  });
});
function updateSafetyNote() {
  const s = state.safety;
  const risky = s.pregnancy || s.allergies || s.currentMeds || s.liverKidney || s.child;
  $("#safetyNote").innerHTML = risky
    ? "<strong style='color:var(--amber)'>Extra caution:</strong> pregnancy/breastfeeding, allergies, other medicines, liver/kidney problems or a child are involved. We will show label information only — a pharmacist/prescriber must confirm suitability and dose for this person."
    : "If any box besides “adult” applies, a pharmacist or prescriber must confirm suitability and dose for you personally. We show label information only.";
}
updateSafetyNote();

function showMedicine(c) {
  const risky = state.safety.pregnancy || state.safety.allergies || state.safety.currentMeds || state.safety.liverKidney || state.safety.child;
  const box = $("#medResults");
  const q = encodeURIComponent(c.q);
  const el = document.createElement("article"); el.className = "med-item";
  el.innerHTML = `
    <h3>${c.icon} ${c.name}</h3>
    <p class="med-ing">Information &amp; discovery — not a recommendation to take anything</p>
    <p>${escapeHtml(c.note)}</p>
    ${risky ? `<p class="med-warn">⚠️ Based on your safety answers, do not choose a medicine from a listing. Speak to a pharmacist or prescriber first — they will check age, pregnancy, allergies, current medicines and liver/kidney factors, and confirm dose.</p>` : ""}
    <p class="med-warn">Safety rules that always apply: never take another person's prescription · never double a dose after a missed dose · prescription-only (Schedule) medicines need a clinician and a valid prescription · check the patient leaflet for warnings.</p>
    <div class="med-links">
      <a href="https://medsinfo.sahpra.org.za/search?q=${q}" target="_blank" rel="noopener">SAHPRA leaflets ↗</a>
      <a href="https://www.clicks.co.za/search?text=${q}" target="_blank" rel="noopener">Clicks ↗</a>
      <a href="https://www.dischem.co.za/search?q=${q}" target="_blank" rel="noopener">Dis-Chem ↗</a>
      <a href="https://www.google.com/maps/search/?api=1&query=pharmacy+near+me" target="_blank" rel="noopener">Find a pharmacy 📍</a>
    </div>
    <p class="fac-source">Prices/stock shown only inside retailer pages when their live catalogue provides them — never invented here. Online price may differ in-store.</p>`;
  box.prepend(el);
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  if (risky) toast("Safety answers flagged — pharmacist/prescriber confirmation needed.");
}

/* ---------- handover summary ---------- */
function buildHandover() {
  const userMsgs = state.messages.filter((m) => m.role === "user").map((m) => m.text);
  const all = userMsgs.join(" ").toLowerCase();
  const meds = ["paracetamol", "panado", "ibuprofen", "brufen", "aspirin", "amoxicillin", "metformin", "lisinopril", "amlodipine", "cetirizine", "loratadine", "omeprazole", "salbutamol", "ventolin"]
    .filter((m) => all.includes(m));
  const allergyHit = /allerg/.test(all) ? (userMsgs.find((m) => /allerg/i.test(m)) || null) : null;
  const pick = (re) => { const m = userMsgs.find((u) => re.test(u)); return m ? m.slice(0, 300) : null; };
  const rows = [
    ["Patient concern", userMsgs[0] ? userMsgs[0].slice(0, 300) : null],
    ["Original patient description", userMsgs.length ? userMsgs.join("\n") : null],
    ["Symptom summary", pick(/head|back|stomach|fever|cough|pain|dizzy|rash|swollen|chest|burn/ ) || (userMsgs[0] || null)],
    ["Onset and duration", pick(/today|yesterday|days?|week|month|since|started|ago/i)],
    ["Location", pick(/head|back|stomach|chest|leg|foot|ankle|arm|throat|tooth/i)],
    ["Severity (self-reported)", state.severity ? `${state.severity} / 10` : null],
    ["Associated symptoms", pick(/fever|vomit|cough|dizzy|weak|tired|sweat|blood/i)],
    ["Relevant history", pick(/diabet|blood pressure|hypertension|asthma|pregnant|HIV|epilep/i)],
    ["Current medicines", meds.length ? meds.join(", ") : pick(/taking|medicine|tablet|pump|inhaler/i)],
    ["Allergies", allergyHit],
    ["Warning signs", state.emergency ? "URGENT symptoms reported — emergency guidance given (112 / 10177)" : (isEmergencyText(all) ? "Possible urgent symptoms in description" : null)],
    ["Care navigation", state.location ? `Location-assisted facility search used (${state.location.src})` : null],
    ["Unknown information", "FEVER STATUS, DURATION, MEDICATIONS, ALLERGIES etc. remain NOT ESTABLISHED unless stated above. Unanswered ≠ absent."],
  ];
  return rows;
}
function renderSummary() {
  const dl = $("#handoverList"); dl.innerHTML = "";
  buildHandover().forEach(([k, v]) => {
    const row = document.createElement("div"); row.className = "row";
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd");
    if (v) dd.textContent = v; else { dd.textContent = "NOT ESTABLISHED"; dd.className = "unknown"; }
    row.append(dt, dd); dl.appendChild(row);
  });
}
function handoverText() {
  const lines = ["PIXELPROTECH HEALTH — PATIENT INTAKE SUMMARY", "Generated: " + new Date().toLocaleString("en-ZA"), ""];
  buildHandover().forEach(([k, v]) => lines.push(k.toUpperCase() + ":", v || "NOT ESTABLISHED", ""));
  lines.push("IMPORTANT: This is a patient-generated intake summary, not a medical diagnosis or prescription.");
  return lines.join("\n");
}
$("#copyHandover").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(handoverText()); $("#handoverStatus").textContent = "Copied — paste it to the nurse/doctor or your notes."; }
  catch { $("#handoverStatus").textContent = "Copy blocked by the browser — use Download instead."; }
});
$("#downloadHandover").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([handoverText()], { type: "text/plain" }));
  a.download = "pixelprotech-health-summary.txt"; a.click();
  URL.revokeObjectURL(a.href);
});
$("#shareHandover").addEventListener("click", async () => {
  if (navigator.share) { try { await navigator.share({ title: "PixelProTech Health summary", text: handoverText() }); } catch {} }
  else { $("#handoverStatus").textContent = "Sharing isn't available here — use Copy or Download."; }
});
$("#clearDataBtn").addEventListener("click", () => {
  openSheet("Clear everything on this device?", "<p>This deletes your conversation, severity, safety answers and location from this browser. Photos were never stored. This cannot be undone.</p>",
    [{ label: "Keep my data", cls: "ghost" },
     { label: "Yes, clear it all", cls: "primary", fn: () => {
       state = { messages: [], severity: 0, safety: {}, emergency: false, location: null, started: false };
       localStorage.removeItem(KEY); clearPhoto();
       $("#severity").value = 0; $("#sevOut").textContent = sevLabels[0];
       $("#emergencyBanner").hidden = true;
       $$("#safetyGrid input").forEach((c) => (c.checked = false)); updateSafetyNote();
       renderHistory(); toast("Cleared. Fresh start.");
     }}]);
});

/* ---------- init ---------- */
$("#severity").value = state.severity || 0;
$("#sevOut").textContent = sevLabels[state.severity || 0];
if (state.emergency) $("#emergencyBanner").hidden = false;
renderHistory();

/* ---------- PWA ---------- */
let deferredPrompt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); deferredPrompt = e; $("#installBtn").hidden = false;
});
$("#installBtn").addEventListener("click", async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; $("#installBtn").hidden = true;
});
if ("serviceWorker" in navigator) {
  addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
