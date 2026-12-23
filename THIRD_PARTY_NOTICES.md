# Logiciels tiers

Le code de Coco IPTV est sous licence GNU GPL version 3 ou ultérieure (fichier [LICENSE](LICENSE)). Les applications fabriquées
contiennent aussi les logiciels libres suivants, qui gardent leur propre licence.

## Livrés avec les applications

| Logiciel | Où | Licence | Code source |
| --- | --- | --- | --- |
| **mpv** (lecteur vidéo, avec FFmpeg et ses bibliothèques) | installateur Windows (`resources/mpv`) | GPL v2 ou ultérieure (la version Windows utilisée inclut des bibliothèques GPL v3) | [mpv-player/mpv](https://github.com/mpv-player/mpv) ; version Windows : [shinchiro/mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake), version exacte et empreinte dans `.github/workflows/windows.yml` |
| **MobileVLCKit / libVLC** (lecteur VLC) | app iPad | LGPL v2.1 ou ultérieure, lié dynamiquement (`MobileVLCKit.framework`, remplaçable) | [videolan/VLCKit](https://code.videolan.org/videolan/VLCKit) (version 3.7.3), [videolan/vlc](https://code.videolan.org/videolan/vlc) |
| **libVLC pour Android** (lecteur VLC) | app Android | LGPL v2.1 ou ultérieure, bibliothèque dynamique (`libvlc-all` 3.7.7, remplaçable) | [videolan/vlc-android](https://code.videolan.org/videolan/vlc-android), [videolan/vlc](https://code.videolan.org/videolan/vlc) |
| **Electron** et **Chromium** | PC | MIT, BSD et autres (textes complets livrés avec l'application : `LICENSES.chromium.html`) | [electron/electron](https://github.com/electron/electron) |
| **Capacitor** | iPad et Android | MIT | [ionic-team/capacitor](https://github.com/ionic-team/capacitor) |
| **React**, **React DOM** | PC, iPad et Android | MIT | [facebook/react](https://github.com/facebook/react) |
| **Lucide** (icônes) | PC, iPad et Android | ISC | [lucide-icons/lucide](https://github.com/lucide-icons/lucide) |
| **Material Symbols / Material Icons** (icônes du lecteur Android) | Android | Apache 2.0 | [google/material-design-icons](https://github.com/google/material-design-icons) |
| **qrcode-generator** (QR code de la télécommande sur téléphone) | box Android TV | MIT | [kazuhikoarase/qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) |
| **Inter** (police) | PC, iPad et Android (sous-titres) | SIL Open Font License 1.1 (`electron/mpv/fonts/OFL.txt`) | [rsms/inter](https://github.com/rsms/inter) |

mpv et libVLC sont des programmes distincts que Coco IPTV pilote ; leur code n'est pas modifié.
Pour obtenir le code source exact d'une version livrée, suivre les liens ci-dessus (versions figées dans
les fichiers de fabrication `.github/workflows/`).

## Données

La recherche sans compte utilise [Wikidata](https://www.wikidata.org), dont les données sont libres (CC0 1.0).

Ce produit utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB
([conditions d'utilisation](https://www.themoviedb.org/api-terms-of-use)). Chaque utilisateur utilise sa propre clé.
