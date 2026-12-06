// Client TMDB de l'iPad (et de l'aperçu navigateur) : même logique que electron/tmdb.cjs sur PC,
// mais les requêtes partent directement de l'appareil (sur iPad, par la couche réseau d'iOS).
// Seuls des noms recherchés et des identifiants TMDB partent vers TMDB : rien sur le serveur IPTV.
import { t, uiLanguage } from './i18n'
import type { TmdbArt, TmdbCollection, TmdbCompany, TmdbCompanyHit, TmdbDetails, TmdbPerson, TmdbPersonHit, TmdbWork } from '../types'

// en développement, le faux serveur peut remplacer TMDB (VITE_TMDB_BASE) ; jamais dans l'application installée
const BASE = (import.meta.env.DEV && import.meta.env.VITE_TMDB_BASE) || 'https://api.themoviedb.org/3'
// langue des fiches : celle de l'interface
const lang = () => (uiLanguage() === 'fr' ? 'fr-FR' : 'en-US')
const TTL = 24 * 3600 * 1000

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const memo = new Map<string, { at: number; data: Json }>() // réponses gardées 24 h

// au plus 6 requêtes simultanées (une grille peut demander plusieurs affiches d'un coup)
let active = 0
const queue: (() => void)[] = []
const slot = () => new Promise<void>((r) => (active < 6 ? (active++, r()) : queue.push(r)))
const release = () => { const n = queue.shift(); if (n) n(); else active-- }

function auth(key: string): { headers: Record<string, string>; param: string | null } {
  const k = String(key || '').trim()
  // clé v4 (« jeton d'accès en lecture », commence par eyJ) ou clé v3 (32 caractères)
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(k)) return { headers: { Authorization: `Bearer ${k}` }, param: null }
  if (/^[0-9a-f]{32}$/i.test(k)) return { headers: {}, param: k }
  throw new Error(t('errors.tmdbBadKey'))
}

async function get(key: string, path: string, params: Record<string, string | number> = {}, { fresh = false } = {}): Promise<Json> {
  const { headers, param } = auth(key)
  const url = new URL(BASE + path)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
  if (param) url.searchParams.set('api_key', param)
  const cacheKey = `${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`
  const hit = fresh ? null : memo.get(cacheKey)
  if (hit && Date.now() - hit.at < TTL) return hit.data

  await slot()
  let data: Json
  try {
    let res: Response
    try {
      // AbortSignal.timeout n'existe qu'à partir d'iOS 16
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
      res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal })
    } catch {
      throw new Error(t('errors.tmdbUnreachable'))
    }
    if (res.status === 401) throw new Error(t('errors.tmdbRefused'))
    if (res.status === 404) throw new Error(t('errors.tmdbNotFound'))
    if (res.status === 429) throw new Error(t('errors.tmdbTooMany'))
    if (!res.ok) throw new Error(t('errors.tmdbStatus', { status: res.status }))
    data = await res.json()
  } finally {
    release()
  }
  memo.set(cacheKey, { at: Date.now(), data })
  if (memo.size > 500) memo.delete(memo.keys().next().value!)
  return data
}

const query = (q: string) => {
  const s = String(q || '').trim().slice(0, 100)
  if (!s) throw new Error(t('errors.tmdbEmpty'))
  return s
}
const id = (v: number | string) => {
  if (!/^\d{1,10}$/.test(String(v))) throw new Error(t('errors.tmdbBadId'))
  return String(v)
}
const year = (d?: string) => (/^\d{4}/.test(d || '') ? d!.slice(0, 4) : '')
const kindOf = (k: string): 'movie' | 'tv' => {
  if (k !== 'movie' && k !== 'tv') throw new Error(t('errors.tmdbBadType'))
  return k
}
// même normalisation que l'interface : accents retirés, lettres de toutes les écritures conservées
const titleKey = (s?: string) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' et ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const IMG = 'https://image.tmdb.org/t/p/'
const img = (p: string | null | undefined, size: string) => (p ? IMG + size + p : '')
// sur une box TV (peu puissante), une image de fond 4K est bien trop lourde à afficher
const onTV = () => typeof document !== 'undefined' && document.documentElement.classList.contains('platform-tv')

/** Titre ou série, réduit à ce dont l'application a besoin pour la correspondance avec le catalogue. */
const work = (w: Json, kind?: 'movie' | 'tv'): TmdbWork => ({
  tmdb: w.id,
  kind: kind || w.media_type,
  title: w.title || w.name || '',
  original: w.original_title || w.original_name || '',
  year: year(w.release_date || w.first_air_date),
  role: w.character || w.job || '',
})

