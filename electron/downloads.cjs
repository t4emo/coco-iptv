// Téléchargements du PC : films et épisodes gardés dans le dossier Vidéos, pour les regarder sans Internet.
// Mêmes règles que src/lib/downloads.ts (Android et iPad), vérifiées côte à côte par tests/unit/parity.test.ts :
// - l'adresse est construite ici (xtream.streamUrl), jamais reçue de l'interface ;
// - jamais de requête vers le réseau local (guardedFetch), sauf le serveur IPTV du profil ;
// - seulement de la vidéo : type annoncé par le serveur, puis signature du début du fichier (videoSignature) ;
// - le nom du fichier est choisi ici (type, identifiant vérifié, format sur liste blanche) ;
// - taille limitée, place libre vérifiée ; le fichier n'est jamais ouvert autrement que par le lecteur vidéo.
// Un seul téléchargement à la fois, en pause pendant une lecture (une connexion chez le fournisseur).
const path = require('node:path')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const { once } = require('node:events')

const SAFE_VALUE = /^[\w-]{1,64}$/
const DOWNLOAD_FORMATS = ['mp4', 'mkv', 'avi', 'm4v', 'mov', 'ts', 'webm', 'mpg', 'mpeg', 'wmv', 'flv']
const DOWNLOAD_MAX_BYTES = 20 * 1024 ** 3
const DOWNLOAD_MARGIN_BYTES = 500 * 1024 ** 2
const SIGNATURE_BYTES = 380
/** connexion perdue : nouvel essai après 15 s, 5 fois au plus */
const RETRIES = 5
const RETRY_MS = 15000
/** plus rien reçu pendant 60 s : connexion considérée perdue */
const STALL_MS = 60000

const downloadId = (accountId, kind, streamId) => `${accountId}:${kind}:${streamId}`
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '')
const int = (v, min, max) => {
  const n = Math.trunc(Number(v))
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined
}

function checkDownload(r) {
  if (!r || (r.kind !== 'movie' && r.kind !== 'episode')) return null
  const accountId = String(r.accountId ?? '')
  const streamId = String(r.streamId ?? '')
  const ext = String(r.ext ?? '').toLowerCase()
  if (!/^[\w-]{1,64}$/.test(accountId) || !SAFE_VALUE.test(streamId) || !DOWNLOAD_FORMATS.includes(ext)) return null
  const image = typeof r.image === 'string' && /^https?:\/\//i.test(r.image) && r.image.length <= 2000 ? r.image : undefined
  return {
    accountId, kind: r.kind, streamId, ext,
    title: text(r.title, 200) || streamId,
    subtitle: text(r.subtitle, 200) || undefined,
    image,
    seriesId: r.kind === 'episode' ? int(r.seriesId, 0, 1e12) : undefined,
    season: r.kind === 'episode' ? int(r.season, 0, 9999) : undefined,
    episodeNum: r.kind === 'episode' ? int(r.episodeNum, 0, 99999) : undefined,
    episodeTitle: r.kind === 'episode' ? text(r.episodeTitle, 200) || undefined : undefined,
  }
}

/** le profil fait partie du nom : deux fournisseurs peuvent donner le même numéro à deux films différents */
const downloadFileName = (r) => `${r.kind}-${r.streamId}-${r.accountId.slice(0, 8)}.${r.ext}`
/** nom utilisé jusqu'à la version 1.3.8 : ces films-là gardent le leur */
const oldFileName = (r) => `${r.kind}-${r.streamId}.${r.ext}`

function videoContentType(type) {
  const t = String(type || '').toLowerCase().split(';')[0].trim()
  if (!t) return true
  return !(t.startsWith('text/') || t.includes('json') || t.includes('xml') || t.includes('html') || t.startsWith('image/'))
}

