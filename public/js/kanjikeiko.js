// Carte KanjiKeiko : kanji à réviser aujourd'hui, à apprendre (objectif du jour), révisions des 7 prochains jours.
// Mêmes règles que kanji-keiko (public/js/srs.js, goal.js, home.js) :
// - un jour d'étude va de 4 h à 4 h ; un kanji est à réviser si sa date tombe avant la fin d'aujourd'hui ;
// - « Je le maîtrise » (boîte 99) ne revient jamais ;
// - à apprendre = objectif du jour − kanji déjà découverts aujourd'hui.
const KK_KNOWN_BOX = 99;
const KK_DAYS = 7;

function renderKanjiKeiko(K) {
  if (!K || !K.enabled) return `<p class="muted">KanjiKeiko n'est pas configuré sur le serveur (variable <code>KANJI_KEIKO_URL</code>).</p>`;
  const open = K.url ? `<div class="links"><a href="${esc(K.url)}" target="_blank" rel="noopener">Ouvrir KanjiKeiko ↗</a></div>` : "";
  if (K.error === "notoken") return `<p>Ajoute ta clé API KanjiKeiko dans les <a href="#" data-open-settings>réglages</a> (à créer dans KanjiKeiko → Réglages → Clé API).</p>` + open;
  if (K.error === "token") return `<div class="warn">KanjiKeiko a refusé la clé API : elle a peut-être été remplacée ou supprimée. Recopie-la dans les <a href="#" data-open-settings>réglages</a>.</div>` + open;
  if (K.error) return `<div class="warn">${esc(K.message || "KanjiKeiko est injoignable.")}</div>` + open;

  const ends = Array.from({ length: KK_DAYS }, (_, d) => studyDayStart(d + 1));
  const counts = Array(KK_DAYS).fill(0);
  for (const e of Object.values(K.srs)) {
    if (e[0] === KK_KNOWN_BOX) continue;
    const d = ends.findIndex(end => e[1] < end);
    if (d >= 0) counts[d]++;
  }
  const found = (K.intro[todayKey()] || []).length;
  const toLearn = Math.max(0, K.goal - found);
  const week = counts.reduce((a, b) => a + b, 0);

  let h = `<div class="stats">
    <div class="stat"><span>À réviser aujourd'hui</span><b>${counts[0]}</b></div>
    <div class="stat"><span>À apprendre aujourd'hui</span><b>${toLearn}</b><small>${found} / ${K.goal} découverts</small></div>
    <div class="stat"><span>Révisions sur 7 jours</span><b>${week}</b><small>aujourd'hui compris</small></div>
  </div>`;
  h += `<h3>Révisions des 7 prochains jours</h3>`;
  h += barChart(counts.map((n, i) => {
    const label = i === 0 ? "auj." : i === 1 ? "dem." : new Date(studyDayStart(i)).toLocaleDateString("fr-FR", { weekday: "short" });
    return { label, value: n, tip: `${i === 0 ? "Aujourd'hui (en retard compris)" : new Date(studyDayStart(i)).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric" })} : ${plural(n, "kanji", "kanji")}` };
  }), "c-kk", { aria: "Révisions KanjiKeiko par jour" });
  return h + open;
}
