// Stockage local : comptes (mot de passe chiffré par le système), données utilisateur et cache catalogue.
const { app, safeStorage } = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { t } = require('./i18n.cjs')

const dir = () => app.getPath('userData')
const file = (name) => path.join(dir(), name)

// Chaque fichier a une copie (« .bak »), écrite juste après lui : une coupure de courant n'abîme jamais les deux.
// Un fichier illisible n'est jamais pris pour un fichier vide : sa copie le remplace, et il est mis de côté
// (« .abime ») avant d'être réécrit.
const damaged = new Set()

/** contenu du fichier s'il est du type attendu (liste ou objet) ; null : absent ; undefined : illisible */
function readFile(target, fallback) {
  for (let attempt = 0; ; attempt++) {
    try {
      const x = JSON.parse(fs.readFileSync(target, 'utf8'))
      return x && typeof x === 'object' && Array.isArray(x) === Array.isArray(fallback) ? x : undefined
    } catch (e) {
      if (e.code === 'ENOENT') return null
      if (!e.code || attempt >= 3) return undefined
      // fichier tenu un instant par un antivirus : on attend un peu (erreur du système, pas du contenu)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40)
    }
  }
}
function readJson(name, fallback) {
  const main = readFile(file(name), fallback)
  if (main) { damaged.delete(name); return main }
  if (main === undefined) damaged.add(name)
  return readFile(file(name) + '.bak', fallback) || fallback // rien du tout : premier lancement
}
function writeJson(name, data) {
  const target = file(name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const text = JSON.stringify(data)
  // lisible par ce seul compte de l'ordinateur (comptes, secrets chiffrés…)
  const put = (to) => {
    const tmp = to + '.tmp'
    const h = fs.openSync(tmp, 'w', 0o600)
    // vraiment sur le disque avant de remplacer l'ancien fichier
    try { fs.writeFileSync(h, text); fs.fsyncSync(h) } finally { fs.closeSync(h) }
    fs.renameSync(tmp, to)
  }
  if (damaged.has(name)) {
    try { fs.renameSync(target, target + '.abime') } catch (e) { if (e.code !== 'ENOENT') throw e }
    damaged.delete(name)
  }
  put(target)
  try { put(target + '.bak') } catch { /* la copie sera refaite au prochain enregistrement */ }
}

// ---------- comptes ----------
/** Identifiant de compte : toujours un UUID, jamais un chemin (il sert à nommer le dossier de cache). */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function checkId(id) {
  if (!ID.test(String(id))) throw new Error(t('badAccount'))
  return String(id)
}

/**
 * Vrai chiffrement disponible ? Sous Linux sans trousseau (gnome-keyring, kwallet),
 * Chromium utilise « basic_text » : une clé fixe connue de tous, donc pas une vraie protection.
 */
function strongEncryption() {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform !== 'linux') return true
  const backend = safeStorage.getSelectedStorageBackend?.()
  return !!backend && backend !== 'basic_text' && backend !== 'unknown'
}
function encrypt(text) {
  if (safeStorage.isEncryptionAvailable()) return { enc: 'os', value: safeStorage.encryptString(text).toString('base64') }
  return { enc: 'none', value: Buffer.from(text, 'utf8').toString('base64') }
}
function decrypt(secret) {
  if (secret.enc !== 'os') return Buffer.from(secret.value, 'base64').toString('utf8')
  try {
    return safeStorage.decryptString(Buffer.from(secret.value, 'base64'))
  } catch {
    throw new Error(t('passwordUnreadable'))
  }
}

