// Coco IPTV — lecteur vidéo de l'iPad. Deux moteurs :
// - le lecteur officiel d'Apple (AVPlayerViewController) : AirPlay, image dans l'image, HDR ; MP4 et direct HLS ;
// - VLC (NovaVLCPlayer.swift) : tout le reste (MKV, AVI, direct .ts…), et en secours si Apple n'y arrive pas.
// L'interface (JavaScript) l'appelle via le plugin « NovaPlayer » et reçoit la progression et la fin.
import AVKit
import Capacitor
import MediaPlayer
import UIKit

/// Contrôleur principal : celui de Capacitor, avec en plus l'enregistrement des plugins de Coco IPTV.
class MainViewController: CAPBridgeViewController {
    // l'interface est sombre : heure et batterie en blanc ; les lecteurs plein écran masquent la barre eux-mêmes
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NovaPlayerPlugin())
        bridge?.registerPluginInstance(NovaKeychainPlugin())
        bridge?.registerPluginInstance(NovaDownloadsPlugin())
        // demandes au serveur IPTV et affiches : redirections contrôlées, jamais vers le réseau local (NovaDownloads.swift)
        URLProtocol.registerClass(NovaApiGuard.self)
    }
}

@objc(NovaPlayerPlugin)
public class NovaPlayerPlugin: CAPPlugin, CAPBridgedPlugin, AVPlayerViewControllerDelegate {
    public let identifier = "NovaPlayerPlugin"
    public let jsName = "NovaPlayer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    // lecteur d'Apple
    private var player: AVPlayer?
    private var controller: AVPlayerViewController?
    private var timeObserver: Any?
    private var statusObservation: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?
    private var backgroundObserver: NSObjectProtocol?
    private var reachedEnd = false
    private var readyToPlay = false
    private var nextRequested = false
    /// lecteur d'Apple : bouton « Épisodes » posé par-dessus, masqué quelques secondes après le dernier toucher
    private var episodesButton: UIButton?
    private var episodesHideTimer: Timer?
    /// épisode choisi avec ce bouton, signalé à la fermeture
    private var gotoEpisode: String?
    private var nextButton: NovaNextPill?
    private var lastReport = Date.distantPast
    private var inPictureInPicture = false
    // VLC
    private var vlc: NovaVLCPlayerController?
    private var vlcOptions: NovaVLCPlayerController.Options?

    private var sid = ""
    private var ended = false

    // MARK: - API appelée par l'interface