function videoSignature(b) {
  const at = (i, ...v) => v.every((x, k) => b[i + k] === x)
  const ascii = (i, s) => at(i, ...Array.from(s, (c) => c.charCodeAt(0)))
  if (b.length < 12) return false
  // MP4 et MOV : les 4 premiers octets donnent la taille du bloc ; un programme ou une page web y a ses propres
  // caractères (« MZ », « <!-- »…), ce qui ferait une taille impossible
  const size = b[0] * 0x1000000 + b[1] * 0x10000 + b[2] * 0x100 + b[3]
  const box = (name, max) => ascii(4, name) && size >= 8 && size <= max
  return box('ftyp', 0xffff)
    || at(0, 0x1a, 0x45, 0xdf, 0xa3)
    || (ascii(0, 'RIFF') && ascii(8, 'AVI '))
    || (b.length >= 377 && b[0] === 0x47 && b[188] === 0x47 && b[376] === 0x47)
    || at(0, 0x00, 0x00, 0x01, 0xba)
    || at(0, 0x46, 0x4c, 0x56, 0x01)
    || at(0, 0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11)
    || box('moov', 0x1fffffff) || box('free', 0x1fffffff) || box('wide', 0xffff)
    || box('mdat', 0x1fffffff) || (ascii(4, 'mdat') && size <= 1) // 0 : jusqu'à la fin ; 1 : taille écrite plus loin
}

function spaceCheck(size, done, free) {
  if (size > DOWNLOAD_MAX_BYTES) return 'size'
  if (free != null && size > 0 && free - (size - done) < DOWNLOAD_MARGIN_BYTES) return 'space'
  if (free != null && free < DOWNLOAD_MARGIN_BYTES) return 'space'
  return null
}

function nextDownload(items, held) {
  if (held || items.some((x) => x.state === 'running')) return null
  return items.filter((x) => x.state === 'queued').sort((a, b) => a.addedAt - b.addedAt)[0] ?? null
}

/** dossier absolu et propre, sinon null (rien de relatif, pas de caractère nul) */
function validDir(d) {
  return typeof d === 'string' && d.length > 0 && d.length <= 1000 && !d.includes('\0') && path.isAbsolute(d) ? path.normalize(d) : null
}

/** `discard` : ce qui est déjà sur le disque est à jeter (pas une vidéo, trop gros) ; sinon c'est gardé pour reprendre */
class Stop extends Error { constructor(code, discard = false) { super(code); this.code = code; this.discard = discard } }

/** Erreur du disque (plein, débranché, protégé) : dite telle quelle, à ne pas confondre avec une connexion perdue. */
const diskStop = (e) => (e instanceof Stop ? e : new Stop(e?.code === 'ENOSPC' || e?.code === 'EDQUOT' ? 'space' : 'disk'))

/** Début du morceau envoyé (« bytes 400-999/1000 » : 400), ou null si le serveur ne le dit pas. */
const rangeStart = (v) => { const m = /^bytes (\d+)-/i.exec(String(v || '').trim()); return m ? Number(m[1]) : null }

/**
 * @param {object} o
 * @param {string | (() => string)} o.dir dossier des nouveaux téléchargements (chacun garde ensuite le sien)
 * @param {() => unknown} o.load liste enregistrée ; @param {(items: object[]) => void} o.save
 * @param {(accountId: string) => {server: string}} o.account profil (lève une erreur s'il n'existe plus)
 * @param {(account: object, kind: string, id: string, ext: string) => string} o.streamUrl
 * @param {Function} o.guardedFetch (netguard.cjs)
 * @param {(items: object[]) => void} o.emit
 */
