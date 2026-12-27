# 日本語 · nihongo-dashboard

Tableau de bord d'apprentissage du japonais, sur une seule page :

- **WaniKani** : reviews maintenant et d'ici le coucher (heure par heure), leçons, sessions de radicaux / kanji
  à ne pas rater pour le level up (avec l'heure limite), temps sur le niveau, level up estimé.
  Le calcul vient de `wanikani-planner.html` (servi aussi tel quel : lien « Planning détaillé »).
- **Bunpro** : reviews dues, leçons restantes du jour (objectif de tes decks), reviews qui arrivent avant le coucher et à quelle heure.
- **KanjiKeiko** : kanji à réviser aujourd'hui, à apprendre (objectif du jour), révisions des 7 prochains jours.
- **Lecture (tadoku)** : lien vers tadoku.app, bouton « J'ai lu en japonais aujourd'hui » (avec une note), série, record, calendrier.

Serveur Node sans dépendance, connexion avec Google, comme kanji-keiko.

## D'où viennent les données

| Carte | Source |
|---|---|
| WaniKani | appelée par le navigateur sur `api.wanikani.com` avec ta clé API (réglages) |
| Bunpro | relayée par le serveur (`/api/bunpro`) : Bunpro refuse les appels venant d'une autre page. API « frontend » non officielle, jeton `frontend_api_token` à recopier depuis les cookies de bunpro.jp (il expire ~ toutes les 2 semaines). Cache de 2 min, une requête par seconde. |
| KanjiKeiko | API de kanji-keiko (`GET /api/v1/progress`) avec ta clé API, créée dans KanjiKeiko → Réglages → Clé API et collée dans les réglages |
| Lecture | stockée ici, dans `data/users/<id Google>.json` |

Les journées KanjiKeiko et Lecture vont de 4 h à 4 h, comme dans kanji-keiko.

## Lancer en local

```sh
cp .env.example .env    # puis remplis GOOGLE_CLIENT_ID
npm start               # http://localhost:3100 (Node 22.9+)
```

Le même ID client Google que kanji-keiko convient : ajoute `http://localhost:3100` (et l'adresse en ligne)
dans ses *Origines JavaScript autorisées* (Google Cloud Console → Identifiants).

### Variables d'environnement

| Variable | Rôle |
|---|---|
| `GOOGLE_CLIENT_ID` | obligatoire |
| `ALLOWED_EMAILS` | comptes autorisés, séparés par des virgules (conseillé) ; vide = tout compte Google |
| `KANJI_KEIKO_URL` | adresse de KanjiKeiko : lien « Ouvrir » et API ; vide = carte KanjiKeiko désactivée |
| `KANJI_KEIKO_API_URL` | autre adresse pour l'API, vue depuis le serveur (ex. `http://kanji-keiko:3000` dans le réseau Docker) ; défaut `KANJI_KEIKO_URL` |
| `DATA_DIR` | données de ce tableau de bord (défaut `./data`) |
| `SESSION_SECRET` | clé des cookies ; générée et gardée dans `DATA_DIR` si absente |
| `HOST`, `PORT` | défaut `127.0.0.1:3100` |

## Déploiement sur le VPS

Même principe que kanji-keiko : chaque push sur `main` construit l'image `julesgrateau/nihongo-dashboard`,
l'envoie sur Docker Hub, puis met à jour le service `nihongo-dashboard` du VPS par SSH
([.github/workflows/deploy.yml](.github/workflows/deploy.yml), [deploy/update-vps.sh](deploy/update-vps.sh)).
Les secrets GitHub sont les mêmes que pour kanji-keiko (`DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`, `VPS_*`).

Dans le `docker-compose.yml` du VPS, à côté du service `kanji-keiko` :

```yaml
  nihongo-dashboard:
    image: julesgrateau/nihongo-dashboard:latest
    restart: unless-stopped
    environment:
      GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID}
      ALLOWED_EMAILS: ton.adresse@gmail.com
      KANJI_KEIKO_URL: https://adresse-de-kanji-keiko
      KANJI_KEIKO_API_URL: http://kanji-keiko:3000   # nom du service dans le même compose : pas de détour par Internet
    ports:
      - "127.0.0.1:3100:3100"
    volumes:
      - dashboard-data:/data
```

(et `dashboard-data:` dans la liste `volumes:` du bas). Puis un sous-domaine dans le reverse proxy vers `127.0.0.1:3100`, en HTTPS.

## Structure

```
server.js              routes HTTP
src/
  bunpro.js            relais vers l'API frontend de Bunpro
  kanjikeiko.js        progression kanji-keiko, par son API (clé API)
  store.js             réglages et jours de lecture (un JSON par utilisateur)
  google.js session.js http.js config.js   repris de kanji-keiko
public/
  index.html css/app.css
  js/wanikani-core.js  moteur du planner (copie du bloc CORE de wanikani-planner.html)
  js/wanikani.js bunpro.js kanjikeiko.js tadoku.js   une carte chacun
  js/main.js           connexion, réglages, actualisation (toutes les 5 min)
  wanikani-planner.html  le planner détaillé, prérempli depuis le tableau de bord
```
