// Coco IPTV — téléchargements de l'iPad : films et épisodes gardés dans l'application, pour les regarder sans Internet.
// Mêmes règles que le PC (electron/downloads.cjs) et Android (NovaDownloads.java) :
// - seulement des formats vidéo, nom de fichier choisi ici (type, identifiant vérifié, format) ;
// - avant de télécharger, un « essai » lit les 380 premiers octets : le serveur doit envoyer un type vidéo, et le
//   début du fichier doit porter la signature d'une vidéo ; chaque redirection est vérifiée (jamais le réseau local,
//   sauf le serveur IPTV du profil). À la fin, le début du fichier reçu est vérifié à nouveau avant de le garder ;
// - le fichier n'est jamais ouvert autrement que par le lecteur vidéo ; taille limitée, place libre vérifiée ;
// - un seul téléchargement à la fois, en pause pendant une lecture. Le téléchargement continue quand l'application
//   est rangée (session d'arrière-plan d'iOS).
// Le lien (avec le mot de passe IPTV) reste en mémoire seulement : après un redémarrage, l'application le redonne.
import Capacitor
import Foundation
import UIKit

let novaDownloadFormats: Set<String> = ["mp4", "mkv", "avi", "m4v", "mov", "ts", "webm", "mpg", "mpeg", "wmv", "flv"]
let novaDownloadMaxBytes: Int64 = 20 * 1024 * 1024 * 1024
let novaDownloadMarginBytes: Int64 = 500 * 1024 * 1024
let novaSignatureBytes = 380
/// page d'erreur du serveur : lue jusque-là au plus
let novaErrorPageMaxBytes: Int64 = 1024 * 1024

// MARK: - Règles (les mêmes que src/lib/downloads.ts)

/// identifiant venu du serveur : lettres, chiffres, « _ » et « - », 64 au plus
func novaSafeId(_ s: String) -> Bool {
    guard !s.isEmpty, s.utf8.count <= 64 else { return false }
    return s.utf8.allSatisfy { c in (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c == 95 || c == 45 }
}

/// texte affiché (titre…) : sans caractères de contrôle, longueur limitée
func novaText(_ v: Any?, _ max: Int) -> String? {
    guard let s = v as? String else { return nil }
    var out = String.UnicodeScalarView()
    for u in s.unicodeScalars { out.append(u.value < 0x20 || u.value == 0x7f ? " " : u) }
    let t = String(out).trimmingCharacters(in: .whitespacesAndNewlines)
    return t.isEmpty ? nil : String(t.prefix(max))
}

func novaNumber(_ v: Any?, _ min: Int64, _ max: Int64) -> Int64? {
    guard let n = v as? NSNumber else { return nil }
    let d = n.doubleValue
    guard d.isFinite else { return nil }
    let i = Int64(d.rounded(.towardZero))
    return i >= min && i <= max ? i : nil
}

/// Le début du fichier est-il celui d'une vidéo ? (même liste que videoSignature)
func novaVideoSignature(_ b: [UInt8]) -> Bool {
    let n = b.count
    func at(_ i: Int, _ v: [UInt8]) -> Bool {
        guard i + v.count <= n else { return false }
        for k in 0..<v.count where b[i + k] != v[k] { return false }
        return true
    }
    func ascii(_ i: Int, _ s: String) -> Bool { at(i, Array(s.utf8)) }
    guard n >= 12 else { return false }
    // bloc MP4 ou MOV : 4 octets de taille puis son nom ; un programme ou une page web y donne une taille impossible
    let size = b[0..<4].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
    func box(_ name: String, _ sizes: ClosedRange<UInt32>) -> Bool { ascii(4, name) && sizes.contains(size) }
    // 0 : jusqu'à la fin du fichier ; 1 : taille écrite plus loin
    let mov = box("moov", 8...0x1fff_ffff) || box("free", 8...0x1fff_ffff) || box("wide", 8...0xffff)
        || box("mdat", 8...0x1fff_ffff) || box("mdat", 0...1)
    return mov || box("ftyp", 8...0xffff)
        || at(0, [0x1a, 0x45, 0xdf, 0xa3])
        || (ascii(0, "RIFF") && ascii(8, "AVI "))
        || (n >= 377 && b[0] == 0x47 && b[188] == 0x47 && b[376] == 0x47)
        || at(0, [0x00, 0x00, 0x01, 0xba])
        || at(0, [0x46, 0x4c, 0x56, 0x01])
        || at(0, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])
}

