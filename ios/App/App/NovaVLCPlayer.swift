// Coco IPTV — lecteur VLC de l'iPad : lit ce que le lecteur d'Apple refuse (MKV, AVI, flux .ts en direct…).
// Interface faite maison, la même sur PC et Android : titre en haut à gauche ; audio / sous-titres, son puis fermer
// en haut à droite ; ±10 s au centre ; « Épisode suivant » en bas à droite (il se remplit pendant les 20 dernières
// secondes, puis l'épisode suivant démarre) ; barre de progression dessous.
// Les épisodes s'enchaînent sans quitter le lecteur, et une connexion coupée (longue pause) est reprise toute seule.
// Le plugin NovaPlayer s'en sert quand le lecteur d'Apple ne convient pas.
import AVFoundation
import MediaPlayer
import MobileVLCKit
import UIKit

/// Épisode de la série, proposé par le bouton « Épisodes » (même choix que sur Android).
struct NovaEpisode {
    let id: String
    let season: Int
    let label: String
}

/// Menu « Épisodes » : un sous-menu par saison (la saison en cours cochée), ou directement les épisodes s'il n'y a
/// qu'une saison ; l'épisode en cours est coché. Un autre épisode choisi appelle pick avec son identifiant.
func novaEpisodesMenu(_ episodes: [NovaEpisode], current: String, pick: @escaping (String) -> Void) -> [UIMenuElement] {
    var seasons: [Int] = []
    for e in episodes where !seasons.contains(e.season) { seasons.append(e.season) }
    func actions(_ season: Int) -> [UIMenuElement] {
        episodes.filter { $0.season == season }.map { e in
            UIAction(title: e.label, state: e.id == current ? .on : .off) { _ in
                if e.id != current { pick(e.id) }
            }
        }
    }
    guard seasons.count > 1 else { return actions(seasons.first ?? 1) }
    let currentSeason = episodes.first { $0.id == current }?.season
    return seasons.map { season in
        UIMenu(title: String(format: L("season"), Int32(clamping: season)),
               image: season == currentSeason ? UIImage(systemName: "checkmark") : nil,
               children: actions(season))
    }
}

final class NovaVLCPlayerController: UIViewController, VLCMediaPlayerDelegate, UIGestureRecognizerDelegate {
    struct Options {
        var url: URL
        var title: String
        var subtitle: String
        var startAt: Double
        var live: Bool
        var audioLanguages: String
        /// « none » : aucun sous-titre au départ (on les choisit pendant la lecture)
        var subtitleLanguages: String
        var hasNext: Bool
        /// épisode de série : bouton « Passer l'intro »
        var episode: Bool
        /// enchaîner tout seul à la fin de l'épisode (réglage de l'application)
        var autoNext: Bool
        /// épisodes de la série (bouton « Épisodes ») et identifiant de celui en cours
        var episodes: [NovaEpisode] = []
        var currentEpisode = ""

        /// au moins deux épisodes : le bouton « Épisodes » a un sens
        var hasEpisodes: Bool { episode && !live && episodes.count > 1 }
    }

    /// Fin de lecture : position et durée en secondes, fin naturelle, épisode suivant demandé, erreur éventuelle.
    struct Finish {
        var position: Double
        var duration: Double
        var eof: Bool
        var next: Bool
        var error: String?
        /// épisode choisi avec le bouton « Épisodes » (nil sinon) ; le lecteur reste ouvert et l'attend
        var goto: String? = nil
    }

    /// position, durée (en secondes)
    var onProgress: ((Double, Double) -> Void)?
    /// fin d'une vidéo — une fois par vidéo
    var onFinish: ((Finish) -> Void)?
    /// le lecteur a quitté l'écran pour de bon
    var onClosed: (() -> Void)?
    /// épisode terminé, le lecteur reste ouvert en attendant le suivant (voir load)
    private(set) var waitingForNext = false

