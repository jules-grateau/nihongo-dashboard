// Démarrage : connexion Google, chargement des quatre cartes, réglages, actualisation automatique.
const REFRESH_MS = 5 * 60e3;
let state = null;          // réponse de /api/state
let refreshTimer = null;

function showScreen(name) {
  $("login").hidden = name !== "login";
  $("app").hidden = name !== "app";
}

// ---------- Connexion ----------
let googleReady = null;
function renderGoogleButton(msg) {
  showScreen("login");
  $("login-msg").textContent = msg || "";
  googleReady = googleReady || (async () => {
    const { googleClientId } = await (await fetch("api/config")).json();
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    google.accounts.id.initialize({ client_id: googleClientId, callback: onGoogleCredential });
  })();
  googleReady
    .then(() => google.accounts.id.renderButton($("gsi"), { theme: "outline", size: "large", text: "signin_with", locale: "fr" }))
    .catch(() => { $("login-msg").textContent = "Impossible de charger la connexion Google."; });
}

async function onGoogleCredential(response) {
  try {
    await api("login", { method: "POST", body: { credential: response.credential } });
    start();
  } catch (e) {
    $("login-msg").textContent = e.message === "connexion Google refusée" ? "Connexion refusée. Réessaie." : e.message;
  }
}

// ---------- Cartes ----------
// Les cartes sont réécrites à chaque actualisation : on rouvre les « Détails » que tu avais ouverts.
const openMore = new Set(JSON.parse(localStorage.getItem("open_more") || "[]"));
function setCard(id, html) {
  $(id).innerHTML = html;
  const d = $(id).querySelector("details.more");
  if (d && openMore.has(id)) d.open = true;
}
document.addEventListener("toggle", e => {
  if (!e.target.matches || !e.target.matches("details.more")) return;
  const id = e.target.parentElement.id;
  e.target.open ? openMore.add(id) : openMore.delete(id);
  try { localStorage.setItem("open_more", JSON.stringify([...openMore])); } catch (err) {}
}, true);
const loading = '<p class="muted">Chargement…</p>';
const failed = e => `<div class="warn">${esc(e.message)}</div>`;

// Le planner détaillé (wanikani-planner.html) lit ces clés : on les tient à jour pour qu'il s'ouvre déjà rempli.
function syncPlannerKeys(s) {
  try {
    localStorage.setItem("wk_token", s.wk); localStorage.setItem("wk_start", s.wake);
    localStorage.setItem("wk_end", s.bed); localStorage.setItem("wk_perday", s.perDay);
  } catch (e) {}
}

async function loadWaniKani() {
  const s = state.settings;
  if (!s.wk) return setCard("wk-body", `<p>Ajoute ta clé API WaniKani dans les <a href="#" data-open-settings>réglages</a>.</p>`);
  try { setCard("wk-body", renderWaniKani(wkCompute(await wkLoad(s.wk), s))); }
  catch (e) { setCard("wk-body", failed(e)); }
}

async function loadBunpro(force) {
  try { setCard("bp-body", renderBunpro(await api("bunpro" + (force ? "?force=1" : "")), state.settings)); }
  catch (e) { if (e.auth) return renderGoogleButton(); setCard("bp-body", failed(e)); }
}

function renderLocal() {
  setCard("kk-body", renderKanjiKeiko(state.kanjiKeiko));
  setCard("rd-body", renderTadoku(state.reads));
}

async function refresh(force) {
  try { state = await api("state"); state._at = Date.now(); }
  catch (e) { if (e.auth) return renderGoogleButton(); return setCard("wk-body", failed(e)); }
  showScreen("app");
  $("who").textContent = state.me.name || state.me.email;
  $("today").textContent = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  syncPlannerKeys(state.settings);
  renderLocal();
  $("updated").textContent = "Actualisé à " + fmtH(Date.now());
  await Promise.all([loadWaniKani(), loadBunpro(force)]);
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refresh(false), REFRESH_MS);
}

function start() {
  ["wk-body", "bp-body", "kk-body", "rd-body"].forEach(id => setCard(id, loading));
  refresh(false);
}

// ---------- Lecture du jour ----------
document.addEventListener("click", async e => {
  if (e.target.closest("[data-open-settings]")) { e.preventDefault(); openSettings(); return; }
  if (e.target.id === "read-mark") {
    e.target.disabled = true;
    try { state.reads = (await api("reads/" + todayKey(), { method: "PUT", body: { note: $("read-note").value.trim() } })).reads; }
    catch (err) { alert(err.message); }
    renderLocal();
  }
  if (e.target.id === "read-undo") {
    try { state.reads = (await api("reads/" + todayKey(), { method: "DELETE" })).reads; }
    catch (err) { alert(err.message); }
    renderLocal();
  }
});
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "read-note") $("read-mark").click(); });

// ---------- Réglages ----------
function openSettings() {
  const s = state.settings;
  $("set-wake").value = s.wake; $("set-bed").value = s.bed; $("set-perday").value = s.perDay;
  $("set-wk").value = s.wk;
  $("set-bp").value = "";
  $("set-bp").placeholder = s.bunproSet ? "jeton enregistré (laisse vide pour le garder)" : "colle ici frontend_api_token";
  $("set-kk").value = "";
  $("set-kk").placeholder = s.kkSet ? "clé enregistrée (laisse vide pour la garder)" : "kk_…";
  $("set-msg").textContent = "";
  $("settings").showModal();
}

$("settings-form").addEventListener("submit", async e => {
  e.preventDefault();
  const body = { wake: +$("set-wake").value, bed: +$("set-bed").value, perDay: +$("set-perday").value };
  const bp = $("set-bp").value.trim(), kk = $("set-kk").value.trim();
  body.wk = $("set-wk").value.trim();
  if (bp) body.bunpro = bp;
  if (kk) body.kk = kk;
  try { await api("settings", { method: "PUT", body }); }
  catch (err) { $("set-msg").textContent = err.message; return; }
  $("settings").close();
  refresh(true);
});
$("set-bp-clear").onclick = async () => {
  await api("settings", { method: "PUT", body: { bunpro: "" } });
  $("settings").close(); refresh(true);
};
$("set-kk-clear").onclick = async () => {
  await api("settings", { method: "PUT", body: { kk: "" } });
  $("settings").close(); refresh(true);
};
$("set-cancel").onclick = () => $("settings").close();
$("open-settings").onclick = openSettings;
$("refresh").onclick = () => { ["wk-body", "bp-body"].forEach(id => setCard(id, loading)); refresh(true); };
$("logout").onclick = async () => { await api("logout", { method: "POST" }).catch(() => {}); $("settings").close(); renderGoogleButton("Tu es déconnecté."); };

// Retour sur l'onglet après un moment : on actualise.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state && Date.now() - (state._at || 0) > 60e3) { state._at = Date.now(); refresh(false); }
});

// Infobulles des graphiques (survol ou focus clavier).
const tip = document.createElement("div"); tip.className = "tip"; document.body.appendChild(tip);
function showTip(el) {
  const text = el && el.dataset.tip; if (!text) { tip.hidden = true; return; }
  tip.textContent = text; tip.hidden = false;
  const r = el.getBoundingClientRect();
  tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2)) + "px";
  tip.style.top = (r.top + window.scrollY - tip.offsetHeight - 6) + "px";
}
document.addEventListener("pointerover", e => showTip(e.target.closest("[data-tip]")));
document.addEventListener("focusin", e => showTip(e.target.closest("[data-tip]")));
document.addEventListener("pointerleave", () => { tip.hidden = true; });
tip.hidden = true;

start();