/// Le serveur envoie-t-il bien une vidéo ? (une page d'erreur HTML ou JSON est refusée)
func novaVideoContentType(_ type: String?) -> Bool {
    let t = (type ?? "").lowercased().split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
    if t.isEmpty { return true }
    return !(t.hasPrefix("text/") || t.contains("json") || t.contains("xml") || t.contains("html") || t.hasPrefix("image/"))
}

/// Réponse qui n'est pas le film (compte déjà utilisé, page d'erreur…) : souvent passager, le reçu reste valable.
func novaRefused(_ r: URLResponse?) -> Bool {
    guard let http = r as? HTTPURLResponse else { return false }
    return (http.statusCode != 200 && http.statusCode != 206) || !novaVideoContentType(http.value(forHTTPHeaderField: "Content-Type"))
}

func novaSpaceCheck(size: Int64, done: Int64, free: Int64?) -> String? {
    if size > novaDownloadMaxBytes { return "size" }
    if let free = free, size > 0, free - (size - done) < novaDownloadMarginBytes { return "space" }
    if let free = free, free < novaDownloadMarginBytes { return "space" }
    return nil
}

private func novaLocalV4(_ b: [UInt8]) -> Bool {
    guard b.count == 4 else { return true }
    let a = b[0], c = b[1]
    return a == 127 || a == 10 || a == 0 || (a == 172 && c >= 16 && c <= 31) || (a == 192 && c == 168) || (a == 169 && c == 254)
        || (a == 100 && c >= 64 && c <= 127) || a >= 224 || (a == 198 && (c == 18 || c == 19))
}

private func novaLocalV6(_ b: [UInt8]) -> Bool {
    guard b.count == 16 else { return true }
    if b[0..<15].allSatisfy({ $0 == 0 }) && (b[15] == 0 || b[15] == 1) { return true } // :: et ::1
    if b[0] & 0xfe == 0xfc || b[0] == 0xff { return true } // fc00::/7, multidiffusion
    if b[0] == 0xfe && (b[1] & 0xc0 == 0x80 || b[1] & 0xc0 == 0xc0) { return true } // fe80::/10, fec0::/10
    // adresse IPv4 cachée dans l'IPv6 (::ffff:…, NAT64 64:ff9b::/96, 6to4 2002::/16)
    if b[0..<10].allSatisfy({ $0 == 0 }) && b[10] == 0xff && b[11] == 0xff { return novaLocalV4(Array(b[12..<16])) }
    if b[0] == 0 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b { return novaLocalV4(Array(b[12..<16])) }
    if b[0] == 0x20 && b[1] == 0x02 { return novaLocalV4(Array(b[2..<6])) }
    return false
}

/// Ce nom désigne-t-il une machine du réseau local (adresse réelle comprise) ? Nom introuvable : refusé.
/// Bloquant (DNS) : jamais sur le fil principal.
func novaResolvesLocal(_ host: String) -> Bool {
    let h = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]."))
    if h.isEmpty || h == "localhost" || h.hasSuffix(".localhost") || h.hasSuffix(".local") { return true }
    var hints = addrinfo()
    hints.ai_family = AF_UNSPEC
    hints.ai_socktype = SOCK_STREAM
    var res: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(h, nil, &hints, &res) == 0, let first = res else { return true }
    defer { freeaddrinfo(first) }
    var p: UnsafeMutablePointer<addrinfo>? = first
    while let a = p {
        if let sa = a.pointee.ai_addr {
            if a.pointee.ai_family == AF_INET {
                let b = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { s in withUnsafeBytes(of: s.pointee.sin_addr) { Array($0) } }
                if novaLocalV4(b) { return true }
            } else if a.pointee.ai_family == AF_INET6 {
                let b = sa.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { s in withUnsafeBytes(of: s.pointee.sin6_addr) { Array($0) } }
                if novaLocalV6(b) { return true }
            }
        }
        p = a.pointee.ai_next
    }
    return false
}

/// Serveur et port d'une adresse : un autre service du même appareil n'est pas le serveur IPTV (comme `URL.host` sur PC).
func novaPlace(_ url: URL?) -> String? {
    guard let url = url, let host = url.host?.lowercased() else { return nil }
    return "\(host):\(url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80))"
}

// MARK: - Élément de la liste