    @objc func play(_ call: CAPPluginCall) {
        let web = { (key: String) -> URL? in
            guard let raw = call.getString(key), let url = URL(string: raw),
                  let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
            return url
        }
        // langue de l'application (« fr » ou « en ») ; absente : celle de l'appareil
        let uiLang = NovaText.resolve(call.getString("uiLang"))
        let webApple = web("appleUrl")
        guard let webVlc = web("vlcUrl") else {
            call.reject(L("play_refused", lang: uiLang))
            return
        }
        // film ou épisode téléchargé : le fichier gardé sur l'iPad (trouvé ici par son identifiant, NovaDownloads.swift)
        let local = NovaDownloadStore.shared.localFile(call.getString("localId"))
        let vlcUrl = local ?? webVlc
        let appleUrl = webApple == nil ? nil : (local ?? webApple)
        let title = call.getString("title") ?? "Coco IPTV"
        let subtitle = call.getString("subtitle") ?? ""
        let startAt = call.getDouble("startAt") ?? 0
        let newSid = call.getString("sid") ?? UUID().uuidString
        // épisodes de la série (bouton « Épisodes ») : identifiant, saison et « 3. Titre », affichés comme du texte
        let episodes: [NovaEpisode] = (call.getArray("episodes") ?? []).prefix(3000).compactMap { item in
            guard let o = item as? JSObject, let id = o["id"] as? String, !id.isEmpty, id.count <= 40 else { return nil }
            let raw = o["season"]
            // numéro venu du serveur : borné (un nombre énorme ferait planter l'affichage)
            let season = max(0, min(9999, (raw as? Int) ?? (raw as? NSNumber)?.intValue ?? 1))
            let label = String((o["label"] as? String ?? id).prefix(200))
            return NovaEpisode(id: id, season: season, label: label)
        }
        let options = NovaVLCPlayerController.Options(
            url: vlcUrl, title: title, subtitle: subtitle, startAt: startAt,
            live: call.getBool("live") ?? false,
            audioLanguages: call.getString("audioLanguages") ?? "",
            subtitleLanguages: call.getString("subtitleLanguages") ?? "none",
            hasNext: call.getBool("hasNext") ?? false,
            episode: call.getBool("episode") ?? false,
            autoNext: call.getBool("autoNext") ?? true,
            episodes: episodes,
            currentEpisode: call.getString("currentEpisode") ?? "")

        DispatchQueue.main.async {
            NovaText.lang = uiLang  // textes des lecteurs (lus sur le fil principal)
            // épisode suivant : VLC est resté ouvert et le lit directement, sans revenir à la fiche
            if appleUrl == nil, !options.live, let vc = self.vlc, vc.waitingForNext {
                self.sid = newSid
                self.ended = false
                self.attach(vc)
                vc.load(options)
                call.resolve(["engine": "VLC"])
                return
            }
            self.stopAll()  // une seule lecture à la fois
            self.sid = newSid
            self.ended = false
            guard self.bridge?.viewController != nil else {
                call.reject(L("open_failed"))
                return
            }
            // lecture en arrière-plan / image dans l'image : session audio « lecture vidéo »
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
            try? AVAudioSession.sharedInstance().setActive(true)

            if let appleUrl = appleUrl {
                self.vlcOptions = options  // secours si le lecteur d'Apple refuse le flux
                self.startApple(url: appleUrl, options: options)
                call.resolve(["engine": L("apple_player")])
            } else {
                self.startVLC(options)
                call.resolve(["engine": "VLC"])
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let vlc = self.vlc { vlc.closeForGood() } else { self.closeApple() }
            call.resolve()
        }
    }

    /// Arrête la lecture en cours sans animation (une nouvelle va commencer).
    private func stopAll() {
        vlc?.closeForGood()  // signale la fin avec la position atteinte
        vlc = nil
        if let vc = controller, vc.presentingViewController != nil { vc.dismiss(animated: false) }
        finishApple(error: nil)
        vlcOptions = nil
    }

    // MARK: - VLC

    private func startVLC(_ options: NovaVLCPlayerController.Options) {
        let vc = NovaVLCPlayerController(options: options)
        attach(vc)
        vlc = vc
        show(vc)
    }

    /// Relie le lecteur VLC à la lecture en cours (sid) : progression, fin, fermeture.
    private func attach(_ vc: NovaVLCPlayerController) {
        let sid = self.sid
        vc.onProgress = { [weak self] position, duration in
            self?.notifyListeners("progress", data: ["sid": sid, "position": position, "duration": duration])
        }
        vc.onFinish = { [weak self] f in
            guard let self = self, self.sid == sid else { return }
            if let error = f.error { self.notifyListeners("error", data: ["sid": sid, "message": error]) }
            self.emitExit(position: f.position, duration: f.duration, eof: f.eof, next: f.next, goto: f.goto)
        }
        vc.onClosed = { [weak self, weak vc] in
            guard let self = self, let vc = vc, self.vlc === vc else { return }
            self.vlc = nil
            self.releaseAudioSession()
        }
    }

    /// Affiche un lecteur. Un lecteur encore à l'écran (passage en secours, lecture suivante) est d'abord retiré ;
    /// pendant une animation d'ouverture ou de fermeture, on réessaie juste après.
    private func show(_ vc: UIViewController, then completion: (() -> Void)? = nil) {
        guard let host = bridge?.viewController, vc === vlc || vc === controller, host.presentedViewController !== vc else { return }
        guard let presented = host.presentedViewController else { return host.present(vc, animated: true, completion: completion) }
        if presented.isBeingPresented || presented.isBeingDismissed {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in self?.show(vc, then: completion) }
            return
        }
        presented.dismiss(animated: false) { host.present(vc, animated: true, completion: completion) }
    }