    private var options: Options
    // sous-titres : blancs, gras, contour fin et ombre douce, sans fond (comme les applis de streaming) ;
    // taille 1/21 de la hauteur de l'image (VLC met 1/16 : bien trop gros sur un iPad tenu de près)
    private let player = VLCMediaPlayer(options: ["--freetype-bold", "--freetype-outline-thickness=2",
                                                  "--freetype-shadow-opacity=160", "--freetype-shadow-distance=0.04",
                                                  "--freetype-rel-fontsize=21"])
    private let videoView = UIView()
    // VLC pose son propre détecteur de toucher sur le parent de la vue vidéo (menus de DVD) : il prenait
    // la place du nôtre dès le début du film. La vue vidéo est donc rangée dans un conteneur insensible au toucher.
    private let videoContainer = UIView()
    private var ownGestures: [UIGestureRecognizer] = []
    private let controls = UIView()
    private let topShade = CAGradientLayer()
    private let bottomShade = CAGradientLayer()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let closeButton = UIButton(type: .system)
    private let tracksButton = UIButton(type: .system)
    private let episodesButton = UIButton(type: .system)
    /// le titre s'arrête avant « Épisodes » quand ce bouton est affiché
    private var titlesBeforeEpisodes: NSLayoutConstraint?
    private let muteButton = UIButton(type: .system)
    private let volumeView = CenteredVolumeView()
    private let nextButton = NovaNextPill()
    /// copie de « Épisode suivant » qui reste à l'écran dans les 20 dernières secondes, commandes masquées
    private let nextFloat = NovaNextPill()
    private let skipIntroButton = UIButton(type: .system)
    private let playButton = UIButton(type: .system)
    private let backButton = UIButton(type: .system)
    private let forwardButton = UIButton(type: .system)
    private let slider = UISlider()
    private let elapsedLabel = UILabel()
    private let remainingLabel = UILabel()
    private let livePill = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)
    private let waitingLabel = UILabel()
    // luminosité : glisser verticalement sur la gauche de l'écran, ou toucher le soleil
    // curseur vertical à gauche, avec les commandes (comme le volume) : on le touche ou on le fait glisser
    private let brightnessSlider = NovaVerticalSlider()
    // au repos, seulement le soleil : la barre apparaît quand on le touche ou qu'on glisse, puis se range
    private let brightnessSun = UIButton(type: .system)
    private var brightnessCollapse: Timer?
    /// luminosité de l'iPad avant le lecteur, remise en quittant
    private var originalBrightness: CGFloat?
    private var panStartBrightness: CGFloat = 0
    /// fin du dernier glissement de luminosité : juste après, les touchers sont ignorés
    private var brightnessPanEnded = Date.distantPast
    private var brightnessPanning = false
    /// luminosité posée par le lecteur (pour savoir si elle a été changée ailleurs)
    private var playerBrightness: CGFloat?
    // ±10 s répétés : compteur « +10, +20, +30… » au-dessus du bouton, remis à zéro après une pause
    private let backCount = UILabel()
    private let forwardCount = UILabel()
    private var seekCount = 0
    private var seekCountTimer: Timer?

    private var started = false
    private var finished = false
    private var closedForGood = false
    private var scrubbing = false
    private var hideTimer: Timer?
    private var waitTimer: Timer?
    /// minuterie de veille : heure d'arrêt de la lecture (nil = désactivée), gardée d'une lecture à l'autre
    static var sleepAt: Date?
    private var sleepTimer: Timer?
    /// décalage du son (microsecondes, + = son plus tard), remis par VLC à chaque vidéo : réappliqué au démarrage
    private var audioDelay = 0
    private var volumeObservation: NSKeyValueObservation?
    private var backgroundObserver: NSObjectProtocol?
    private var foregroundObserver: NSObjectProtocol?
    private var routeObserver: NSObjectProtocol?
    /// app en arrière-plan (iPad verrouillé) : une vidéo qui démarre à ce moment est mise en pause
    private var inBackground = false
    /// début de l'attente de l'épisode suivant (un toucher juste après ne compte pas)
    private var waitingSince: Date?
    private var lastReport = Date.distantPast
    private var hasPlayed = false
    // dernière position connue : une fois la vidéo terminée ou la connexion coupée, VLC ne la donne plus
    private var lastPosition = 0.0
    private var lastDuration = 0.0
    /// dernières secondes d'un épisode : « Épisode suivant » reste affiché même sans les commandes
    private var nearEnd = false
    /// « Passer l'intro » : désactivé pour l'instant — le fournisseur ne dit pas où finit l'intro, et un saut
    /// d'une durée fixe tombait mal. Le code est gardé pour plus tard : mettre à true pour le réactiver.
    private let skipIntroEnabled = false
    private var introSkipped = false
    private var introShown = false
    // pistes choisies dans le menu : remises après une reconnexion
    private var chosenAudio: Int32?
    private var chosenSub: Int32?
    private var tracksApplied = false
    // reconnexion automatique (le serveur coupe la connexion après une longue pause)
    private var reconnects = 0
    private var lastReconnect = Date.distantPast
    private var reconnecting = false
    private var userPaused = false
    private var needsReconnect = false
    /// Pause plus longue : la vidéo est rouverte à la reprise. Le serveur a souvent coupé la connexion sans que VLC
    /// le voie encore ; il lirait sa réserve puis se reconnecterait en route (image figée, saut, son décalé).
    static let longPause: TimeInterval = 30
    /// début de la pause en cours, nil pendant la lecture
    private var pausedSince: Date?

    init(options: Options) {
        self.options = options
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) non utilisé") }

    // heure, wifi et batterie jamais affichés par-dessus la vidéo
    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    // le son et « fermer » sont en haut : un doigt qui glisse un peu vers le bas en les touchant n'ouvre plus
    // le Centre de contrôle (l'écran descendait) ; il faut glisser deux fois depuis le bord pour l'ouvrir
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .top }

    // MARK: - Mise en place

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        videoContainer.frame = view.bounds
        videoContainer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        videoContainer.isUserInteractionEnabled = false
        view.addSubview(videoContainer)
        videoView.backgroundColor = .black
        videoView.frame = videoContainer.bounds
        videoView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        videoContainer.addSubview(videoView)
        buildControls()

        let single = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        single.delegate = self
        view.addGestureRecognizer(single)
        ownGestures = [single]
        if !options.live {
            let double = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
            double.numberOfTapsRequired = 2
            double.delegate = self
            single.require(toFail: double)
            view.addGestureRecognizer(double)
            ownGestures.append(double)
        }
        let pan = UIPanGestureRecognizer(target: self, action: #selector(brightnessPan(_:)))
        pan.delegate = self
        view.addGestureRecognizer(pan)
        ownGestures.append(pan)
        // un glissement de luminosité n'est jamais compté comme un toucher ou un double toucher (sinon +10 s
        // près de la fin d'un épisode lançait le suivant)
        for g in ownGestures where g is UITapGestureRecognizer { g.require(toFail: pan) }

        // son : le bouton suit aussi les touches de volume de l'iPad
        // iPad verrouillé ou app quittée : pause (la lecture reprend quand on appuie sur lecture)
        backgroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { [weak self] _ in
            guard let self = self else { return }
            self.inBackground = true
            self.restoreBrightness()
            guard !self.finished, self.player.isPlaying else { return }
            self.player.pause()
            self.userPaused = true
        }
        foregroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.inBackground = false }
        // écouteurs ou casque débranchés : pause (comme le lecteur d'Apple), le son ne part pas dans le haut-parleur
        routeObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
        ) { [weak self] note in
            guard let self = self, !self.finished,
                  let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable,
                  self.player.isPlaying else { return }
            self.player.pause()
            self.userPaused = true
        }
        volumeObservation = AVAudioSession.sharedInstance().observe(\.outputVolume, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.volumeChanged() }
        }

        player.delegate = self
        player.drawable = videoView
        player.media = makeMedia(startAt: options.startAt)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        guard !started else { return }
        started = true
        sleepTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in self?.checkSleep() }
        UIApplication.shared.isIdleTimerDisabled = true
        spinner.startAnimating()
        player.play()
        scheduleHide()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        topShade.frame = CGRect(x: 0, y: 0, width: view.bounds.width, height: 170)
        bottomShade.frame = CGRect(x: 0, y: view.bounds.height - 280, width: view.bounds.width, height: 280)
    }

    private func makeMedia(startAt: Double) -> VLCMedia {
        tracksApplied = false
        let media = VLCMedia(url: options.url)
        media.addOption(":network-caching=\(options.live ? 2000 : 3000)")
        if !options.audioLanguages.isEmpty { media.addOption(":audio-language=\(options.audioLanguages)") }
        if !options.subtitleLanguages.isEmpty { media.addOption(":sub-language=\(options.subtitleLanguages)") }
        if !options.live && startAt > 1 { media.addOption(":start-time=\(startAt)") }
        return media
    }

    private func symbol(_ name: String, _ size: CGFloat) -> UIImage? {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: .semibold))
    }

    private func pill(_ title: String, icon: String, light: Bool) -> UIButton.Configuration {
        var c = UIButton.Configuration.filled()
        c.title = title
        c.image = symbol(icon, 13)
        c.imagePlacement = .trailing
        c.imagePadding = 8
        c.baseBackgroundColor = light ? .white : UIColor.black.withAlphaComponent(0.6)
        c.baseForegroundColor = light ? .black : .white
        c.cornerStyle = .capsule
        c.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 18, bottom: 10, trailing: 18)
        c.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var a = attributes
            a.font = .systemFont(ofSize: 16, weight: .semibold)
            return a
        }
        return c
    }

    private func buildControls() {
        controls.frame = view.bounds
        controls.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(controls)

        let dark = UIColor.black.withAlphaComponent(0.75).cgColor
        topShade.colors = [dark, UIColor.clear.cgColor]
        bottomShade.colors = [UIColor.clear.cgColor, dark]
        controls.layer.addSublayer(topShade)
        controls.layer.addSublayer(bottomShade)

        for (button, name, size) in [(closeButton, "xmark", 20), (tracksButton, "captions.bubble", 22),
                                     (episodesButton, "list.bullet", 20),
                                     (muteButton, "speaker.wave.2.fill", 20),
                                     (backButton, "gobackward.10", 34), (forwardButton, "goforward.10", 34),
                                     (playButton, "pause.fill", 52)] as [(UIButton, String, CGFloat)] {
            button.setImage(symbol(name, size), for: .normal)
            button.tintColor = .white
            button.translatesAutoresizingMaskIntoConstraints = false
            if button !== muteButton { controls.addSubview(button) }
        }
        closeButton.backgroundColor = UIColor.white.withAlphaComponent(0.16)
        closeButton.layer.cornerRadius = 22
        closeButton.accessibilityLabel = L("close")
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        playButton.addTarget(self, action: #selector(playTapped), for: .touchUpInside)
        backButton.addTarget(self, action: #selector(backTapped), for: .touchUpInside)
        forwardButton.addTarget(self, action: #selector(forwardTapped), for: .touchUpInside)
        muteButton.accessibilityLabel = L("mute")
        muteButton.addTarget(self, action: #selector(muteTapped), for: .touchUpInside)
        tracksButton.accessibilityLabel = L("tracks")
        tracksButton.showsMenuAsPrimaryAction = true
        tracksButton.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            done(self?.trackMenus() ?? [])
        }])
        // séries : choisir une autre saison ou un autre épisode sans quitter le lecteur
        episodesButton.showsMenuAsPrimaryAction = true
        episodesButton.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self = self else { return done([]) }
            done(novaEpisodesMenu(self.options.episodes, current: self.options.currentEpisode) { [weak self] id in
                self?.episodeChosen(id)
            })
        }])
        backButton.isHidden = options.live
        forwardButton.isHidden = options.live

        volumeView.translatesAutoresizingMaskIntoConstraints = false
        volumeView.showsRouteButton = false
        nextButton.translatesAutoresizingMaskIntoConstraints = false
        nextButton.isHidden = !options.hasNext
        nextButton.addTarget(self, action: #selector(nextTapped), for: .touchUpInside)

        // en haut à droite : une pastille avec la barre de volume puis le haut-parleur
        let volumePill = UIView()
        volumePill.backgroundColor = UIColor.white.withAlphaComponent(0.16)
        volumePill.layer.cornerRadius = 22
        volumePill.translatesAutoresizingMaskIntoConstraints = false
        let sound = UIStackView(arrangedSubviews: [volumeView, muteButton])
        sound.axis = .horizontal
        sound.alignment = .center
        sound.spacing = 6
        sound.translatesAutoresizingMaskIntoConstraints = false
        volumePill.addSubview(sound)
        controls.addSubview(volumePill)
        // audio / sous-titres : en haut, à gauche du son
        tracksButton.backgroundColor = UIColor.white.withAlphaComponent(0.16)
        tracksButton.layer.cornerRadius = 22
        // épisodes (séries) : à gauche d'audio / sous-titres
        episodesButton.backgroundColor = UIColor.white.withAlphaComponent(0.16)
        episodesButton.layer.cornerRadius = 22
        // en bas à droite : seulement « Épisode suivant »
        let right = UIStackView(arrangedSubviews: [nextButton])
        right.axis = .horizontal
        right.alignment = .center
        right.spacing = 12
        right.translatesAutoresizingMaskIntoConstraints = false
        controls.addSubview(right)

        // au-dessus des commandes : visibles même quand elles sont masquées
        nextFloat.translatesAutoresizingMaskIntoConstraints = false
        nextFloat.alpha = 0
        nextFloat.addTarget(self, action: #selector(nextTapped), for: .touchUpInside)
        view.addSubview(nextFloat)
        if skipIntroEnabled {
            skipIntroButton.configuration = pill(L("skip_intro"), icon: "forward.fill", light: false)
            skipIntroButton.translatesAutoresizingMaskIntoConstraints = false
            skipIntroButton.alpha = 0
            skipIntroButton.layer.borderColor = UIColor.white.withAlphaComponent(0.5).cgColor
            skipIntroButton.layer.borderWidth = 1
            skipIntroButton.layer.cornerRadius = 22
            skipIntroButton.addTarget(self, action: #selector(skipIntroTapped), for: .touchUpInside)
            view.addSubview(skipIntroButton)
        }

        titleLabel.text = options.title
        titleLabel.font = .systemFont(ofSize: 22, weight: .bold)
        titleLabel.textColor = .white
        subtitleLabel.text = options.subtitle
        subtitleLabel.font = .systemFont(ofSize: 15, weight: .medium)
        subtitleLabel.textColor = UIColor.white.withAlphaComponent(0.7)
        let titles = UIStackView(arrangedSubviews: [titleLabel, subtitleLabel])
        titles.axis = .vertical
        titles.spacing = 2
        titles.translatesAutoresizingMaskIntoConstraints = false
        controls.addSubview(titles)

        for label in [elapsedLabel, remainingLabel] {
            label.font = .monospacedDigitSystemFont(ofSize: 14, weight: .semibold)
            label.textColor = UIColor.white.withAlphaComponent(0.85)
            label.text = "--:--"
            label.translatesAutoresizingMaskIntoConstraints = false
            controls.addSubview(label)
        }
        slider.minimumTrackTintColor = .white
        slider.maximumTrackTintColor = UIColor.white.withAlphaComponent(0.3)
        slider.setThumbImage(thumb(size: 16), for: .normal)
        slider.translatesAutoresizingMaskIntoConstraints = false
        slider.addTarget(self, action: #selector(scrubStart), for: .touchDown)
        slider.addTarget(self, action: #selector(scrubMove), for: .valueChanged)
        slider.addTarget(self, action: #selector(scrubEnd), for: [.touchUpInside, .touchUpOutside, .touchCancel])
        controls.addSubview(slider)

        livePill.text = "  " + L("live") + "  "
        livePill.font = .systemFont(ofSize: 13, weight: .heavy)
        livePill.textColor = .white
        livePill.backgroundColor = UIColor(red: 0.9, green: 0.2, blue: 0.25, alpha: 1)
        livePill.layer.cornerRadius = 6
        livePill.clipsToBounds = true
        livePill.translatesAutoresizingMaskIntoConstraints = false
        controls.addSubview(livePill)
        [slider, elapsedLabel, remainingLabel].forEach { $0.isHidden = options.live }
        livePill.isHidden = !options.live

        spinner.color = .white
        spinner.hidesWhenStopped = true
        spinner.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(spinner)
        waitingLabel.text = L("next_waiting")
        waitingLabel.font = .systemFont(ofSize: 17, weight: .semibold)
        waitingLabel.textColor = .white
        waitingLabel.isHidden = true
        waitingLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(waitingLabel)

        let g = controls.safeAreaLayoutGuide
        titlesBeforeEpisodes = titles.trailingAnchor.constraint(lessThanOrEqualTo: episodesButton.leadingAnchor, constant: -20)
        updateEpisodesButton()
        NSLayoutConstraint.activate([
            // haut : titre à gauche ; audio / sous-titres, son puis fermer à droite
            closeButton.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -24),
            // un peu plus bas que le bord, loin de la zone du Centre de contrôle
            closeButton.topAnchor.constraint(equalTo: g.topAnchor, constant: 28),
            closeButton.widthAnchor.constraint(equalToConstant: 44),
            closeButton.heightAnchor.constraint(equalToConstant: 44),
            titles.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 28),
            titles.topAnchor.constraint(equalTo: g.topAnchor, constant: 30),
            titles.trailingAnchor.constraint(lessThanOrEqualTo: tracksButton.leadingAnchor, constant: -20),
            tracksButton.trailingAnchor.constraint(equalTo: volumePill.leadingAnchor, constant: -12),
            tracksButton.centerYAnchor.constraint(equalTo: closeButton.centerYAnchor),
            volumePill.trailingAnchor.constraint(equalTo: closeButton.leadingAnchor, constant: -12),
            volumePill.centerYAnchor.constraint(equalTo: closeButton.centerYAnchor),
            volumePill.heightAnchor.constraint(equalToConstant: 44),
            sound.leadingAnchor.constraint(equalTo: volumePill.leadingAnchor, constant: 16),
            sound.trailingAnchor.constraint(equalTo: volumePill.trailingAnchor, constant: -6),
            sound.centerYAnchor.constraint(equalTo: volumePill.centerYAnchor),

            // bas : « Épisode suivant » à droite ; barre de progression dessous
            right.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -20),
            right.bottomAnchor.constraint(equalTo: options.live ? g.bottomAnchor : slider.topAnchor,
                                          constant: options.live ? -14 : -10),
            tracksButton.widthAnchor.constraint(equalToConstant: 44),
            tracksButton.heightAnchor.constraint(equalToConstant: 44),
            episodesButton.trailingAnchor.constraint(equalTo: tracksButton.leadingAnchor, constant: -12),
            episodesButton.centerYAnchor.constraint(equalTo: closeButton.centerYAnchor),
            episodesButton.widthAnchor.constraint(equalToConstant: 44),
            episodesButton.heightAnchor.constraint(equalToConstant: 44),
            muteButton.widthAnchor.constraint(equalToConstant: 36),
            muteButton.heightAnchor.constraint(equalToConstant: 36),
            volumeView.widthAnchor.constraint(equalToConstant: 140),
            volumeView.heightAnchor.constraint(equalToConstant: 34),
            nextFloat.centerXAnchor.constraint(equalTo: nextButton.centerXAnchor),
            nextFloat.centerYAnchor.constraint(equalTo: nextButton.centerYAnchor),

            playButton.centerXAnchor.constraint(equalTo: controls.centerXAnchor),
            playButton.centerYAnchor.constraint(equalTo: controls.centerYAnchor),
            playButton.widthAnchor.constraint(equalToConstant: 96),
            playButton.heightAnchor.constraint(equalToConstant: 96),
            backButton.centerYAnchor.constraint(equalTo: playButton.centerYAnchor),
            backButton.trailingAnchor.constraint(equalTo: playButton.leadingAnchor, constant: -56),
            forwardButton.centerYAnchor.constraint(equalTo: playButton.centerYAnchor),
            forwardButton.leadingAnchor.constraint(equalTo: playButton.trailingAnchor, constant: 56),

            slider.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 28),
            slider.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -28),
            slider.bottomAnchor.constraint(equalTo: elapsedLabel.topAnchor, constant: -2),
            elapsedLabel.leadingAnchor.constraint(equalTo: slider.leadingAnchor),
            elapsedLabel.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -16),
            remainingLabel.trailingAnchor.constraint(equalTo: slider.trailingAnchor),
            remainingLabel.centerYAnchor.constraint(equalTo: elapsedLabel.centerYAnchor),
            livePill.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 28),
            livePill.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -24),
            livePill.heightAnchor.constraint(equalToConstant: 26),

            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            waitingLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            waitingLabel.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 16),
        ])
        remainingLabel.textAlignment = .right
        buildBrightnessAndCounters(g)
        if skipIntroEnabled {
            NSLayoutConstraint.activate([
                skipIntroButton.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -20),
                skipIntroButton.bottomAnchor.constraint(equalTo: right.topAnchor, constant: -20),
            ])
        }
    }

    private func buildBrightnessAndCounters(_ g: UILayoutGuide) {
        brightnessSun.setImage(symbol("sun.max.fill", 22), for: .normal)
        brightnessSun.tintColor = .white
        brightnessSun.accessibilityLabel = L("brightness")
        brightnessSun.addTarget(self, action: #selector(brightnessSunTapped), for: .touchUpInside)
        brightnessSlider.alpha = 0
        brightnessSlider.value = UIScreen.main.brightness
        brightnessSlider.accessibilityLabel = L("brightness")
        brightnessSlider.addTarget(self, action: #selector(brightnessSliderBegan), for: .touchDown)
        brightnessSlider.addTarget(self, action: #selector(brightnessSliderChanged), for: .valueChanged)
        brightnessSlider.addTarget(self, action: #selector(brightnessSliderEnded), for: [.touchUpInside, .touchUpOutside, .touchCancel])
        let column = UIStackView(arrangedSubviews: [brightnessSun, brightnessSlider])
        column.axis = .vertical
        column.alignment = .center
        column.spacing = 12
        column.translatesAutoresizingMaskIntoConstraints = false
        controls.addSubview(column)
        NSLayoutConstraint.activate([
            column.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 28),
            column.centerYAnchor.constraint(equalTo: controls.centerYAnchor),
            brightnessSlider.widthAnchor.constraint(equalToConstant: 44),
            brightnessSlider.heightAnchor.constraint(equalToConstant: 180),
            brightnessSun.widthAnchor.constraint(equalToConstant: 44),
            brightnessSun.heightAnchor.constraint(equalToConstant: 44),
        ])

        // compteurs au-dessus des boutons ±10 s (visibles aussi pour un double toucher, commandes masquées)
        for (label, button) in [(backCount, backButton), (forwardCount, forwardButton)] {
            label.font = .systemFont(ofSize: 20, weight: .bold)
            label.textColor = .white
            label.layer.shadowColor = UIColor.black.cgColor
            label.layer.shadowOpacity = 0.6
            label.layer.shadowRadius = 4
            label.layer.shadowOffset = CGSize(width: 0, height: 1)
            label.isHidden = true
            label.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(label)
            NSLayoutConstraint.activate([
                label.centerXAnchor.constraint(equalTo: button.centerXAnchor),
                label.bottomAnchor.constraint(equalTo: button.topAnchor, constant: -10),
            ])
        }
    }

    // MARK: - Luminosité et compteur des sauts

    // le curseur suit le doigt (un toucher n'importe où dessus règle la luminosité à cette hauteur)
    @objc private func brightnessSunTapped() {
        revealBrightness(true)
        collapseBrightness(after: 2.5)
        scheduleHide()
    }

    /// Barre affichée (réglage en cours) ou rangée (seul le soleil reste) ; une barre rangée ne prend aucun toucher.
    private func revealBrightness(_ show: Bool) {
        brightnessCollapse?.invalidate()
        if show { brightnessSlider.value = UIScreen.main.brightness }
        UIView.animate(withDuration: 0.2) { self.brightnessSlider.alpha = show ? 1 : 0 }
    }

    private func collapseBrightness(after delay: TimeInterval) {
        brightnessCollapse?.invalidate()
        brightnessCollapse = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            self?.revealBrightness(false)
        }
    }

    @objc private func brightnessSliderBegan() { brightnessPanning = true; hideTimer?.invalidate(); brightnessCollapse?.invalidate() }
    @objc private func brightnessSliderChanged() { setBrightness(brightnessSlider.value) }
    @objc private func brightnessSliderEnded() {
        brightnessPanning = false
        brightnessPanEnded = Date()
        collapseBrightness(after: 1.5)
        scheduleHide()
    }

    /// Glisser verticalement sur la gauche de l'écran (commandes affichées ou non) : même réglage que le curseur.
    @objc private func brightnessPan(_ g: UIPanGestureRecognizer) {
        switch g.state {
        case .began:
            brightnessPanning = true
            panStartBrightness = UIScreen.main.brightness
            setControls(visible: true)
            revealBrightness(true)
            hideTimer?.invalidate()
        case .changed:
            // comme le curseur : sa hauteur (180 points) de glissement va de tout sombre à tout clair
            let v = panStartBrightness - g.translation(in: view).y / 180
            brightnessSlider.value = v
            setBrightness(v)
        default:
            brightnessPanning = false
            brightnessPanEnded = Date()
            collapseBrightness(after: 1.5)
            scheduleHide()
        }
    }

    private func setBrightness(_ value: CGFloat) {
        let v = min(1, max(0.02, value))
        if originalBrightness == nil { originalBrightness = UIScreen.main.brightness }
        UIScreen.main.brightness = v
        playerBrightness = v
    }

    /// Remet la luminosité d'avant le lecteur (fermeture, app quittée).
    private func restoreBrightness() {
        // luminosité changée ailleurs entre-temps (Centre de contrôle) : on la laisse
        if let b = originalBrightness, let mine = playerBrightness, abs(UIScreen.main.brightness - mine) < 0.02 {
            UIScreen.main.brightness = b
        }
        originalBrightness = nil
        playerBrightness = nil
    }

    /// ±10 s, avec le compteur « +10, +20, +30… » des appuis rapprochés.
    /// Glissement de luminosité en cours ou tout juste fini : les touchers ne font rien.
    private var brightnessGestureActive: Bool { brightnessPanning || Date().timeIntervalSince(brightnessPanEnded) < 0.6 }

    private func jump(_ seconds: Int32) {
        // écran « Épisode suivant… » : rien à avancer ; luminosité en cours de réglage : ce n'est pas un saut
        guard !waitingForNext, !brightnessGestureActive else { return }
        // le compteur ne compte que les sauts possibles (pas « −30 » à 3 s du début, ni au-delà de la fin)
        let now = Double(player.time.intValue) / 1000, length = Double(player.media?.length.intValue ?? 0) / 1000
        let possible = seconds < 0 ? now >= 1 : (length <= 0 || length - now > 10)
        if seconds < 0 { player.jumpBackward(-seconds) } else { player.jumpForward(seconds) }
        guard possible else { return }
        if seekCount != 0 && (seekCount > 0) != (seconds > 0) { seekCount = 0 }
        seekCount += Int(seconds)
        let show = seekCount > 0 ? forwardCount : backCount, hide = seekCount > 0 ? backCount : forwardCount
        show.text = (seekCount > 0 ? "+" : "−") + String(abs(seekCount))
        show.isHidden = false
        hide.isHidden = true
        seekCountTimer?.invalidate()
        seekCountTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: false) { [weak self] _ in
            guard let self = self else { return }
            self.seekCount = 0
            self.backCount.isHidden = true
            self.forwardCount.isHidden = true
        }
    }

    /// « Épisodes » affiché seulement pour une série d'au moins deux épisodes (revu à chaque épisode).
    private func updateEpisodesButton() {
        episodesButton.isHidden = !options.hasEpisodes
        titlesBeforeEpisodes?.isActive = options.hasEpisodes
    }

    /// Un autre épisode choisi : cette vidéo se ferme, le lecteur reste ouvert et l'application lui envoie l'épisode.
    private func episodeChosen(_ id: String) {
        guard !finished, !waitingForNext else { return }
        close(eof: false, error: nil, goto: id)
    }

    /// Textes fixes dans la langue de l'application (remis à chaque épisode).
    private func applyTexts() {
        closeButton.accessibilityLabel = L("close")
        tracksButton.accessibilityLabel = L("tracks")
        episodesButton.accessibilityLabel = L("episodes")
        livePill.text = "  " + L("live") + "  "
        waitingLabel.text = L("next_waiting")
        nextButton.previousChannel = options.live
        nextFloat.previousChannel = options.live
        nextButton.applyText()
        nextFloat.applyText()
        updateMuteIcon()
    }

    private func thumb(size: CGFloat) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            UIColor.white.setFill()
            UIBezierPath(ovalIn: CGRect(x: 1, y: 1, width: size - 2, height: size - 2)).fill()
        }
    }

    // MARK: - Menu Audio / Sous-titres

    private func trackMenus() -> [UIMenuElement] {
        func menu(_ title: String, names: [Any], indexes: [Any], current: Int32, select: @escaping (Int32) -> Void) -> UIMenu {
            let actions = zip(names, indexes).compactMap { name, index -> UIAction? in
                guard let i = (index as? NSNumber)?.int32Value else { return nil }
                // comme sur PC et Android : pas de « son désactivé », noms de pistes dans la langue de l'application
                if i < 0 && title == L("audio") { return nil }
                let label = i < 0 ? L("subs_off") : novaTrackLabel(name as? String, id: i)
                return UIAction(title: label, state: i == current ? .on : .off) { _ in select(i) }
            }
            return UIMenu(title: title, options: .displayInline, children: actions)
        }
        let audio = menu(L("audio"), names: player.audioTrackNames, indexes: player.audioTrackIndexes,
                         current: player.currentAudioTrackIndex) { [weak self] i in
            self?.chosenAudio = i
            self?.player.currentAudioTrackIndex = i
        }
        let subs = menu(L("subtitles"), names: player.videoSubTitlesNames, indexes: player.videoSubTitlesIndexes,
                        current: player.currentVideoSubTitleIndex) { [weak self] i in
            self?.chosenSub = i
            self?.player.currentVideoSubTitleIndex = i
        }
        return [audio, subs].filter { !$0.children.isEmpty } + [delayMenu(), sleepMenu()]
    }

    /// « Décalage du son » : −0,1 s / +0,1 s (jusqu'à ±5 s), valeur actuelle dans le titre
    private func delayMenu() -> UIMenu {
        let step = 100_000, limit = 5_000_000
        func action(_ delta: Int) -> UIAction {
            let a = UIAction(title: (delta < 0 ? "−" : "+") + NovaVLCPlayerController.delayText(abs(delta))) { [weak self] _ in
                guard let self = self else { return }
                self.audioDelay = max(-limit, min(limit, self.audioDelay + delta))
                self.player.currentAudioPlaybackDelay = self.audioDelay
            }
            if #available(iOS 16.0, *) { a.attributes = .keepsMenuPresented }
            return a
        }
        let title = L("audio_delay") + " · " + NovaVLCPlayerController.delayText(audioDelay, signed: true)
        return UIMenu(title: title, options: .displayInline, children: [action(-step), action(step)])
    }

    /// « +0,2 s » en français, « +0.2 s » en anglais
    static func delayText(_ us: Int, signed: Bool = false) -> String {
        var t = String(format: "%.1f s", Double(us) / 1_000_000)
        if NovaText.lang != "en" { t = t.replacingOccurrences(of: ".", with: ",") }
        return signed && us > 0 ? "+" + t : t
    }

    /// « Minuterie de veille » : désactivée, 15 min… 2 h ; le choix en cours est coché
    private func sleepMenu() -> UIMenu {
        let left = NovaVLCPlayerController.sleepAt.map { $0.timeIntervalSinceNow } ?? 0
        let steps = [0, 15, 30, 60, 90, 120]
        // palier en cours : le plus petit qui contient le temps restant
        let current = left <= 0 ? 0 : (steps.first { $0 > 0 && left <= Double($0 * 60) } ?? 120)
        let actions = steps.map { m -> UIAction in
            UIAction(title: m == 0 ? L("sleep_off") : String(format: L("minutes"), Int32(m)), state: m == current ? .on : .off) { [weak self] _ in
                NovaVLCPlayerController.sleepAt = m == 0 ? nil : Date().addingTimeInterval(Double(m * 60))
                self?.checkSleep()
            }
        }
        let title = left > 0 ? String(format: L("sleep_in"), Int32((left / 60).rounded(.up))) : L("sleep")
        return UIMenu(title: title, options: .displayInline, children: actions)
    }

    /// Minuterie de veille écoulée : la lecture s'arrête (le lecteur se ferme)
    private func checkSleep() {
        guard let at = NovaVLCPlayerController.sleepAt, at.timeIntervalSinceNow <= 0 else { return }
        NovaVLCPlayerController.sleepAt = nil
        if !finished { closeForGood() }
    }

    /// Pistes de départ : celles choisies dans le menu (après une reconnexion), sinon aucun sous-titre si demandé.
    private func applyTracks() {
        tracksApplied = true
        if let a = chosenAudio { player.currentAudioTrackIndex = a }
        if let s = chosenSub {
            player.currentVideoSubTitleIndex = s
        } else if options.subtitleLanguages == "none" && player.currentVideoSubTitleIndex != -1 {
            // aucun sous-titre au départ, même si le fichier en marque un « par défaut »
            player.currentVideoSubTitleIndex = -1
        }
    }

    /// Par sécurité, nos touchers fonctionnent même si un détecteur de VLC les voit aussi.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        !ownGestures.contains(other)
    }

    /// Luminosité : le glissement ne démarre que sur la gauche de l'écran, et vers le haut ou le bas.
    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return true }
        let p = pan.location(in: view), v = pan.velocity(in: view)
        return !waitingForNext && p.x < view.bounds.width * 0.35 && abs(v.y) > abs(v.x)
    }

    /// Un toucher sur un bouton (dont la pastille « Épisode suivant ») est pour le bouton seul : nos détecteurs
    /// ne le voient pas. Sinon il masquait les commandes, fermait le lecteur pendant l'attente de l'épisode
    /// suivant, ou annulait le toucher du bouton avant qu'il agisse.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var v = touch.view
        while let current = v, current !== view {
            if current is UIControl { return false }
            v = current.superview
        }
        return true
    }

    // MARK: - Commandes

    @objc private func closeTapped() { closeForGood() }

    @objc private func playTapped() {
        if player.isPlaying {
            player.pause()
            userPaused = true
        } else {
            userPaused = false
            // la connexion a été coupée pendant la pause, ou la pause a été longue : rouverte au même endroit
            if needsReconnect {
                reconnect()
            } else if let since = pausedSince, Date().timeIntervalSince(since) >= NovaVLCPlayerController.longPause {
                // l'endroit où l'image est arrêtée (un saut fait pendant la pause compris)
                reopen(at: position() > 1 ? position() : lastPosition)
            } else {
                player.play()
            }
        }
        scheduleHide()
    }

    @objc private func nextTapped() {
        guard !brightnessGestureActive else { return }
        close(eof: false, error: nil, next: true)
    }

    @objc private func skipIntroTapped() {
        introSkipped = true
        player.jumpForward(90)
        updateFloating(controlsVisible: controls.alpha > 0.5)
    }

    @objc private func muteTapped() {
        let audio: VLCAudio? = player.audio
        guard let audio = audio else { return }
        audio.isMuted = !audio.isMuted
        updateMuteIcon()
        scheduleHide()
    }

    /// Touches ou barre de volume : le son revient s'il était coupé.
    private func volumeChanged() {
        let audio: VLCAudio? = player.audio
        if let audio = audio, audio.isMuted { audio.isMuted = false }
        updateMuteIcon()
    }

    private func updateMuteIcon() {
        let audio: VLCAudio? = player.audio
        let silent = (audio?.isMuted ?? false) || AVAudioSession.sharedInstance().outputVolume == 0
        muteButton.setImage(symbol(silent ? "speaker.slash.fill" : "speaker.wave.2.fill", 20), for: .normal)
        muteButton.accessibilityLabel = silent ? L("unmute") : L("mute")
    }

    @objc private func backTapped() { jump(-10); scheduleHide() }
    @objc private func forwardTapped() { jump(10); scheduleHide() }

    @objc private func tapped(_ g: UITapGestureRecognizer) {
        // un toucher sur un bouton (dont la pastille « Épisode suivant ») arrive aussi ici : il ne doit rien faire
        // de plus (sinon le toucher qui lance l'épisode suivant fermait aussitôt le lecteur)
        if let hit = view.hitTest(g.location(in: view), with: nil), hit is UIControl || hit.superview is UIControl { return }
        // écran « Épisode suivant… » : un nouveau toucher ferme le lecteur (sinon on resterait bloqué jusqu'à 10 s)
        if waitingForNext {
            if let since = waitingSince, Date().timeIntervalSince(since) > 1 { closeForGood() }
            return
        }
        // juste après un glissement de luminosité : ce toucher n'en est pas un
        if brightnessGestureActive { return }
        // juste après un double toucher (compteur affiché) : chaque toucher de plus à gauche / à droite ajoute 10 s
        if seekCount != 0 && !options.live {
            let x = g.location(in: view).x
            if x < view.bounds.width / 3 { jump(-10); return }
            if x > view.bounds.width * 2 / 3 { jump(10); return }
        }
        // un toucher sur un bouton ne doit pas aussi masquer les commandes
        if controls.alpha > 0.5, let hit = controls.hitTest(g.location(in: controls), with: nil), hit is UIControl { return }
        setControls(visible: controls.alpha < 0.5)
    }

    /// Double toucher à gauche / à droite : recule / avance de 10 secondes.
    @objc private func doubleTapped(_ g: UITapGestureRecognizer) {
        let x = g.location(in: view).x
        if x < view.bounds.width / 3 { jump(-10) } else if x > view.bounds.width * 2 / 3 { jump(10) }
    }

    @objc private func scrubStart() { scrubbing = true; hideTimer?.invalidate() }

    @objc private func scrubMove() {
        let duration = self.duration()
        guard duration > 0 else { return }
        let position = Double(slider.value) * duration
        elapsedLabel.text = format(position)
        remainingLabel.text = "−" + format(duration - position)
    }

    @objc private func scrubEnd() {
        scrubbing = false
        if player.isSeekable { player.position = slider.value }
        scheduleHide()
    }

    private func setControls(visible: Bool) {
        if visible { updateMuteIcon(); brightnessSlider.value = UIScreen.main.brightness }
        UIView.animate(withDuration: 0.25) {
            self.controls.alpha = visible ? 1 : 0
            self.updateFloating(controlsVisible: visible)
        }
        if visible { scheduleHide() } else { hideTimer?.invalidate() }
    }

    /// Boutons posés au-dessus des commandes : « Épisode suivant » à la fin (commandes masquées), « Passer l'intro ».
    private func updateFloating(controlsVisible: Bool) {
        nextFloat.alpha = !waitingForNext && options.hasNext && nearEnd && !controlsVisible ? 1 : 0
        skipIntroButton.alpha = !waitingForNext && introShown && !introSkipped ? 1 : 0
    }

    private func scheduleHide() {
        hideTimer?.invalidate()
        hideTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in
            guard let self = self, self.player.isPlaying, !self.scrubbing else { return }
            self.setControls(visible: false)
        }
    }

    // MARK: - Événements de VLC

    func mediaPlayerStateChanged(_ aNotification: Notification) {
        onMain { self.stateChanged() }
    }

    func mediaPlayerTimeChanged(_ aNotification: Notification) {
        onMain { self.timeChanged() }
    }

    private func stateChanged() {
        guard !finished else { return }
        switch player.state {
        case .opening, .buffering:
            if !player.isPlaying { spinner.startAnimating() }
        case .playing:
            // démarrée pendant que l'iPad est verrouillé (chargement, épisode suivant, reprise) : en pause
            if inBackground { player.pause(); userPaused = true }
            spinner.stopAnimating()
            reconnecting = false
            pausedSince = nil
            if !tracksApplied { applyTracks() }
            if audioDelay != 0 { player.currentAudioPlaybackDelay = audioDelay }
            if !hasPlayed {
                hasPlayed = true
                scheduleHide()  // le flux a pu mettre plus de 4 s à démarrer
            }
        case .ended where !options.live && hasPlayed && (lastDuration <= 0 || lastPosition >= lastDuration - max(30, lastDuration * 0.02)):
            // vraie fin de la vidéo, après une vraie lecture (un flux refusé d'emblée n'est pas « vu » et
            // n'enchaîne pas l'épisode suivant : il est traité plus bas comme une erreur). Seulement dans les
            // 30 dernières secondes : une coupure réseau à 1 h 50 d'un film de 2 h donne aussi « terminé », et
            // doit se reconnecter (plus bas) au lieu de marquer le film comme vu
            close(eof: true, error: nil)
        case .ended, .stopped, .error:
            // le direct ne se termine pas tout seul, et nous n'arrêtons jamais VLC sans passer par close() :
            // c'est la connexion qui a lâché (avant play(), l'état « arrêté » est seulement l'état de départ ;
            // pendant une reconnexion, remplacer la vidéo peut aussi le produire)
            guard started else { break }
            if player.state == .stopped && reconnecting { break }
            connectionLost(error: player.state == .error)
        case .paused:
            if pausedSince == nil { pausedSince = Date() }
        default:
            break
        }
        let name = player.isPlaying ? "pause.fill" : "play.fill"
        playButton.setImage(symbol(name, 52), for: .normal)
        if !player.isPlaying && player.state == .paused { setControls(visible: true) }
    }

    private func timeChanged() {
        guard !finished else { return }
        spinner.stopAnimating()
        let position = self.position(), duration = self.duration()
        if duration > 0 { lastPosition = position; lastDuration = duration }
        // fin d'épisode : « Épisode suivant » reste affiché et se remplit ; plein = fin, l'épisode suivant démarre
        let left = duration - position
        let near = options.hasNext && duration > 0 && left <= NovaNextPill.countdown
        let fill = near && options.autoNext ? CGFloat(1 - left / NovaNextPill.countdown) : 0
        nextButton.fill = fill
        nextFloat.fill = fill
        let intro = skipIntroEnabled && options.episode && duration > 0 && position < 300
        if near != nearEnd || intro != introShown {
            nearEnd = near
            introShown = intro
            UIView.animate(withDuration: 0.25) { self.updateFloating(controlsVisible: self.controls.alpha > 0.5) }
        }
        if !scrubbing && duration > 0 {
            slider.value = Float(position / duration)
            elapsedLabel.text = format(position)
            remainingLabel.text = "−" + format(max(0, duration - position))
        }
        if Date().timeIntervalSince(lastReport) >= 5 {
            lastReport = Date()
            if duration > 0 { onProgress?(position, duration) }
        }
    }

    // MARK: - Connexion coupée

    private func connectionLost(error: Bool) {
        // rien n'a encore été lu : le flux est indisponible, inutile d'insister
        guard hasPlayed else {
            return close(eof: false, error: NovaMessages.playFailed)
        }
        if Date().timeIntervalSince(lastReconnect) > 60 { reconnects = 0 }
        guard reconnects < 3 else {
            return close(eof: false, error: L("connection_lost"))
        }
        if userPaused {
            // en pause : on reprendra quand on appuiera sur lecture
            needsReconnect = true
            spinner.stopAnimating()
            return
        }
        reconnect()
    }

    /// Connexion coupée : la vidéo est rouverte (3 essais par minute au plus, voir connectionLost).
    private func reconnect() {
        reconnects += 1
        lastReconnect = Date()
        reopen(at: lastPosition)
    }

    /// Rouvre la vidéo là où elle en était (le direct reprend en direct).
    private func reopen(at: Double) {
        reconnecting = true
        needsReconnect = false
        pausedSince = nil
        spinner.startAnimating()
        player.media = makeMedia(startAt: options.live ? 0 : at)
        player.play()
    }

    // MARK: - Fin et enchaînement

    /// Fin d'une vidéo. Pour un épisode suivi d'un autre, le lecteur reste ouvert : load() lance le suivant.
    func close(eof: Bool, error: String?, next: Bool = false, goto: String? = nil) {
        guard !finished else { return }
        finished = true
        hideTimer?.invalidate()
        // vidéo terminée : on la marque comme vue jusqu'au bout
        let duration = lastDuration, position = eof ? lastDuration : lastPosition
        player.delegate = nil
        player.stop()
        // épisode suivant, ou épisode choisi dans « Épisodes » : le lecteur reste ouvert et l'attend
        // (même règle que sur Android ; « Épisodes » n'existe pas pour le direct)
        let keepOpen = error == nil && presentingViewController != nil && !closedForGood
            && (goto != nil || (options.hasNext && !options.live && (next || (eof && options.autoNext))))
        if keepOpen { beginWaitingForNext() }
        // signalé tout de suite (avec la vraie position), même si une autre lecture remplace celle-ci
        onFinish?(Finish(position: position, duration: duration, eof: eof, next: next, error: error, goto: goto))
        if !keepOpen { dismissForGood() }
    }

    /// Ferme pour de bon, y compris pendant l'attente de l'épisode suivant.
    func closeForGood() {
        if !finished { close(eof: false, error: nil) } else { dismissForGood() }
    }

    private func beginWaitingForNext() {
        waitingForNext = true
        waitingSince = Date()
        nearEnd = false
        introShown = false
        setControls(visible: false)
        spinner.startAnimating()
        waitingLabel.isHidden = false
        // si l'épisode suivant n'arrive pas, on rend la main
        waitTimer = Timer.scheduledTimer(withTimeInterval: 10, repeats: false) { [weak self] _ in self?.dismissForGood() }
    }

    /// Épisode suivant, dans le même lecteur.
    func load(_ newOptions: Options) {
        waitTimer?.invalidate()
        waitTimer = nil
        waitingForNext = false
        // nouvel épisode : compteur des sauts remis à zéro (un toucher affiche les commandes, pas un saut)
        seekCountTimer?.invalidate()
        seekCount = 0
        backCount.isHidden = true
        forwardCount.isHidden = true
        waitingLabel.isHidden = true
        options = newOptions
        finished = false
        hasPlayed = false
        lastPosition = 0
        lastDuration = 0
        lastReport = .distantPast
        nearEnd = false
        introShown = false
        introSkipped = false
        chosenAudio = nil
        chosenSub = nil
        reconnects = 0
        reconnecting = false
        userPaused = false
        needsReconnect = false
        pausedSince = nil
        titleLabel.text = options.title
        subtitleLabel.text = options.subtitle
        applyTexts()
        nextButton.isHidden = !options.hasNext
        updateEpisodesButton()
        nextButton.fill = 0
        nextFloat.fill = 0
        slider.value = 0
        elapsedLabel.text = "--:--"
        remainingLabel.text = "--:--"
        UIApplication.shared.isIdleTimerDisabled = true
        spinner.startAnimating()
        player.delegate = self
        player.media = makeMedia(startAt: options.startAt)
        player.play()
        setControls(visible: true)  // le titre du nouvel épisode, quelques secondes
    }

    private func dismissForGood() {
        guard !closedForGood else { return }
        closedForGood = true
        restoreBrightness()
        waitTimer?.invalidate()
        waitTimer = nil
        sleepTimer?.invalidate()
        sleepTimer = nil
        waitingForNext = false
        volumeObservation = nil
        if let o = backgroundObserver { NotificationCenter.default.removeObserver(o) }
        backgroundObserver = nil
        if let o = foregroundObserver { NotificationCenter.default.removeObserver(o) }
        foregroundObserver = nil
        if let o = routeObserver { NotificationCenter.default.removeObserver(o) }
        routeObserver = nil
        UIApplication.shared.isIdleTimerDisabled = false
        if presentingViewController != nil {
            dismiss(animated: true) { [weak self] in self?.onClosed?() }
        } else {
            onClosed?()
        }
    }

    private func position() -> Double { Double(player.time.intValue) / 1000 }
    private func duration() -> Double { Double(player.media?.length.intValue ?? 0) / 1000 }

    private func format(_ seconds: Double) -> String {
        let s = Int(max(0, seconds.isFinite ? seconds : 0))
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }

    private func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread { work() } else { DispatchQueue.main.async(execute: work) }
    }
}