export const tmdbClient = {
  async check(key: string) {
    // jamais depuis la mémoire : c'est cette clé-ci qui doit être acceptée par TMDB
    await get(key, '/configuration', {}, { fresh: true })
    return true
  },

  async searchPeople(key: string, q: string): Promise<TmdbPersonHit[]> {
    const d = await get(key, '/search/person', { query: query(q), language: lang(), include_adult: 'false' })
    return (d.results || []).slice(0, 12).map((p: Json) => ({
      id: p.id,
      name: p.name,
      photo: img(p.profile_path, 'w185'),
      department: p.known_for_department || '',
      knownFor: (p.known_for || []).map((w: Json) => w.title || w.name).filter(Boolean).slice(0, 3),
    }))
  },

  /** Films et séries par titre, dans toutes les langues (« The Invite » trouve aussi « L'Invitation »). */
  async searchTitles(key: string, q: string): Promise<TmdbWork[]> {
    const d = await get(key, '/search/multi', { query: query(q), language: lang(), include_adult: 'false' })
    return (d.results || []).filter((w: Json) => w.media_type === 'movie' || w.media_type === 'tv').slice(0, 20).map((w: Json) => work(w))
  },

  async person(key: string, personId: number): Promise<TmdbPerson> {
    const pid = id(personId)
    const [p, c] = await Promise.all([
      get(key, `/person/${pid}`, { language: lang() }),
      get(key, `/person/${pid}/combined_credits`, { language: lang() }),
    ])
    const credits = [
      ...(c.cast || []).map((w: Json) => ({ ...work(w), as: 'cast' })),
      ...(c.crew || []).filter((w: Json) => ['Director', 'Creator'].includes(w.job)).map((w: Json) => ({ ...work(w), as: 'director' })),
    ].filter((w) => w.kind === 'movie' || w.kind === 'tv')
    return { id: p.id, name: p.name, photo: img(p.profile_path, 'w342'), department: p.known_for_department || '', credits }
  },

  /** Studios dont le nom contient les mots tapés, du plus fourni au moins fourni. TMDB a souvent plusieurs sociétés
   *  du même nom (« A24 » : une petite anglaise d'abord, puis le vrai studio américain) : on compte leurs titres
   *  et on écarte celles qui n'en ont aucun. */
  async searchCompanies(key: string, q: string): Promise<TmdbCompanyHit[]> {
    const d = await get(key, '/search/company', { query: query(q) })
    const words = titleKey(q).split(' ').filter(Boolean)
    const hits: Json[] = (d.results || []).filter((c: Json) => { const n = titleKey(c.name); return words.every((w) => n.includes(w)) }).slice(0, 8)
    // même requête que la première page du studio (company) : elle sera déjà en mémoire si on l'ouvre
    const titles = (path: string, cid: number) => get(key, path, { with_companies: id(cid), sort_by: 'popularity.desc', language: lang(), page: 1 })
      .then((r) => Number(r.total_results ?? r.results?.length ?? 0) || 0).catch(() => 0)
    const counted = await Promise.all(hits.map(async (c) => ({
      id: c.id, name: c.name, logo: img(c.logo_path, 'w185'), country: c.origin_country || '',
      titles: (await titles('/discover/movie', c.id)) + (await titles('/discover/tv', c.id)),
    })))
    return counted.filter((c) => c.titles > 0).sort((a, b) => b.titles - a.titles)
  },

  /** Titres les plus populaires d'un genre (« comédie », « horreur »…), 3 pages. */
  async genre(key: string, kind: string, genreId: number): Promise<TmdbWork[]> {
    const k = kindOf(kind)
    const g = id(genreId)
    const pages = await Promise.all([1, 2, 3].map((page) =>
      get(key, `/discover/${k}`, { with_genres: g, sort_by: 'popularity.desc', 'vote_count.gte': 50, language: lang(), page }).catch(() => ({ results: [] }))))
    return pages.flatMap((d) => d.results || []).map((w: Json) => work(w, k))
  },

  /** Retrouve un titre du catalogue sur TMDB : par titre (et année si connue), meilleur résultat. */
  async find(key: string, kind: string, title: string, yr?: string): Promise<TmdbArt | null> {
    const k = kindOf(kind)
    const q = query(title)
    const y = /^\d{4}$/.test(String(yr || '')) ? String(yr) : ''
    const search = (withYear: boolean) => get(key, `/search/${k}`, {
      query: q, language: lang(), include_adult: 'false',
      ...(withYear && y ? { [k === 'movie' ? 'primary_release_year' : 'first_air_date_year']: y } : {}),
    })
    // la recherche TMDB est approximative : on n'accepte qu'un résultat dont le titre (français ou original)
    // correspond vraiment, et dont l'année est proche quand on la connaît ; sinon rien plutôt qu'un autre film
    const want = titleKey(q)
    const pick = (results?: Json[]) => (results || []).slice(0, 20).find((r) => {
      const ry = Number(year(r.release_date || r.first_air_date)) || 0
      const sameTitle = [r.title, r.name, r.original_title, r.original_name].some((t) => t && titleKey(t) === want)
      return want && sameTitle && (!y || !ry || Math.abs(ry - Number(y)) <= 1)
    })
    let hit = pick((await search(true)).results)
    if (!hit && y) hit = pick((await search(false)).results)
    return hit ? { id: hit.id, poster: img(hit.poster_path, 'w342'), backdrop: img(hit.backdrop_path, 'w1280') } : null
  },

  /** Fiche complète : infos, images HD, bande-annonce, casting avec photos, titres similaires, saga. */
  async details(key: string, kind: string, tmdbId: number): Promise<TmdbDetails> {
    const k = kindOf(kind)
    const d = await get(key, `/${k}/${id(tmdbId)}`, {
      language: lang(), append_to_response: 'credits,videos,recommendations,similar', include_video_language: 'fr,en,null',
    })
    const videos = (d.videos?.results || []).filter((v: Json) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key))
    const trailer = videos.find((v: Json) => v.type === 'Trailer' && v.iso_639_1 === uiLanguage()) || videos.find((v: Json) => v.type === 'Trailer') || videos[0]
    const crew = d.credits?.crew || []
    const directors = k === 'movie' ? crew.filter((c: Json) => c.job === 'Director') : (d.created_by || [])
    const seen = new Set<number>()
    const similar = [...(d.recommendations?.results || []), ...(d.similar?.results || [])]
      .filter((w: Json) => !seen.has(w.id) && seen.add(w.id))
      .map((w: Json) => work(w, k))
    return {
      id: d.id,
      kind: k,
      title: d.title || d.name || '',
      overview: d.overview || '',
      tagline: d.tagline || '',
      poster: img(d.poster_path, 'w500'),
      backdrop: img(d.backdrop_path, onTV() ? 'w1280' : 'original'),
      year: year(d.release_date || d.first_air_date),
      runtime: d.runtime || d.episode_run_time?.[0] || 0,
      genres: (d.genres || []).map((g: Json) => g.name),
      rating: d.vote_average || 0,
      trailer: trailer ? trailer.key : '',
      cast: (d.credits?.cast || []).slice(0, 16).map((c: Json) => ({ id: c.id, name: c.name, character: c.character || '', photo: img(c.profile_path, 'w185') })),
      directors: directors.map((c: Json) => ({ id: c.id, name: c.name })).slice(0, 3),
      similar,
      collection: d.belongs_to_collection ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name } : null,
    }
  },

  /** Saga (collection TMDB) : tous les films dans l'ordre de sortie. */
  async collection(key: string, collectionId: number): Promise<TmdbCollection> {
    const d = await get(key, `/collection/${id(collectionId)}`, { language: lang() })
    const parts = (d.parts || []).map((w: Json) => work(w, 'movie')).sort((a: TmdbWork, b: TmdbWork) => (a.year || '9999').localeCompare(b.year || '9999'))
    return { id: d.id, name: d.name, overview: d.overview || '', backdrop: img(d.backdrop_path, 'w1280'), parts }
  },

  /** Films et séries d'un studio : jusqu'à 10 pages (200 titres) de chaque, par popularité. */
  async company(key: string, companyId: number): Promise<TmdbCompany> {
    const cid = id(companyId)
    const info = await get(key, `/company/${cid}`)
    const pages = async (path: string) => {
      const first = await get(key, path, { with_companies: cid, sort_by: 'popularity.desc', language: lang(), page: 1 })
      const total = Math.min(10, first.total_pages || 1)
      const rest = await Promise.all(Array.from({ length: total - 1 }, (_, i) =>
        get(key, path, { with_companies: cid, sort_by: 'popularity.desc', language: lang(), page: i + 2 }).catch(() => ({ results: [] }))))
      return [first, ...rest].flatMap((d) => d.results || [])
    }
    const [movies, tv] = await Promise.all([pages('/discover/movie'), pages('/discover/tv')])
    return {
      id: info.id,
      name: info.name,
      logo: img(info.logo_path, 'w300'),
      credits: [...movies.map((w: Json) => work(w, 'movie')), ...tv.map((w: Json) => work(w, 'tv'))],
    }
  },
}
