// Tableau de bord d'apprentissage du japonais : WaniKani, Bunpro, KanjiKeiko, lecture (tadoku).
// Serveur sans dépendance, connexion « Se connecter avec Google » (comme kanji-keiko).
// Usage : GOOGLE_CLIENT_ID="xxx.apps.googleusercontent.com" node server.js
//
//   GET    /                 → le tableau de bord (fichiers de public/)
//   GET    /api/config       → ID client Google, pour le bouton de connexion
//   POST   /api/login        → { credential } fourni par Google → ouvre une session (cookie)
//   POST   /api/logout       → ferme la session
//   GET    /api/state        → réglages, jours de lecture, progression kanji-keiko
//   PUT    /api/settings     → { wake?, bed?, perDay?, wk?, bunpro? }
//   PUT    /api/reads/:jour  → { note } coche le jour ; DELETE le décoche
//   GET    /api/bunpro       → données Bunpro relayées (?force=1 pour ignorer le cache de 2 min)
const http = require("http");
const { PORT, HOST, GOOGLE_CLIENT_ID, ALLOWED_EMAILS } = require("./src/config");
const { verifyIdToken } = require("./src/google");
const session = require("./src/session");
const store = require("./src/store");
const bunpro = require("./src/bunpro");
const kanjikeiko = require("./src/kanjikeiko");
const { send, readJson, serveStatic } = require("./src/http");

function publicState(user) {
  const st = store.getState(user.id);
  let kk;
  try { kk = kanjikeiko.read(user.id); } catch (e) { kk = { enabled: true, found: false }; }
  const { bunpro: bpToken, wk, ...rest } = st.settings;
  // Clé WaniKani : celle du tableau de bord, sinon celle déjà enregistrée dans kanji-keiko.
  const wkKey = wk || kk._wk || "";
  delete kk._wk;
  return {
    me: { email: user.email, name: user.name },
    settings: { ...rest, wk: wkKey, wkSource: wk ? "dashboard" : wkKey ? "kanji-keiko" : "", bunproSet: !!bpToken },
    reads: st.reads,
    kanjiKeiko: kk,
  };
}

function handlePublicApi(req, res, url) {
  if (url === "/api/config" && req.method === "GET") {
    send(res, 200, { googleClientId: GOOGLE_CLIENT_ID });
    return true;
  }
  if (url === "/api/login" && req.method === "POST") {
    readJson(req, res, async body => {
      try {
        const user = await verifyIdToken(body && body.credential);
        if (ALLOWED_EMAILS.length && !ALLOWED_EMAILS.includes(String(user.email).toLowerCase()))
          return send(res, 403, { error: "ce compte n'a pas accès à ce tableau de bord" });
        session.startSession(res, user);
        send(res, 200, { email: user.email, name: user.name });
      } catch (e) {
        send(res, 401, { error: "connexion Google refusée" });
      }
    });
    return true;
  }
  if (url === "/api/logout" && req.method === "POST") {
    session.endSession(res);
    send(res, 200, { ok: true });
    return true;
  }
  return false;
}

async function handlePrivateApi(req, res, url, query, user) {
  if (url === "/api/state" && req.method === "GET") return send(res, 200, publicState(user));

  if (url === "/api/settings" && req.method === "PUT") {
    return readJson(req, res, body => {
      try { store.updateSettings(user.id, body); } catch (e) { return send(res, 400, { error: e.message }); }
      send(res, 200, publicState(user));
    });
  }

  const read = url.match(/^\/api\/reads\/(\d{4}-\d{2}-\d{2})$/);
  if (read) {
    if (req.method === "DELETE") {
      store.setRead(user.id, read[1], null);
      return send(res, 200, { reads: store.getState(user.id).reads });
    }
    if (req.method === "PUT") {
      return readJson(req, res, body => {
        try { store.setRead(user.id, read[1], String((body && body.note) || "")); }
        catch (e) { return send(res, 400, { error: e.message }); }
        send(res, 200, { reads: store.getState(user.id).reads });
      });
    }
    return send(res, 405, { error: "méthode non permise" });
  }

  if (url === "/api/bunpro" && req.method === "GET") {
    const token = store.getState(user.id).settings.bunpro;
    if (!token) return send(res, 200, { error: "notoken" });
    try {
      const r = await bunpro.load(user.id, token, query.get("force") === "1");
      return send(res, 200, { at: r.at, data: r.data });
    } catch (e) {
      return send(res, 200, { error: e.code || "network", message: e.message });
    }
  }

  send(res, 404, { error: "introuvable" });
}

http.createServer((req, res) => {
  const [url, qs = ""] = req.url.split("?");

  if (url.startsWith("/api/")) {
    if (handlePublicApi(req, res, url)) return;
    const user = session.currentUser(req);
    if (!user) return send(res, 401, { error: "non connecté" });
    handlePrivateApi(req, res, url, new URLSearchParams(qs), user)
      .catch(e => { console.error(e); if (!res.headersSent) send(res, 500, { error: "erreur serveur" }); });
    return;
  }

  if (req.method === "GET" && serveStatic(url, res)) return;
  send(res, 404, "introuvable", "text/plain");
}).listen(PORT, HOST, () => console.log(`nihongo-dashboard sur http://${HOST}:${PORT}`));
