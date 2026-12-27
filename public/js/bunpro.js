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

// Prévision horaire entre `from` et `to` : { perHour: Map(heure → n), total }.
// Ce qui arrive avant la première barre (fin de l'heure en cours, ou la nuit) y est ajouté.
function bpWindow(series, now, from, to) {
  const perHour = new Map();
  let total = 0;
  for (const [t, n] of series) {
    if (t <= now || t >= to) continue;
    const k = Math.max(floorH(t), from);
    perHour.set(k, (perHour.get(k) || 0) + n);
    total += n;
  }
  return { perHour, total };
}

function renderBunpro(R, cfg) {
  const head = openLink("https://bunpro.jp/dashboard");
  if (R.error === "notoken") return head + `<p>Ajoute ton jeton Bunpro dans les <a href="#" data-open-settings>réglages</a> pour voir tes reviews.</p>`;
  if (R.error === "token") return head + `<div class="warn">Bunpro a refusé le jeton : il a probablement expiré (il dure environ 2 semaines). Recopie-le dans les <a href="#" data-open-settings>réglages</a>.</div>`;
  if (R.error === "blocked") return head + `<div class="warn">Bunpro (via Cloudflare) bloque les requêtes du serveur du tableau de bord : ton jeton n'y est pour rien.</div>`;
  if (R.error === "rate") return head + `<div class="warn">Bunpro demande de ralentir. Réessaie dans une minute.</div>`;
  if (R.error) return head + `<div class="warn">Bunpro ne répond pas (${esc(R.message || R.error)}).</div>`;

  const D = R.data, now = Date.now();
  const due = bpDue(D.due);
  const lessons = bpLessons(D.decks);
  const win = awakeWindow(cfg.wake, cfg.bed, now);
  const from = win.asleep ? win.wakeT + 24 * H : floorH(now) + H;
  const to = win.asleep ? win.bedT + 24 * H : win.bedT;
  const all = bpWindow(bpSeries(D.hourly), now, from, to);   // aucune heure lue = forme de réponse non reconnue
  const readable = bpSeries(D.hourly).length > 0;
  // Grammaire et vocabulaire séparés, si la réponse les sépare ({ grammar: {…}, vocab: {…} }).
  const split = D.hourly && D.hourly.grammar && D.hourly.vocab
    ? { g: bpWindow(bpSeries(D.hourly.grammar), now, from, to).total, v: bpWindow(bpSeries(D.hourly.vocab), now, from, to).total } : null;
  const hours = [];
  for (let t = from; t < to; t += H) hours.push({ t, n: all.perHour.get(t) || 0 });
  const active = lessons ? lessons.filter(r => r.active) : null;
  const lessonsLeft = active ? active.reduce((n, r) => n + r.left, 0) : null;
  const gv = (g, v) => `${g} gram. · ${v} vocab`;

  let h = head + kpis([
    { label: "Maintenant", value: due ? due.total : "?", sub: due && due.g != null ? gv(due.g, due.v) : "reviews" },
    { label: win.asleep ? "Demain" : "D'ici " + fmtH(win.bedT), value: readable ? "+" + all.total : "?", sub: split ? gv(split.g, split.v) : "reviews" },
    { label: "Leçons", value: lessonsLeft == null ? "?" : lessonsLeft, sub: active && active.length ? (active.length > 1 ? plural(active.length, "deck", "decks") : esc(active[0].title)) : "" },
  ]);
  h += !readable ? `<p class="muted small">Prévision horaire illisible : voir les réponses brutes dans les détails.</p>`
    : hours.length ? barChart(hours.map(x => ({ label: new Date(x.t).getHours() + "h", value: x.n, tip: `${fmtH(x.t)} : ${plural(x.n, "review", "reviews")}` })), "c-bp", { compact: true, minSlots: 12, endLabel: "🌙", aria: "Reviews Bunpro par heure" })
    : `<p class="muted small">Plus rien avant le coucher.</p>`;

  let d = "";
  if (lessons && lessons.length) d += `<h3>Objectif du jour des decks</h3><ul class="decks">${lessons.map(r => `<li><span>${esc(r.title)}</span><span class="muted">${r.done} / ${r.goal}</span>${r.left ? badge("orange", r.left + " à faire") : badge("green", "✓ fait")}</li>`).join("")}</ul>`;
  d += `<details class="raw small"><summary>Réponses brutes de Bunpro (pour vérifier)</summary><p class="muted">Lu à ${fmtH(R.at)}. L'API de Bunpro n'étant pas documentée, si un chiffre est faux, c'est ici qu'on voit pourquoi.</p>${
    Object.entries(D).map(([k, v]) => `<b>${esc(k)}</b><pre>${esc(JSON.stringify(v, null, 1).slice(0, 4000))}</pre>`).join("")}</details>`;
  return h + more(d);
}
