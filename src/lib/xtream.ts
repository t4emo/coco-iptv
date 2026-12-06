// Règles Xtream de l'iPad et d'Android (et de l'aperçu navigateur) : les mêmes que celles du moteur PC
// (electron/xtream.cjs), que les tests vérifient côte à côte. Tout ce qui vient du serveur est de la donnée.
import { t } from './i18n'

export const ACTIONS = new Set([
  'get_live_categories', 'get_live_streams',
  'get_vod_categories', 'get_vod_streams', 'get_vod_info',
  'get_series_categories', 'get_series', 'get_series_info',
  'get_short_epg',
])
const PARAMS = new Set(['category_id', 'vod_id', 'series_id', 'stream_id', 'limit'])
export const SAFE_VALUE = /^[\w-]{1,64}$/

/** Nettoie l'adresse saisie : http(s) uniquement, sans chemin ni identifiants. */
export function normalizeServer(input: string): string {
  let s = String(input || '').trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s)) throw new Error(t('errors.badAddress'))
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s
  let u: URL
  try { u = new URL(s) } catch { throw new Error(t('errors.badAddress')) }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(t('errors.badAddress'))
  if (u.username || u.password) throw new Error(t('errors.badAddress'))
  return `${u.protocol}//${u.host}`
}

/** Vérifie une demande au serveur : action et paramètres sur liste blanche. */
export function checkCall(action: string | undefined, params: Record<string, string | number> = {}) {
  if (action && !ACTIONS.has(action)) throw new Error(t('errors.actionRefused', { action }))
  for (const [k, v] of Object.entries(params)) {
    if (!PARAMS.has(k) || !SAFE_VALUE.test(String(v))) throw new Error(t('errors.paramRefused', { param: k }))
  }
}

/**
 * Bande-annonce : identifiant YouTube seul, ou tiré d'un lien youtube.com / youtu.be (certains serveurs donnent
 * le lien complet). Vide si ce n'est pas une bande-annonce YouTube reconnaissable.
 */
export function youtubeId(value?: string | null): string {
  const s = String(value || '').trim()
  if (/^[\w-]{6,20}$/.test(s)) return s
  let u: URL
  try { u = new URL(s) } catch { return '' }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return ''
  const host = u.hostname.replace(/^(www|m)\./, '')
  let id = ''
  if (host === 'youtu.be') id = u.pathname.slice(1)
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') || (/^\/(?:embed|shorts|v)\/([^/]+)/.exec(u.pathname)?.[1] ?? '')
  }
  return /^[\w-]{6,20}$/.test(id) ? id : ''
}

// listes du catalogue : le serveur doit répondre par un tableau
export const LIST_ACTIONS = new Set(['get_live_categories', 'get_vod_categories', 'get_series_categories', 'get_live_streams', 'get_vod_streams', 'get_series'])

/** Réponse digne d'être gardée en cache : pas une erreur passagère (« auth: 0 », objet vide à la place d'une liste…)
 *  qui écraserait un bon catalogue pendant 12 h. */
export function cacheable(action: string | undefined, data: unknown): boolean {
  if (action && LIST_ACTIONS.has(action)) return Array.isArray(data) && data.length > 0
  if (!data || typeof data !== 'object') return false
  const info = (data as { user_info?: { auth?: unknown } }).user_info
  return !(info && Number(info.auth) === 0)
}
