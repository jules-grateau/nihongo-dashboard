// Carte KanjiKeiko : kanji à réviser aujourd'hui, à apprendre (objectif du jour), révisions des 7 prochains jours.
// Mêmes règles que kanji-keiko (public/js/srs.js, goal.js, home.js) :
// - un jour d'étude va de 4 h à 4 h ; un kanji est à réviser si sa date tombe avant la fin d'aujourd'hui ;
// - « Je le maîtrise » (boîte 99) ne revient jamais ;
// - à apprendre = objectif du jour − kanji déjà découverts aujourd'hui.
const KK_KNOWN_BOX = 99;
const KK_DAYS = 7;

function renderKanjiKeiko(K) {
  if (!K || !K.enabled) return `<p class="muted">KanjiKeiko n'est pas configuré sur le serveur (variable <code>KANJI_KEIKO_URL</code>).</p>`;
  const open = K.url ? openLink(K.url) : "";
  if (K.error === "notoken") return open + `<p>Ajoute ta clé API KanjiKeiko dans les <a href="#" data-open-settings>réglages</a> (à créer dans KanjiKeiko → Réglages → Clé API).</p>`;
  if (K.error === "token") return open + `<div class="warn">KanjiKeiko a refusé la clé API : elle a peut-être été remplacée ou supprimée. Recopie-la dans les <a href="#" data-open-settings>réglages</a>.</div>`;
  if (K.error) return open + `<div class="warn">${esc(K.message || "KanjiKeiko est injoignable.")}</div>`;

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

  let h = open + kpis([
    { label: "À réviser", value: counts[0], sub: "aujourd'hui" },
    { label: "À apprendre", value: toLearn, sub: `${found} / ${K.goal} découverts` },
    { label: "Sur 7 jours", value: week, sub: "révisions" },
  ]);
  h += barChart(counts.map((n, i) => {
    const label = i === 0 ? "auj." : i === 1 ? "dem." : new Date(studyDayStart(i)).toLocaleDateString("fr-FR", { weekday: "short" });
    return { label, value: n, tip: `${i === 0 ? "Aujourd'hui (en retard compris)" : new Date(studyDayStart(i)).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric" })} : ${plural(n, "kanji", "kanji")}` };
  }), "c-kk", { compact: true, aria: "Révisions KanjiKeiko par jour" });
  return h;
}
