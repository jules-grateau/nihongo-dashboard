// Carte WaniKani : reviews du jour, leçons, sessions à ne pas rater, temps sur le niveau, level up estimé.
// Appels directs à api.wanikani.com (qui accepte les appels depuis une autre page) ; calculs de wanikani-core.js.

async function wkApi(path, token) {
  let url = "https://api.wanikani.com/v2/" + path; const out = [];
  while (url) {
    const r = await fetch(url, { headers: { Authorization: "Bearer " + token, "Wanikani-Revision": "20170710" } });
    if (!r.ok) throw new Error(r.status === 401 ? "Clé API WaniKani refusée (401). Vérifie-la dans les réglages." : "Erreur WaniKani " + r.status);
    const j = await r.json();
    if (j.object !== "collection") return j;
    out.push(...j.data); url = j.pages && j.pages.next_url;
  }
  return out;
}

// Chargement des données du niveau en cours et des reviews à venir.
async function wkLoad(token) {
  const now = Date.now();
  const user = await wkApi("user", token);
  const L = user.data.level;
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const [srsList, subjects, curAsg, upcoming, lessonsAvail, recent, progressions] = await Promise.all([
    wkApi("spaced_repetition_systems", token),
    wkApi("subjects?levels=" + L, token),
    wkApi("assignments?levels=" + L, token),
    wkApi("assignments?hidden=false&available_before=" + new Date(now + 48 * H).toISOString(), token),
    wkApi("assignments?immediately_available_for_lessons=true", token),
    wkApi("assignments?updated_after=" + midnight.toISOString(), token),
    wkApi("level_progressions", token),
  ]);
  const doneToday = recent.filter(a => a.data.started_at && Date.parse(a.data.started_at) >= midnight.getTime()).length;
  const prog = progressions.filter(p => p.data.level === L && !p.data.abandoned_at).pop();
  const levelStart = prog ? Date.parse(prog.data.started_at || prog.data.unlocked_at) : null;
  return { now, user, L, srsList, subjects, curAsg, upcoming, lessonsAvail, doneToday, levelStart };
}

