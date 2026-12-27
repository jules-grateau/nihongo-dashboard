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

// Même chargement que wanikani-planner.html.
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

  return {
    L: D.L, vacation: !!D.user.data.current_vacation_started_at, now: D.now, win,
    availableNow, untilBed, hours,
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

function renderWaniKani(W) {
  const LU = W.LU;
  const luOk = LU.time && LU.time < Infinity;
  let h = "";
  if (W.vacation) h += `<div class="warn">Mode vacances actif : les horaires de l'API ne veulent rien dire tant qu'il est activé.</div>`;
  h += `<div class="stats">
    <div class="stat"><span>Reviews maintenant</span><b>${W.availableNow}</b></div>
    <div class="stat"><span>${W.win.asleep ? "Arrivent demain" : "D'ici le coucher (" + fmtH(W.win.bedT) + ")"}</span><b>+${W.win.asleep ? W.hours.reduce((n, x) => n + x.n, 0) : W.untilBed}</b></div>
    <div class="stat"><span>Leçons dispo</span><b>${W.lessons}</b><small>${W.lessonsToday ? `${W.lessonsToday} à faire aujourd'hui` : W.lessons ? `objectif du jour fait (${W.doneToday}/${W.perDay})` : "rien en attente"}</small></div>
    <div class="stat"><span>Niveau ${W.L}</span><b>${W.levelStart ? dur(W.now - W.levelStart) : "—"}</b><small>${W.levelStart ? "depuis le " + new Date(W.levelStart).toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : ""}</small></div>
    <div class="stat"><span>Level up</span><b>${luOk ? "dans " + dur(LU.time - W.now) : "—"}</b><small>${luOk ? "au plus tôt " + fmtFull(LU.time) : ""}</small><small>${LU.passed} kanji Guru sur ${LU.need} nécessaires</small></div>
  </div>`;

  // Heures à ne pas rater
  const tight = W.sessions.filter(s => s.hours != null);
  h += `<h3>Sessions qui comptent pour le level up <small>(24 h)</small></h3>`;
  if (!W.sessions.length) h += `<p class="muted small">Aucune review de radical ou kanji du niveau dans les 24 h.</p>`;
  else h += `<ul class="sessions">${W.sessions.map(s => {
    const what = [s.nR && plural(s.nR, "radical", "radicaux"), s.nK && plural(s.nK, "kanji", "kanji")].filter(Boolean).join(" + ");
    const when = s.isNow ? "Maintenant" : fmtH(s.t) + (fmtDay(s.t) === "aujourd'hui" ? "" : " " + fmtDay(s.t));
    const limit = s.deadline == null ? "" : ` → avant <b>${fmtH(s.deadline)}</b>${fmtDay(s.deadline) !== fmtDay(s.t) ? " " + fmtDay(s.deadline) : ""}`;
    return `<li class="${s.awake || s.isNow ? "" : "night"}"><span class="when">${when}${limit}</span>${wkSessionBadge(s.hours)}<span class="muted">${what}${s.awake || s.isNow ? "" : " · 😴 pendant ta nuit"}</span></li>`;
  }).join("")}</ul>`;
  if (tight.length) h += `<p class="muted small">L'heure limite garantit que le passage Guru ne recule pas, et qu'une erreur peut encore être rattrapée dans la journée.</p>`;

  // Reviews heure par heure
  h += `<h3>${W.win.asleep ? "Reviews de demain, heure par heure" : "Reviews qui arrivent avant le coucher"}</h3>`;
  h += W.hours.length ? barChart(W.hours.map(x => ({ label: new Date(x.t).getHours() + "h", value: x.n,
    tip: `${fmtH(x.t)} : ${plural(x.n, "review", "reviews")}` })), "c-wk", { aria: "Reviews WaniKani par heure" })
    : `<p class="muted small">Plus rien avant le coucher.</p>`;
  h += `<div class="links"><a href="wanikani-planner.html">Planning détaillé sur 48 h →</a><a href="https://www.wanikani.com/" target="_blank" rel="noopener">Ouvrir WaniKani ↗</a></div>`;
  return h;
}