    /// goto : épisode choisi avec « Épisodes » ; l'application l'envoie aussitôt au lecteur
    private func emitExit(position: Double, duration: Double, eof: Bool, next: Bool = false, goto: String? = nil) {
        guard !ended else { return }
        ended = true
        var data: [String: Any] = ["sid": sid, "position": position, "duration": duration, "eof": eof, "next": next]
        if let goto = goto { data["goto"] = goto }
        notifyListeners("exit", data: data)
    }

    // MARK: - Lecteur d'Apple

    private func startApple(url: URL, options: NovaVLCPlayerController.Options) {
        reachedEnd = false
        readyToPlay = false
        nextRequested = false
        gotoEpisode = nil
        inPictureInPicture = false
        let startAt = options.startAt

        let item = AVPlayerItem(url: url)
        if #available(iOS 16.0, *) { item.externalMetadata = metadata(title: options.title, subtitle: options.subtitle) }
        let player = AVPlayer(playerItem: item)
        player.allowsExternalPlayback = true  // AirPlay
        self.player = player

        statusObservation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
            DispatchQueue.main.async {
                guard let self = self, self.player?.currentItem === item else { return }
                if item.status == .readyToPlay && !self.readyToPlay {
                    self.readyToPlay = true
                    self.selectLanguages(item, options)
                    // reprise : le saut n'est possible qu'une fois la vidéo prête (avant, iOS peut fermer l'app)
                    if startAt > 1, let player = self.player {
                        player.seek(to: CMTime(seconds: startAt, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { _ in
                            player.play()
                        }
                    }
                }
                if item.status == .failed { self.appleFailed() }
            }
        }
        // fin naturelle de la vidéo
        // iPad verrouillé ou app quittée : pause, sauf si la vidéo continue en image dans l'image ou sur la TV (AirPlay)
        backgroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { [weak self] _ in
            // l'image dans l'image démarre en même temps que le passage en arrière-plan : on la laisse s'ouvrir
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                guard let self = self, !self.inPictureInPicture, self.player?.isExternalPlaybackActive != true else { return }
                self.player?.pause()
            }
        }
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
        ) { [weak self] _ in
            guard let self = self else { return }
            self.reachedEnd = true
            self.closeApple()
        }
        // progression toutes les 5 secondes (pour « Continuer à regarder ») ; « Épisode suivant » à la fin, qui se remplit
        lastReport = Date.distantPast
        // direct avec le lecteur d'Apple : pas de « Chaîne précédente » (la pastille n'apparaît qu'en fin de vidéo)
        nextButton = options.hasNext && !options.live ? makeNextButton() : nil
        timeObserver = player.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 1, preferredTimescale: 1), queue: .main
        ) { [weak self] _ in
            guard let self = self, let (position, duration) = self.appleTimes() else { return }
            if let button = self.nextButton {
                let left = duration - position
                let show: CGFloat = left <= NovaNextPill.countdown ? 1 : 0
                if button.alpha != show {
                    // au premier plan : les commandes du lecteur d'Apple, ajoutées après elle, ne la recouvrent pas
                    if show > 0 { button.superview?.bringSubviewToFront(button) }
                    UIView.animate(withDuration: 0.25) { button.alpha = show }
                }
                button.fill = show > 0 && options.autoNext ? CGFloat(1 - left / NovaNextPill.countdown) : 0
            }
            guard Date().timeIntervalSince(self.lastReport) >= 5 else { return }
            self.lastReport = Date()
            self.notifyListeners("progress", data: ["sid": self.sid, "position": position, "duration": duration])
        }

        let vc = AVPlayerViewController()
        vc.player = player
        vc.delegate = self
        vc.allowsPictureInPicturePlayback = true
        vc.canStartPictureInPictureAutomaticallyFromInline = true
        vc.modalPresentationStyle = .fullScreen
        controller = vc
        if let button = self.nextButton {
            // le lecteur d'Apple n'a pas de bouton « suivant » : pastille posée par-dessus, en bas à droite
            vc.view.addSubview(button)
            NSLayoutConstraint.activate([
                button.trailingAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
                button.bottomAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.bottomAnchor, constant: -110),
            ])
        }
        if options.hasEpisodes {
            // séries : « Épisodes » en haut à droite, sous les commandes du lecteur d'Apple ; un toucher l'affiche
            let button = makeEpisodesButton(options)
            vc.view.addSubview(button)
            NSLayoutConstraint.activate([
                button.trailingAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
                button.topAnchor.constraint(equalTo: vc.view.safeAreaLayoutGuide.topAnchor, constant: 76),
            ])
            let tap = UITapGestureRecognizer(target: self, action: #selector(appleViewTapped))
            tap.cancelsTouchesInView = false
            tap.delegate = self
            vc.view.addGestureRecognizer(tap)
            episodesButton = button
            scheduleEpisodesHide()
        }

        show(vc) {
            // avec une reprise, la lecture démarre après le saut (quand la vidéo est prête, voir plus haut)
            if startAt <= 1 { player.play() }
        }
    }

    /// Audio et sous-titres selon les Réglages, comme VLC, Android et le PC : audio dans la langue choisie
    /// (celle de l'appareil par défaut), aucun sous-titre au départ sauf si une langue est choisie.
    private func selectLanguages(_ item: AVPlayerItem, _ options: NovaVLCPlayerController.Options) {
        func codes(_ list: String) -> [String] { list.split(separator: ",").map { String($0) } }
        let audio = codes(options.audioLanguages)
        if !audio.isEmpty, let group = item.asset.mediaSelectionGroup(forMediaCharacteristic: .audible) {
            let found = AVMediaSelectionGroup.mediaSelectionOptions(from: group.options, filteredAndSortedAccordingToPreferredLanguages: audio)
            if let first = found.first { item.select(first, in: group) }
        }
        if let group = item.asset.mediaSelectionGroup(forMediaCharacteristic: .legible) {
            if options.subtitleLanguages == "none" || options.subtitleLanguages.isEmpty {
                item.select(nil, in: group)
            } else {
                let found = AVMediaSelectionGroup.mediaSelectionOptions(from: group.options, filteredAndSortedAccordingToPreferredLanguages: codes(options.subtitleLanguages))
                if let first = found.first { item.select(first, in: group) }
            }
        }
    }

    /// Plus rien à l'écran : les autres apps (musique, podcast) peuvent reprendre leur son.
    private func releaseAudioSession() {
        guard player == nil, vlc == nil else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func makeNextButton() -> NovaNextPill {
        let button = NovaNextPill()
        button.translatesAutoresizingMaskIntoConstraints = false
        button.alpha = 0
        button.addTarget(self, action: #selector(appleNextTapped), for: .touchUpInside)
        return button
    }

    @objc private func appleNextTapped() {
        nextRequested = true
        closeApple()
    }

    private func makeEpisodesButton(_ options: NovaVLCPlayerController.Options) -> UIButton {
        let button = UIButton(type: .system)
        var c = UIButton.Configuration.filled()
        c.title = L("episodes")
        c.image = UIImage(systemName: "list.bullet")
        c.imagePadding = 8
        c.cornerStyle = .capsule
        c.baseBackgroundColor = UIColor.black.withAlphaComponent(0.55)
        c.baseForegroundColor = .white
        button.configuration = c
        button.translatesAutoresizingMaskIntoConstraints = false
        button.showsMenuAsPrimaryAction = true
        button.menu = UIMenu(children: novaEpisodesMenu(options.episodes, current: options.currentEpisode) { [weak self] id in
            self?.appleEpisodeChosen(id)
        })
        return button
    }

    /// Toucher sur la vidéo : « Épisodes » apparaît ou disparaît, comme les commandes du lecteur d'Apple.
    @objc private func appleViewTapped() {
        guard let button = episodesButton else { return }
        if button.alpha > 0 {
            setEpisodesButton(visible: false)
        } else {
            setEpisodesButton(visible: true)
            scheduleEpisodesHide()
        }
    }

    private func setEpisodesButton(visible: Bool) {
        guard let button = episodesButton else { return }
        // au premier plan : les commandes du lecteur d'Apple ne le recouvrent pas
        if visible { button.superview?.bringSubviewToFront(button) }
        UIView.animate(withDuration: 0.25) { button.alpha = visible ? 1 : 0 }
    }

    private func scheduleEpisodesHide() {
        episodesHideTimer?.invalidate()
        episodesHideTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in
            self?.setEpisodesButton(visible: false)
        }
    }

    /// Un autre épisode choisi : ce lecteur se ferme et l'application lance l'épisode.
    private func appleEpisodeChosen(_ id: String) {
        guard player != nil else { return }
        gotoEpisode = id
        closeApple()
    }

    /// Le lecteur d'Apple refuse le flux : avant le début de la lecture, on passe la main à VLC.
    private func appleFailed() {
        if !readyToPlay, let options = vlcOptions {
            vlcOptions = nil
            releaseApple()
            startVLC(options)
            return
        }
        closeApple(error: NovaMessages.playFailed)
    }

    /// Ferme le lecteur d'Apple. La fin est signalée tout de suite (avec la vraie position) : si on attendait
    /// la fin de l'animation, une lecture lancée entre-temps pourrait être arrêtée à sa place.
    private func closeApple(error: String? = nil) {
        let vc = controller
        finishApple(error: error)
        if let vc = vc, vc.presentingViewController != nil { vc.dismiss(animated: true) }
    }

    /// Signale la fin une seule fois et libère le lecteur d'Apple.
    private func finishApple(error: String?) {
        guard player != nil else { return }
        let (position, duration) = appleTimes() ?? (0, 0)
        let eof = reachedEnd && error == nil
        let next = nextRequested && error == nil
        let goto = error == nil ? gotoEpisode : nil
        releaseApple()
        if let error = error { notifyListeners("error", data: ["sid": sid, "message": error]) }
        emitExit(position: position, duration: duration, eof: eof, next: next, goto: goto)
        releaseAudioSession()
    }

    private func releaseApple() {
        if let observer = timeObserver { player?.removeTimeObserver(observer) }
        if let observer = endObserver { NotificationCenter.default.removeObserver(observer) }
        timeObserver = nil
        endObserver = nil
        if let o = backgroundObserver { NotificationCenter.default.removeObserver(o) }
        backgroundObserver = nil
        statusObservation = nil
        player?.pause()
        controller?.player = nil  // ferme aussi l'image dans l'image si elle est ouverte
        nextButton = nil
        episodesHideTimer?.invalidate()
        episodesHideTimer = nil
        episodesButton?.removeFromSuperview()
        episodesButton = nil
        gotoEpisode = nil
        player = nil
        controller = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    private func appleTimes() -> (Double, Double)? {
        guard let player = player, let item = player.currentItem else { return nil }
        let position = player.currentTime().seconds
        let duration = item.duration.seconds
        guard position.isFinite, duration.isFinite, duration > 0 else { return nil }
        return (position, duration)
    }

    private func metadata(title: String, subtitle: String) -> [AVMetadataItem] {
        func item(_ id: AVMetadataIdentifier, _ value: String) -> AVMetadataItem {
            let m = AVMutableMetadataItem()
            m.identifier = id
            m.value = value as NSString
            m.extendedLanguageTag = "und"
            return m
        }
        var items = [item(.commonIdentifierTitle, title)]
        if !subtitle.isEmpty { items.append(item(.iTunesMetadataTrackSubTitle, subtitle)) }
        return items
    }

    // MARK: - AVPlayerViewControllerDelegate

    /// L'utilisateur ferme le lecteur (bouton ✕ ou glissement vers le bas).
    public func playerViewController(_ playerViewController: AVPlayerViewController,
                                     willEndFullScreenPresentationWithAnimationCoordinator coordinator: UIViewControllerTransitionCoordinator) {
        _ = coordinator.animate(alongsideTransition: nil) { context in
            guard !context.isCancelled, !self.inPictureInPicture, playerViewController === self.controller else { return }
            self.finishApple(error: nil)
        }
    }

    public func playerViewControllerWillStartPictureInPicture(_ playerViewController: AVPlayerViewController) {
        inPictureInPicture = true
    }

    /// L'image dans l'image n'a pas pu s'ouvrir : le lecteur plein écran redevient le seul à l'écran.
    public func playerViewController(_ playerViewController: AVPlayerViewController, failedToStartPictureInPictureWithError error: Error) {
        inPictureInPicture = false
    }

    public func playerViewControllerDidStopPictureInPicture(_ playerViewController: AVPlayerViewController) {
        inPictureInPicture = false
        // image dans l'image fermée sans revenir au lecteur : la lecture est terminée
        if playerViewController.presentingViewController == nil, playerViewController === controller { finishApple(error: nil) }
    }

    /// Retour de l'image dans l'image vers le lecteur plein écran.
    public func playerViewController(_ playerViewController: AVPlayerViewController,
                                     restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        guard let host = bridge?.viewController, playerViewController.presentingViewController == nil else {
            completionHandler(true)
            return
        }
        host.present(playerViewController, animated: true) { completionHandler(true) }
    }
}

/// Lecteur d'Apple : un toucher sur « Épisodes » va au bouton, les autres aussi aux commandes du lecteur.
extension NovaPlayerPlugin: UIGestureRecognizerDelegate {
    public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let button = episodesButton, let view = touch.view else { return true }
        return !view.isDescendant(of: button)
    }

    public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                                  shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }
}