function wkCompute(D, cfgIn) {
  const srs = {};
  for (const s of D.srsList) {
    const intervals = [];
    for (const st of s.data.stages) intervals[st.position] = st.interval == null ? 0 : st.interval * (UNIT[st.interval_unit] || 1000);
    srs[s.id] = { passing: s.data.passing_stage_position, intervals };
  }
  const curSids = new Set(D.subjects.map(s => s.id));
  const otherLessons = { radical: 0, kanji: 0 };
  for (const a of D.lessonsAvail) if (!curSids.has(a.data.subject_id) && a.data.subject_type in otherLessons) otherLessons[a.data.subject_type]++;
  const cfg = { start: cfgIn.wake, end: cfgIn.bed, now: D.now, srs, perDay: cfgIn.perDay, doneToday: D.doneToday, otherLessons };
  const core = makeCore(cfg);

  const asgBySubject = {}; for (const a of D.curAsg) asgBySubject[a.data.subject_id] = a;
  const items = [];
  for (const s of D.subjects) {
    if (s.data.hidden_at || (s.object !== "radical" && s.object !== "kanji")) continue;
    const a = asgBySubject[s.id], ad = a && a.data;
    const avail = ad && ad.started_at && ad.available_at ? Date.parse(ad.available_at)
      : ad && !ad.started_at && ad.unlocked_at ? Date.parse(ad.unlocked_at) : null;
    items.push({ sid: s.id, type: s.object, srsId: s.data.spaced_repetition_system_id,
      stage: ad ? ad.srs_stage : 0, passedAt: ad && ad.passed_at ? Date.parse(ad.passed_at) : null,
      avail, lesson: !!(ad && !ad.started_at && ad.unlocked_at), components: s.data.component_subject_ids || [] });
  }
  const LU = projectLevelUp(core, cfg, items);

  // Sessions de radicaux / kanji du niveau qui comptent pour le level up, sur les 24 prochaines heures.
  const crit = items.filter(i => i.passedAt == null && !i.lesson && i.avail != null && i.avail < D.now + 24 * H);
  const slots = new Map();
  for (const it of crit) {
    const base = core.nextDoable(Math.max(D.now, it.avail));
    it.sl = slack(core, cfg, it, base);
    const k = it.avail <= D.now ? floorH(D.now) : floorH(it.avail);
    if (!slots.has(k)) slots.set(k, { t: k, items: [] });
    slots.get(k).items.push(it);
  }
  const sessions = [...slots.values()].sort((a, b) => a.t - b.t).map(s => {
    const tight = s.items.filter(c => !c.sl.capped);
    const minSl = tight.length ? Math.min(...tight.map(c => c.sl.hours)) : null;
    const last = tight.length ? Math.min(...tight.map(c => c.sl.last)) : null;
    return { t: s.t, isNow: s.t === floorH(D.now), awake: core.awake(s.t),
      nR: s.items.filter(c => c.type === "radical").length, nK: s.items.filter(c => c.type === "kanji").length,
      hours: minSl, deadline: last == null ? null : last + H - 60000,
      failBinding: tight.length ? tight.reduce((a, c) => c.sl.last < a.sl.last ? c : a).sl.failBinding : false };
  });

  // Reviews : disponibles maintenant, puis heure par heure jusqu'au coucher.
  const win = awakeWindow(cfgIn.wake, cfgIn.bed, D.now);
  // Fenêtre affichée : de maintenant au coucher ; après le coucher, la journée de demain
  // (ce qui arrive avant la première barre y est ajouté : ce sera là à ce moment-là).
  const from = win.asleep ? win.wakeT + 24 * H : floorH(D.now) + H;
  const to = win.asleep ? win.bedT + 24 * H : win.bedT;
  let availableNow = 0; const perHour = new Map();
  for (const a of D.upcoming) {
    if (!a.data.available_at || !a.data.started_at) continue;
    const t = Date.parse(a.data.available_at);
    if (t <= D.now) { availableNow++; continue; }
    if (t >= to) continue;
    const k = Math.max(floorH(t), from);
    perHour.set(k, (perHour.get(k) || 0) + 1);
  }
  const hours = [];
  for (let t = from; t < to; t += H) hours.push({ t, n: perHour.get(t) || 0 });
  const untilBed = win.asleep ? 0 : hours.reduce((n, h) => n + h.n, 0);

  // Histogramme de la carte : les 16 prochaines heures, nuit comprise. Une heure où arrive une session du niveau
  // à marge courte prend la couleur de la pastille (rouge : à ne pas rater, orange : marge courte).
  const sessionAt = new Map(sessions.map(s => [s.t, s]));
  const next16 = [];
  for (let i = 1; i <= 16; i++) next16.push({ t: floorH(D.now) + i * H, n: 0 });
  for (const a of D.upcoming) {
    if (!a.data.available_at || !a.data.started_at) continue;
    const t = Date.parse(a.data.available_at);
    if (t <= D.now) continue;
    const slot = next16[Math.max(0, (floorH(t) - next16[0].t) / H)];   // fin de l'heure en cours : avec la première barre
    if (slot) slot.n++;
  }
  for (const x of next16) {
    x.night = !core.awake(x.t);
    const s = sessionAt.get(x.t);
    if (s && s.hours != null && s.hours <= 3) {
      x.status = s.hours < 1 ? "red" : "orange";
      x.tip = `${s.hours < 1 ? "🔴 À ne pas rater" : "🟠 Marge courte"} : ${wkWhat(s)}${s.deadline ? ", avant " + fmtH(s.deadline) : ""}`;
    }
  }

  return {
    L: D.L, vacation: !!D.user.data.current_vacation_started_at, now: D.now, win,
    availableNow, untilBed, hours, next16, nowSession: sessions.find(s => s.isNow) || null,
    lessons: D.lessonsAvail.length, lessonsToday: Math.min(D.lessonsAvail.length, Math.max(0, cfgIn.perDay - D.doneToday)),
    doneToday: D.doneToday, perDay: cfgIn.perDay,
    levelStart: D.levelStart, LU, sessions,
  };
}

function wkSessionBadge(h) {
  return h == null ? badge("grey", "⚪ Plusieurs jours de marge")
    : h < 1 ? badge("red", "🔴 À ne pas rater")
    : h <= 3 ? badge("orange", "🟠 Marge courte")
    : badge("green", "🟢 Souple");
}

