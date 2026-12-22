const { app, BrowserWindow, dialog, ipcMain, protocol, screen, session, shell, net } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const crypto = require('node:crypto')
const xtream = require('./xtream.cjs')
const player = require('./player.cjs')
const tmdb = require('./tmdb.cjs')
const { accounts, kv, cache, secrets } = require('./store.cjs')
const { isLocalHost, guardedFetch } = require('./netguard.cjs')
const { createDownloads, validDir } = require('./downloads.cjs')
const i18n = require('./i18n.cjs')
const { t } = i18n

// L'app s'appelle Coco IPTV, mais son nom interne reste « Nova IPTV » : c'est lui qui désigne le dossier des
// profils et la clé du trousseau qui chiffre les mots de passe. Changé, les profils déjà enregistrés seraient perdus.
app.setName('Nova IPTV')

// tests et développement : dossier de données séparé, pour ne jamais toucher au vrai profil
if (!app.isPackaged && process.env.NOVA_USER_DATA) app.setPath('userData', process.env.NOVA_USER_DATA)

// mode développement : jamais dans l'application installée
const DEV_URL = !app.isPackaged && process.env.NOVA_DEV ? 'http://localhost:5173' : null
const APP_URL = 'app://nova/index.html'
const DIST = path.join(__dirname, '..', 'dist')

// L'interface est servie par un protocole privé (app://) plutôt que file:// :
// elle n'a ainsi aucun accès aux fichiers de l'ordinateur.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'novaimg', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' }
function handleApp(request) {
  const { host, pathname } = new URL(request.url)
  let file
  try { file = path.normalize(path.join(DIST, decodeURIComponent(pathname))) } catch { return new Response(null, { status: 400 }) }
  if (host !== 'nova' || !file.startsWith(DIST + path.sep)) return new Response(null, { status: 404 })
  try {
    return new Response(fs.readFileSync(file), { headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' } })
  } catch {
    return new Response(null, { status: 404 })
  }
}

let win = null

// ---------- taille de l'interface (façon Kodi) ----------
// L'interface est pensée pour une fenêtre de 1600×900 et s'agrandit/réduit proportionnellement,
// multipliée par le choix de l'utilisateur (Réglages → Affichage, ou Ctrl + / Ctrl - / Ctrl 0).
const display = {
  BASE_W: 1600, BASE_H: 900,
  MIN: 0.6, MAX: 2.5,
  prefs() {
    const p = kv.get('display') || {}
    return { auto: p.auto !== false, scale: Math.min(2, Math.max(0.6, Number(p.scale) || 1)) }
  },
  factor(w) {
    const { auto, scale } = this.prefs()
    const [cw, ch] = w.getContentSize()
    const fit = auto ? Math.min(cw / this.BASE_W, ch / this.BASE_H) : 1
    return Math.min(this.MAX, Math.max(this.MIN, Math.min(1.8, Math.max(0.75, fit)) * scale))
  },
  /** `source` dit d'où vient le changement : l'interface n'affiche un message que pour les raccourcis. */
  apply(w, source = 'window') {
    if (!w || w.isDestroyed()) return
    const f = this.factor(w)
    w.webContents.setZoomFactor(f)
    w.webContents.send('display:changed', { ...this.prefs(), factor: f, source })
  },
  set(patch, source = 'settings') {
    const p = { ...this.prefs(), ...patch }
    p.scale = Math.round(Math.min(2, Math.max(0.6, p.scale)) * 100) / 100
    kv.set('display', p)
    this.apply(win, source)
    return { ...p, factor: win ? this.factor(win) : 1 }
  },
  attach(w) {
    let t = null
    const later = () => { clearTimeout(t); t = setTimeout(() => this.apply(w), 60) }
    w.on('resize', later)
    w.webContents.on('did-finish-load', () => this.apply(w))
    // le zoom de Chromium (Ctrl + molette, pincement) est remplacé par le nôtre
    w.webContents.setVisualZoomLevelLimits(1, 1)
    w.webContents.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
      // touche (QWERTY/AZERTY) ou position physique (Ctrl 0 donne « à » en AZERTY)
      const k = input.key, c = input.code
      if (k === '+' || k === '=' || c === 'NumpadAdd') { e.preventDefault(); this.set({ scale: this.prefs().scale + 0.1 }, 'shortcut') }
      else if (k === '-' || c === 'NumpadSubtract') { e.preventDefault(); this.set({ scale: this.prefs().scale - 0.1 }, 'shortcut') }
      else if (k === '0' || c === 'Digit0' || c === 'Numpad0') { e.preventDefault(); this.set({ scale: 1, auto: true }, 'shortcut') }
    })
    this.apply(w)
  },
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 760, minHeight: 540,
    backgroundColor: '#07070c',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    title: 'Coco IPTV',
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#07070c', symbolColor: '#c9c9d6', height: 38 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  // vidéo dans la fenêtre : les touches vont au lecteur, pas à l'interface cachée dessous
  // (Ctrl, Alt et Cmd restent à Windows et à l'application : Alt+F4 ferme toujours)
  win.webContents.on('before-input-event', (e, input) => {
    if (!inside || input.control || input.alt || input.meta) return
    e.preventDefault()
    if (input.type === 'keyDown') player.key(input.key)
  })
  display.attach(win)
  if (DEV_URL) win.loadURL(DEV_URL)
  else win.loadURL(APP_URL)
}

