// Carte Bunpro : reviews dues, leçons restantes, reviews qui arrivent avant le coucher et à quelle heure.
// Les données passent par le serveur (/api/bunpro), Bunpro refusant les appels d'une autre page.
// L'API « frontend » de Bunpro n'est pas officielle et ses réponses ne sont pas documentées :
// la lecture des prévisions est volontairement souple (voir bpSeries), et les réponses brutes
// sont affichables en bas de la carte pour vérifier.

// Date d'une clé ou d'une valeur : ISO, « AAAA-MM-JJ HH:MM », ou horodatage (s ou ms).
function bpTime(v) {
  if (typeof v === "number") return v > 1e12 ? v : v > 1e9 ? v * 1000 : null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const t = Date.parse(v.length === 16 && v[10] === " " ? v.replace(" ", "T") : v);
  return Number.isNaN(t) ? null : t;
}
const BP_TIME_FIELD = /^(time|date|datetime|hour|day|at|timestamp|start(_time|_at)?)$|_(at|time|date)$/i;
const BP_SKIP_FIELD = /(^|_)id$|cumulative|total_so_far|running/i;

// Cherche dans une réponse des couples (date → nombre de reviews), quelle que soit la forme :
// { "2026-12-27T18:00": 3 }, { grammar: { … }, vocab: { … } }, [{ time: …, count: … }], etc.
// Les nombres qui tombent à la même date sont additionnés (grammaire + vocabulaire).
function bpSeries(json) {
  const out = new Map();
  const add = (t, n) => { if (t != null && Number.isFinite(n)) out.set(t, (out.get(t) || 0) + n); };
  (function walk(node, ctx) {
    if (Array.isArray(node)) return node.forEach(x => walk(x, ctx));
    if (!node || typeof node !== "object") return;
    let own = ctx;
    for (const [k, v] of Object.entries(node)) if (BP_TIME_FIELD.test(k) && bpTime(v) != null) { own = bpTime(v); break; }
    for (const [k, v] of Object.entries(node)) {
      const kt = bpTime(k);
      if (kt != null) { typeof v === "number" ? add(kt, v) : walk(v, kt); continue; }
      if (BP_TIME_FIELD.test(k) || BP_SKIP_FIELD.test(k)) continue;
      if (typeof v === "number") add(own, v);
      else walk(v, own);
    }
  })(json, null);
  return [...out.entries()].sort((a, b) => a[0] - b[0]);
}

// Reviews dues maintenant : { total_due_grammar, total_due_vocab } d'après les outils de la communauté.
function bpDue(due) {
  if (!due || due._error) return null;
  const g = +due.total_due_grammar || 0, v = +due.total_due_vocab || 0;
  if ("total_due_grammar" in due || "total_due_vocab" in due) return { g, v, total: g + v };
  if (Number.isFinite(+due.total_due)) return { g: null, v: null, total: +due.total_due };
  return null;
}

// Leçons : decks de la file d'apprentissage ; leurs réglages (dans included) portent l'objectif du jour.
function bpLessons(decks) {
  if (!decks || decks._error || !decks.learn_queue_decks) return null;
  const q = decks.learn_queue_decks;
  const byDeck = {};
  for (const d of q.data || []) byDeck[d.attributes && d.attributes.id] = d.attributes;
  const rows = [];
  for (const inc of q.included || []) {
    const a = inc.attributes || {};
    if (!("daily_goal" in a)) continue;
    const deck = byDeck[a.deck_id] || {};
    const done = (+a.daily_goal_count_grammar || 0) + (+a.daily_goal_count_vocab || 0);
    rows.push({ title: deck.title || "Deck " + a.deck_id, goal: +a.daily_goal || 0, done,
      left: Math.max(0, (+a.daily_goal || 0) - done), active: a.actively_studying !== false });
  }
  return rows;
}

