# ⚡ RIFTBALL — by SuperEssence

Jeu mobile compétitif **3v3 en 2.5D** (rendu 3D, gameplay sur plan 2D), parties de 3 minutes.
Capturez **le Rift** — une créature d'énergie vivante qui fuit, s'approche, mute — et amenez-la dans le portail adverse.

## Version 1.6.1 · Jeu d’équipe

En 3 contre 3, un joueur par camp prend l’axe du Rift. Les bots tiennent les ailes, proposent des passes et espacent leurs pouvoirs en mêlée. Les commandes du joueur gardent leurs propres délais. Le mode **Atoll solaire** utilise la simulation locale. En multijoueur, les décisions des bots viennent du serveur et nécessitent sa mise à jour.

## Atoll solaire

Le bouton **Atoll solaire** démarre un entraînement local en 3 contre 3 sans trophées, même avant le tutoriel. Dans les couloirs dorés, les héros gagnent 35 % de vitesse. Les quatre paires de tremplins orange relient les flancs au bassin central. L’arène entre également dans la rotation des matchs. Le serveur doit exécuter cette version pour la proposer en ligne.

Le fichier autonome se construit avec `npm run build:offline`. Ouvrez ensuite `dist/Riftball.html` dans un navigateur compatible WebGL 2. Il contient les 25 modèles animés et les polices. Copiez ce fichier avant de relancer le build web qui remplace le dossier `dist`.

## Lancer

```bash
npm install
npm run dev          # http://localhost:5173  (?skipintro pour sauter l'intro)
npm test             # tests unitaires (gameplay, Rift, bots, progression, boutique, IAP, pass, sauvegarde, longs runs)
npm run test:long    # 480 matchs complets (tous modes × toutes arènes) : fuites, invariants, doublons
npm run test:e2e     # Playwright, parcours complet et commandes tactiles dans l’Atoll
npm run android:debug     # releases/riftball-<ver>-debug.apk
npm run android:release   # APK + AAB signés (scripts/create-keystore.sh d'abord)
```

Contrôles : joystick à gauche ; ATTAQUE / CAPACITÉ / ULTIME à droite (toucher = visée auto, glisser = visée manuelle).
Clavier : ZQSD/WASD, clic gauche = attaque, clic droit/E = capacité, Espace/R = ultime, F = emote. Debug (dev) : F3, F4 = mutation.

## Technologie

| Choix | Raison |
|---|---|
| TypeScript + **Three.js** (WebGL2), rendu PBR stylisé + pipeline HDR maison (bloom, profondeur de champ, étalonnage, MSAA) | 2.5D stylisé, 60 FPS visés en milieu de gamme |
| Simulation **déterministe sans DOM** (`src/game/Match.ts`, pas fixe 60 Hz, RNG seedé) | testable en headless, réutilisable telle quelle sur un serveur autoritaire |
| **Capacitor 7** → Android natif (WebView), plugin Java **Google Play Billing 7** maison | pas d'Unity disponible ; build Android 100 % en ligne de commande |
| Audio **100 % procédural** (WebAudio) | musiques/sons originaux, aucun asset sous licence |

## Rendu 1.6

Les 25 personnages de `public/models/heroes` utilisent le squelette animé dans `HeroGLB.ts`. Un éclairage coloré souligne leur silhouette, les attaques et les impacts. Le jeu utilise une géométrie procédurale de secours si un modèle manque.

`Atoll.ts` dessine le lagon et sa rose des vents, anime les reflets sous la surface et les flèches des accélérateurs. `Environment.ts` adapte le ciel aux arènes. `PostFX.ts` ajuste l’exposition et le halo lumineux.

Dans **Options → Qualité**, BASSE utilise le rendu direct. MOYENNE active le HDR et le halo. HAUTE ajoute la profondeur de champ et les rayons lumineux. ULTRA augmente la résolution et la précision des ombres. L’anticrénelage MSAA dépend du GPU. Le réglage automatique réduit la qualité si le téléphone reste sous 40 images par seconde en match.

## Architecture (`src/`)

`core/` App (composition root), EventBus, RNG, réglages · `data/` **toutes les données configurables** (CharacterData, AbilityData, RiftMutationData, ArenaData, cosmétiques/SkinData, ShopOfferData, BattlePassRewardData, MissionData, SeasonData, EventData, ProductData) ·
`game/` Match, entités, Input, session, `render/` (Three.js) · `rift/` IA à états + mutations · `combat/` · `abilities/` · `arenas/` · `bots/` (A* + IA utilitaire, 4 niveaux) · `gamemodes/` ·
`ui/` écrans · `shop/` · `iap/` · `battlepass/` · `missions/` · `events/` · `progression/` · `collection/` · `cosmetics/` · `profile/` · `leaderboard/` · `friends/` · `clans/` · `save/` · `audio/` · `networking/` · `analytics/` · `debug/` · `tutorial/` · `notifications/`.
`server/` : serveur autoritaire de référence (vérification Google Play, remboursements RTDN, validation des matchs).

## Contenu