// ---------- sécurité globale ----------
// comparaison par origine : « http://localhost:5173.exemple.com » ne passe pas pour « http://localhost:5173 »
function sameOrigin(url, base) {
  try {
    const a = new URL(url), b = new URL(base)
    return a.protocol === b.protocol && a.host === b.host
  } catch { return false }
}
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (e, url) => {
    if (!sameOrigin(url, DEV_URL || APP_URL)) e.preventDefault()
  })
  contents.on('will-attach-webview', (e) => e.preventDefault())
})

// ---------- images : novaimg://img/?u=<url>  → téléchargée, vérifiée, mise en cache ----------
const IMG_MAX = 12 * 1024 * 1024
let imgActive = 0
const imgQueue = []
const slot = () => new Promise((r) => (imgActive < 8 ? (imgActive++, r()) : imgQueue.push(r)))
const release = () => { const n = imgQueue.shift(); n ? n() : imgActive-- }

async function handleImage(request) {
  const target = new URL(request.url).searchParams.get('u') || ''
  if (!/^https?:\/\//i.test(target)) return new Response(null, { status: 400 })
  // réseau local : seulement le serveur IPTV d'un profil enregistré (serveur maison) ; tout est permis en développement
  const host = new URL(target).host
  if (app.isPackaged && isLocalHost(new URL(target).hostname) && !accounts.list().some((a) => new URL(a.server).host === host)) {
    return new Response(null, { status: 403 })
  }
  const dir = path.join(app.getPath('userData'), 'imgcache')
  const id = crypto.createHash('sha1').update(target).digest('hex')
  const file = path.join(dir, id)
  try {
    const [type, body] = await Promise.all([fsp.readFile(file + '.t', 'utf8'), fsp.readFile(file)])
    return new Response(body, { headers: { 'Content-Type': type, 'Cache-Control': 'max-age=604800' } })
  } catch {}
  await slot()
  try {
    // redirections et adresse réelle (DNS) vérifiées : une affiche ne peut pas viser le réseau local
    const servers = new Set(accounts.list().map((a) => { try { return new URL(a.server).host } catch { return '' } }))
    const res = app.isPackaged
      ? await guardedFetch(target, { allowed: (h) => servers.has(h), signal: AbortSignal.timeout(20000) })
      : await net.fetch(target, { signal: AbortSignal.timeout(20000) })
    if (!res) return new Response(null, { status: 403 })
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!res.ok || !type.startsWith('image/')) { res.body?.cancel(); return new Response(null, { status: 404 }) }
    const buf = await xtream.readLimited(res, IMG_MAX) // coupe le téléchargement dès que la limite est dépassée
    // écriture atomique : une autre demande de la même image ne lit jamais un fichier à moitié écrit
    await fsp.mkdir(dir, { recursive: true })
    const tmp = `${file}.${crypto.randomUUID()}`
    await fsp.writeFile(tmp, buf)
    await fsp.rename(tmp, file)
    await fsp.writeFile(file + '.t', type)
    return new Response(buf, { headers: { 'Content-Type': type } })
  } catch {
    return new Response(null, { status: 404 })
  } finally {
    release()
  }
}