function createDownloads(o) {
  const wait = o.wait || ((ms) => new Promise((r) => setTimeout(r, ms)))
  const freeSpace = o.freeSpace || (async (dir) => {
    try { const s = await fsp.statfs(dir); return Number(s.bavail) * Number(s.bsize) } catch { return null }
  })
  const dirNow = () => validDir(typeof o.dir === 'function' ? o.dir() : o.dir)
  // chaque téléchargement garde le dossier où il a été commencé : changer de dossier ne perd rien
  const file = (x) => path.join(x.dir || dirNow(), x.file || oldFileName(x))
  // au démarrage : rien ne repart tout seul (comme sur Android et iPad), les fichiers disparus sont oubliés
  let items = (Array.isArray(o.load()) ? o.load() : []).flatMap((raw) => {
    const c = checkDownload(raw)
    if (!c) return []
    // le nom enregistré n'est repris que si c'est bien celui que Coco aurait choisi
    const ok = { ...c, dir: validDir(raw.dir) || dirNow(), ...(raw.file === downloadFileName(c) ? { file: raw.file } : {}) }
    const id = downloadId(ok.accountId, ok.kind, ok.streamId)
    const state = ['done', 'paused', 'error'].includes(raw.state) ? raw.state : 'paused'
    if (state === 'done' && !fs.existsSync(file(ok))) return []
    const n = (v) => Math.max(0, Number(v) || 0)
    return [{ ...ok, id, state, done: n(raw.done), size: n(raw.size), addedAt: n(raw.addedAt), ...(raw.error && state === 'error' ? { error: String(raw.error) } : {}) }]
  })
  let held = false
  let active = null // { id, ctrl, reason }
  const tries = new Map()
  let lastEmit = 0

  const copy = () => items.map((x) => ({ ...x }))
  const changed = (persist = true) => {
    if (persist) o.save(items.map(({ error, ...x }) => (x.state === 'error' ? { ...x, error } : x)))
    lastEmit = Date.now()
    o.emit(copy())
  }
  const progress = () => { if (Date.now() - lastEmit >= 1000) changed(false) }
  const find = (id) => items.find((x) => x.id === id)
  const set = (id, patch) => { items = items.map((x) => (x.id === id ? { ...x, ...patch } : x)) }
  const rmFiles = async (x) => {
    await fsp.rm(file(x) + '.part', { force: true }).catch(() => {})
    await fsp.rm(file(x), { force: true }).catch(() => {})
  }

  const pump = () => {
    if (active) return // le précédent se termine encore : il relancera la file
    const next = nextDownload(items, held)
    if (next) void run(next.id)
  }

  async function readHead(p) {
    const h = await fsp.open(p, 'r')
    try {
      const b = Buffer.alloc(SIGNATURE_BYTES)
      const { bytesRead } = await h.read(b, 0, SIGNATURE_BYTES, 0)
      return b.subarray(0, bytesRead)
    } finally { await h.close() }
  }

  async function run(id) {
    const x = find(id)
    if (!x) return
    const ctrl = new AbortController()
    active = { id, ctrl, reason: null }
    set(id, { state: 'running', error: undefined })
    changed()
    const part = file(x) + '.part'
    let stall = null
    const touch = () => { clearTimeout(stall); stall = setTimeout(() => { active.reason ??= 'stall'; ctrl.abort() }, STALL_MS) }
    let ws = null
    let wsError = null
    try {
      await fsp.mkdir(path.dirname(part), { recursive: true }).catch((e) => { throw diskStop(e) })
      let done = 0
      try { done = (await fsp.stat(part)).size } catch { /* pas encore commencé */ }
      let checked = false
      // début du fichier, gardé pour reconnaître une vidéo ; reprise : le début déjà reçu est relu et vérifié aussi
      let head = done > 0 ? await readHead(part).catch((e) => { throw diskStop(e) }) : Buffer.alloc(0)
      if (done >= SIGNATURE_BYTES) {
        if (!videoSignature(head)) throw new Stop('server', true)
        checked = true
      }
      const account = o.account(x.accountId)
      const url = o.streamUrl(account, x.kind, x.streamId, x.ext)
      const home = new URL(account.server).host
      touch()
      const res = await o.guardedFetch(url, { allowed: (h) => h === home, signal: ctrl.signal, headers: done > 0 ? { Range: `bytes=${done}-` } : undefined })
      if (!res) throw new Stop('server') // redirection vers le réseau local, ou trop de redirections
      if (res.status === 416) { await fsp.rm(part, { force: true }); throw new Stop('network') } // fichier changé : on recommence
      // refus souvent passager (compte déjà utilisé sur la télé…) : ce qui est déjà reçu est gardé
      if (res.status !== 200 && res.status !== 206) throw new Stop(res.status >= 500 || res.status === 429 ? 'network' : 'refused')
      if (!videoContentType(res.headers.get('content-type'))) throw new Stop('server')
      const from = res.status === 206 ? rangeStart(res.headers.get('content-range')) : 0
      // le serveur ne sait pas reprendre : il recommence au début, nous aussi
      if (from === 0 && done > 0) { done = 0; checked = false; head = Buffer.alloc(0) }
      const len = Number(res.headers.get('content-length')) || 0
      const size = len > 0 ? done + len : 0
      // autre endroit que demandé, ou film remplacé depuis (autre taille) : coller les deux morceaux donnerait un film abîmé
      if (done > 0 && ((from != null && from !== done) || (x.size > 0 && size > 0 && size !== x.size))) {
        await fsp.rm(part, { force: true })
        throw new Stop('network')
      }
      const err = spaceCheck(size, done, await freeSpace(path.dirname(part)))
      if (err) throw new Stop(err)
      set(id, { done, size })
      changed(false)
      // fichier ouvert seulement une fois la vidéo reconnue : sinon, rien n'est créé sur le disque
      const append = done > 0
      const out = () => {
        if (!ws) {
          ws = fs.createWriteStream(part, { flags: append ? 'a' : 'w' })
          // disque plein ou débranché : l'erreur peut arriver à tout moment, même en attendant le réseau
          ws.on('error', (e) => { wsError ??= e; ctrl.abort() })
        }
        return ws
      }
      const write = async (c) => {
        if (wsError) throw diskStop(wsError)
        if (!out().write(c)) await once(ws, 'drain').catch((e) => { throw diskStop(e) })
      }
      let pending = []
      for await (let chunk of res.body) {
        // arrêté (pause, lecture, suppression) : on n'attend pas que la connexion se ferme d'elle-même
        if (ctrl.signal.aborted) throw new Stop('network')
        touch()
        done += chunk.length
        if (done > DOWNLOAD_MAX_BYTES || (size > 0 && done > size)) throw new Stop('size', true)
        // vérifié avant d'écrire : ce qui n'est pas une vidéo n'arrive jamais dans le dossier
        if (!checked) {
          head = Buffer.concat([head, chunk]).subarray(0, SIGNATURE_BYTES)
          pending.push(chunk)
          if (head.length < SIGNATURE_BYTES) continue
          if (!videoSignature(head)) throw new Stop('server')
          checked = true
          chunk = Buffer.concat(pending)
          pending = []
        }
        await write(chunk)
        if (ctrl.signal.aborted) throw new Stop('network')
        set(id, { done })
        progress()
      }
      // fichier plus court que la signature : vérifié maintenant, écrit seulement si c'est une vidéo
      if (!checked) {
        if (!videoSignature(head)) throw new Stop('server')
        for (const c of pending) await write(c)
      }
      const w = out()
      await new Promise((r, j) => w.end((e) => (e ? j(diskStop(wsError || e)) : r())))
      ws = null
      if (size > 0 && done < size) throw new Stop('network') // coupé avant la fin
      await fsp.rename(part, file(x)).catch((e) => { throw diskStop(e) })
      tries.delete(id)
      set(id, { state: 'done', done, size: done })
    } catch (err) {
      const e = wsError ? diskStop(wsError) : err
      // un fichier déjà fermé (erreur du disque) ne préviendra plus : on ne l'attend pas
      if (ws) { const w = ws; ws = null; if (!w.closed) await new Promise((r) => { w.once('close', r); w.destroy() }) }
      const reason = active?.reason
      const code = e instanceof Stop ? e.code : reason === 'stall' || !reason ? 'network' : null
      // pause : déjà affichée ; reprise demandée entre-temps : on la garde
      if (reason === 'pause') { if (find(id)?.state === 'running') set(id, { state: 'paused' }) }
      // en pause juste avant la lecture : la pause est gardée
      else if (reason === 'hold') { if (find(id)?.state === 'running') set(id, { state: 'queued' }) }
      else if (reason === 'remove') { /* déjà retiré */ }
      else if (code === 'network' && (tries.get(id) || 0) < RETRIES) {
        tries.set(id, (tries.get(id) || 0) + 1)
        set(id, { state: 'paused', error: undefined })
        void wait(RETRY_MS).then(() => { if (find(id)?.state === 'paused' && tries.has(id)) { set(id, { state: 'queued' }); changed(); pump() } })
      } else {
        tries.delete(id)
        // ce n'est pas une vidéo, ou elle est trop grosse : rien n'est gardé
        if (e.discard) { await fsp.rm(part, { force: true }).catch(() => {}); set(id, { done: 0 }) }
        set(id, { state: 'error', error: code || 'network' })
      }
    } finally {
      clearTimeout(stall)
      ctrl.abort() // connexion rendue tout de suite au fournisseur, même après un refus
      if (active?.id === id) active = null
      if (find(id)) changed()
      pump()
    }
  }

  const stop = (id, reason) => { if (active?.id === id) { active.reason = reason; active.ctrl.abort() } }

  return {
    list: () => copy(),
    add(reqs) {
      const now = Date.now()
      let i = 0
      for (const r of Array.isArray(reqs) ? reqs.slice(0, 500) : []) {
        const ok = checkDownload(r)
        if (!ok) continue
        const id = downloadId(ok.accountId, ok.kind, ok.streamId)
        if (find(id)) continue
        items.push({ ...ok, dir: dirNow(), file: downloadFileName(ok), id, state: 'queued', done: 0, size: 0, addedAt: now + i++ })
      }
      changed()
      pump()
    },
    pause(id) {
      const x = find(String(id))
      if (!x) return
      tries.delete(x.id)
      if (x.state !== 'running' && x.state !== 'queued') return
      // affiché tout de suite, même si la connexion met du temps à se couper
      set(x.id, { state: 'paused' })
      changed()
      stop(x.id, 'pause')
    },
    resume(id) {
      const x = find(String(id))
      if (!x || (x.state !== 'paused' && x.state !== 'error')) return
      tries.delete(x.id)
      set(x.id, { state: 'queued', error: undefined })
      changed()
      pump()
    },
    async remove(id) {
      const x = find(String(id))
      if (!x) return
      tries.delete(x.id)
      items = items.filter((y) => y.id !== x.id)
      stop(x.id, 'remove')
      changed()
      // le fichier en cours d'écriture est effacé une fois fermé
      if (active?.id === x.id) await new Promise((r) => setTimeout(r, 300))
      await rmFiles(x)
    },
    hold(on) {
      held = !!on
      if (held && active) stop(active.id, 'hold')
      else if (!held) pump()
    },
    async space() {
      return { free: await freeSpace(dirNow()), used: items.reduce((n, x) => n + (Number(x.done) || 0), 0) }
    },
    /** fichier d'un film ou d'un épisode entièrement téléchargé, sinon null */
    localFile(accountId, kind, streamId) {
      const x = find(downloadId(String(accountId), String(kind), String(streamId)))
      if (!x || x.state !== 'done') return null
      const p = file(x)
      return fs.existsSync(p) ? p : null
    },
  }
}

module.exports = {
  createDownloads, validDir, checkDownload, videoSignature, videoContentType, spaceCheck, nextDownload, downloadFileName, downloadId,
  DOWNLOAD_FORMATS, DOWNLOAD_MAX_BYTES, DOWNLOAD_MARGIN_BYTES, SIGNATURE_BYTES,
}
