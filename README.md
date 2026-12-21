# WRP, Wrestling Referee Pro
 
Un outil d'arbitrage de lutte qui tient dans un navigateur. Un ordinateur sert de table de marque, des téléphones servent de caméras autour du tapis. Pas d'application à installer.
 
Site : https://hadiskrr.github.io/WRP_wrestling/
 
## Ce que ça fait
 
- **Arbitrer un combat.** Score rouge et bleu, chrono, périodes, avertissements, passivité, tombé. Le logiciel connaît le seuil de supériorité technique de chaque discipline (lutte libre, gréco-romaine, féminine).
- **Filmer le tapis.** On scanne un QR code avec un téléphone, il devient une caméra. Jusqu'à quatre téléphones, vus en direct sur l'écran de l'arbitre.
- **Aider le coach.** Chaque téléphone repère le squelette des lutteurs, et le dessin apparaît sur la vidéo.
- **Annoncer à voix haute.** Les points et les sanctions sont dits par la synthèse vocale, sur l'ordinateur et sur les téléphones.
- **Garder une trace.** Le résultat de chaque combat est enregistré, et un export CSV s'ouvre dans Excel.
- **Se piloter à distance.** Une page administrateur permet de mettre le site en pause, de régler les caméras et de lire les journaux d'événements.
 
## Comment ça marche
 
```
   Téléphone (caméra)          Firebase           Ordinateur (arbitre)
   ──────────────────      ───────────────      ─────────────────────
   filme le tapis      ──►  sert de boîte   ──►  affiche les vidéos,
   repère les lutteurs      aux lettres :        tient le score et
                            session, pose,       le chrono
                            réglages
          └────────────── la vidéo passe directement ──────────────┘
```
 
La vidéo ne transite pas par un serveur : elle va du téléphone à l'ordinateur en direct (WebRTC). Firebase sert seulement à mettre les appareils en relation et à garder les données légères : code de session, position des lutteurs, réglages.
 
## Les trois pages
 
| Page | Pour qui | À quoi elle sert |
| --- | --- | --- |
| `index.html` | L'arbitre, sur ordinateur | Tableau de bord : combat, vidéos, journal |
| `phone.html` | Chaque caméra, sur téléphone | Filme et envoie. On y arrive en scannant le QR code |
| `admin.html` | L'administrateur | Maintenance, réglages, sessions, logs |
 
## Utiliser WRP
 
1. Ouvrir le site sur l'ordinateur et se connecter (e-mail ou Google).
2. Choisir la discipline puis cliquer sur **Nouvelle session**. Un QR code apparaît.
3. Sur chaque téléphone, scanner le QR code, choisir son rôle (caméra 1 à 4) et autoriser la caméra.
4. Lancer le chrono et arbitrer. Les raccourcis clavier : `Espace` pour démarrer ou mettre en pause, `Échap` pour fermer une fenêtre.
 
Pour la caméra, le téléphone choisit seul l'objectif le plus large quand il peut le reconnaître. Un bouton **Objectif** permet de changer à la main si besoin. Mieux vaut brancher le téléphone sur secteur : filmer et analyser vide vite une batterie.
 
## Ce qu'il y a dans le dépôt
 
| Fichier | Rôle |
| --- | --- |
| `index.html`, `app.js` | Tableau de bord de l'arbitre |
| `phone.html`, `phone.js` | Page caméra |
| `admin.html`, `admin.js` | Page administrateur |
| `wrp-core.js` | Ce que les trois pages partagent : page de maintenance, logs, réglages |
| `firebase-init.js` | Connexion au projet Firebase |
| `database.rules.json` | Règles de sécurité de la base de données |
| `input.css`, `tailwind.config.js` | Le style, écrit avec Tailwind CSS |
| `bubble-nav.js`, `bubble-nav.css`, `icons.svg` | Navigation animée et icônes |
| `.github/workflows/deploy.yml` | Publication automatique sur GitHub Pages |
 
## Les outils derrière
 
- HTML, CSS (Tailwind) et JavaScript, sans framework.
- Firebase : connexion des comptes, base de données en temps réel, Firestore pour l'historique.
- WebRTC pour la vidéo, MediaPipe pour repérer les lutteurs.
- GitHub Pages et GitHub Actions pour la mise en ligne.
 
## Le lancer chez soi
 
Il faut un compte Firebase gratuit et Node.js.
 
1. Créer un projet Firebase, activer l'authentification (e-mail, Google, anonyme), la base **Realtime Database** et **Firestore**.
2. Remplacer les identifiants dans `firebase-init.js` par ceux de votre projet.
3. Coller le contenu de `database.rules.json` dans l'onglet Règles de Realtime Database, puis publier.
4. Construire le style, puis ouvrir les pages avec n'importe quel petit serveur local :
 
```bash
npm install
npm run build
npx serve .
```
 
Les caméras ne fonctionnent que sur `localhost` ou en `https`, c'est une règle des navigateurs.
 
## L'administration
 
Un compte devient administrateur quand son identifiant est ajouté à la main dans la base, sous `admins`, avec la valeur `true`. Le site ne peut pas le faire lui-même, c'est voulu. L'identifiant s'affiche sur `admin.html` après connexion.
 
Un administrateur peut mettre le site en pause avec un message pour les visiteurs, régler le nombre d'images par seconde et le débit des caméras, fermer des sessions, et consulter ou exporter les journaux.
 
Le code est public, la sécurité ne repose donc pas sur le secret des pages : elle est dans les règles de la base. Sans ces règles publiées, rien n'est protégé.
 
## Où en est le projet
 
Fonctionne : arbitrage, vidéo multi-caméras, squelettes, voix, export, administration.
 
Pas encore fait :
 
- un serveur TURN, pour les réseaux de salle qui bloquent la vidéo directe
- l'annulation de la dernière action
- l'historique des combats et les fiches athlètes
- des essais sur de vrais téléphones et de vrais tournois
 
Les règles de points exactes de chaque discipline doivent encore être comparées au règlement officiel de la fédération.
 