// ---------- IPC ----------
let downloads = null
// lecture dans la fenêtre de Coco IPTV : { wasFull } (plein écran avant la vidéo), sinon null
let inside = null
/** dossier « Coco IPTV » des Vidéos de l'utilisateur (à défaut, celui du profil de l'application) */
function defaultDownloadsDir() {
  try { return path.join(app.getPath('videos'), 'Coco IPTV') } catch { return path.join(app.getPath('userData'), 'Downloads') }
}
/** dossier choisi dans les Réglages (seulement par la fenêtre du système, jamais par une adresse venue de l'interface) */
const customDownloadsDir = () => validDir(kv.get('downloadsDir'))
const downloadsDir = () => customDownloadsDir() || defaultDownloadsDir()
const downloadsFolder = () => ({ path: downloadsDir(), custom: !!customDownloadsDir() })
/** Coco peut-il écrire dans ce dossier ? (petit fichier d'essai, effacé tout de suite) */
async function canWrite(dir) {
  const probe = path.join(dir, `.coco-iptv-${process.pid}-${Date.now()}`)
  try { await fsp.writeFile(probe, ''); await fsp.rm(probe, { force: true }); return true } catch { return false }
}
// clés gardées par le moteur des téléchargements : l'interface ne peut ni les lire ni les changer par store:get / store:set
const ENGINE_KEYS = new Set(['downloads', 'downloadsDir'])
const userKey = (key) => {
  const k = String(key)
  if (ENGINE_KEYS.has(k)) throw new Error('reserved key')
  return k
}

function strip(userInfo) {
  if (!userInfo || typeof userInfo !== 'object') return null
  const { password, ...rest } = userInfo
  return rest
}

// seule l'interface de Coco IPTV (app://nova, ou le serveur de développement) peut appeler le moteur
function trustedSender(e) {
  const url = e?.senderFrame?.url || ''
  return sameOrigin(url, APP_URL) || (DEV_URL ? sameOrigin(url, DEV_URL) : false)
}