final class NovaDownloadItem: Codable {
    var id = "", accountId = "", kind = "", streamId = "", ext = "", title = ""
    var subtitle: String?, image: String?, episodeTitle: String?
    var seriesId: Int64?, season: Int64?, episodeNum: Int64?
    var state = "queued", error: String?
    var done: Int64 = 0, size: Int64 = 0
    var addedAt: Double = 0
    /// nom du fichier, avec le profil (nil : ancien nom, jusqu'à la version 1.3.8)
    var file: String?
    /// lien du serveur : en mémoire seulement (jamais écrit sur le disque)
    var url: URL?

    enum CodingKeys: String, CodingKey {
        case id, accountId, kind, streamId, ext, title, subtitle, image, episodeTitle, seriesId, season, episodeNum, state, error, done, size, addedAt, file
    }

    init() {}

    /// Le profil fait partie du nom : deux fournisseurs peuvent donner le même numéro à deux films différents.
    var newName: String { "\(kind)-\(streamId)-\(accountId.prefix(8)).\(ext)" }
    /// Les films téléchargés jusqu'à la version 1.3.8 gardent leur ancien nom.
    var fileName: String { file ?? "\(kind)-\(streamId).\(ext)" }

    /// Demande vérifiée et nettoyée, ou nil si refusée (comme checkDownload).
    static func check(_ r: [String: Any]) -> NovaDownloadItem? {
        guard let kind = r["kind"] as? String, kind == "movie" || kind == "episode" else { return nil }
        let accountId = r["accountId"] as? String ?? ""
        let streamId = r["streamId"] as? String ?? ""
        let ext = (r["ext"] as? String ?? "").lowercased()
        guard novaSafeId(accountId), novaSafeId(streamId), novaDownloadFormats.contains(ext) else { return nil }
        let x = NovaDownloadItem()
        x.kind = kind; x.accountId = accountId; x.streamId = streamId; x.ext = ext
        x.id = "\(accountId):\(kind):\(streamId)"
        x.title = novaText(r["title"], 200) ?? streamId
        x.subtitle = novaText(r["subtitle"], 200)
        if let img = r["image"] as? String, img.count <= 2000, img.lowercased().hasPrefix("http://") || img.lowercased().hasPrefix("https://") { x.image = img }
        if kind == "episode" {
            x.seriesId = novaNumber(r["seriesId"], 0, 1_000_000_000_000)
            x.season = novaNumber(r["season"], 0, 9999)
            x.episodeNum = novaNumber(r["episodeNum"], 0, 99999)
            x.episodeTitle = novaText(r["episodeTitle"], 200)
        }
        return x
    }

    /// Le lien est-il bien celui de ce film ou de cet épisode, en http(s) ?
    func matches(_ raw: String?) -> URL? {
        guard let raw = raw, let c = URLComponents(string: raw), let url = c.url,
              let scheme = c.scheme?.lowercased(), scheme == "http" || scheme == "https",
              c.host?.isEmpty == false, c.user == nil, c.password == nil else { return nil }
        let path = c.percentEncodedPath
        let folder = kind == "movie" ? "/movie/" : "/series/"
        return path.hasPrefix(folder) && path.hasSuffix("/\(streamId).\(ext)") ? url : nil
    }

    var js: JSObject {
        var o = JSObject()
        o["id"] = id; o["accountId"] = accountId; o["kind"] = kind; o["streamId"] = streamId; o["ext"] = ext; o["title"] = title
        if let v = subtitle { o["subtitle"] = v }
        if let v = image { o["image"] = v }
        if let v = seriesId { o["seriesId"] = Double(v) }
        if let v = season { o["season"] = Double(v) }
        if let v = episodeNum { o["episodeNum"] = Double(v) }
        if let v = episodeTitle { o["episodeTitle"] = v }
        o["state"] = state; o["done"] = Double(done); o["size"] = Double(size); o["addedAt"] = addedAt
        if state == "error", let e = error { o["error"] = e }
        return o
    }
}

// MARK: - File d'attente et session d'arrière-plan

final class NovaDownloadStore: NSObject, URLSessionDownloadDelegate {
    static let shared = NovaDownloadStore()
    static let sessionId = "io.github.t4emo.novaiptv.downloads"

    /// appelé par AppDelegate quand iOS réveille l'application pour la fin d'un téléchargement
    var backgroundCompletion: (() -> Void)?
    var onChange: (([JSObject]) -> Void)?

