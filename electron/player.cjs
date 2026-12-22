// Pilotage du lecteur externe (mpv de préférence, VLC en secours).
// Le lien vidéo est passé comme simple argument (jamais via un shell) et mpv est lancé verrouillé.
const { spawn, spawnSync } = require('node:child_process')
const crypto = require('node:crypto')
const net = require('node:net')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const i18n = require('./i18n.cjs')

const isWin = process.platform === 'win32'
// interface de lecture (script + polices) : hors de l'archive asar pour que mpv puisse la lire
const ASSETS = path.join(__dirname, 'mpv').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')

// 10 s : au premier lancement sous Windows, l'antivirus analyse mpv.exe avant de le laisser démarrer
function works(cmd, args) {
  try { return spawnSync(cmd, args, { timeout: 10000, windowsHide: true }).status === 0 } catch { return false }
}

/** Sortie de `mpv --version` (null si mpv ne se lance pas). */
function mpvVersion(cmd) {
  try {
    const r = spawnSync(cmd, ['--version'], { timeout: 10000, windowsHide: true, encoding: 'utf8' })
    return r.status === 0 ? String(r.stdout || '') : null
  } catch { return null }
}

/** --osd-fonts-dir / --sub-fonts-dir n'existent que depuis mpv 0.36 (un mpv plus ancien refuse de démarrer). */
function hasFontsDir(versionText) {
  const m = /mpv v?(\d+)\.(\d+)/.exec(versionText || '')
  if (!m) return true // version « git » ou datée : récente
  return Number(m[1]) > 0 || Number(m[2]) >= 36
}

// Un lecteur trouvé est mémorisé ; s'il manque, on revérifie (il a pu être installé entre-temps).
let detected = null
let detectedAt = 0
function detect() {
  if (detected && (detected.mpv || Date.now() - detectedAt < 10000)) return detected
  const mpvCandidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'mpv', isWin ? 'mpv.exe' : 'mpv'),
    path.join(__dirname, '..', 'vendor', 'mpv', isWin ? 'mpv.exe' : 'mpv'),
    // Windows : seulement le mpv livré (un « mpv.exe » posé dans le dossier courant ne doit pas être lancé)
    !isWin && 'mpv',
  ].filter(Boolean)
  // VLC installé pour l'ordinateur ou pour l'utilisateur, quel que soit le disque de Windows
  const vlcCandidates = isWin
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
      .filter(Boolean).map((d) => path.join(d, 'VideoLAN', 'VLC', 'vlc.exe'))
    : ['vlc']
  let mpvFonts = true
  const mpv = mpvCandidates.find((c) => {
    if (c !== 'mpv' && !fs.existsSync(c)) return false
    const v = mpvVersion(c)
    if (v === null) return false
    mpvFonts = hasFontsDir(v)
    return true
  }) || null
  const vlc = vlcCandidates.find((c) => (c === 'vlc' ? works(c, ['--version']) : fs.existsSync(c))) || null
  detected = { mpv, vlc, mpvFonts }
  detectedAt = Date.now()
  return detected
}

let current = null // { sid, key, proc, socket, pos, dur, eof, error, finish }
// mpv resté ouvert entre deux épisodes : { proc, socket, alive, waiting, timer, session, quit(now), adopt(o, emit) }
let host = null
const WAIT_NEXT = 15000 // sans épisode envoyé dans ce délai, le lecteur se ferme
const LONG_PAUSE_MS = 30000 // pause plus longue : vidéo rouverte à la reprise (connexion souvent coupée par le serveur)
// tous les lecteurs lancés et pas encore terminés : aucun ne survit à la fermeture de l'application
const procs = new Set()
const kill = (p) => { try { p.kill() } catch {} }

/** Arrête le lecteur en cours. `now` : arrêt immédiat (fermeture de l'application). */
function stop(now = false) {
  if (host?.alive) host.quit(now)
  else if (current?.proc) {
    const p = current.proc
    // fermeture de l'application : la liste de VLC (mot de passe) est effacée tout de suite
    if (now) { kill(p); current.erase?.() } else setTimeout(() => kill(p), 800)
  }
  if (now) for (const p of procs) if (!p.killed) kill(p)
}