// Heure d'une session : « Maintenant », « 21h », « 9h demain ».
const wkWhen = s => s.isNow ? "Maintenant" : fmtH(s.t) + (fmtDay(s.t) === "aujourd'hui" ? "" : " " + fmtDay(s.t));
const wkWhat = s => [s.nR && plural(s.nR, "radical", "radicaux"), s.nK && plural(s.nK, "kanji", "kanji")].filter(Boolean).join(" + ");
const wkLimit = s => s.deadline == null ? "" : ` → avant <b>${fmtH(s.deadline)}</b>${fmtDay(s.deadline) !== fmtDay(s.t) ? " " + fmtDay(s.deadline) : ""}`;

function renderWaniKani(W) {
  const LU = W.LU;
  const luOk = LU.time && LU.time < Infinity;
  const coming = W.win.asleep ? W.hours.reduce((n, x) => n + x.n, 0) : W.untilBed;
  let h = openLink("https://www.wanikani.com/");
  if (W.vacation) h += `<div class="warn">Mode vacances actif : les horaires de l'API ne veulent rien dire tant qu'il est activé.</div>`;
  // Session du niveau disponible maintenant et à marge courte : le chiffre passe au rouge (ou orange).
  const ns = W.nowSession && W.nowSession.hours != null && W.nowSession.hours <= 3 ? W.nowSession : null;
  h += kpis([
    { label: "Maintenant", value: W.availableNow, cls: ns ? (ns.hours < 1 ? "red" : "orange") : "",
      sub: ns ? `${ns.hours < 1 ? "🔴" : "🟠"} ${wkWhat(ns)}${ns.deadline ? " avant " + fmtH(ns.deadline) : ""}` : "reviews" },
    { label: W.win.asleep ? "Demain" : "D'ici " + fmtH(W.win.bedT), value: "+" + coming, sub: "reviews" },
    { label: "Leçons", value: W.lessonsToday, sub: W.lessonsToday ? `sur ${W.lessons} dispo` : W.lessons ? `objectif fait (${W.doneToday}/${W.perDay})` : "rien en attente" },
  ]);

  // Niveau : temps passé, level up au plus tôt, durée totale estimée du niveau.
  const shortDate = t => new Date(t).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" }) + " " + fmtH(t);
  h += kpis([
    { label: `Niveau ${W.L}`, value: W.levelStart ? dur(W.now - W.levelStart) : "—",
      sub: W.levelStart ? "depuis le " + new Date(W.levelStart).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : "" },
    { label: "Level up au plus tôt", value: luOk ? shortDate(LU.time) : "—", sub: luOk ? "dans " + dur(LU.time - W.now) : `${LU.passed} / ${LU.need} kanji Guru` },
    { label: "Durée du niveau", value: luOk && W.levelStart ? dur(LU.time - W.levelStart) : "—", sub: `estimée · ${LU.passed} / ${LU.need} kanji Guru` },
  ], "sm");

  // 16 prochaines heures, nuit comprise : total à faire et +N ; heure en rouge = session du niveau à ne pas rater.
  h += pileChart(W.next16, W.availableNow, "c-wk", { compact: true, aria: "Reviews WaniKani à faire, heure par heure, sur 16 h" });

  // Détails : toutes les sessions qui comptent pour le level up.
  const tight = W.sessions.filter(s => s.hours != null);
  let d = `<h3>Sessions qui comptent pour le level up <small>(24 h)</small></h3>`;
  if (!W.sessions.length) d += `<p class="muted small">Aucune review de radical ou kanji du niveau dans les 24 h.</p>`;
  else d += `<ul class="sessions">${W.sessions.map(s =>
    `<li class="${s.awake || s.isNow ? "" : "night"}"><span class="when">${wkWhen(s)}${wkLimit(s)}</span>${wkSessionBadge(s.hours)}<span class="muted">${wkWhat(s)}${s.awake || s.isNow ? "" : " · 😴 pendant ta nuit"}</span></li>`).join("")}</ul>`;
  if (tight.length) d += `<p class="muted small">L'heure limite garantit que le passage Guru ne recule pas, et qu'une erreur peut encore être rattrapée dans la journée.</p>`;
  return h + more(d);
}
