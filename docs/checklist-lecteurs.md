# Liste de contrôle des lecteurs (2 minutes)

Les trois lecteurs (PC, iPad, Android) ont la même disposition : titre en haut à gauche ; audio / sous-titres,
son puis fermer en haut à droite ; -10 s, lecture, +10 s au centre ; « Épisode suivant » en bas à droite, qui se
remplit pendant les 20 dernières secondes d'un épisode puis lance le suivant (à ce moment, seule cette pastille
apparaît, sans les autres commandes ; OK ou un toucher la lance tout de suite) ; barre de progression dessous.
Partout : « Épisode suivant ⏭ », commandes masquées après 4 s, noms de pistes en français, même message d'erreur.

Les tests automatiques (`npm run check`) vérifient la logique et l'interface, mais pas les lecteurs vidéo :
ils ont besoin d'un vrai écran et d'un vrai flux. À faire après chaque mise à jour qui touche la lecture.

## PC (mpv)

- [ ] Une **chaîne en direct** démarre en quelques secondes ; Échap ferme le lecteur.
- [ ] Un **film** démarre ; ±10 s, barre de progression et pause répondent.
- [ ] Bulle **Audio / Sous-titres** : changer de langue fonctionne.
- [ ] **Son** : couper / remettre, barre de volume ; le volume est retenu au film suivant.
- [ ] Fermer un film à mi-chemin : il apparaît dans **« Continuer à regarder »** et reprend au bon endroit.
- [ ] **Série** : « Épisode suivant » en bas à droite ; à la fin, il se remplit puis l'épisode d'après démarre.
- [ ] **Pause longue** (plus de 30 s) puis lecture : la vidéo se recharge 1 à 2 s et repart nette au même endroit, avec le son.

## Android TV (box)

- [ ] À l'ouverture d'un écran, le bouton principal est sélectionné ; flèches et OK suffisent partout.
- [ ] Le clavier à l'écran ne s'ouvre qu'en appuyant sur OK dans un champ.
- [ ] Lecteur : OK affiche les commandes ; gauche / droite (commandes masquées) reculent / avancent de 10 s ;
      retour masque les commandes, puis ferme.
- [ ] Bulle Audio / Sous-titres à la télécommande ; « Épisode suivant » enchaîne sans revenir à la fiche.
- [ ] Chaîne en direct : pastille EN DIRECT ; après un film, « Continuer à regarder ».
- [ ] **Pause longue** (plus de 30 s) puis lecture : la vidéo se recharge 1 à 2 s et repart nette au même endroit, avec le son.

## iPad

- [ ] **Film MKV** (VLC) : démarre, un toucher affiche / masque les commandes, ✕ en haut à droite ferme.
- [ ] Titre en **haut à gauche** ; heure, wifi et batterie **jamais** affichés.
- [ ] **Son** : pastille en haut à droite (barre de volume alignée avec le haut-parleur) ; les touches de l'iPad marchent aussi.
- [ ] **Audio en français, sans sous-titres** au départ ; la bulle permet d'en choisir.
- [ ] **Série** : « Épisode suivant » (en bas à droite, après la bulle) enchaîne **sans revenir à la fiche**.
- [ ] **Verrouiller l'iPad** pendant une vidéo : elle se met en pause (sauf en image dans l'image).
- [ ] **Pause longue** (plus de 30 s) puis lecture : la vidéo se recharge 1 à 2 s et repart nette au même endroit, avec le son.
- [ ] **Film MP4** : lecteur d'Apple (AirPlay, image dans l'image).
- [ ] **Chaîne en direct** : démarre (Apple en HLS, ou VLC).
- [ ] Après un film : **« Continuer à regarder »** sur l'accueil.

## Téléchargements (PC, Android, iPad)

- [ ] Fiche d'un film : **Télécharger**, le pourcentage avance, puis **Téléchargé** ; appui pendant le téléchargement = pause.
- [ ] Série : **Télécharger la saison**, les épisodes passent un par un ; l'icône d'un épisode marche seule aussi.
- [ ] Pendant une lecture, le téléchargement **attend**, puis reprend quelques secondes après la fermeture du lecteur.
- [ ] **Mode avion** : un film téléchargé se lit depuis la page « Téléchargements » (ou sa fiche), avec la reprise.
- [ ] Android : l'application rangée, le téléchargement continue (notification « Téléchargement en cours »).
- [ ] iPad : l'application rangée, le téléchargement continue ; à la réouverture, l'état est à jour.
- [ ] Après avoir fermé l'application en plein téléchargement : **Tout reprendre** le relance là où il était (PC, Android).
- [ ] **Supprimer** demande une confirmation, puis libère la place affichée en haut de la page.
- [ ] Box TV : tout se fait à la télécommande (flèche de droite depuis un épisode pour son icône).

## Téléphone / tablette Android : diffusion (Chromecast)

Seulement avec un Chromecast, une Google TV ou une télé avec Chromecast intégré sur le même Wi-Fi.

- [ ] Sans appareil de diffusion : **aucun bouton** de diffusion dans le lecteur.
- [ ] Avec un appareil : bouton de diffusion à gauche de la bulle Audio / Sous-titres ; la liste montre
      « Cet appareil » puis l'appareil trouvé.
- [ ] Choisir l'appareil : la vidéo continue **au même endroit** sur la télé ; le téléphone affiche « Lecture sur … ».
- [ ] Pause, ±10 s et la barre de progression commandent la télé ; on peut verrouiller le téléphone sans couper.
- [ ] Choisir « Cet appareil » : la vidéo revient sur le téléphone au même endroit.
- [ ] Film MKV : il passe aussi (le téléphone convertit la vidéo pour la télé).

Sur iPhone / iPad : diffusion par **AirPlay** avec le lecteur d'Apple (Apple TV, télé compatible AirPlay).
Pas de Chromecast : VLC aurait besoin d'une autorisation d'Apple réservée aux apps de l'App Store.