/// Barre de volume du système (elle seule peut régler le volume de l'iPad, comme les touches) :
/// centrée verticalement — iOS la colle en haut de sa zone — et aux couleurs du lecteur.
private final class CenteredVolumeView: MPVolumeView {
    private var styled = false

    override func layoutSubviews() {
        super.layoutSubviews()
        for case let bar as UISlider in subviews {
            bar.center.y = bounds.midY
            guard !styled else { continue }
            styled = true
            bar.minimumTrackTintColor = .white
            bar.maximumTrackTintColor = UIColor.white.withAlphaComponent(0.3)
            bar.setThumbImage(UIGraphicsImageRenderer(size: CGSize(width: 12, height: 12)).image { _ in
                UIColor.white.setFill()
                UIBezierPath(ovalIn: CGRect(x: 1, y: 1, width: 10, height: 10)).fill()
            }, for: .normal)
        }
    }
}

/// « Épisode suivant » : pastille blanche ; à la fin d'un épisode, elle devient sombre et se remplit de blanc
/// (compte à rebours), puis l'épisode suivant démarre. La même sur PC et Android.
final class NovaNextPill: UIControl {
    /// durée du compte à rebours, en secondes avant la fin
    static let countdown = 20.0

    private let fillView = UIView()
    private let label = UILabel()
    private let icon = UIImageView()

