// Progression kanji-keiko, lue par son API (GET /api/v1/progress) avec la clé API de l'utilisateur,
// créée dans kanji-keiko → Réglages → Clé API.
// Format (voir kanji-keiko/src/store.js) : srs { kanji: [boîte, prochaineRévision ms, justes, ratés] },
// intro { "AAAA-MM-JJ": [kanji…] }, settings { goal, … }.
const { KANJI_KEIKO_API_URL, KANJI_KEIKO_URL } = require("./config");

const CACHE_MS = 60e3;
const TIMEOUT_MS = 8000;
const cache = new Map();   // userId → { at, key, data }

const enabled = () => !!KANJI_KEIKO_API_URL;

async function fetchProgress(key) {
  let res;
  try {
    res = await fetch(KANJI_KEIKO_API_URL + "/api/v1/progress", {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw Object.assign(new Error("kanji-keiko ne répond pas"), { code: "network" });
  }
  if (res.status === 401) throw Object.assign(new Error("clé API kanji-keiko refusée"), { code: "token" });
  if (!res.ok) throw Object.assign(new Error("kanji-keiko a répondu " + res.status), { code: "network" });
  return res.json();
}

// Ne renvoie que ce que le tableau de bord utilise : boîte et date de chaque kanji, kanji découverts, objectif.
async function read(userId, key) {
  if (!enabled()) return { enabled: false };
  const base = { enabled: true, url: KANJI_KEIKO_URL };
  if (!key) return { ...base, error: "notoken" };

  let c = cache.get(userId);
  if (!c || c.key !== key || Date.now() - c.at > CACHE_MS) {
    try { c = { at: Date.now(), key, data: await fetchProgress(key) }; }
    catch (e) { return { ...base, error: e.code, message: e.message }; }
    cache.set(userId, c);
  }
  const state = c.data, srs = {};
  for (const [k, e] of Object.entries(state.srs || {})) if (Array.isArray(e)) srs[k] = [e[0], e[1]];
  const s = state.settings || {};
  return { ...base, srs, intro: state.intro || {}, goal: Number.isInteger(s.goal) ? s.goal : 10 };
}

module.exports = { read, enabled };
