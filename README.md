# Coco IPTV

**Français** · [English](README.en.md)

Lecteur IPTV libre et gratuit, pensé pour regarder confortablement son abonnement
sur **Windows**, **Linux**, **Android** (téléphone, tablette, box TV, projecteur) et **iPad**.
Il lit les serveurs **Xtream Codes** et les liens **M3U**.

Une seule interface pour tous les appareils : on retrouve les mêmes écrans et le même lecteur partout.

> **Coco IPTV est seulement un lecteur.** Il ne fournit, n'héberge et ne référence aucune chaîne,
> aucun film ni aucune série. Chacun y entre l'adresse et les identifiants de **son propre abonnement**.
> À utiliser uniquement avec des contenus auxquels vous avez légalement accès.

![Accueil, avec un film à la une et la barre de navigation en haut](docs/accueil.png)

| | |
| --- | --- |
| ![Films ajoutés récemment et Top 10](docs/accueil-rangees.png) | ![Fiche d'une série avec ses épisodes](docs/serie.png) |
| ![Tous les films, par catégorie](docs/films.png) | ![TV en direct avec le programme](docs/tv-en-direct.png) |

Sur téléphone, la navigation passe en bas :

![Accueil et fiche d'une série sur un téléphone](docs/telephone.png)

*Captures faites avec un serveur de démonstration : les films, séries et chaînes affichés sont inventés.*

## Télécharger

Dernière version : onglet [**Releases**](../../releases/latest).

| Appareil | Fichier | Installation |
| --- | --- | --- |
| Windows | `Coco-IPTV-Setup-x.y.z.exe` | Double-clic. L'installateur n'est pas signé : « Windows a protégé votre ordinateur » → **Informations complémentaires** → **Exécuter quand même**. |
| Android (téléphone, tablette, box TV) | `Coco-IPTV.apk` | Autoriser les « sources inconnues », puis ouvrir le fichier. Pour une box : [docs/android.md](docs/android.md). |
| iPad | `Coco-IPTV.ipa` | Avec iloader (bouton « Import IPA ») ou SideStore, signé avec votre identifiant Apple. |
| Linux | à fabriquer : `npm run dist:linux` | Voir [Développer](#développer). |

Au premier lancement, entrez l'adresse du serveur, l'identifiant et le mot de passe,
ou collez directement votre lien M3U `get.php?username=…&password=…`.

## Ce que fait Coco IPTV

**Pour regarder**

- **Accueil** : grande image du film à la une, « Continuer à regarder » (avec l'épisode suivant d'une série),
  chaînes récentes, Ma liste, ajouts récents, Top 10 des mieux notés et rangées par catégorie.
- **Barre de navigation en haut** sur ordinateur, tablette et télé, onglets en bas sur téléphone.
- **Films et séries** : catégories rangées par langue quand le fournisseur les préfixe (« |FR| », « |EN| »…),
  tri, filtre, fiches avec saisons et épisodes.
- **TV en direct** : chaînes avec le programme en cours et à venir, favoris, chaînes récentes.
- **Une seule recherche** pour les titres, les chaînes, les catégories, les studios et les acteurs.
  Elle tolère les fautes de frappe (« avangers ») et comprend les genres (« comédie », « films d'horreur »).

**Le lecteur, le même partout**

- Audio et sous-titres, ±10 s, « Épisode suivant » automatique, choix de l'épisode sans quitter la vidéo.
- Chaîne précédente, minuterie de veille, décalage du son.
- La lecture reprend là où vous vous étiez arrêté, même après avoir fermé l'application.
- Après une longue pause, la vidéo est rouverte proprement au même endroit.
- mpv sur PC, VLC sur Android, le lecteur d'Apple ou VLC sur iPad.
- Diffusion vers la télé : Chromecast depuis Android, AirPlay depuis l'iPad.

**Sur une box TV ou un projecteur**

- Tout se fait à la télécommande, avec un clavier à l'écran.
- Votre téléphone peut servir de télécommande et de clavier (QR code, sur votre propre Wi-Fi).
- Interface allégée pour les appareils peu puissants.

**Et aussi**

- Téléchargement des films et des épisodes (ou d'une saison entière) pour les regarder sans Internet.
  Seuls de vrais fichiers vidéo sont gardés : le début de chaque fichier est vérifié avant d'écrire quoi que ce soit.
- Plusieurs profils (serveurs ou comptes), mot de passe chiffré par le système.
- Catégories adultes masquées si on le souhaite.
- Le catalogue s'ouvre tout de suite, même quand le serveur répond lentement.
- Un bandeau prévient quand le serveur IPTV ne répond plus.
- Interface en français et en anglais.

### Recherche dans toutes les langues, sans compte

Un titre en anglais trouve le film en français (« The Hangover » trouve « Very Bad Trip »), un nom de studio
ou d'acteur ouvre la liste de ses titres présents dans votre catalogue. Rien à configurer : la recherche passe par
[Wikidata](https://www.wikidata.org), la base libre de Wikipédia. Wikidata ne reçoit que les mots recherchés.

### Fiches enrichies avec TMDB (facultatif)

Avec une clé gratuite de [TMDB](https://www.themoviedb.org) (créer un compte, demander une clé d'API
pour un usage personnel, puis la coller dans **Réglages**), Coco IPTV utilise TMDB
pour la recherche, plus complète, et enrichit les fiches : fond en haute définition, bande-annonce, distribution avec photos,
saga, titres similaires (uniquement ceux de votre catalogue), affiches manquantes.
La clé est chiffrée comme le mot de passe. TMDB ne reçoit que les titres et les noms recherchés,
jamais les informations de votre serveur IPTV.

## Confidentialité

Aucune publicité, aucune statistique, aucun pistage, aucun compte ni serveur Coco IPTV.
Vos identifiants restent sur votre appareil. Détails : [politique de confidentialité](docs/politique-confidentialite.md).

## La suite

- Publication sur le Microsoft Store, puis sur Google Play (téléphones, tablettes et Android TV).
- L'App Store d'Apple viendra plus tard.

Vos idées et retours sont les bienvenus dans l'onglet **Issues**.

## Développer

Il faut [Node.js](https://nodejs.org) 22 ou plus récent.

```bash
npm install               # une seule fois
npm run mock              # faux serveur Xtream sur http://localhost:8787 (identifiants au choix)
npm run dev               # application de bureau avec rechargement à chaud
npm run web               # interface seule dans le navigateur (mode démo) ; ajouter ?tv à l'adresse
                          # pour la parcourir au clavier comme une box TV
npm run app               # construit l'interface et ouvre l'application (Linux : sudo apt install mpv)
```

Pour tester sans toucher à votre vrai profil : `NOVA_USER_DATA=/tmp/nova-test npm start`.
Le faux serveur sert aussi un faux TMDB : lancer l'application avec `NOVA_TMDB_BASE=http://localhost:8787/3`
et n'importe quelle clé de 32 caractères hexadécimaux.

### Tests

```bash
npx playwright install chromium   # une seule fois : navigateur de test
npm run check                     # tout : types, tests de logique (Vitest) et d'interface (Playwright)
```

Les tests d'interface passent sur écran PC, iPad et box TV (à la télécommande), avec le faux serveur.
Les lecteurs vidéo se vérifient à la main : [docs/checklist-lecteurs.md](docs/checklist-lecteurs.md).

### Autres plateformes

- **Android** : Capacitor (`android/`), lecture par libVLC (`PlayerActivity.java`). SDK Android dans
  `~/Android/Sdk`, puis `npm run android`. Signature : [docs/android.md](docs/android.md).
- **iPad** : Capacitor (`ios/`), lecteurs `NovaPlayer.swift` (Apple) et `NovaVLCPlayer.swift` (MobileVLCKit).
  Se fabrique sur un Mac ; `npm run ios:sync` après un changement d'interface.
- **Windows** : `npm run dist:win` sur Windows, avec `mpv.exe` dans `vendor/mpv/`.
- **Linux** : `npm run dist:linux` (AppImage dans `release/`).

GitHub Actions fabrique l'installateur Windows, l'APK et l'IPA à chaque étiquette `vX.Y.Z`
(`.github/workflows/`). L'APK est signé avec la clé du projet, gardée dans les secrets du dépôt.

### Structure

```
electron/   moteur PC : fenêtre, sécurité, client Xtream, stockage chiffré, pilotage de mpv
src/        interface React, commune à toutes les plateformes
android/    application Android (Capacitor + libVLC)
ios/        application iPad (Capacitor + lecteur Apple et VLC)
tests/      tests de logique (unit) et d'interface (e2e)
tools/      faux serveur Xtream et TMDB, outils de marque et de captures
```

## Sécurité

- Mot de passe chiffré par le trousseau du système, jamais renvoyé à l'interface.
- Interface isolée (pas d'accès à Node ni aux fichiers), politique de contenu stricte.
- Tout ce qui vient du serveur IPTV est traité comme de la donnée : jamais interprété comme du code ou du HTML,
  réponses limitées en taille et en durée, images refusées si elles visent le réseau local.
- mpv est lancé verrouillé (`--no-config`, `--load-scripts=no`, `--ytdl=no`).

Signaler une faille : [SECURITY.md](SECURITY.md).

## Contribuer

Les signalements de bugs et les propositions sont les bienvenus : [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Coco IPTV est un logiciel libre sous licence [GNU GPL version 3 ou ultérieure](LICENSE).
Les logiciels livrés avec les applications (mpv, VLC, Electron, police Inter…) gardent leur propre licence :
voir [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Ce produit utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB.