    private let q = DispatchQueue(label: "nova.downloads")
    private var session: URLSession!
    private var items: [NovaDownloadItem] = []
    private var held = false
    private var activeId: String?
    private var task: URLSessionDownloadTask?
    /// pourquoi on arrête la tâche en cours : pause, hold (lecture), remove, size, space, server, refused, disk
    private var stopReason: String?
    /// reprise après une pause ou une coupure : en mémoire seulement
    private var resumeData: [String: Data] = [:]
    private var tries: [String: Int] = [:]
    /// échecs à la suite (refus du serveur, connexion perdue) : au premier, ce qui est déjà reçu est gardé
    private var refusals: [String: Int] = [:]
    /// données de la reprise en cours, à garder si le serveur la refuse
    private var resumedWith: Data?
    private var checkedPlaces: Set<String> = []
    private var lastEmit = Date.distantPast
    private let dir: URL
    private let index: URL

    private override init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        dir = support.appendingPathComponent("Coco IPTV Downloads", isDirectory: true)
        index = support.appendingPathComponent("downloads.json")
        super.init()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // vidéos volumineuses : jamais copiées dans la sauvegarde iCloud
        var d = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? d.setResourceValues(values)
        load()
        let ops = OperationQueue()
        ops.maxConcurrentOperationCount = 1
        ops.underlyingQueue = q
        let config = URLSessionConfiguration.background(withIdentifier: NovaDownloadStore.sessionId)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        session = URLSession(configuration: config, delegate: self, delegateQueue: ops)
        // téléchargement resté en route pendant que l'application était fermée : on le reprend en main
        session.getAllTasks { [weak self] tasks in
            self?.q.async {
                guard let self = self else { return }
                for t in tasks {
                    guard let dt = t as? URLSessionDownloadTask, let id = t.taskDescription, let x = self.find(id), self.activeId == nil else { t.cancel(); continue }
                    x.state = "running"
                    self.activeId = id
                    self.task = dt
                }
                self.changed()
            }
        }
    }

    private func load() {
        guard let data = try? Data(contentsOf: index), let list = try? JSONDecoder().decode([NovaDownloadItem].self, from: data) else { return }
        for raw in list {
            guard let x = NovaDownloadItem.check(["kind": raw.kind, "accountId": raw.accountId, "streamId": raw.streamId, "ext": raw.ext]) else { continue }
            x.title = novaText(raw.title, 200) ?? x.streamId
            x.subtitle = raw.subtitle; x.image = raw.image; x.episodeTitle = raw.episodeTitle
            x.seriesId = raw.seriesId; x.season = raw.season; x.episodeNum = raw.episodeNum
            x.done = max(0, raw.done); x.size = max(0, raw.size); x.addedAt = raw.addedAt
            // le nom enregistré n'est repris que si c'est bien celui que Coco aurait choisi
            x.file = raw.file == x.newName ? x.newName : nil
            // au démarrage, rien ne repart tout seul : le lien n'est plus connu
            x.state = raw.state == "done" || raw.state == "error" ? raw.state : "paused"
            x.error = x.state == "error" ? (raw.error ?? "network") : nil
            if x.state == "done" && !FileManager.default.fileExists(atPath: dir.appendingPathComponent(x.fileName).path) { continue }
            items.append(x)
        }
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(items) else { return }
        try? data.write(to: index, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func find(_ id: String) -> NovaDownloadItem? { items.first { $0.id == id } }

    private func changed(persist: Bool = true) {
        if persist { save() }
        lastEmit = Date()
        let list = items.map { $0.js }
        onChange?(list)
    }

    // MARK: commandes de l'interface (toujours sur la file « q »)

    func list(_ done: @escaping ([JSObject]) -> Void) { q.async { done(self.items.map { $0.js }) } }

    func add(_ reqs: [[String: Any]]) {
        q.async {
            let now = Date().timeIntervalSince1970 * 1000
            for (i, r) in reqs.prefix(500).enumerated() {
                guard let x = NovaDownloadItem.check(r), self.find(x.id) == nil, let url = x.matches(r["url"] as? String) else { continue }
                x.url = url
                x.file = x.newName
                x.addedAt = now + Double(i)
                self.items.append(x)
            }
            self.changed()
            self.pump()
        }
    }

    func pause(_ id: String) {
        q.async {
            guard let x = self.find(id) else { return }
            self.tries[id] = nil
            guard x.state == "running" || x.state == "queued" else { return }
            // affiché tout de suite, même si la connexion met du temps à se couper
            let running = x.state == "running"
            x.state = "paused"
            self.changed()
            if running { self.stop("pause") }
        }
    }

    func resume(_ id: String, url: String?) {
        q.async {
            guard let x = self.find(id), x.state == "paused" || x.state == "error" else { return }
            if let u = x.matches(url) { x.url = u }
            guard x.url != nil else { return }
            self.tries[id] = nil
            x.state = "queued"; x.error = nil
            self.changed()
            self.pump()
        }
    }

    func remove(_ id: String) {
        q.async {
            guard let x = self.find(id) else { return }
            self.tries[id] = nil
            self.resumeData[id] = nil
            self.items.removeAll { $0.id == id }
            if self.activeId == id { self.stop("remove") }
            self.deleteFiles(x)
            self.changed()
        }
    }

    func hold(_ on: Bool) {
        q.async {
            self.held = on
            if on, self.activeId != nil { self.stop("hold") }
            else if !on { self.pump() }
        }
    }

    func space(_ done: @escaping (Int64?, Int64) -> Void) {
        q.async {
            let used = self.items.reduce(Int64(0)) { $0 + $1.done }
            done(self.free(), used)
        }
    }

    private func free() -> Int64? {
        let v = try? dir.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return v?.volumeAvailableCapacityForImportantUsage
    }

    /// Fichier d'un film ou d'un épisode entièrement téléchargé (lecteur : NovaPlayerPlugin), sinon nil.
    func localFile(_ id: String?) -> URL? {
        guard let id = id else { return nil }
        return q.sync { () -> URL? in
            guard let x = find(id), x.state == "done" else { return nil }
            let f = dir.appendingPathComponent(x.fileName)
            return FileManager.default.fileExists(atPath: f.path) ? f : nil
        }
    }

    private func deleteFiles(_ x: NovaDownloadItem) {
        try? FileManager.default.removeItem(at: dir.appendingPathComponent(x.fileName))
    }

    private func stop(_ reason: String) {
        stopReason = reason
        guard let t = task else {
            // encore à l'étape de l'essai : la fin de l'essai verra la raison
            return
        }
        if reason == "pause" || reason == "hold", let id = activeId {
            t.cancel(byProducingResumeData: { [weak self] data in self?.q.async { if let data = data { self?.resumeData[id] = data } } })
        } else {
            t.cancel()
        }
    }

    // MARK: file d'attente

    private func pump() {
        guard !held, activeId == nil else { return }
        guard let x = items.filter({ $0.state == "queued" && $0.url != nil }).min(by: { $0.addedAt < $1.addedAt }), let url = x.url else { return }
        activeId = x.id
        stopReason = nil
        task = nil
        checkedPlaces = []
        resumedWith = nil
        x.state = "running"; x.error = nil
        changed()
        if let data = resumeData.removeValue(forKey: x.id) {
            resumedWith = data
            start(session.downloadTask(withResumeData: data), x)
        } else {
            probe(x, url)
        }
    }

    private func start(_ t: URLSessionDownloadTask, _ x: NovaDownloadItem) {
        t.taskDescription = x.id
        task = t
        t.resume()
    }

    /// Essai : les 380 premiers octets, en vérifiant chaque redirection, le type annoncé et la signature d'une vidéo.
    private func probe(_ x: NovaDownloadItem, _ url: URL) {
        let id = x.id
        let home = novaPlace(url) ?? ""
        Task {
            var result: (url: URL, size: Int64)?
            var code = "network"
            do {
                var req = URLRequest(url: url, timeoutInterval: 30)
                req.setValue("bytes=0-\(novaSignatureBytes - 1)", forHTTPHeaderField: "Range")
                let guardian = NovaRedirectGuard { $0 == home }
                let (bytes, response) = try await URLSession.shared.bytes(for: req, delegate: guardian)
                guard let http = response as? HTTPURLResponse, let final = http.url else { throw URLError(.badServerResponse) }
                if http.statusCode == 200 || http.statusCode == 206 {
                    if novaVideoContentType(http.value(forHTTPHeaderField: "Content-Type")) {
                        var head: [UInt8] = []
                        for try await b in bytes {
                            head.append(b)
                            if head.count >= novaSignatureBytes { break }
                        }
                        bytes.task.cancel() // serveur qui ignore « Range » : on n'en prend pas plus
                        if novaVideoSignature(head) {
                            // taille totale : « bytes 0-379/123456 », ou la longueur si le serveur envoie tout
                            var size: Int64 = 0
                            if let range = http.value(forHTTPHeaderField: "Content-Range"), let total = range.split(separator: "/").last, let n = Int64(total) { size = n }
                            else if http.statusCode == 200 { size = max(0, http.expectedContentLength) }
                            result = (final, size)
                        } else { code = "server" }
                    } else { code = "server" }
                } else {
                    code = http.statusCode >= 500 || http.statusCode == 429 ? "network" : "refused"
                }
            } catch {
                code = "network"
            }
            let found = result
            let failure = code
            self.q.async {
                guard self.activeId == id, let x = self.find(id) else { self.finish(id, code: nil); return }
                if self.stopReason != nil { self.finish(id, code: "network"); return }
                guard let r = found else { self.finish(id, code: failure); return }
                if let err = novaSpaceCheck(size: r.size, done: 0, free: self.free()) { self.finish(id, code: err); return }
                x.size = r.size
                self.checkedPlaces.insert(novaPlace(r.url) ?? "")
                self.checkedPlaces.insert(home)
                self.start(self.session.downloadTask(with: URLRequest(url: r.url)), x)
            }
        }
    }

    /// Fin d'une tâche (réussie : code nil et fichier déjà rangé) ; décide de la suite.
    private func finish(_ id: String, code: String?) {
        let reason = stopReason
        stopReason = nil
        if activeId == id { activeId = nil; task = nil }
        if let x = find(id) {
            if code == nil && x.state == "done" {
                tries[id] = nil
                refusals[id] = nil
            } else if reason == "pause" {
                if x.state == "running" { x.state = "paused" } // reprise demandée entre-temps : gardée
            } else if reason == "hold" {
                if x.state == "running" { x.state = "queued" } // en pause juste avant la lecture : la pause est gardée
            } else if reason == "remove" {
                // déjà retiré
            } else if (code ?? "network") == "network" && reason == nil && (tries[id] ?? 0) < 5 {
                tries[id] = (tries[id] ?? 0) + 1
                x.state = "paused"
                q.asyncAfter(deadline: .now() + 15) {
                    guard x.state == "paused", self.tries[id] != nil, self.find(id) != nil else { return }
                    x.state = "queued"
                    self.changed()
                    self.pump()
                }
            } else {
                tries[id] = nil
                let c = reason ?? code ?? "network"
                if c == "refused" || c == "network" {
                    // souvent passager (compte déjà utilisé sur la télé, coupure…) : le reçu est gardé pour « Reprendre » ;
                    // au deuxième échec à la suite, le lien gardé ne vaut sans doute plus rien : on repartira du début
                    refusals[id] = (refusals[id] ?? 0) + 1
                    if (refusals[id] ?? 0) > 1 { resumeData[id] = nil; refusals[id] = nil }
                } else {
                    resumeData[id] = nil
                }
                if resumeData[id] == nil { x.done = 0 }
                x.state = "error"; x.error = c
            }
            changed()
        }
        pump()
    }

    // MARK: URLSessionDownloadDelegate (file « q »)

    /// Chaque redirection du téléchargement est vérifiée AVANT d'être suivie : http(s) seulement, jamais le réseau
    /// local (sauf l'adresse déjà vérifiée par l'essai). Refusée : rien n'est gardé.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        let home = novaPlace(task.originalRequest?.url)
        guard let u = request.url, let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https", let host = u.host?.lowercased(), let place = novaPlace(u) else {
            if stopReason == nil { stopReason = "server" }
            completionHandler(nil)
            return
        }
        // nom résolu hors de la file « q » (DNS bloquant)
        DispatchQueue.global(qos: .utility).async {
            let ok = place == home || !novaResolvesLocal(host)
            self.q.async {
                if ok { self.checkedPlaces.insert(place) } else if self.stopReason == nil { self.stopReason = "server" }
                completionHandler(ok ? request : nil)
            }
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        guard let id = downloadTask.taskDescription, let x = find(id), activeId == id else { return }
        // redirection suivie par iOS en arrière-plan : la nouvelle adresse est vérifiée aussi
        if let u = downloadTask.currentRequest?.url, let host = u.host?.lowercased(), let place = novaPlace(u), !checkedPlaces.contains(place) {
            if place != novaPlace(downloadTask.originalRequest?.url) && novaResolvesLocal(host) { stop("server"); return }
            checkedPlaces.insert(place)
        }
        // page d'erreur du serveur : ce ne sont pas des octets du film
        if novaRefused(downloadTask.response) {
            if totalBytesWritten > novaErrorPageMaxBytes || totalBytesExpectedToWrite > novaErrorPageMaxBytes { stop("refused") }
            return
        }
        if totalBytesWritten > novaDownloadMaxBytes || totalBytesExpectedToWrite > novaDownloadMaxBytes { stop("size"); return }
        x.done = totalBytesWritten
        if totalBytesExpectedToWrite > 0 { x.size = totalBytesExpectedToWrite }
        if Date().timeIntervalSince(lastEmit) >= 1 { changed(persist: false) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let id = downloadTask.taskDescription, let x = find(id) else { try? FileManager.default.removeItem(at: location); return }
        let http = downloadTask.response as? HTTPURLResponse
        // refusé par le serveur : la page reçue est jetée, mais la reprise reste possible (voir finish)
        if let s = http?.statusCode, novaRefused(http) {
            try? FileManager.default.removeItem(at: location)
            if let data = resumedWith { resumeData[id] = data }
            if stopReason == nil && s < 500 && s != 429 { stopReason = "refused" } // 5xx : nouvel essai plus tard
            return
        }
        var ok = http.map { ($0.statusCode == 200 || $0.statusCode == 206) && novaVideoContentType($0.value(forHTTPHeaderField: "Content-Type")) } ?? false
        // le fichier reçu doit lui aussi commencer comme une vidéo, sinon il est effacé sans être gardé
        if ok, let h = try? FileHandle(forReadingFrom: location) {
            let head = [UInt8](h.readData(ofLength: novaSignatureBytes))
            try? h.close()
            ok = novaVideoSignature(head)
        } else { ok = false }
        // adresse d'où vient vraiment le fichier : celle du départ, ou une redirection déjà vérifiée ; sinon revérifiée
        // ici (téléchargement repris après un redémarrage), et refusée si elle est sur le réseau local
        let original = novaPlace(downloadTask.originalRequest?.url)
        if let u = downloadTask.currentRequest?.url, let h = u.host?.lowercased(), let place = novaPlace(u) {
            if place != original && !checkedPlaces.contains(place) && novaResolvesLocal(h) { ok = false }
        } else { ok = false }
        let size = (try? FileManager.default.attributesOfItem(atPath: location.path)[.size] as? NSNumber)?.int64Value ?? 0
        if size > novaDownloadMaxBytes { ok = false }
        guard ok, stopReason != "remove" else {
            try? FileManager.default.removeItem(at: location)
            if !ok && stopReason == nil { stopReason = "server" }
            return
        }
        let dest = dir.appendingPathComponent(x.fileName)
        try? FileManager.default.removeItem(at: dest)
        do {
            try FileManager.default.moveItem(at: location, to: dest)
            x.state = "done"; x.done = size; x.size = size
        } catch {
            try? FileManager.default.removeItem(at: location)
            if stopReason == nil { stopReason = "disk" }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = task.taskDescription else { return }
        if let data = (error as NSError?)?.userInfo[NSURLSessionDownloadTaskResumeData] as? Data, stopReason != "remove" { resumeData[id] = data }
        // reprise coupée avant d'avoir recommencé : ce qui servait à reprendre est encore valable
        else if error != nil, stopReason != "remove", resumeData[id] == nil, let data = resumedWith { resumeData[id] = data }
        let x = find(id)
        if error == nil, x?.state == "done" { finish(id, code: nil); return }
        // fichier refusé (raison posée plus haut), coupure ou arrêt demandé
        finish(id, code: "network")
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            self.backgroundCompletion?()
            self.backgroundCompletion = nil
        }
    }
}

/// Essai d'un téléchargement : chaque redirection est vérifiée (jamais vers le réseau local, sauf le serveur IPTV).
final class NovaRedirectGuard: NSObject, URLSessionTaskDelegate {
    /// serveur et port permis même à la maison (serveur IPTV du profil)
    let allowed: (String) -> Bool
    init(allowed: @escaping (String) -> Bool) { self.allowed = allowed }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let u = request.url, let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https", let host = u.host?.lowercased(), let place = novaPlace(u) else {
            completionHandler(nil); return
        }
        DispatchQueue.global(qos: .utility).async {
            completionHandler(self.allowed(place) || !novaResolvesLocal(host) ? request : nil)
        }
    }
}

