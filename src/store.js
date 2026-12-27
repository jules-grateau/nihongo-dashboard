// Données du tableau de bord : un fichier JSON par utilisateur dans data/users/.
//
// state = {
//   settings: { wake, bed, perDay, wk, bunpro, kk }
//     wake / bed : heures de réveil et de coucher (0-23), perDay : leçons WaniKani par jour,
//     wk : clé API WaniKani, bunpro : jeton « frontend_api_token » de Bunpro, kk : clé API kanji-keiko.
//   reads: { "AAAA-MM-JJ": note }   jours où j'ai lu en japonais (note facultative, peut être "")
// }
const fs = require("fs");
const path = require("path");
const { USERS_DIR } = require("./config");

const DAY_FORMAT = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTE = 300;
const MAX_DAYS = 5000;
const DEFAULTS = { wake: 8, bed: 23, perDay: 15, wk: "", bunpro: "", kk: "" };

fs.mkdirSync(USERS_DIR, { recursive: true });
const cache = new Map();

function fileOf(userId) {
  if (!/^[\w-]{1,64}$/.test(userId)) throw new Error("identifiant invalide");
  return path.join(USERS_DIR, userId + ".json");
}

function getState(userId) {
  if (cache.has(userId)) return cache.get(userId);
  let state = { settings: { ...DEFAULTS }, reads: {} };
  try {
    const saved = JSON.parse(fs.readFileSync(fileOf(userId), "utf8"));
    state = { settings: { ...DEFAULTS, ...saved.settings }, reads: saved.reads || {} };
  } catch (e) {
    // Pas encore de fichier : valeurs par défaut.
  }
  cache.set(userId, state);
  return state;
}

function save(userId, state) {
  const file = fileOf(userId), tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, file);
}

const isHour = h => Number.isInteger(h) && h >= 0 && h <= 23;
const isToken = t => typeof t === "string" && /^[\w.\-]{0,200}$/.test(t);

// Met à jour les réglages envoyés (seuls les champs valides sont pris). Lève une erreur sinon.
function updateSettings(userId, s) {
  const state = getState(userId), cur = state.settings;
  if (!s || typeof s !== "object") throw new Error("réglages invalides");
  if ("wake" in s) { if (!isHour(s.wake)) throw new Error("heure de réveil invalide"); cur.wake = s.wake; }
  if ("bed" in s) { if (!isHour(s.bed)) throw new Error("heure de coucher invalide"); cur.bed = s.bed; }
  if ("perDay" in s) {
    if (!Number.isInteger(s.perDay) || s.perDay < 1 || s.perDay > 200) throw new Error("leçons par jour invalides");
    cur.perDay = s.perDay;
  }
  if ("wk" in s) { if (!isToken(s.wk)) throw new Error("clé WaniKani invalide"); cur.wk = s.wk.trim(); }
  if ("bunpro" in s) { if (!isToken(s.bunpro)) throw new Error("jeton Bunpro invalide"); cur.bunpro = s.bunpro.trim(); }
  if ("kk" in s) { if (!isToken(s.kk)) throw new Error("clé API kanji-keiko invalide"); cur.kk = s.kk.trim(); }
  save(userId, state);
  return state;
}

// Coche (note = texte) ou décoche (note = null) un jour de lecture.
function setRead(userId, day, note) {
  if (!DAY_FORMAT.test(day)) throw new Error("jour invalide");
  const state = getState(userId);
  if (note === null) delete state.reads[day];
  else {
    if (typeof note !== "string") throw new Error("note invalide");
    state.reads[day] = note.slice(0, MAX_NOTE);
    const days = Object.keys(state.reads).sort();
    for (const d of days.slice(0, -MAX_DAYS)) delete state.reads[d];
  }
  save(userId, state);
  return state;
}

module.exports = { getState, updateSettings, setRead };
