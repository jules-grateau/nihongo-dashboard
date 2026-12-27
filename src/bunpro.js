// Relais vers l'API « frontend » de Bunpro (api.bunpro.jp), qui refuse les appels venant d'une autre page (pas de CORS).
// Cette API n'est pas officielle : routes documentées par la communauté (github.com/cbullard-dev/bunpro-community-api).
// - Authentification : « Authorization: Token token=<frontend_api_token> » (cookie du site, expire ~ toutes les 2 semaines).
// - Limite : des rafales renvoient 429 ; une requête par seconde, l'une après l'autre, passe.
const BASE = "https://api.bunpro.jp/api/frontend/";
const ROUTES = {                      // nom → route Bunpro
  due: "user/due",                    // { total_due_grammar, total_due_vocab, … }
  stats: "user_stats/dashboard_combined",   // forecast_hourly, forecast_daily, base_stats… (anciennes routes forecast_* : 404 depuis fin 2026)
  decks: "decks/my_decks",            // learn_queue_decks + réglages (objectif du jour) dans included
};
const DAY_MS = 864e5;

// forecast_hourly = { grammar: { "AAAA-MM-JJTHH:00Z": n, … }, vocab: { … } } : 24 heures à partir de l'heure en cours,
// mais Bunpro garde la date du jour après minuit (23:00Z est suivi de 00:00Z du même jour).
// Les heures sont dans l'ordre : chaque fois que l'heure recule, on passe au jour suivant.
function fixHourly(forecast) {
  if (!forecast || typeof forecast !== "object") return forecast;
  const out = {};
  for (const [kind, hours] of Object.entries(forecast)) {
    if (!hours || typeof hours !== "object") { out[kind] = hours; continue; }
    let prev = -Infinity, shift = 0;
    out[kind] = {};
    for (const [key, n] of Object.entries(hours)) {
      const t0 = Date.parse(key);
      if (Number.isNaN(t0)) { out[kind][key] = n; continue; }
      while (t0 + shift <= prev) shift += DAY_MS;
      prev = t0 + shift;
      out[kind][new Date(prev).toISOString()] = n;
    }
  }
  return out;
}
const GAP_MS = 1000;
const CACHE_MS = 2 * 60e3;

const cache = new Map();              // userId → { at, token, data }
const inflight = new Map();           // userId → Promise, pour ne pas lancer deux séries en même temps
const sleep = ms => new Promise(r => setTimeout(r, ms));

class BunproError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function get(route, token) {
  const res = await fetch(BASE + route, {
    headers: { Authorization: "Token token=" + token, Accept: "application/json" },
    signal: AbortSignal.timeout(15e3),
  });
  // Jeton refusé : l'API répond en JSON ({"errors":[{"code":"AUTH_USER_DENIED"}]}).
  // Un 403 en HTML vient de Cloudflare, devant Bunpro, qui bloque ce serveur : le jeton n'y est pour rien.
  const isJson = /json/.test(res.headers.get("content-type") || "");
  if (res.status === 401 || (res.status === 403 && isJson)) throw new BunproError("token", "jeton Bunpro refusé ou expiré");
  if (res.status === 403) {
    console.warn("Bunpro : 403 hors API (Cloudflare ?)", res.headers.get("cf-mitigated") || "", (await res.text()).slice(0, 200));
    throw new BunproError("blocked", "Bunpro (Cloudflare) bloque les requêtes de ce serveur : erreur 403");
  }
  if (res.status === 429) throw new BunproError("rate", "Bunpro demande de ralentir (429)");
  if (!res.ok) return { _error: res.status };
  return res.json();
}

async function fetchAll(token) {
  const data = {};
  let first = true;
  for (const [name, route] of Object.entries(ROUTES)) {
    if (!first) await sleep(GAP_MS);
    first = false;
    try { data[name] = await get(route, token); }
    catch (e) {
      if (e instanceof BunproError) throw e;
      data[name] = { _error: "réseau" };
    }
  }
  // La carte lit hourly (prévision heure par heure) et daily.
  const st = data.stats || {};
  delete data.stats;
  data.hourly = st._error ? st : fixHourly(st.forecast_hourly);
  data.daily = st._error ? st : st.forecast_daily;
  return data;
}

// Renvoie { at, data } ; `force` ignore le cache.
async function load(userId, token, force) {
  const c = cache.get(userId);
  if (!force && c && c.token === token && Date.now() - c.at < CACHE_MS) return c;
  if (inflight.has(userId)) return inflight.get(userId);
  const p = fetchAll(token)
    .then(data => { const entry = { at: Date.now(), token, data }; cache.set(userId, entry); return entry; })
    .finally(() => inflight.delete(userId));
  inflight.set(userId, p);
  return p;
}

module.exports = { load, BunproError };