/// Demandes de l'interface qui passent par le relais de Capacitor : serveur IPTV (catalogue, fiches, programme TV),
/// affiches et TMDB. Capacitor les envoie avec `URLSession.shared`, qui suivrait les redirections même vers la box
/// Internet ou un autre appareil de la maison : ici, chacune est vérifiée avant d'être suivie, comme sur PC
/// (netguard.cjs). Le serveur IPTV du profil reste joignable, même installé à la maison.
final class NovaApiGuard: URLProtocol {
    /// une seule session pour toutes les demandes : les connexions sont réutilisées (affiches). Elle ne repasse pas ici.
    private static let session: URLSession = {
        // rien sur le disque : les adresses du serveur IPTV contiennent le mot de passe
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.protocolClasses = config.protocolClasses?.filter { $0 != NovaApiGuard.self }
        return URLSession(configuration: config)
    }()
    /// serveurs IPTV des profils : seuls à pouvoir être à la maison
    private static var servers: Set<String> = []
    private static let lock = NSLock()
    private var job: Task<Void, Never>?

    /// Les demandes avec « Range » sont celles de l'essai des téléchargements, qui a son propre contrôle.
    override class func canInit(with request: URLRequest) -> Bool {
        guard let scheme = request.url?.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return false }
        return (request.httpMethod ?? "GET") == "GET" && request.value(forHTTPHeaderField: "Range") == nil
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    /// Un serveur IPTV d'un profil, donné par l'interface (jamais déduit d'une adresse demandée).
    static func allow(_ server: String) {
        guard let url = URL(string: server), let place = novaPlace(url) else { return }
        lock.lock()
        defer { lock.unlock() }
        servers.insert(place)
    }

