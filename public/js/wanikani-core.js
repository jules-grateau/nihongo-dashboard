// Moteur de calcul repris tel quel de wanikani-planner.html (bloc CORE) : projection du level up et marges des reviews.
// Si tu modifies l'un, recopie dans l'autre.
// CORE START
const H = 3600000;
const UNIT = {milliseconds:1, seconds:1000, minutes:60000, hours:H, days:24*H, weeks:168*H};
const floorH = t => Math.floor(t / H) * H;

function makeCore(cfg){
  const awake = t => { const h = new Date(t).getHours();
    return cfg.start < cfg.end ? (h >= cfg.start && h < cfg.end) : (h >= cfg.start || h < cfg.end); };
  const nextDoable = t => { if (awake(t)) return t; let x = floorH(t) + H;
    for (let i = 0; i < 48 && !awake(x); i++) x += H; return x; };
  // review (ou leçon si s=0) faite au temps t depuis l'étape s -> moment où l'item devient Guru
  // fail=true : la première review (au temps t) est ratée une fois, puis tout est juste
  function guruTime(srsId, s, t, fail){
    const sys = cfg.srs[srsId];
    if (fail && s > 0){
      s = Math.max(1, s - (s >= sys.passing ? 2 : 1));
      t = nextDoable(floorH(t + sys.intervals[s]));
    }
    for (let guard = 0; guard < 20; guard++){
      s += 1;
      if (s >= sys.passing) return t;
      t = nextDoable(floorH(t + sys.intervals[s]));
    }
    return t;
  }
  const nextAfter = (srsId, s, t) => floorH(t + cfg.srs[srsId].intervals[s + 1]);
  const failStage = (srsId, s) => Math.max(1, s - (s >= cfg.srs[srsId].passing ? 2 : 1));
  const nextAfterFail = (srsId, s, t) => floorH(t + cfg.srs[srsId].intervals[failStage(srsId, s)]);
  return {awake, nextDoable, guruTime, nextAfter, failStage, nextAfterFail};
}

// Créneaux de leçons : cfg.perDay par jour à l'heure de début (aujourd'hui : maintenant, moins celles déjà faites)
function lessonSlots(core, cfg){
  const out = [], d = new Date(cfg.now); d.setHours(cfg.start, 0, 0, 0);
  const rem = Math.max(0, cfg.perDay - (cfg.doneToday || 0));
  if (rem > 0){
    if (core.awake(cfg.now)) out.push({t: cfg.now, cap: rem});
    else if (cfg.now < d.getTime()) out.push({t: d.getTime(), cap: rem});
  }
  for (let k = 1; k <= 90; k++){ const x = new Date(d); x.setDate(x.getDate() + k); out.push({t: x.getTime(), cap: cfg.perDay}); }
  return out;
}

// Projection : reviews en cours + leçons simulées (perDay/jour, radicaux > kanji, vocab ignoré)
function projectLevelUp(core, cfg, items){
  const rad = {}, perKanji = {}, unlockAt = {}, lessonAt = {};
  const pending = [];
  for (const it of items){
    let g = null;
    if (it.passedAt != null) g = it.passedAt;
    else if (!it.lesson && it.avail != null) g = core.guruTime(it.srsId, it.stage, core.nextDoable(Math.max(cfg.now, it.avail)));
    else pending.push(it);
    if (g != null){ if (it.type === 'radical') rad[it.sid] = g; else perKanji[it.sid] = g; }
  }
  // déblocage : leçon dispo (unlocked_at) ou, si verrouillé, quand tous ses radicaux sont Guru
  const unlock = it => {
    if (it.lesson) return it.avail;
    if (it.type === 'radical') return cfg.now;
    let u = cfg.now;
    for (const c of it.components){ if (c in rad) u = Math.max(u, rad[c]); else if (pending.some(p => p.sid === c)) return Infinity; }
    return u;
  };
  let other = {radical: (cfg.otherLessons || {}).radical || 0, kanji: (cfg.otherLessons || {}).kanji || 0};
  for (const slot of lessonSlots(core, cfg)){
    if (!pending.length) break;
    let cap = slot.cap;
    for (const type of ['radical', 'kanji']){
      const o = Math.min(cap, other[type]); other[type] -= o; cap -= o;
      const ready = pending.filter(p => p.type === type && unlock(p) <= slot.t).sort((a, b) => unlock(a) - unlock(b));
      for (const it of ready){
        if (cap <= 0) break;
        if (it.type === 'kanji') unlockAt[it.sid] = unlock(it);
        cap--; lessonAt[it.sid] = slot.t;
        const g = core.guruTime(it.srsId, 0, slot.t);
        if (type === 'radical') rad[it.sid] = g; else perKanji[it.sid] = g;
        pending.splice(pending.indexOf(it), 1);
      }
    }
  }
  const times = items.filter(i => i.type === 'kanji').map(i => perKanji[i.sid] ?? Infinity).sort((a, b) => a - b);
  const need = Math.ceil(0.9 * times.length);
  return {time: times[need - 1], need, total: times.length, perKanji, unlockAt, lessonAt,
          passed: items.filter(i => i.type === 'kanji' && i.passedAt != null).length};
}

// Jusqu'à quelle heure peut-on faire cet item sans repousser son propre passage Guru ?
// Tous les radicaux et kanji du niveau sont traités comme nécessaires (chacun peut remplacer un kanji raté).
// Deux cas : réponse juste (la suite ne doit pas reculer) et réponse fausse (la re-review doit rester à temps).
function slack(core, cfg, it, base){
  const b = floorH(base);
  const run = fail => { const ref = core.guruTime(it.srsId, it.stage, base, fail); let last = b;
    for (let d = 1; d <= 96; d++){
      const t = b + d * H;
      if (!core.awake(t)) continue;
      if (core.guruTime(it.srsId, it.stage, t, fail) > ref) return {last, capped: false};
      last = t;
    }
    return {last, capped: true}; };
  const ok = run(false);
  const ko = it.lesson ? ok : run(true);
  const last = Math.min(ok.last, ko.last);
  return {last, hours: (last - b) / H, capped: ok.capped && ko.capped, failBinding: ko.last < ok.last};
}
// CORE END