const accounts = {
  list() {
    const strong = strongEncryption()
    return readJson('accounts.json', []).map(({ secret, ...pub }) => ({ ...pub, encrypted: strong && secret.enc === 'os' }))
  },
  /** Compte complet avec mot de passe : réservé au processus principal. */
  get(id) {
    const safe = checkId(id) // vérifié même quand aucun compte n'existe encore
    const a = readJson('accounts.json', []).find((x) => x.id === safe)
    if (!a) throw new Error(t('accountNotFound'))
    return { id: a.id, name: a.name, server: a.server, username: a.username, password: decrypt(a.secret) }
  },
  save({ name, server, username, password }) {
    const all = readJson('accounts.json', [])
    const existing = all.find((x) => x.server === server && x.username === username)
    const id = existing?.id || crypto.randomUUID()
    const entry = { id, name: name || username, server, username, secret: encrypt(password), createdAt: existing?.createdAt || Date.now() }
    writeJson('accounts.json', [...all.filter((x) => x.id !== id), entry])
    return { id, name: entry.name, server, username, encrypted: strongEncryption() && entry.secret.enc === 'os' }
  },
  remove(id) {
    const safe = checkId(id)
    writeJson('accounts.json', readJson('accounts.json', []).filter((x) => x.id !== safe))
    // un ancien fichier mis de côté peut encore contenir ce profil
    fs.rmSync(file('accounts.json.abime'), { force: true })
    cache.clear(safe)
  },
}

// ---------- autres secrets (clé TMDB…) : chiffrés comme les mots de passe ----------
const secrets = {
  get(name) {
    const entry = readJson('secrets.json', {})[name]
    return entry ? decrypt(entry) : null
  },
  /** Vraiment chiffré par le trousseau du système (et pas seulement encodé) ? */
  isProtected(name) {
    const entry = readJson('secrets.json', {})[name]
    return !!entry && entry.enc === 'os' && strongEncryption()
  },
  set(name, value) {
    const all = readJson('secrets.json', {})
    if (value) all[name] = encrypt(value)
    else delete all[name]
    writeJson('secrets.json', all)
  },
}

// ---------- données utilisateur (favoris, reprise, réglages) ----------
const KEY = /^[\w:.-]{1,100}$/
// ni « __proto__ » ni « constructor » : une clé ne doit jamais toucher au fonctionnement des objets
const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
const validKey = (key) => typeof key === 'string' && KEY.test(key) && !RESERVED.has(key)
let userData = null
let saveTimer = null
/** Disque plein, fichier tenu par un antivirus… : l'application continue et réessaie un peu plus tard. */
function saveUserData() {
  clearTimeout(saveTimer)
  try { writeJson('userdata.json', userData) } catch { saveTimer = setTimeout(saveUserData, 5000) }
}
const kv = {
  get(key) {
    if (!validKey(key)) throw new Error(t('badKey'))
    userData ??= readJson('userdata.json', {})
    return userData[key] ?? null
  },
  set(key, value) {
    if (!validKey(key)) throw new Error(t('badKey'))
    userData ??= readJson('userdata.json', {})
    userData[key] = value
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveUserData, 400)
  },
  flush() {
    if (userData) saveUserData()
  },
}

// ---------- cache catalogue (par compte, asynchrone : les gros catalogues ne bloquent pas la fenêtre) ----------
const cache = {
  path(accountId, key) {
    const safe = crypto.createHash('sha1').update(key).digest('hex')
    return path.join(dir(), 'cache', checkId(accountId), safe + '.json')
  },
  async get(accountId, key, maxAgeMs) {
    const target = this.path(accountId, key)
    try {
      const st = await fsp.stat(target)
      if (Date.now() - st.mtimeMs > maxAgeMs) return null
      return JSON.parse(await fsp.readFile(target, 'utf8'))
    } catch { return null }
  },
  async set(accountId, key, data) {
    const target = this.path(accountId, key)
    const tmp = `${target}.${crypto.randomUUID()}.tmp`
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.writeFile(tmp, JSON.stringify(data))
    await fsp.rename(tmp, target)
  },
  clear(accountId) { fs.rmSync(path.join(dir(), 'cache', checkId(accountId)), { recursive: true, force: true }) },
}

module.exports = { accounts, kv, cache, secrets }