function renderBunpro(R, cfg) {
  if (R.error === "notoken") return `<p>Ajoute ton jeton Bunpro dans les <a href="#" data-open-settings>réglages</a> pour voir tes reviews.</p>`;
  if (R.error === "token") return `<div class="warn">Bunpro a refusé le jeton : il a probablement expiré (il dure environ 2 semaines). Recopie-le dans les <a href="#" data-open-settings>réglages</a>.</div>`;
  if (R.error === "blocked") return `<div class="warn">Bunpro (via Cloudflare) bloque les requêtes du serveur du tableau de bord : ton jeton n'y est pour rien.</div>`;
  if (R.error === "rate") return `<div class="warn">Bunpro demande de ralentir. Réessaie dans une minute.</div>`;
  if (R.error) return `<div class="warn">Bunpro ne répond pas (${esc(R.message || R.error)}).</div>`;

  const D = R.data, now = Date.now();
  const due = bpDue(D.due);
  const lessons = bpLessons(D.decks);
  const win = awakeWindow(cfg.wake, cfg.bed, now);
  const series = bpSeries(D.hourly);   // vide = forme de réponse non reconnue
  const from = win.asleep ? win.wakeT + 24 * H : floorH(now) + H;
  const to = win.asleep ? win.bedT + 24 * H : win.bedT;
  const perHour = new Map();
  // Ce qui arrive avant la première barre (fin de l'heure en cours, ou la nuit) y est ajouté.
  for (const [t, n] of series) {
    if (t <= now || t >= to) continue;
    const k = Math.max(floorH(t), from);
    perHour.set(k, (perHour.get(k) || 0) + n);
  }
  const hours = [];
  for (let t = from; t < to; t += H) hours.push({ t, n: perHour.get(t) || 0 });
  const coming = hours.reduce((n, x) => n + x.n, 0);
  const lessonsLeft = lessons ? lessons.filter(r => r.active).reduce((n, r) => n + r.left, 0) : null;

  let h = `<div class="stats">
    <div class="stat"><span>Reviews maintenant</span><b>${due ? due.total : "?"}</b>${due && due.g != null ? `<small>${due.g} grammaire · ${due.v} vocab</small>` : ""}</div>
    <div class="stat"><span>${win.asleep ? "Arrivent demain" : "D'ici le coucher (" + fmtH(win.bedT) + ")"}</span><b>${series.length ? "+" + coming : "?"}</b></div>
    <div class="stat"><span>Leçons restantes aujourd'hui</span><b>${lessonsLeft == null ? "?" : lessonsLeft}</b><small>${lessons && lessons.length ? "d'après l'objectif du jour de tes decks" : ""}</small></div>
  </div>`;
  if (lessons && lessons.length) h += `<ul class="decks">${lessons.map(r => `<li><span>${esc(r.title)}</span><span class="muted">${r.done} / ${r.goal} aujourd'hui</span>${r.left ? badge("orange", r.left + " à faire") : badge("green", "✓ fait")}</li>`).join("")}</ul>`;

  h += `<h3>${win.asleep ? "Reviews de demain, heure par heure" : "Reviews qui arrivent avant le coucher"}</h3>`;
  h += !series.length ? `<p class="muted small">Prévision horaire illisible : regarde les réponses brutes ci-dessous et envoie-les-moi pour adapter la lecture.</p>`
    : hours.length ? barChart(hours.map(x => ({ label: new Date(x.t).getHours() + "h", value: x.n, tip: `${fmtH(x.t)} : ${plural(x.n, "review", "reviews")}` })), "c-bp", { aria: "Reviews Bunpro par heure" })
    : `<p class="muted small">Plus rien avant le coucher.</p>`;

  h += `<div class="links"><a href="https://bunpro.jp/dashboard" target="_blank" rel="noopener">Ouvrir Bunpro ↗</a></div>`;
  h += `<details class="raw small"><summary>Réponses brutes de Bunpro (pour vérifier)</summary><p class="muted">Lu à ${fmtH(R.at)}. L'API de Bunpro n'étant pas documentée, si un chiffre est faux, c'est ici qu'on voit pourquoi.</p>${
    Object.entries(D).map(([k, v]) => `<b>${esc(k)}</b><pre>${esc(JSON.stringify(v, null, 1).slice(0, 4000))}</pre>`).join("")}</details>`;
  return h;
}