    private static func isTrusted(_ place: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return servers.contains(place)
    }

    /// chaque étape d'une redirection suit la même règle que la première adresse
    private static let redirects = NovaRedirectGuard { NovaApiGuard.isTrusted($0) }

    /// Recherche du nom (bloquante) hors des fils de Swift.
    private static func resolvesLocal(_ host: String) async -> Bool {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: novaResolvesLocal(host)) }
        }
    }

    override func startLoading() {
        let request = self.request
        guard let url = request.url, let host = url.host?.lowercased(), let place = novaPlace(url) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        let trusted = NovaApiGuard.isTrusted(place)
        job = Task { [weak self] in
            do {
                if !trusted, await NovaApiGuard.resolvesLocal(host) { throw URLError(.cannotConnectToHost) }
                let (data, response) = try await NovaApiGuard.session.data(for: request, delegate: NovaApiGuard.redirects)
                guard let self = self, !Task.isCancelled else { return }
                // redirection refusée : iOS rend la réponse 3xx elle-même, que l'interface traite comme une erreur
                self.client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                self.client?.urlProtocol(self, didLoad: data)
                self.client?.urlProtocolDidFinishLoading(self)
            } catch {
                guard let self = self, !Task.isCancelled else { return }
                self.client?.urlProtocol(self, didFailWithError: error)
            }
        }
    }

    override func stopLoading() {
        job?.cancel()
        job = nil
    }
}