/// Trousseau d'iOS : mot de passe IPTV et clé TMDB, chiffrés par le système et jamais sauvegardés hors de l'iPad.
@objc(NovaKeychainPlugin)
public class NovaKeychainPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NovaKeychainPlugin"
    public let jsName = "NovaKeychain"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
    ]
    private let service = "io.github.t4emo.novaiptv"

    private func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
    }

    private func key(_ call: CAPPluginCall) -> String? {
        guard let key = call.getString("key"), !key.isEmpty, key.count <= 200 else {
            call.reject(L("keychain_bad_key"))
            return nil
        }
        return key
    }

    @objc func get(_ call: CAPPluginCall) {
        guard let key = key(call) else { return }
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return call.resolve(["value": NSNull()]) }
        guard status == errSecSuccess, let data = out as? Data, let value = String(data: data, encoding: .utf8) else {
            return call.reject(L("keychain_unreadable") + " (\(status))")
        }
        call.resolve(["value": value])
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let key = key(call) else { return }
        guard let value = call.getString("value"), let data = value.data(using: .utf8) else {
            return call.reject(L("missing_value"))
        }
        SecItemDelete(query(key) as CFDictionary)
        var q = query(key)
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(q as CFDictionary, nil)
        guard status == errSecSuccess else { return call.reject(L("keychain_unavailable") + " (\(status))") }
        call.resolve()
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let key = key(call) else { return }
        let status = SecItemDelete(query(key) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { return call.reject(L("keychain_unavailable") + " (\(status))") }
        call.resolve()
    }
}