function registerIpc() {
  const ipcHandle = ipcMain.handle.bind(ipcMain)
  const ipcMain2 = { handle: (channel, fn) => ipcHandle(channel, (e, ...args) => {
    if (!trustedSender(e)) throw new Error('forbidden')
    return fn(e, ...args)
  }) }
  const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data) }

  // langue de l'interface : messages du moteur et du lecteur (retenue pour le prochain lancement)
  ipcMain2.handle('app:setLang', (_e, lang) => {
    const v = i18n.setLang(i18n.valid(lang) || i18n.getLang())
    kv.set('uiLang', v)
    return v
  })

  ipcMain2.handle('accounts:list', () => accounts.list())
  ipcMain2.handle('accounts:login', async (_e, form) => {
    const server = xtream.normalizeServer(form?.server)
    const username = String(form?.username || '').trim()
    const password = String(form?.password || '')
    if (!username || !password) throw new Error(t('loginRequired'))
    const data = await xtream.call({ server, username, password }, null, {}, 20000)
    if (!data?.user_info || Number(data.user_info.auth) !== 1) throw new Error(t('loginWrong'))
    const account = accounts.save({ name: String(form?.name || '').trim().slice(0, 40), server, username, password })
    return { account, userInfo: strip(data.user_info), serverInfo: data.server_info || null }
  })
  ipcMain2.handle('accounts:remove', (_e, id) => accounts.remove(String(id)))
  ipcMain2.handle('accounts:info', async (_e, id) => {
    const data = await xtream.call(accounts.get(String(id)), null, {}, 20000)
    return { userInfo: strip(data?.user_info), serverInfo: data?.server_info || null }
  })

  ipcMain2.handle('xtream:call', async (_e, accountId, action, params, opts) => {
    if (!xtream.ACTIONS.has(action)) throw new Error(t('actionRefused'))
    const id = String(accountId)
    const key = `${action}:${JSON.stringify(params || {})}`
    const maxAge = Math.max(0, Number(opts?.cacheMs) || 0)
    if (maxAge > 0 && !opts?.force) {
      const hit = await cache.get(id, key, maxAge)
      if (hit !== null) return hit
    }
    // « Actualiser » (force) : en cas d'échec, une erreur (pas l'ancienne réponse présentée comme neuve)
    const stale = async () => (maxAge > 0 && !opts?.force ? cache.get(id, key, Infinity) : null)
    try {
      const data = await xtream.call(accounts.get(id), action, params || {})
      if (maxAge > 0) {
        // réponse d'erreur passagère (« auth: 0 », objet à la place d'une liste) : pas gardée, l'ancienne sert encore
        if (xtream.cacheable(action, data)) cache.set(id, key, data).catch(() => {})
        else { const old = await stale(); if (old !== null) return old }
      }
      return data
    } catch (err) {
      const old = await stale()
      if (old !== null) return old
      throw err
    }
  })
  ipcMain2.handle('xtream:clearCache', (_e, id) => cache.clear(String(id)))

  ipcMain2.handle('player:detect', () => {
    const d = player.detect()
    return { mpv: !!d.mpv, vlc: !!d.vlc }
  })
  // vidéo dans la fenêtre de Coco IPTV : sous Windows. Sous Linux, l'interface repasse devant la vidéo dès que
  // la fenêtre change de taille (essayé avec X11) : mpv garde sa propre fenêtre
  const canEmbed = () => process.platform === 'win32'
  const windowId = () => {
    const b = win.getNativeWindowHandle()
    return b.length >= 8 ? b.readBigUInt64LE(0).toString() : b.length >= 4 ? String(b.readUInt32LE(0)) : null
  }
  const alive = () => win && !win.isDestroyed()
  // plein écran AVANT de lancer mpv : la fenêtre ne change plus de taille pendant la vidéo (sauf touche F)
  const enterInside = async () => {
    if (inside || !alive()) return
    inside = { wasFull: win.isFullScreen() }
    if (win.isFullScreen()) return
    await new Promise((r) => { win.once('enter-full-screen', r); setTimeout(r, 1500); win.setFullScreen(true) })
  }
  const leaveInside = () => {
    if (!inside) return
    const was = inside.wasFull
    inside = null
    if (alive() && win.isFullScreen() !== was) win.setFullScreen(was)
  }
  // bouton « écran » du lecteur : la fenêtre passe sur l'écran suivant (et y reste en plein écran)
  const nextScreen = () => {
    const all = screen.getAllDisplays()
    if (all.length < 2 || !alive()) return
    const here = screen.getDisplayMatching(win.getBounds())
    const to = all[(all.findIndex((d) => d.id === here.id) + 1) % all.length].workArea
    const full = win.isFullScreen()
    const go = () => {
      const b = win.getBounds()
      const w = Math.min(b.width, to.width), h = Math.min(b.height, to.height)
      win.setBounds({ x: to.x + Math.round((to.width - w) / 2), y: to.y + Math.round((to.height - h) / 2), width: w, height: h })
      if (full) setTimeout(() => { if (alive()) win.setFullScreen(true) }, 300)
    }
    if (!full) return go()
    win.once('leave-full-screen', () => setTimeout(go, 150))
    win.setFullScreen(false)
  }
  // écrans de l'ordinateur (en pixels réels, comme mpv les compte) et celui où se trouve Coco IPTV :
  // le lecteur s'ouvre sur ce même écran, et son bouton « écran » passe aux autres
  const screensNow = () => {
    try {
      const all = screen.getAllDisplays()
      const here = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()
      const real = (d) => (process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds)
      return { list: all.map(real), current: Math.max(0, all.findIndex((d) => d.id === here.id)) }
    } catch { return null }
  }
  ipcMain2.handle('player:play', async (_e, req) => {
    const account = accounts.get(String(req?.accountId))
    const url = xtream.streamUrl(account, req?.kind, req?.streamId, req?.ext)
    // film ou épisode téléchargé : le fichier du dossier Vidéos (chemin trouvé ici, jamais reçu de l'interface)
    const local = req?.kind === 'live' ? null : downloads.localFile(String(req?.accountId), req?.kind, String(req?.streamId))
    const sid = /^[\w-]{1,64}$/.test(String(req?.sid)) ? String(req.sid) : crypto.randomUUID()
    const ui = { subtitle: String(req?.ui?.subtitle || ''), live: req?.kind === 'live', hasNext: !!req?.ui?.hasNext, lang: i18n.valid(req?.ui?.lang) || i18n.getLang() }
    // le volume choisi dans le lecteur est retenu ici, sans passer par l'interface
    const relay = (channel, data) => {
      if (channel === 'player:volume') kv.set('playerVolume', Math.round(data.volume))
      else if (channel === 'player:fullscreen') { if (inside && alive()) win.setFullScreen(!win.isFullScreen()) }
      else if (channel === 'player:screen') { if (inside) nextScreen() }
      else if (channel === 'player:closed') leaveInside()
      else send(channel, data)
    }
    const volume = Number(kv.get('playerVolume') ?? 100)
    // la fenêtre est trouvée ici, jamais reçue de l'interface
    const wid = req?.prefs?.inWindow !== false && canEmbed() && alive() ? windowId() : null
    // épisode enchaîné tout seul : il va dans le lecteur déjà ouvert (ou nulle part), rien à préparer
    if (wid && req?.auto !== true) await enterInside()
    let r
    try {
      r = player.play({ url: local || url, local: !!local, title: req?.title, startAt: req?.startAt, key: String(req?.key || ''), sid, prefs: req?.prefs, ui, volume, auto: req?.auto === true, screens: screensNow(), wid }, relay)
    } catch (e) { leaveInside(); throw e }
    if (!r.embedded && !r.skipped) leaveInside()
    return r
  })
  ipcMain2.handle('player:stop', () => { player.stop(); leaveInside() })

  // ---------- téléchargements (electron/downloads.cjs) ----------
  downloads = createDownloads({
    dir: downloadsDir,
    load: () => kv.get('downloads'),
    save: (items) => kv.set('downloads', items),
    account: (id) => accounts.get(id),
    streamUrl: xtream.streamUrl,
    guardedFetch,
    emit: (items) => send('downloads:changed', items),
  })
  ipcMain2.handle('downloads:list', () => downloads.list())
  ipcMain2.handle('downloads:add', (_e, reqs) => downloads.add(reqs))
  ipcMain2.handle('downloads:pause', (_e, id) => downloads.pause(id))
  ipcMain2.handle('downloads:resume', (_e, id) => downloads.resume(id))
  ipcMain2.handle('downloads:remove', (_e, id) => downloads.remove(id))
  ipcMain2.handle('downloads:hold', (_e, on) => downloads.hold(on === true))
  ipcMain2.handle('downloads:space', () => downloads.space())
  ipcMain2.handle('downloads:folder', () => downloadsFolder())
  ipcMain2.handle('downloads:chooseFolder', async () => {
    const opts = { properties: ['openDirectory', 'createDirectory'], defaultPath: downloadsDir() }
    const r = await (win && !win.isDestroyed() ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts))
    const dir = r.canceled ? null : validDir(r.filePaths?.[0])
    if (!dir) return downloadsFolder()
    if (!(await canWrite(dir))) return { ...downloadsFolder(), error: 'write' }
    kv.set('downloadsDir', dir === defaultDownloadsDir() ? null : dir)
    return downloadsFolder()
  })
  ipcMain2.handle('downloads:resetFolder', () => { kv.set('downloadsDir', null); return downloadsFolder() })

  ipcMain2.handle('display:get', () => ({ ...display.prefs(), factor: win ? display.factor(win) : 1 }))
  ipcMain2.handle('display:set', (_e, patch) => display.set({
    ...(typeof patch?.auto === 'boolean' ? { auto: patch.auto } : {}),
    ...(Number.isFinite(Number(patch?.scale)) ? { scale: Number(patch.scale) } : {}),
  }))

  ipcMain2.handle('store:get', (_e, key) => kv.get(userKey(key)))
  ipcMain2.handle('store:set', (_e, key, value) => kv.set(userKey(key), value))

  // ---------- TMDB (acteurs, réalisateurs, studios) ----------
  const tmdbKey = () => {
    const key = secrets.get('tmdb')
    if (!key) throw new Error(t('tmdbKeyMissing'))
    return key
  }
  ipcMain2.handle('tmdb:status', () => ({ configured: !!secrets.get('tmdb'), encrypted: secrets.isProtected('tmdb') }))
  ipcMain2.handle('tmdb:setKey', async (_e, key) => {
    const k = String(key || '').trim()
    await tmdb.check(k)
    secrets.set('tmdb', k)
  })
  ipcMain2.handle('tmdb:clearKey', () => secrets.set('tmdb', null))
  ipcMain2.handle('tmdb:searchPeople', (_e, q) => tmdb.searchPeople(tmdbKey(), q))
  ipcMain2.handle('tmdb:searchTitles', (_e, q) => tmdb.searchTitles(tmdbKey(), q))
  ipcMain2.handle('tmdb:person', (_e, id) => tmdb.person(tmdbKey(), id))
  ipcMain2.handle('tmdb:searchCompanies', (_e, q) => tmdb.searchCompanies(tmdbKey(), q))
  ipcMain2.handle('tmdb:company', (_e, id) => tmdb.company(tmdbKey(), id))
  ipcMain2.handle('tmdb:genre', (_e, kind, id) => tmdb.genre(tmdbKey(), kind, id))
  ipcMain2.handle('tmdb:find', (_e, kind, title, year) => tmdb.find(tmdbKey(), kind, title, year))
  ipcMain2.handle('tmdb:details', (_e, kind, id) => tmdb.details(tmdbKey(), kind, id))
  ipcMain2.handle('tmdb:collection', (_e, id) => tmdb.collection(tmdbKey(), id))

  // liens externes : uniquement des adresses connues à l'avance
  const LINKS = { tmdbApi: 'https://www.themoviedb.org/settings/api', tmdbSignup: 'https://www.themoviedb.org/signup', tmdb: 'https://www.themoviedb.org' }
  ipcMain2.handle('open:link', (_e, name) => {
    if (!Object.hasOwn(LINKS, name)) throw new Error(t('unknownLink'))
    return shell.openExternal(LINKS[name])
  })

  ipcMain2.handle('open:trailer', (_e, id) => {
    if (!/^[\w-]{6,20}$/.test(String(id))) throw new Error(t('badTrailer'))
    return shell.openExternal(`https://www.youtube.com/watch?v=${id}`)
  })

  // serveur maison (coco-sync) : progression partagée entre les appareils ; seulement une adresse du réseau local
  ipcMain2.handle('sync:post', async (_e, base, key, body) => {
    let u
    try { u = new URL('/v1/sync', String(base)) } catch { return { error: 'network' } }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || !isLocalHost(u.hostname)) return { error: 'network' }
    if (typeof key !== 'string' || key.length > 200 || !body || typeof body !== 'object') return { error: 'network' }
    try {
      const r = await fetch(u, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json', 'X-Coco-Key': key }, body: JSON.stringify(body) })
      if (r.status === 401) return { error: 'key' }
      if (!r.ok) return { error: 'network' }
      return { reply: await r.json() }
    } catch { return { error: 'network' } }
  })
}

// une seule instance : deux fenêtres écraseraient mutuellement favoris et reprises
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return
  // langue des messages : celle choisie dans l'application, sinon celle de l'ordinateur
  try { i18n.setLang(i18n.valid(kv.get('uiLang')) || i18n.fromLocale(app.getLocale())) } catch {}
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  // ni micro, ni caméra, ni USB / série / HID : toutes les vérifications de permission répondent non
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.setDevicePermissionHandler(() => false)
  protocol.handle('app', handleApp)
  protocol.handle('novaimg', handleImage)
  // ni l'interface ni le moteur d'images ne doivent pouvoir lire file://
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (_d, cb) => cb({ cancel: true }))
  registerIpc()
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})

// lecteur fermé d'abord, puis réglages écrits sur le disque (volume compris)
app.on('before-quit', () => { player.stop(true); kv.flush() })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
