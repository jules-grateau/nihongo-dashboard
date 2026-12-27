// Carte Lecture (tadoku) : « j'ai lu en japonais aujourd'hui », série et calendrier.
// Un jour va de 4 h à 4 h (comme KanjiKeiko) : lire à 1 h du matin compte pour la veille.
const TADOKU_URL = "https://tadoku.app/";
const READ_WEEKS = 26;

function readStreak(reads) {
  const days = new Set(Object.keys(reads)), today = todayKey();
  const doneToday = days.has(today);
  let cur = doneToday ? today : shiftDay(today, -1), count = 0;
  while (days.has(cur)) { count++; cur = shiftDay(cur, -1); }
  let best = 0, run = 0, prev = null;
  for (const d of [...days].sort()) {
    run = prev && shiftDay(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run); prev = d;
  }
  return { count, doneToday, best, total: days.size };
}

function renderTadoku(reads) {
  const s = readStreak(reads), today = todayKey();
  let h = `<div class="read-today ${s.doneToday ? "done" : ""}">
    ${s.doneToday
      ? `<div><b>✓ Lu aujourd'hui</b>${reads[today] ? ` <span class="muted">· ${esc(reads[today])}</span>` : ""}</div>
         <button class="ghost" id="read-undo">Annuler</button>`
      : `<input id="read-note" maxlength="300" placeholder="Qu'as-tu lu ? (facultatif)">
         <button id="read-mark">📖 J'ai lu en japonais aujourd'hui</button>`}
  </div>`;
  h += `<div class="stats">
    <div class="stat"><span>Série</span><b>${s.count} ${s.count > 1 ? "jours" : "jour"}</b><small>${s.doneToday || !s.count ? "" : "lis aujourd'hui pour la garder"}</small></div>
    <div class="stat"><span>Record</span><b>${s.best}</b></div>
    <div class="stat"><span>Jours de lecture</span><b>${s.total}</b></div>
  </div>`;

  // Calendrier : colonnes = semaines (lundi en haut), la dernière contient aujourd'hui.
  const [y, m, d] = today.split("-").map(Number);
  const t = new Date(y, m - 1, d), monday = shiftDay(today, -((t.getDay() + 6) % 7));
  const first = shiftDay(monday, -7 * (READ_WEEKS - 1));
  let cells = "";
  for (let w = 0; w < READ_WEEKS; w++) {
    cells += `<div class="week">`;
    for (let i = 0; i < 7; i++) {
      const k = shiftDay(first, w * 7 + i);
      const future = k > today, on = k in reads;
      const label = new Date(...k.split("-").map((n, j) => j === 1 ? n - 1 : +n)).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
      cells += `<i class="${future ? "future" : on ? "on" : ""}${k === today ? " today" : ""}" data-tip="${esc(label + (future ? "" : on ? " : lu ✓" + (reads[k] ? " · " + reads[k] : "") : " : pas de lecture"))}"></i>`;
    }
    cells += `</div>`;
  }
  h += `<h3>${READ_WEEKS} dernières semaines</h3><div class="cal c-rd" role="img" aria-label="Calendrier des jours de lecture">${cells}</div>
    <div class="cal-legend small muted"><i></i> pas lu <i class="on"></i> lu</div>`;
  h += `<div class="links"><a href="${TADOKU_URL}" target="_blank" rel="noopener">Ouvrir Tadoku ↗</a></div>`;
  return h;
}
