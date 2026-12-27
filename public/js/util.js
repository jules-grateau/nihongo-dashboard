// Petits outils partagés (chargé après wanikani-core.js, qui définit H et floorH).

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtH = t => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", "h");
const fmtDay = t => {
  const d = new Date(t), n = new Date();
  const dd = Math.round((new Date(d.toDateString()) - new Date(n.toDateString())) / 864e5);
  return dd === 0 ? "aujourd'hui" : dd === 1 ? "demain" : d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric" });
};
const fmtFull = t => fmtDay(t) + " " + fmtH(t);
const dur = ms => {
  const h = Math.max(0, Math.round(ms / H));
  return h >= 24 ? Math.floor(h / 24) + " j" + (h % 24 ? " " + (h % 24) + " h" : "") : h + " h";
};
const plural = (n, one, many) => n + " " + (n > 1 ? many : one);

// ---------- Journée d'éveil ----------
// Réveil = dernière heure `wake` passée ; coucher = première heure `bed` après le réveil.
// Après le coucher, la journée est finie : il n'arrive plus rien « avant le coucher ».
function awakeWindow(wake, bed, now = Date.now()) {
  const w = new Date(now); w.setHours(wake, 0, 0, 0);
  if (w.getTime() > now) w.setDate(w.getDate() - 1);
  const b = new Date(w); b.setHours(bed, 0, 0, 0);
  if (b.getTime() <= w.getTime()) b.setDate(b.getDate() + 1);
  return { wakeT: w.getTime(), bedT: b.getTime(), asleep: now >= b.getTime() };
}

// ---------- Jours d'étude (comme kanji-keiko : un jour commence à 4 h du matin) ----------
const DAY_START_HOUR = 4;
function studyDayStart(offset = 0, now = Date.now()) {
  const d = new Date(now - DAY_START_HOUR * H);
  d.setHours(DAY_START_HOUR, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d.getTime();
}
const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayKey = () => dayKey(new Date(studyDayStart()));
function shiftDay(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  return dayKey(new Date(y, m - 1, d + n));
}

// ---------- Appels au serveur ----------
async function api(path, opts = {}) {
  const res = await fetch("api/" + path, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) throw Object.assign(new Error("non connecté"), { auth: true });
  if (!res.ok) throw new Error(json.error || "erreur " + res.status);
  return json;
}

// ---------- Histogramme simple (une seule série) ----------
// bars : [{ label, value, tip, muted? }] ; cls : couleur de la série (classe CSS).
// Chaque barre porte son nombre (étiquette directe) et une infobulle au survol.
// opts.compact : version basse pour le haut des cartes (une étiquette d'heure sur deux si la place manque).
// opts.minSlots : au moins ce nombre de colonnes ; les colonnes ajoutées restent vides (axe seul), la première
// marquée opts.endLabel (ex. « 🌙 » = coucher). Les barres gardent ainsi la même largeur quand il en reste peu.
function barChart(bars, cls, opts = {}) {
  const max = Math.max(1, ...bars.map(b => b.value));
  const ghosts = Math.max(0, (opts.minSlots || 0) - bars.length);
  const ghost = i => `<div class="bar ghost" aria-hidden="true"><b></b><div class="col"></div><span>${i === 0 && opts.endLabel ? opts.endLabel : ""}</span></div>`;
  return `<div class="bars ${cls}${opts.compact ? " compact" : ""}" role="img" aria-label="${esc(opts.aria || "")}">${bars.map(b =>
    `<div class="bar${b.value ? "" : " zero"}${b.muted ? " muted" : ""}" data-tip="${esc(b.tip || "")}" tabindex="0">
       <b>${b.value || ""}</b><div class="col"><i style="height:${b.value / max * 100}%"></i></div><span>${esc(b.label)}</span>
     </div>`).join("")}${Array.from({ length: ghosts }, (_, i) => ghost(i)).join("")}</div>`;
}

// Reviews qui s'accumulent heure par heure : chaque barre = total à faire à cette heure si tu n'en fais aucune.
// Gris : ce qui attendait déjà ; couleur : ce qui arrive dans l'heure. Au-dessus : le total, et « +N ».
// hours : [{ t, n, night?, status?, tip? }] ; start : reviews à faire maintenant. Mêmes options que barChart.
// night : heure de sommeil (barre plus pâle, 🌙 sur la première) ; status : "red" / "orange" (couleur d'état + ⚠).
function pileChart(hours, start, cls, opts = {}) {
  let total = start || 0;
  const bars = hours.map((x, i) => { const base = total; total += x.n;
    return { ...x, base, total, bed: x.night && !(i > 0 && hours[i - 1].night) }; });
  const max = Math.max(1, total);
  const pct = v => (v / max * 100).toFixed(2) + "%";
  const ghosts = Math.max(0, (opts.minSlots || 0) - bars.length);
  const ghost = i => `<div class="bar ghost" aria-hidden="true"><b></b><div class="col"></div><span>${i === 0 && opts.endLabel ? opts.endLabel : ""}</span></div>`;
  return `<div class="bars pile ${cls}${opts.compact ? " compact" : ""}" role="img" aria-label="${esc(opts.aria || "")}">${bars.map(b =>
    `<div class="bar${b.night ? " night" : ""}${b.status ? " st-" + b.status : ""}${b.bed ? " bed" : ""}" data-tip="${esc(`${fmtH(b.t)} : ${b.n ? "+" + b.n + " → " : ""}${plural(b.total, "review", "reviews")} à faire si tu n'en fais aucune${b.night ? " (pendant ta nuit)" : ""}${b.tip ? "\n" + b.tip : ""}`)}" tabindex="0">
       <b>${b.total || ""}${b.n ? `<em>${b.status ? "⚠ " : ""}+${b.n}</em>` : ""}</b>
       <div class="col">${b.n ? `<i style="height:${pct(b.n)}"></i>` : ""}${b.base ? `<i class="base" style="height:${pct(b.base)}"></i>` : ""}</div>
       <span>${b.bed ? "🌙" : ""}${new Date(b.t).getHours()}h</span>
     </div>`).join("")}${Array.from({ length: ghosts }, (_, i) => ghost(i)).join("")}</div>`;
}

// ---------- Cartes compactes ----------
// Chiffres clés en haut de carte : [{ label, value, sub? }].
// cls : "sm" = rangée secondaire, plus petite ; k.cls : couleur d'état du chiffre ("red", "orange").
const kpis = (items, cls = "") => `<div class="kpis ${cls}">${items.map(k =>
  `<div class="kpi${k.cls ? " " + k.cls : ""}"><span>${k.label}</span><b>${k.value}</b>${k.sub ? `<small>${k.sub}</small>` : ""}</div>`).join("")}</div>`;
// Le reste de la carte, replié. Sur PC, il s'ouvre en panneau par-dessus les cartes du dessous (la carte garde sa hauteur).
const more = (html, label = "Détails") => `<details class="more"><summary>${label}</summary><div class="more-body">${html}</div></details>`;
// Lien « Ouvrir ↗ » dans le titre de la carte.
const openLink = (url, text = "Ouvrir ↗") => `<a class="open" href="${esc(url)}" target="_blank" rel="noopener">${text}</a>`;

// Pastille d'état : toujours une icône et un mot, jamais la couleur seule.
const badge = (kind, text) => `<span class="badge b-${kind}">${text}</span>`;
