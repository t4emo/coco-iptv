# Coco IPTV sur Android (téléphone, tablette, box Android TV)

L'application Android est fabriquée par GitHub à chaque version : fichier **`Coco-IPTV.apk`** dans les Releases.
Même interface que sur PC et iPad, lecture par **VLC** (MKV, AVI, direct `.ts`, HLS…), navigation complète à la
**télécommande** sur les box TV (flèches, OK, retour, touches lecture / pause / avance rapide).

## 1. Une seule fois : la clé de signature dans GitHub

Android n'accepte une mise à jour que si elle est signée avec la même clé que la version installée.
Cette clé est dans le dossier **`~/nova-iptv-android/`** du PC (jamais dans le projet) :

- `nova-release.jks` : la clé — **à sauvegarder** (clé USB, cloud privé). Si elle est perdue, il faudra
  désinstaller l'app (et perdre ses réglages) pour installer la version suivante.
- `A-COLLER-DANS-GITHUB.txt` : les deux valeurs à donner à GitHub.

Sur GitHub : **Settings → Secrets and variables → Actions → New repository secret**, deux fois :

| Name | Secret |
| --- | --- |
| `ANDROID_KEYSTORE_PASSWORD` | la ligne « Secret 1 » du fichier |
| `ANDROID_KEYSTORE_BASE64` | la très longue ligne du fichier (« Secret 2 »), en entier |

## 2. Installer sur la box (Formuler ou autre box Android TV)

Le projet GitHub étant privé, la box ne peut pas télécharger l'APK elle-même. Deux façons de faire :

### A. Depuis le PC, par le réseau (le plus simple, et les mises à jour en une commande)

1. Sur la box : **Paramètres → À propos → Build** (ou « Version ») : appuyer **7 fois** sur OK → « Vous êtes développeur ».
2. **Paramètres → Options pour les développeurs** : activer **Débogage USB** et **Débogage réseau / ADB sans fil**.
3. Noter l'**adresse IP** de la box (**Paramètres → Réseau**), par exemple `192.168.1.40`.
4. Sur le PC (même réseau) :
   ```bash
   ~/Android/Sdk/platform-tools/adb connect 192.168.1.40
   ~/Android/Sdk/platform-tools/adb install -r Coco-IPTV.apk
   ```
   La box demande d'**autoriser** l'ordinateur la première fois : choisir « Toujours autoriser ».

### B. Avec une clé USB

1. Télécharger `Coco-IPTV.apk` sur le PC (Releases GitHub) et le copier sur une clé USB.
2. Brancher la clé sur la box, ouvrir le **gestionnaire de fichiers** de la box, choisir `Coco-IPTV.apk`.
3. Autoriser l'installation d'applications inconnues pour le gestionnaire de fichiers quand la box le demande.

Coco IPTV apparaît ensuite dans la liste des applications de la box. Les mises à jour s'installent
par-dessus (mêmes étapes), en gardant le compte, les favoris et l'historique.

## Bon à savoir

- Sur la box, le **clavier à l'écran** s'ouvre en appuyant sur **OK** dans un champ (adresse, identifiant…).
- Le mot de passe IPTV et la clé TMDB sont chiffrés par le coffre d'Android (Android Keystore).
- Les vieilles box ont un moteur web ancien (Android TV 11 : Chrome 90) : l'interface en tient compte.
  La version du moteur est affichée dans **Réglages → À propos**.
- Développement : `npm run android` (voir le README) compile et installe la version de test sur un émulateur
  ou une box branchée.