// MARK: - Plugin « NovaDownloads » (même interface JavaScript que sur Android)

@objc(NovaDownloadsPlugin)
public class NovaDownloadsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NovaDownloadsPlugin"
    public let jsName = "NovaDownloads"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "add", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hold", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "space", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "servers", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        NovaDownloadStore.shared.onChange = { [weak self] items in
            self?.notifyListeners("change", data: ["items": items])
        }
    }

    /// Serveurs IPTV des profils, donnés par l'interface : voir NovaApiGuard.
    @objc func servers(_ call: CAPPluginCall) {
        for case let url as String in (call.getArray("urls") ?? []) { NovaApiGuard.allow(url) }
        call.resolve()
    }

    @objc func list(_ call: CAPPluginCall) {
        NovaDownloadStore.shared.list { call.resolve(["items": $0]) }
    }

    @objc func add(_ call: CAPPluginCall) {
        let reqs = (call.getArray("items") ?? []).compactMap { $0 as? JSObject }.map { o -> [String: Any] in
            var d: [String: Any] = [:]
            for (k, v) in o { d[k] = v }
            return d
        }
        NovaDownloadStore.shared.add(reqs)
        call.resolve()
    }

    @objc func pause(_ call: CAPPluginCall) {
        NovaDownloadStore.shared.pause(call.getString("id") ?? "")
        call.resolve()
    }

    @objc func resume(_ call: CAPPluginCall) {
        NovaDownloadStore.shared.resume(call.getString("id") ?? "", url: call.getString("url"))
        call.resolve()
    }

    @objc func remove(_ call: CAPPluginCall) {
        NovaDownloadStore.shared.remove(call.getString("id") ?? "")
        call.resolve()
    }

    @objc func hold(_ call: CAPPluginCall) {
        NovaDownloadStore.shared.hold(call.getBool("on") ?? false)
        call.resolve()
    }

    @objc func space(_ call: CAPPluginCall) {
        NovaDownloadStore.shared.space { free, used in
            var r = JSObject()
            if let f = free { r["free"] = Double(f) }
            r["used"] = Double(used)
            call.resolve(r)
        }
    }
}
