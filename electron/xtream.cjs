// Client Xtream Codes. Tout ce qui revient du serveur est traité comme de la donnée :
// actions et paramètres sur liste blanche, JSON uniquement, taille et durée limitées.
const { t } = require('./i18n.cjs')
const { guardedFetch } = require('./netguard.cjs')

const ACTIONS = new Set([
  'get_live_categories', 'get_live_streams',
  'get_vod_categories', 'get_vod_streams', 'get_vod_info',
  'get_series_categories', 'get_series', 'get_series_info',
  'get_short_epg',
])
const PARAMS = new Set(['category_id', 'vod_id', 'series_id', 'stream_id', 'limit'])
const SAFE_VALUE = /^[\w-]{1,64}$/
const MAX_BYTES = 200 * 1024 * 1024

/** Nettoie l'adresse saisie : http(s) uniquement, sans chemin. */
function normalizeServer(input) {
  let s = String(input || '').trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s)) throw new Error(t('badAddress'))
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s
  let u
  try { u = new URL(s) } catch { throw new Error(t('badAddress')) } // message clair plutôt que « Invalid URL »
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(t('badAddress'))
  if (u.username || u.password) throw new Error(t('badAddress'))
  return `${u.protocol}//${u.host}`
}

/** Lit le corps d'une réponse en s'arrêtant dès que la limite est dépassée (jamais tout en mémoire d'abord). */
async function readLimited(res, max) {
  const len = Number(res.headers.get('content-length') || 0)
  if (len > max) throw new Error(t('tooLarge'))
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) { reader.cancel(); throw new Error(t('tooLarge')) }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

async function call(account, action, params = {}, timeoutMs = 45000) {
  if (action && !ACTIONS.has(action)) throw new Error(t('actionRefusedNamed', [action]))
  const url = new URL('/player_api.php', account.server)
  url.searchParams.set('username', account.username)
  url.searchParams.set('password', account.password)
  if (action) url.searchParams.set('action', action)
  for (const [k, v] of Object.entries(params || {})) {
    if (!PARAMS.has(k) || !SAFE_VALUE.test(String(v))) throw new Error(t('paramRefused', [k]))
    url.searchParams.set(k, String(v))
  }
  let res
  try {
    // redirections suivies une à une : jamais vers le réseau local (sauf si le serveur IPTV y est lui-même)
    res = await guardedFetch(url.href, { allowed: (h) => h === url.host, signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } })
  } catch (e) {
    if (e.name === 'TimeoutError') throw new Error(t('serverTimeout'))
    // adresse mal tapée, port fermé, certificat https invalide (fréquent chez les fournisseurs IPTV)
    const code = String(e.cause?.code || '')
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') throw new Error(t('serverNotFound'))
    if (code === 'ECONNREFUSED') throw new Error(t('serverRefused'))
    if (/CERT|SSL|TLS/i.test(code)) throw new Error(t('serverCert'))
    throw new Error(t('serverUnreachable'))
  }
  if (!res) throw new Error(t('serverUnreachable')) // redirection refusée
  if (res.status === 401 || res.status === 403) throw new Error(t('loginWrong'))
  if (!res.ok) throw new Error(t('serverError', [res.status]))
  const text = (await readLimited(res, MAX_BYTES)).toString('utf8')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(t('serverUnreadable'))
  }
}

/** Adresse de lecture : construite ici, jamais reçue telle quelle de l'interface. */
function streamUrl(account, kind, id, ext) {
  const folder = { live: 'live', movie: 'movie', episode: 'series' }[kind]
  if (!folder) throw new Error(t('unknownStream'))
  if (!SAFE_VALUE.test(String(id))) throw new Error(t('badId'))
  const e = /^[a-z0-9]{1,5}$/i.test(String(ext || '')) ? ext : (kind === 'live' ? 'ts' : 'mp4')
  const u = encodeURIComponent
  return `${account.server}/${folder}/${u(account.username)}/${u(account.password)}/${id}.${e}`
}

// listes du catalogue : le serveur doit répondre par un tableau (même règle que src/lib/xtream.ts)
const LIST_ACTIONS = new Set(['get_live_categories', 'get_vod_categories', 'get_series_categories', 'get_live_streams', 'get_vod_streams', 'get_series'])
/** Réponse digne d'être gardée en cache (pas une erreur passagère qui écraserait un bon catalogue pendant 12 h) */
function cacheable(action, data) {
  if (action && LIST_ACTIONS.has(action)) return Array.isArray(data) && data.length > 0
  if (!data || typeof data !== 'object') return false
  return !(data.user_info && Number(data.user_info.auth) === 0)
}

module.exports = { call, streamUrl, normalizeServer, readLimited, ACTIONS, cacheable }