    /// 0 = bouton normal ; de 0 à 1 = compte à rebours
    var fill: CGFloat = 0 {
        didSet { if fill != oldValue { update(); setNeedsLayout() } }
    }

    override var isHighlighted: Bool { didSet { alpha = isHighlighted ? 0.75 : 1 } }

    init() {
        super.init(frame: .zero)
        layer.cornerRadius = 22
        clipsToBounds = true
        fillView.isUserInteractionEnabled = false
        addSubview(fillView)
        label.font = .systemFont(ofSize: 16, weight: .semibold)
        icon.image = UIImage(systemName: "forward.end.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold))
        let row = UIStackView(arrangedSubviews: [label, icon])
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 8
        row.isUserInteractionEnabled = false
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 11),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -11),
        ])
        isAccessibilityElement = true
        accessibilityTraits = .button
        applyText()
        update()
    }

    /// « Épisode suivant » dans la langue de l'application.
    func applyText() {
        let text = L(previousChannel ? "prev_channel" : "next")
        label.text = text
        accessibilityLabel = text
        icon.image = UIImage(systemName: previousChannel ? "arrow.counterclockwise" : "forward.end.fill",
                             withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold))
    }

    /// direct : la pastille sert de « Chaîne précédente » (dernière autre chaîne regardée)
    var previousChannel = false {
        didSet { if previousChannel != oldValue { applyText() } }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) non utilisé") }

    /// Le toucher est pour la pastille seule : un détecteur de toucher posé plus haut (celui du lecteur d'Apple,
    /// qui affiche ses commandes, ou celui de VLC) ne doit pas le prendre et annuler « Épisode suivant ».
    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        if gestureRecognizer.view !== self && gestureRecognizer is UITapGestureRecognizer { return false }
        return super.gestureRecognizerShouldBegin(gestureRecognizer)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        fillView.frame = CGRect(x: 0, y: 0, width: bounds.width * min(1, max(0, fill)), height: bounds.height)
    }

    private func update() {
        let counting = fill > 0
        backgroundColor = counting ? UIColor(white: 0.11, alpha: 0.85) : .white
        fillView.backgroundColor = UIColor.white.withAlphaComponent(0.38)
        fillView.isHidden = !counting
        label.textColor = counting ? .white : .black
        icon.tintColor = counting ? .white : .black
    }
}

