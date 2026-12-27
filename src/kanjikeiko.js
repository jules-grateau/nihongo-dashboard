// Lecture de la progression kanji-keiko : son dossier users/ est monté ici en lecture seule.
// Le fichier d'un utilisateur s'appelle <identifiant Google>.json, le même identifiant que la connexion ici
// (Google donne le même « sub » à un compte, quelle que soit l'application).
// Format (voir kanji-keiko/src/store.js) : srs { kanji: [boîte, prochaineRévision ms, justes, ratés] },
// intro { "AAAA-MM-JJ": [kanji…] }, settings { goal, wk, … }.
const fs = require("fs");
const path = require("path");
const { KANJI_KEIKO_USERS_DIR, KANJI_KEIKO_URL } = require("./config");

const enabled = () => !!KANJI_KEIKO_USERS_DIR;

// Ne renvoie que ce que le tableau de bord utilise : boîte et date de chaque kanji, kanji découverts, objectif.
function read(userId) {
  if (!enabled()) return { enabled: false };
  if (!/^[\w-]{1,64}$/.test(userId)) throw new Error("identifiant invalide");
  let state;
  try { state = JSON.parse(fs.readFileSync(path.join(KANJI_KEIKO_USERS_DIR, userId + ".json"), "utf8")); }
  catch (e) { return { enabled: true, found: false, url: KANJI_KEIKO_URL }; }
  const srs = {};
  for (const [k, e] of Object.entries(state.srs || {})) if (Array.isArray(e)) srs[k] = [e[0], e[1]];
  const s = state.settings || {};
  return {
    enabled: true, found: true, url: KANJI_KEIKO_URL,
    srs, intro: state.intro || {}, goal: Number.isInteger(s.goal) ? s.goal : 10,
    hasWk: typeof s.wk === "string" && s.wk.length > 0,
    _wk: typeof s.wk === "string" ? s.wk : "",
  };
}

module.exports = { read, enabled };