- **25 héros** avec PV, vitesse, attaque, portée, cadence, capacité, ultime, passif — tous déblocables gratuitement (Route des trophées ou coins).
- **Rift** : états IDLE, ROAM, FLEE, CHASE, ATTRACTED, CARRIED, DROPPED, FRENZY, MUTATING, CLONING, PORTAL ; **7 mutations** (FURY, CLONE, ELECTRIC, GRAVITY, PORTAL, PHASE, CHAOS).
- **8 modes** dont Riftball, Rift Rush, Rift Chaos, Rift Duel, Rift Boss, Survival, Roi du Rift et Fifix. Le jeu propose aussi quatre niveaux d’entraînement et un tutoriel en huit étapes.
- **10 arènes** dont Atoll solaire, Rift Valley, Volcanic Core, Frozen Lab, Void Station, Jungle Ruins, Crystal Canyon, Sky Temple, Neon Docks et Fiesta Plaza.
- **Objets de collection** dont skins, emotes, sprays, effets, bannières, titres, icônes.

## Économie & monétisation (anti pay-to-win)

- Rift Coins (gratuits, plafond quotidien en match), Rift Gems (premium, registre de transactions vérifiable), Rift XP, Trophées (jamais achetables).
- Boutique : offres (Starter, Weekly, Event, Season, Legendary) avec prix, contenu, **valeur de référence honnête** et durée ; boutique quotidienne à rotation contrôlée par données ; coffres **cosmétiques, achetables uniquement en coins, probabilités affichées**.
- RIFT PASS gratuit / Premium / PASS+ (30 paliers) — uniquement cosmétiques et ressources.
- Un test automatique vérifie qu'aucun produit payant ne donne de héros ou de puissance.

### Achats intégrés

Flux : achat → confirmation Google Play → **validation serveur** → attribution idempotente (par `orderId`) → acknowledge/consume. Gère annulation, attente, déjà possédé, indisponible, hors ligne, erreur, restauration et remboursements.
**Sans serveur configuré, un achat réel n'est jamais crédité** (il reste « en vérification »). Pour la mise en production :
1. Créer les produits de `src/data/products.ts` dans la Play Console (ids modifiables à cet endroit uniquement).
2. Déployer `server/` avec un compte de service Google (`androidpublisher`) et brancher les notifications RTDN sur `/v1/rtdn`.
3. Construire avec `VITE_SERVER_URL=https://… npm run android:release`.

En mode développement (`npm run dev`), une boutique simulée permet de tester tous les cas sans paiement.

## Jeu en ligne

```
JOUEUR → FILE D'ATTENTE (par mode) → MATCHMAKING (vrais joueurs pendant 8 s max, niveau proche) → BOTS pour compléter → MATCH
```

- Serveur **autoritaire** (`server/src/GameServer.ts`, WebSocket `/v1/play`) : il fait tourner la même simulation déterministe que le jeu à 60 Hz et envoie l'état 20 fois/s. Le client envoie seulement ses commandes ; son propre héros est prédit localement puis réconcilié.
- **Pas d'autres joueurs → bots** : après `QUEUE_WAIT_MS` (8 s par défaut), les places libres sont remplies par des bots (niveau selon les trophées). Un joueur qui se déconnecte est remplacé par un bot (et peut revenir dans son match) ; quitter un match classé compte comme une défaite.
- Les récompenses d'un match en ligne ne sont accordées que si le **résultat officiel du serveur** correspond.
- Sans serveur ou sans réseau, le jeu bascule automatiquement sur des matchs locaux contre des bots.

### Mettre le serveur en ligne

```bash
npm run server:start                      # local : http://localhost:8787 (WebSocket ws://localhost:8787/v1/play)
docker build -t riftball-server . && docker run -p 8787:8787 riftball-server
```
- **Render** (gratuit, WebSocket OK) : *New + → Blueprint* → choisir ce dépôt (`render.yaml`).
- **Fly.io** : `fly launch --copy-config && fly deploy` (`fly.toml`).

Les builds de production utilisent par défaut l'adresse de `.env.production` (actuellement `https://riftball-server.onrender.com`). Pour changer : **Options → Jeu en ligne → Serveur**, coller l'adresse (ex. `https://riftball-server.onrender.com`), ou la figer dans l'APK : `VITE_SERVER_URL=https://… npm run android:release`.
Test multi-joueur local : `npm run server:start` puis `npm run dev:online` dans deux onglets.

## Ce qui est simulé hors ligne

Hors ligne, le matchmaking est rempli de bots. Classements, amis, crews et chat sont encore **simulés localement** derrière des interfaces prêtes pour le serveur (`networking/`, `leaderboard/`, `friends/`, `clans/`). Le jeu complet fonctionne sans connexion.

## Android

- Package `com.superessence.riftball`, version 1.6.1 (code 18), paysage, plein écran immersif, icône et splash noir (enchaîné avec l'intro animée SuperEssence).
- `releases/` contient les anciennes versions Android 1.4 et 1.5. Le build 1.6 doit être généré séparément. ⚠️ Ces builds release ont été signés avec une clé temporaire générée dans l'environnement de build : pour publier sur Google Play, générez **votre propre clé** (`scripts/create-keystore.sh`) et conservez-la précieusement.

## iPhone (version web installable)

Le serveur Render sert aussi le jeu en version web : sur iPhone, ouvrir `https://riftball-server.onrender.com` dans **Safari**,
puis **Partager → Sur l'écran d'accueil**. L'icône RIFTBALL lance le jeu en plein écran (paysage), en ligne sur le même serveur.
Une vraie app iOS (.ipa / App Store) demande un Mac avec Xcode et un compte Apple Developer (99 $/an) : `npx cap add ios`, puis build dans Xcode.