// aucun sous-titre au départ : réglage « none » (par défaut), absent ou invalide
const subsOff = (o) => { const v = String(o?.prefs?.slang || ''); return v === 'none' || !/^[a-z,]{1,40}$/i.test(v) }
// caractères de contrôle (retour à la ligne, NUL…) venus du serveur : remplacés (un NUL empêcherait le lancement)
const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n)
const lang = (v) => (/^[a-z,]{0,40}$/i.test(v || '') ? v : '')
const scaleOf = (o) => Math.min(2, Math.max(0.5, Number(o.prefs?.subScale) || 1))
// langue de l'interface pour cette lecture (messages et commandes de mpv)
const langOf = (o) => i18n.valid(o.ui?.lang) || i18n.getLang()
// fenêtre de Coco IPTV où mpv dessine la vidéo (--wid) : un nombre, rien d'autre
const windowIdOf = (v) => (/^[1-9]\d{0,19}$/.test(String(v ?? '')) ? String(v) : null)
// touches de la fenêtre Coco IPTV transmises au lecteur qu'elle contient (noms de touches de mpv)
const MPV_KEYS = { ' ': 'SPACE', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', ArrowUp: 'UP', ArrowDown: 'DOWN', Escape: 'ESC', Enter: 'ENTER' }
const mpvKey = (k) => MPV_KEYS[k] || (/^[a-z]$/i.test(String(k)) ? String(k).toLowerCase() : null)
const volumeOf = (o) => { const v = Number(o.volume); return Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : 100 }

/** Dossier privé pour le tube de commande : un chemin de socket Unix ne peut pas dépasser ~108 caractères. */
function privateDir() {
  const bases = [os.tmpdir(), process.env.XDG_RUNTIME_DIR, '/tmp'].filter(Boolean)
  const base = bases.find((b) => path.join(b, 'nova-mpv-XXXXXX', 'mpv.sock').length <= 100) || '/tmp'
  return fs.mkdtempSync(path.join(base, 'nova-mpv-'))
}
/**
 * Écrans reçus de l'application : { list: [{x, y, width, height}] en pixels réels, current } ; null si
 * absents ou douteux. Ils ne servent qu'à placer la fenêtre de mpv.
 */
function screensOf(o) {
  const s = o?.screens
  if (!s || !Array.isArray(s.list) || !s.list.length || s.list.length > 16) return null
  const list = s.list.map((b) => ({ x: Math.round(Number(b?.x)), y: Math.round(Number(b?.y)), width: Math.round(Number(b?.width)), height: Math.round(Number(b?.height)) }))
  if (!list.every((b) => [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0)) return null
  const current = Number.isInteger(s.current) && s.current >= 0 && s.current < list.length ? s.current : 0
  return { list, current }
}
/** --geometry de mpv : une fenêtre au milieu de cet écran (le plein écran se fait ensuite sur l'écran de la fenêtre). */
const geometryOf = (b) => `${Math.round(b.width / 2)}x${Math.round(b.height / 2)}+${b.x + Math.round(b.width / 4)}+${b.y + Math.round(b.height / 4)}`
// liste des écrans pour nova-osc.lua : « x:y:largeur:hauteur;… » (sans virgule, séparateur des options de mpv)
const screensOpt = (sc) => sc.list.map((b) => `${b.x}:${b.y}:${b.width}:${b.height}`).join(';')

// options lues par l'interface de lecture (nova-osc.lua)
const uiOpts = (o) => [
  `nova-subtitle=${clean(o.ui?.subtitle, 120)}`,
  `nova-live=${o.ui?.live ? 'yes' : 'no'}`,
  `nova-next=${o.ui?.hasNext ? 'yes' : 'no'}`,
  `nova-autonext=${o.prefs?.autoNext === false ? 'no' : 'yes'}`,
  `nova-lang=${langOf(o)}`,
]

/**
 * @param {object} o url, title, startAt (s), key, sid (identifiant unique de cette lecture),
 *   prefs {engine, slang, alang, subScale}, ui {subtitle, live, hasNext}
 * @param {(event: string, data: object) => void} emit
 */
function play(o, emit) {
  // un lien Internet, ou un fichier téléchargé (chemin absolu trouvé par le moteur, electron/downloads.cjs)
  if (o.local ? !path.isAbsolute(String(o.url)) : !/^https?:\/\//i.test(o.url)) throw new Error(i18n.t('playRefused', [], langOf(o)))
  const { mpv, vlc, mpvFonts } = detect()
  const engine = o.prefs?.engine === 'vlc' && vlc ? 'vlc' : mpv ? 'mpv' : vlc ? 'vlc' : null
  if (!engine) throw new Error(i18n.t('noPlayer', [], langOf(o)))
  // épisode suivant : envoyé dans le lecteur resté ouvert, sans repasser par l'application
  if (engine === 'mpv' && host?.alive && host.waiting) {
    host.adopt(o, emit)
    return { engine, embedded: !!host.embed }
  }
  // enchaînement automatique alors que le lecteur a été fermé entre-temps (Échap, fenêtre fermée) :
  // l'utilisateur a arrêté, on ne rouvre pas de lecteur
  if (o.auto) return { engine, skipped: true }
  stop()
  host = null

  const title = clean(o.title || 'Coco IPTV', 200).replace(/\$/g, '')
  const start = Math.max(0, Math.floor(Number(o.startAt) || 0))

  if (engine === 'mpv') {
    // tube de commande au nom imprévisible ; sous Linux, dans un dossier réservé à l'utilisateur (0700) :
    // ce tube permet de tout faire faire à mpv, aucun autre compte de l'ordinateur ne doit pouvoir s'y brancher
    const tag = `${process.pid}-${crypto.randomBytes(8).toString('hex')}`
    const dir = isWin ? null : privateDir()
    const ipc = isWin ? `\\\\.\\pipe\\nova-mpv-${tag}` : path.join(dir, 'mpv.sock')
    const scale = scaleOf(o)
    const screens = screensOf(o)
    // dans la fenêtre de Coco IPTV (réglage par défaut) : pas de fenêtre à part dans la barre des tâches,
    // le plein écran et le changement d'écran sont faits par l'application
    const wid = windowIdOf(o.wid)
    const args = [
      // verrouillage : aucune config, aucun script ni outil externe chargé depuis le flux
      '--no-config', '--load-scripts=no', '--ytdl=no', '--load-unsafe-playlists=no', '--sub-auto=no', '--audio-file-auto=no',
      // affichage ; la fenêtre reste ouverte en fin d'épisode pour enchaîner le suivant (la vidéo elle-même
      // est envoyée par le tube de commande, voir plus bas)
      '--force-window=immediate', '--keep-open=no', '--idle=yes', '--cursor-autohide=1500',
      ...(wid ? [`--wid=${wid}`, '--script-opts-append=nova-embed=yes'] : ['--fs']),
      // sur l'écran où se trouve Coco IPTV (et non toujours l'écran principal) ; le bouton « écran » de
      // nova-osc.lua passe aux autres
      ...(screens ? [...(wid ? [] : [`--geometry=${geometryOf(screens.list[screens.current])}`]),
        `--script-opts-append=nova-screens=${screensOpt(screens)}`, `--script-opts-append=nova-screen=${screens.current + 1}`] : []),
      // nos propres commandes à la place de celles de mpv
      '--osc=no', '--osd-bar=no', '--osd-on-seek=no', `--script=${path.join(ASSETS, 'nova-osc.lua')}`,
      ...(mpvFonts ? [`--osd-fonts-dir=${path.join(ASSETS, 'fonts')}`, `--sub-fonts-dir=${path.join(ASSETS, 'fonts')}`] : []),
      '--osd-font=Inter',
      ...uiOpts(o).map((v) => `--script-opts-append=${v}`),
      `--title=${title}`, `--force-media-title=${title}`,
      // sous-titres et audio
      // aucun sous-titre au départ, sauf si une langue est choisie dans les Réglages
      subsOff(o) ? '--sid=no' : `--slang=${lang(o.prefs.slang)}`, `--alang=${lang(o.prefs?.alang) || 'fr,fre,fra,en,eng'}`,
      `--sub-scale=${scale}`, '--sub-border-size=2.5', '--sub-shadow-offset=1', '--sub-font=Inter',
      // réseau / décodage
      '--hwdec=auto-safe', '--cache=yes', '--demuxer-max-bytes=200MiB', '--network-timeout=30',
      // connexion coupée (longue pause, réseau instable) : reprise automatique au même endroit,
      // comme sur iPad et Android (le serveur ferme souvent la connexion d'un flux mis en pause)
      '--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_on_network_error=1,reconnect_delay_max=5',
      `--input-ipc-server=${ipc}`,
      // volume retenu d'une vidéo à l'autre, jamais au-dessus de 100 % (comme sur iPad et Android)
      `--volume=${volumeOf(o)}`, '--volume-max=100',
    ]

    const proc = spawn(mpv, args, { stdio: 'ignore', windowsHide: false })
    procs.add(proc)
    const h = { proc, socket: null, alive: true, waiting: false, quitting: false, connected: false, timer: null, session: null, embed: !!wid }
    host = h
    const send = (command) => { try { h.socket?.write(JSON.stringify({ command }) + '\n') } catch {} }
    h.send = send
    // fermeture demandée : plus aucun épisode ne peut être envoyé à ce lecteur
    const quit = (now = false) => {
      h.waiting = false
      h.quitting = true
      clearTimeout(h.timer)
      send(['quit'])
      // tube pas encore branché : la demande ne peut pas arriver, mpv est fermé tout de suite
      // (sinon il lancerait quand même la vidéo une fois branché : deux connexions au compte IPTV)
      if (now || !h.socket) kill(proc); else setTimeout(() => kill(proc), 800)
    }
    h.quit = quit
    // une vidéo est envoyée par le tube (jamais en argument : le lien, qui contient le mot de passe IPTV,
    // n'apparaît pas dans la liste des processus, et aucun message de mpv ne peut arriver avant notre écoute)
    const load = (s) => {
      send(['set_property', 'start', s.pos > 0 && !s.live ? String(s.pos) : 'none'])
      send(['loadfile', s.url, 'replace'])
    }

    // une lecture (un épisode) dans ce lecteur : sa fin est signalée une seule fois
    const open = (o2, emit2) => {
      const s = { sid: o2.sid, key: o2.key, url: o2.url, pos: Math.max(0, Math.floor(Number(o2.startAt) || 0)), dur: 0, eof: false, error: null, proc, socket: h.socket, ended: false,
        chain: !!o2.ui?.hasNext && o2.prefs?.autoNext !== false, live: !!o2.ui?.live, retries: 0, lang: langOf(o2) }
      s.finish = (info) => {
        if (s.ended) return
        s.ended = true
        if (current === s) current = null
        if (info.error) emit2('player:error', { sid: s.sid, key: s.key, message: info.error })
        emit2('player:exit', { sid: s.sid, key: s.key, ...info.exit })
      }
      s.emit = emit2
      h.session = s
      current = s
      return s
    }
    const exitInfo = (s, eof, next) => ({ position: s.pos, duration: s.dur, eof, next })
    // fin d'un épisode : on attend le suivant (fenêtre noire avec chargement) ou on ferme
    const wait = () => {
      h.waiting = true
      clearTimeout(h.timer)
      h.timer = setTimeout(() => { if (h.waiting) quit() }, WAIT_NEXT)
    }
    h.adopt = (o2, emit2) => {
      clearTimeout(h.timer)
      h.waiting = false
      const s = open(o2, emit2)
      const t = clean(o2.title || 'Coco IPTV', 200).replace(/\$/g, '')
      for (const v of uiOpts(o2)) send(['change-list', 'script-opts', 'append', v])
      send(['set_property', 'force-media-title', t])
      send(['set_property', 'title', t])
      // comme un lecteur neuf : lecture (même si l'épisode précédent était en pause), pistes choisies
      // d'après les langues préférées (pas d'après le numéro de piste de l'épisode précédent)
      send(['set_property', 'pause', false])
      // réglages de langue et de taille peut-être changés depuis le lancement du lecteur
      send(['set_property', 'alang', lang(o2.prefs?.alang) || 'fr,fre,fra,en,eng'])
      if (!subsOff(o2)) send(['set_property', 'slang', lang(o2.prefs.slang)])
      send(['set_property', 'sub-scale', scaleOf(o2)])
      send(['set_property', 'aid', 'auto'])
      send(['set_property', 'sid', subsOff(o2) ? 'no' : 'auto'])
      load(s)
    }
    open(o, emit)

    let tries = 0
    const connect = () => {
      if (!h.alive) return
      const sock = net.connect(ipc)
      sock.setEncoding?.('utf8') // un caractère accentué coupé entre deux morceaux reste entier
      sock.on('connect', () => {
        h.socket = sock
        h.connected = true
        // fermeture demandée avant le branchement : on ne lance rien
        if (h.quitting) { send(['quit']); return }
        const s = h.session
        if (s) s.socket = sock
        send(['observe_property', 1, 'time-pos'])
        send(['observe_property', 2, 'duration'])
        send(['observe_property', 3, 'volume'])
        send(['observe_property', 4, 'pause'])
        if (s && !s.ended) load(s)
      })
      let buf = ''
      sock.on('data', (d) => {
        buf += typeof d === 'string' ? d : d.toString('utf8')
        let i
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1)
          let msg; try { msg = JSON.parse(line) } catch { continue }
          const s = h.session
          if (msg.event === 'property-change' && typeof msg.data === 'number') {
            if (s && !s.ended && msg.name === 'time-pos') s.pos = msg.data
            if (s && !s.ended && msg.name === 'duration') s.dur = msg.data
            if (msg.name === 'volume') s?.emit('player:volume', { volume: msg.data })
          }
          // dans la fenêtre de Coco IPTV : plein écran et changement d'écran demandés à l'application
          if (h.embed && msg.event === 'client-message' && (msg.args?.[0] === 'nova-fullscreen' || msg.args?.[0] === 'nova-screen')) {
            s?.emit(msg.args[0] === 'nova-fullscreen' ? 'player:fullscreen' : 'player:screen', {})
            continue
          }
          if (!s || s.ended) continue
          // longue pause : le serveur a souvent coupé la connexion ; la vidéo est rouverte au même endroit à la reprise
          // (comme sur Android et iPad) plutôt que de lire la réserve puis de se reconnecter en route
          if (msg.event === 'property-change' && msg.name === 'pause' && typeof msg.data === 'boolean') {
            if (msg.data) s.pausedAt = s.pausedAt || Date.now()
            else {
              const long = s.pausedAt && Date.now() - s.pausedAt >= LONG_PAUSE_MS
              s.pausedAt = 0
              if (long) load(s)
            }
          }
          // « Épisode suivant » demandé depuis l'interface : traité comme une fin de lecture
          if (msg.event === 'client-message' && msg.args?.[0] === 'nova-next') {
            s.finish({ error: null, exit: exitInfo(s, true, true) })
            wait()
          }
          if (msg.event === 'end-file') {
            if (msg.reason === 'error') {
              s.error = i18n.t('playFailed', [], s.lang)
              s.finish({ error: s.error, exit: exitInfo(s, false, false) })
              quit()
            } else if (msg.reason === 'eof') {
              // fin trop tôt (connexion coupée en plein épisode, chaîne en direct) : on reprend au même endroit,
              // jusqu'à 3 fois, comme sur iPad et Android ; ensuite un message, sans passer à l'épisode suivant
              const early = s.live || (s.dur > 0 && s.pos < s.dur * 0.9)
              if (early && s.retries < 3) { s.retries++; load(s); continue }
              if (early) {
                s.error = i18n.t('connectionLost', [], s.lang)
                s.finish({ error: s.error, exit: exitInfo(s, false, false) })
                quit()
                continue
              }
              s.eof = true
              s.finish({ error: null, exit: exitInfo(s, true, false) })
              if (s.chain) wait(); else quit()
            }
          }
        }
      })
      sock.on('error', () => {
        if (h.socket) return
        if (tries++ < 40) setTimeout(connect, 150)
        else {
          // mpv ne répond pas (il resterait ouvert sur un écran noir) : fermé, avec un message
          if (h.session) h.session.error = i18n.t('mpvNoAnswer', [], h.session.lang)
          kill(proc)
        }
      })
      // tube coupé alors que mpv tourne encore : on ne peut plus le piloter, il est fermé (sa fin est signalée)
      sock.on('close', () => { if (h.socket === sock && h.alive) kill(proc) })
    }
    setTimeout(connect, 200)

    const tick = setInterval(() => {
      const s = h.session
      if (s && !s.ended && s.dur > 0) s.emit('player:progress', { sid: s.sid, key: s.key, position: s.pos, duration: s.dur })
      // signe de vie : si Coco IPTV plante, mpv ne le reçoit plus et se ferme tout seul (voir nova-osc.lua)
      if (h.connected) send(['script-message', 'nova-alive'])
    }, 5000)
    const cleanup = () => {
      procs.delete(proc)
      h.alive = false
      h.waiting = false
      clearTimeout(h.timer)
      clearInterval(tick)
      try { h.socket?.destroy() } catch {}
      if (host === h) host = null
      if (dir) fs.rm(dir, { recursive: true, force: true }, () => {})
      // lecteur de la fenêtre Coco IPTV fermé, sans autre lecteur ouvert dedans : l'application reprend la main
      if (h.embed && !h.closed && !host?.embed) { h.closed = true; h.session?.emit('player:closed', {}) }
    }
    proc.on('error', (e) => { cleanup(); h.session?.finish({ error: i18n.t('mpvLaunchFailed', [e.message], h.session.lang), exit: { position: null, duration: null, eof: false } }) })
    proc.on('exit', (code) => {
      cleanup()
      const s = h.session
      if (!s) return
      // codes mpv : 1 = échec au démarrage (avant même le tube : option refusée par un mpv trop ancien),
      // 2 = le fichier n'a pas pu être lu
      const failed = s.error || (code === 1 && !h.connected ? i18n.t('mpvStartFailed', [], s.lang) : null)
        || ((code === 1 || code === 2) && !s.eof ? i18n.t('playFailed', [], s.lang) : null)
      s.finish({ error: failed, exit: exitInfo(s, s.eof && !failed, false) })
    })
  } else {
    const session = { sid: o.sid, key: o.key, proc: null, ended: false }
    const finish = (info) => {
      if (session.ended) return
      session.ended = true
      if (current === session) current = null
      emit('player:exit', { sid: session.sid, key: session.key, ...info })
    }
    // le lien (avec le mot de passe IPTV) passe par une liste de lecture dans un dossier privé,
    // pas en argument : il n'apparaît pas dans la liste des processus de l'ordinateur
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-vlc-'))
    const list = path.join(dir, 'nova.m3u')
    fs.writeFileSync(list, `#EXTM3U\n#EXTINF:-1,${title}\n${o.url.replace(/[\r\n]/g, '')}\n`, { mode: 0o600 })
    // --no-one-instance : un VLC réglé sur « une seule instance » ne passerait pas la liste à sa fenêtre ouverte
    const args = ['--no-one-instance', '--fullscreen', '--play-and-exit', '--no-video-title-show', `--meta-title=${title}`]
    if (start > 0) args.push(`--start-time=${start}`)
    args.push(list)
    const proc = spawn(vlc, args, { stdio: 'ignore' })
    procs.add(proc)
    session.proc = proc
    current = session
    // la liste contient le mot de passe IPTV : effacée dès que VLC l'a lue (10 s), sans attendre sa fermeture
    const erase = () => fs.rm(dir, { recursive: true, force: true }, () => {})
    const eraseTimer = setTimeout(erase, 10000)
    // fermeture de l'application : effacée tout de suite, avant que le processus ne s'arrête
    session.erase = () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} }
    const done = () => { procs.delete(proc); clearTimeout(eraseTimer); erase() }
    proc.on('error', (e) => { done(); emit('player:error', { sid: session.sid, key: session.key, message: i18n.t('vlcLaunchFailed', [e.message], langOf(o)) }); finish({ position: null, duration: null, eof: false }) })
    proc.on('exit', () => { done(); finish({ position: null, duration: null, eof: false }) })
  }
  return engine === 'mpv' ? { engine, embedded: !!host?.embed } : { engine }
}

/** touche appuyée dans la fenêtre de Coco IPTV pendant que le lecteur y est : envoyée à mpv */
function key(name) {
  const k = mpvKey(name)
  if (!k || !host?.alive || !host.embed || !host.socket) return false
  host.send(['keypress', k])
  return true
}

module.exports = { detect, play, stop, key, hasFontsDir, mpvKey, windowIdOf }
