<div align="center">
 
# WRP
 
### Wrestling Referee Pro
 
Arbitrer, filmer et coacher un combat de lutte, depuis un simple navigateur.
 
![Statut](https://img.shields.io/badge/statut-en%20maintenance-f59e0b?style=for-the-badge)
![Firebase](https://img.shields.io/badge/Firebase-temps%20r%C3%A9el-ffca28?style=for-the-badge&logo=firebase&logoColor=black)
![Tailwind](https://img.shields.io/badge/Tailwind-CSS-38bdf8?style=for-the-badge&logo=tailwindcss&logoColor=white)
![WebRTC](https://img.shields.io/badge/vid%C3%A9o-WebRTC-7c6fff?style=for-the-badge)
 
</div>
 
> [!WARNING]
> **Le site est en maintenance.** Il est mis en pause le temps d'une refonte : nouvelle interface, caméra grand angle, page d'administration. Il revient bientôt. Ce dépôt reste ouvert pour suivre l'avancement.
 
<br>
 
## En bref
 
| | |
| --- | --- |
| **L'arbitre** | Un ordinateur sert de table de marque : score, chrono, sanctions, vidéos |
| **Les caméras** | Des téléphones, un par angle, rejoints en scannant un QR code |
| **Le coach** | Le squelette des lutteurs dessiné en direct sur la vidéo |
| **L'administrateur** | Une page pour couper le site, régler les caméras et lire les journaux |
 
Rien à installer : tout passe par le navigateur.
 
<br>
 
## Ce que ça fait
 
**Arbitrage.** Score rouge et bleu, chrono, périodes, avertissements, passivité et tombé. Chaque discipline (libre, gréco-romaine, féminine) a son seuil de supériorité technique. Les annonces sont dites à voix haute.
 
**Vidéo.** Jusqu'à quatre caméras en direct. Le téléphone choisit l'objectif le plus large quand il le reconnaît et vise la cadence la plus fluide possible.
 
**Mémoire.** Le résultat de chaque combat est enregistré. Un export CSV s'ouvre directement dans Excel.
 
**Contrôle.** L'administrateur met le site en pause avec un message, règle les caméras et consulte les logs, sans toucher au code.
 
<br>
 
## Comment ça marche
 
```mermaid
flowchart LR
    T["Téléphone<br/>filme le tapis<br/>repère les lutteurs"]
    F[("Firebase<br/>session, pose,<br/>réglages")]
    P["Ordinateur<br/>affiche les vidéos<br/>score et chrono"]
    A["Admin<br/>pause, réglages, logs"]
 
    T -- "position des lutteurs" --> F
    F -- "squelettes" --> P
    T == "vidéo en direct (WebRTC)" ==> P
    A -- "pilote" --> F
    F -- "réglages et pause" --> T
    F -- "pause" --> P
```
 
La vidéo va directement du téléphone à l'ordinateur, sans passer par un serveur. Firebase met les appareils en relation et garde les données légères : code de session, position des lutteurs, réglages.
 
<br>
 
## Les trois pages
 
| Page | Pour qui | Rôle |
| --- | --- | --- |
| `index.html` | L'arbitre, sur ordinateur | Combat, vidéos, journal |
| `phone.html` | Chaque caméra, sur téléphone | Filme et envoie. On y arrive par le QR code |
| `admin.html` | L'administrateur | Maintenance, réglages, sessions, logs |
 
<br>
 
## Utiliser WRP
 
1. Ouvrir le site sur l'ordinateur et se connecter (e-mail ou Google).
2. Choisir la discipline, puis **Nouvelle session**. Un QR code apparaît.
3. Sur chaque téléphone : scanner le QR code, choisir son rôle (caméra 1 à 4), autoriser la caméra.
4. Lancer le chrono et arbitrer. `Espace` démarre ou met en pause, `Échap` ferme une fenêtre.
 
> [!TIP]
> Branchez les téléphones sur secteur : filmer et analyser vide une batterie vite. Si l'objectif grand angle n'est pas choisi tout seul, le bouton **Objectif** change de caméra à la main.
 
<br>
 
## Dans le dépôt
 
| Fichier | Rôle |
| --- | --- |
| `index.html`, `app.js` | Tableau de bord de l'arbitre |
| `phone.html`, `phone.js` | Page caméra |
| `admin.html`, `admin.js` | Page administrateur |
| `wrp-core.js` | Partagé par les trois pages : maintenance, logs, réglages |
| `firebase-init.js` | Connexion au projet Firebase |
| `database.rules.json` | Règles de sécurité de la base |
| `input.css`, `tailwind.config.js` | Le style, en Tailwind CSS |
| `bubble-nav.js`, `bubble-nav.css`, `icons.svg` | Navigation animée et icônes |
| `.github/workflows/deploy.yml` | Mise en ligne automatique sur GitHub Pages |
 
<br>
 
## Les outils
 
HTML, CSS avec Tailwind et JavaScript, sans framework. Firebase pour les comptes, la base en temps réel et l'historique. WebRTC pour la vidéo, MediaPipe pour repérer les lutteurs. GitHub Pages et GitHub Actions pour la mise en ligne.
 
<br>
 
## Le lancer chez soi
 
Il faut un compte Firebase gratuit et Node.js.
 
1. Créer un projet Firebase : authentification (e-mail, Google, anonyme), **Realtime Database** et **Firestore**.
2. Mettre les identifiants de votre projet dans `firebase-init.js`.
3. Coller `database.rules.json` dans l'onglet Règles de Realtime Database, puis publier.
4. Construire le style et servir les pages :
 
```bash
npm install
npm run build
npx serve .
```
 
Les caméras ne marchent que sur `localhost` ou en `https`, c'est une règle des navigateurs.
 
<br>
 
## Administration
 
Un compte devient administrateur quand son identifiant est ajouté à la main dans la base, sous `admins`, avec la valeur `true`. Le site ne peut pas le faire lui-même, c'est voulu. L'identifiant s'affiche sur `admin.html` après connexion.
 
> [!IMPORTANT]
> Le code est public, donc la sécurité ne repose pas sur le secret des pages. Elle est dans les règles de la base de données : sans elles, rien n'est protégé.
 
<br>
 
## Où en est le projet
 
| Fonctionne | À venir |
| --- | --- |
| Arbitrage complet | Serveur TURN pour les réseaux de salle qui bloquent la vidéo |
| Vidéo multi-caméras | Annulation de la dernière action |
| Squelettes et voix | Historique des combats, fiches athlètes |
| Export CSV | Essais sur de vrais tournois |
| Administration | Règles de points à confronter au règlement officiel |
 