/// Curseur vertical de la luminosité, comme celui du volume : toucher n'importe où dessus règle la valeur à
/// cette hauteur, puis elle suit le doigt, sans délai de reconnaissance de geste.
final class NovaVerticalSlider: UIControl {
    var value: CGFloat = 0.5 {
        didSet {
            value = min(1, max(0, value))
            setNeedsLayout()
        }
    }
    private let fill = UIView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor.white.withAlphaComponent(0.3)
        layer.cornerRadius = 22
        clipsToBounds = true
        fill.backgroundColor = .white
        fill.isUserInteractionEnabled = false
        addSubview(fill)
        isAccessibilityElement = true
        accessibilityTraits = .adjustable
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) non utilisé") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let h = bounds.height * value
        fill.frame = CGRect(x: 0, y: bounds.height - h, width: bounds.width, height: h)
    }

    private func follow(_ touch: UITouch) {
        value = 1 - touch.location(in: self).y / max(1, bounds.height)
        layoutIfNeeded()
        sendActions(for: .valueChanged)
    }

    override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool { follow(touch); return true }
    override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool { follow(touch); return true }
    override func accessibilityIncrement() { value += 0.1; sendActions(for: .valueChanged) }
    override func accessibilityDecrement() { value -= 0.1; sendActions(for: .valueChanged) }
}

/// Messages communs aux lecteurs de l'iPad (les mêmes que sur PC et Android).
enum NovaMessages {
    static var playFailed: String { L("play_failed") }
}

/// Nom de piste lisible, comme sur PC et Android : « Français », « Anglais · Commentaires », « Sous-titres codés 1 »…
/// VLC donne des noms du type « Track 1 - [English] ».
func novaTrackLabel(_ raw: String?, id: Int32) -> String {
    // langue de la piste (nom anglais donné par VLC, ou code) → clé de son nom dans NovaText
    let langs: [String: String] = [
        "english": "lang_en", "french": "lang_fr", "german": "lang_de", "spanish": "lang_es", "italian": "lang_it",
        "portuguese": "lang_pt", "dutch": "lang_nl", "arabic": "lang_ar", "turkish": "lang_tr", "japanese": "lang_ja",
        "russian": "lang_ru", "polish": "lang_pl", "chinese": "lang_zh", "korean": "lang_ko", "swedish": "lang_sv",
        "danish": "lang_da", "norwegian": "lang_no", "finnish": "lang_fi", "greek": "lang_el", "hebrew": "lang_he",
        "hindi": "lang_hi", "romanian": "lang_ro", "hungarian": "lang_hu", "czech": "lang_cs",
        "fr": "lang_fr", "fre": "lang_fr", "fra": "lang_fr", "en": "lang_en", "eng": "lang_en",
        "de": "lang_de", "ger": "lang_de", "deu": "lang_de", "es": "lang_es", "spa": "lang_es",
        "it": "lang_it", "ita": "lang_it", "pt": "lang_pt", "por": "lang_pt", "ar": "lang_ar", "ara": "lang_ar",
    ]
    guard var title = raw?.trimmingCharacters(in: .whitespaces), !title.isEmpty else { return L("track") + " \(id)" }
    var lang: String?
    if title.hasSuffix("]"), let open = title.range(of: " - [", options: .backwards) {
        lang = String(title[open.upperBound..<title.index(before: title.endIndex)])
        title = String(title[..<open.lowerBound]).trimmingCharacters(in: .whitespaces)
    }
    let lower = title.lowercased()
    if lower.hasPrefix("closed captions") { return L("cc") + title.dropFirst("closed captions".count) }
    if lower.range(of: "^(track|piste)\\s*\\d+$", options: .regularExpression) != nil { title = "" }
    guard let code = lang else { return title.isEmpty ? L("track") + " \(id)" : title }
    let name = langs[code.lowercased()].map { L($0) } ?? code
    if title.isEmpty || lower.contains(code.lowercased()) || lower.contains(name.lowercased()) { return name }
    return "\(name) · \(title)"
}

/// Textes des lecteurs de l'iPad, en français et en anglais : langue de l'application (option « uiLang »),
/// sinon celle de l'appareil. Mêmes clés que sur PC (nova-osc.lua) et Android (strings.xml) quand c'est possible.
enum NovaText {
    /// langue des lecteurs : « fr » ou « en » (choisie à chaque lecture, sur le fil principal)
    static var lang: String = NovaText.resolve(nil)

    /// « fr » ou « en » ; autre chose ou rien : la langue de l'appareil (français, sinon anglais)
    static func resolve(_ value: String?) -> String {
        if let v = value, v == "fr" || v == "en" { return v }
        let device = Locale.preferredLanguages.first ?? ""
        return device.hasPrefix("fr") ? "fr" : "en"
    }

    static let table: [String: [String: String]] = [
        "fr": [
            "close": "Fermer",
            "brightness": "Luminosité",
            "mute": "Couper le son",
            "unmute": "Remettre le son",
            "tracks": "Audio et sous-titres",
            "audio": "Audio",
            "subtitles": "Sous-titres",
            "subs_off": "Désactivés",
            "live": "EN DIRECT",
            "next": "Épisode suivant",
            "next_waiting": "Épisode suivant…",
            "prev_channel": "Chaîne précédente",
            "episodes": "Épisodes",
            "season": "Saison %d",
            "audio_delay": "Décalage du son",
            "sleep": "Minuterie de veille",
            "sleep_off": "Désactivée",
            "sleep_in": "Arrêt dans %d min",
            "minutes": "%d min",
            "skip_intro": "Passer l'intro",
            "track": "Piste",
            "cc": "Sous-titres codés",
            "play_failed": "Impossible de lire ce flux : il est peut-être indisponible, ou ton abonnement est déjà utilisé sur un autre appareil.",
            "connection_lost": "La lecture s'est interrompue : la connexion au serveur a été perdue.",
            "play_refused": "Lien de lecture refusé",
            "open_failed": "Impossible d'ouvrir le lecteur",
            "apple_player": "lecteur Apple",
            "keychain_bad_key": "Clé de trousseau invalide",
            "keychain_unreadable": "Trousseau illisible",
            "missing_value": "Valeur manquante",
            "keychain_unavailable": "Trousseau indisponible",
            "lang_en": "Anglais", "lang_fr": "Français", "lang_de": "Allemand", "lang_es": "Espagnol",
            "lang_it": "Italien", "lang_pt": "Portugais", "lang_nl": "Néerlandais", "lang_ar": "Arabe",
            "lang_tr": "Turc", "lang_ja": "Japonais", "lang_ru": "Russe", "lang_pl": "Polonais",
            "lang_zh": "Chinois", "lang_ko": "Coréen", "lang_sv": "Suédois", "lang_da": "Danois",
            "lang_no": "Norvégien", "lang_fi": "Finnois", "lang_el": "Grec", "lang_he": "Hébreu",
            "lang_hi": "Hindi", "lang_ro": "Roumain", "lang_hu": "Hongrois", "lang_cs": "Tchèque",
        ],
        "en": [
            "close": "Close",
            "brightness": "Brightness",
            "mute": "Mute",
            "unmute": "Unmute",
            "tracks": "Audio and subtitles",
            "audio": "Audio",
            "subtitles": "Subtitles",
            "subs_off": "Off",
            "live": "LIVE",
            "next": "Next episode",
            "next_waiting": "Next episode…",
            "prev_channel": "Previous channel",
            "episodes": "Episodes",
            "season": "Season %d",
            "audio_delay": "Audio delay",
            "sleep": "Sleep timer",
            "sleep_off": "Off",
            "sleep_in": "Stops in %d min",
            "minutes": "%d min",
            "skip_intro": "Skip intro",
            "track": "Track",
            "cc": "Closed captions",
            "play_failed": "Unable to play this stream: it may be unavailable, or your subscription is already in use on another device.",
            "connection_lost": "Playback stopped: the connection to the server was lost.",
            "play_refused": "Playback link refused",
            "open_failed": "Unable to open the player",
            "apple_player": "Apple player",
            "keychain_bad_key": "Invalid keychain key",
            "keychain_unreadable": "Keychain unreadable",
            "missing_value": "Missing value",
            "keychain_unavailable": "Keychain unavailable",
            "lang_en": "English", "lang_fr": "French", "lang_de": "German", "lang_es": "Spanish",
            "lang_it": "Italian", "lang_pt": "Portuguese", "lang_nl": "Dutch", "lang_ar": "Arabic",
            "lang_tr": "Turkish", "lang_ja": "Japanese", "lang_ru": "Russian", "lang_pl": "Polish",
            "lang_zh": "Chinese", "lang_ko": "Korean", "lang_sv": "Swedish", "lang_da": "Danish",
            "lang_no": "Norwegian", "lang_fi": "Finnish", "lang_el": "Greek", "lang_he": "Hebrew",
            "lang_hi": "Hindi", "lang_ro": "Romanian", "lang_hu": "Hungarian", "lang_cs": "Czech",
        ],
    ]
}

/// Texte dans la langue des lecteurs (NovaText.lang), ou dans une langue précise.
func L(_ key: String, lang: String? = nil) -> String {
    NovaText.table[lang ?? NovaText.lang]?[key] ?? NovaText.table["fr"]?[key] ?? key
}
