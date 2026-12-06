// Client TMDB (The Movie Database) : recherche d'acteurs, de réalisateurs et de studios.
// Seuls des noms recherchés et des identifiants TMDB partent vers TMDB : rien sur le serveur IPTV.
const { readLimited } = require('./xtream.cjs')
const { t } = require('./i18n.cjs')

// en développement, le faux serveur peut remplacer TMDB (NOVA_TMDB_BASE) ; jamais dans l'application installée
const BASE = (!require('electron').app.isPackaged && process.env.NOVA_TMDB_BASE) || 'https://api.themoviedb.org/3'
const LANG = 'fr-FR'
const MAX_BYTES = 8 * 1024 * 1024
const TTL = 24 * 3600 * 1000

const memo = new Map() // réponses gardées 24 h : une même recherche ne repart pas vers TMDB

// au plus 6 requêtes simultanées (une grille peut demander plusieurs affiches d'un coup)
let active = 0
const queue = []
const slot = () => new Promise((r) => (active < 6 ? (active++, r()) : queue.push(r)))
const release = () => { const n = queue.shift(); n ? n() : active-- }

function auth(key) {
  const k = String(key || '').trim()
  // clé v4 (« jeton d'accès en lecture », commence par eyJ) ou clé v3 (32 caractères)
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(k)) return { headers: { Authorization: `Bearer ${k}` }, param: null }
  if (/^[0-9a-f]{32}$/i.test(k)) return { headers: {}, param: k }
  throw new Error(t('tmdbKeyInvalid'))
}

async function get(key, path, params = {}, { fresh = false } = {}) {
  const { headers, param } = auth(key)
  const url = new URL(BASE + path)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
  if (param) url.searchParams.set('api_key', param)
  const cacheKey = `${path}?${new URLSearchParams(params)}`
  const hit = fresh ? null : memo.get(cacheKey)
  if (hit && Date.now() - hit.at < TTL) return hit.data

  await slot()
  let data
  try {
    let res
    try {
      res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) })
    } catch {
      throw new Error(t('tmdbUnreachable'))
    }
    if (res.status === 401) throw new Error(t('tmdbKeyRefused'))
    if (res.status === 404) throw new Error(t('tmdbNotFound'))
    if (res.status === 429) throw new Error(t('tmdbTooMany'))
    if (!res.ok) throw new Error(t('tmdbError', [res.status]))
    data = JSON.parse((await readLimited(res, MAX_BYTES)).toString('utf8'))
  } finally {
    release()
  }
  memo.set(cacheKey, { at: Date.now(), data })
  if (memo.size > 500) memo.delete(memo.keys().next().value)
  return data
}

const query = (q) => {
  const s = String(q || '').trim().slice(0, 100)
  if (!s) throw new Error(t('tmdbEmpty'))
  return s
}
const id = (v) => {
  if (!/^\d{1,10}$/.test(String(v))) throw new Error(t('tmdbBadId'))
  return String(v)
}
const year = (d) => (/^\d{4}/.test(d || '') ? d.slice(0, 4) : '')
const kindOf = (k) => {
  if (k !== 'movie' && k !== 'tv') throw new Error(t('tmdbBadType'))
  return k
}
// même normalisation que l'interface : accents retirés, lettres de toutes les écritures conservées
const titleKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' et ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const IMG = 'https://image.tmdb.org/t/p/'
const img = (p, size) => (p ? IMG + size + p : '')

/** Titre ou série, réduit à ce dont l'application a besoin pour la correspondance avec le catalogue. */
const work = (w, kind) => ({
  tmdb: w.id,
  kind: kind || w.media_type,
  title: w.title || w.name || '',
  original: w.original_title || w.original_name || '',
  year: year(w.release_date || w.first_air_date),
  role: w.character || w.job || '',
})

const api = {
  async check(key) {
    // jamais depuis la mémoire : c'est cette clé-ci qui doit être acceptée par TMDB
    await get(key, '/configuration', {}, { fresh: true })
    return true
  },

  async searchPeople(key, q) {
    const d = await get(key, '/search/person', { query: query(q), language: LANG, include_adult: 'false' })
    return (d.results || []).slice(0, 12).map((p) => ({
      id: p.id,
      name: p.name,
      photo: p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : '',
      department: p.known_for_department || '',
      knownFor: (p.known_for || []).map((w) => w.title || w.name).filter(Boolean).slice(0, 3),
    }))
  },

  /** Films et séries par titre, dans toutes les langues (« The Invite » trouve aussi « L'Invitation »). */
  async searchTitles(key, q) {
    const d = await get(key, '/search/multi', { query: query(q), language: LANG, include_adult: 'false' })
    return (d.results || []).filter((w) => w.media_type === 'movie' || w.media_type === 'tv').slice(0, 20).map((w) => work(w))
  },

  async person(key, personId) {
    const pid = id(personId)
    const [p, c] = await Promise.all([
      get(key, `/person/${pid}`, { language: LANG }),
      get(key, `/person/${pid}/combined_credits`, { language: LANG }),
    ])
    const credits = [
      ...(c.cast || []).map((w) => ({ ...work(w), as: 'cast' })),
      ...(c.crew || []).filter((w) => ['Director', 'Creator'].includes(w.job)).map((w) => ({ ...work(w), as: 'director' })),
    ].filter((w) => w.kind === 'movie' || w.kind === 'tv')
    return {
      id: p.id,
      name: p.name,
      photo: p.profile_path ? `https://image.tmdb.org/t/p/w342${p.profile_path}` : '',
      department: p.known_for_department || '',
      credits,
    }
  },

  /** Studios dont le nom contient les mots tapés, du plus fourni au moins fourni. TMDB a souvent plusieurs sociétés
   *  du même nom (« A24 » : une petite anglaise d'abord, puis le vrai studio américain) : on compte leurs titres
   *  et on écarte celles qui n'en ont aucun. */
  async searchCompanies(key, q) {
    const d = await get(key, '/search/company', { query: query(q) })
    const words = titleKey(q).split(' ').filter(Boolean)
    const hits = (d.results || []).filter((c) => { const n = titleKey(c.name); return words.every((w) => n.includes(w)) }).slice(0, 8)
    // même requête que la première page du studio (company) : elle sera déjà en mémoire si on l'ouvre
    const titles = (path, cid) => get(key, path, { with_companies: id(cid), sort_by: 'popularity.desc', language: LANG, page: 1 })
      .then((r) => Number(r.total_results ?? r.results?.length ?? 0) || 0).catch(() => 0)
    const counted = await Promise.all(hits.map(async (c) => ({
      id: c.id,
      name: c.name,
      logo: img(c.logo_path, 'w185'),
      country: c.origin_country || '',
      titles: (await titles('/discover/movie', c.id)) + (await titles('/discover/tv', c.id)),
    })))
    return counted.filter((c) => c.titles > 0).sort((a, b) => b.titles - a.titles)
  },

  /** Titres les plus populaires d'un genre (« comédie », « horreur »…), 3 pages. */
  async genre(key, kind, genreId) {
    const k = kindOf(kind)
    const g = id(genreId)
    const pages = await Promise.all([1, 2, 3].map((page) =>
      get(key, `/discover/${k}`, { with_genres: g, sort_by: 'popularity.desc', 'vote_count.gte': 50, language: LANG, page }).catch(() => ({ results: [] }))))
    return pages.flatMap((d) => d.results || []).map((w) => work(w, k))
  },

  /** Retrouve un titre du catalogue sur TMDB : par titre (et année si connue), meilleur résultat. */
  async find(key, kind, title, yr) {
    const k = kindOf(kind)
    const q = query(title)
    const y = /^\d{4}$/.test(String(yr || '')) ? String(yr) : ''
    const search = (withYear) => get(key, `/search/${k}`, {
      query: q, language: LANG, include_adult: 'false',
      ...(withYear && y ? { [k === 'movie' ? 'primary_release_year' : 'first_air_date_year']: y } : {}),
    })
    // la recherche TMDB est approximative : on n'accepte qu'un résultat dont le titre (français ou original)
    // correspond vraiment, et dont l'année est proche quand on la connaît ; sinon rien plutôt qu'un autre film
    const want = titleKey(q)
    const pick = (results) => (results || []).slice(0, 20).find((r) => {
      const ry = Number(year(r.release_date || r.first_air_date)) || 0
      const sameTitle = [r.title, r.name, r.original_title, r.original_name].some((t) => t && titleKey(t) === want)
      return want && sameTitle && (!y || !ry || Math.abs(ry - Number(y)) <= 1)
    })
    let hit = pick((await search(true)).results)
    if (!hit && y) hit = pick((await search(false)).results)
    return hit ? { id: hit.id, poster: img(hit.poster_path, 'w342'), backdrop: img(hit.backdrop_path, 'w1280') } : null
  },

  /** Fiche complète : infos, images HD, bande-annonce, casting avec photos, titres similaires, saga. */
  async details(key, kind, tmdbId) {
    const k = kindOf(kind)
    const d = await get(key, `/${k}/${id(tmdbId)}`, {
      language: LANG, append_to_response: 'credits,videos,recommendations,similar', include_video_language: 'fr,en,null',
    })
    const videos = (d.videos?.results || []).filter((v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key))
    const trailer = videos.find((v) => v.type === 'Trailer' && v.iso_639_1 === 'fr') || videos.find((v) => v.type === 'Trailer') || videos[0]
    const crew = d.credits?.crew || []
    const directors = k === 'movie'
      ? crew.filter((c) => c.job === 'Director')
      : (d.created_by || [])
    const seen = new Set()
    const similar = [...(d.recommendations?.results || []), ...(d.similar?.results || [])]
      .filter((w) => !seen.has(w.id) && seen.add(w.id))
      .map((w) => work(w, k))
    return {
      id: d.id,
      kind: k,
      title: d.title || d.name || '',
      overview: d.overview || '',
      tagline: d.tagline || '',
      poster: img(d.poster_path, 'w500'),
      backdrop: img(d.backdrop_path, 'original'),
      year: year(d.release_date || d.first_air_date),
      runtime: d.runtime || d.episode_run_time?.[0] || 0,
      genres: (d.genres || []).map((g) => g.name),
      rating: d.vote_average || 0,
      trailer: trailer ? trailer.key : '',
      cast: (d.credits?.cast || []).slice(0, 16).map((c) => ({ id: c.id, name: c.name, character: c.character || '', photo: img(c.profile_path, 'w185') })),
      directors: directors.map((c) => ({ id: c.id, name: c.name })).slice(0, 3),
      similar,
      collection: d.belongs_to_collection ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name } : null,
    }
  },

  /** Saga (collection TMDB) : tous les films dans l'ordre de sortie. */
  async collection(key, collectionId) {
    const d = await get(key, `/collection/${id(collectionId)}`, { language: LANG })
    const parts = (d.parts || []).map((w) => work(w, 'movie')).sort((a, b) => (a.year || '9999').localeCompare(b.year || '9999'))
    return { id: d.id, name: d.name, overview: d.overview || '', backdrop: img(d.backdrop_path, 'w1280'), parts }
  },

  /** Films et séries d'un studio : jusqu'à 10 pages (200 titres) de chaque, par popularité. */
  async company(key, companyId) {
    const cid = id(companyId)
    const info = await get(key, `/company/${cid}`)
    const pages = async (path) => {
      const first = await get(key, path, { with_companies: cid, sort_by: 'popularity.desc', language: LANG, page: 1 })
      const total = Math.min(10, first.total_pages || 1)
      const rest = await Promise.all(Array.from({ length: total - 1 }, (_, i) =>
        get(key, path, { with_companies: cid, sort_by: 'popularity.desc', language: LANG, page: i + 2 }).catch(() => ({ results: [] }))))
      return [first, ...rest].flatMap((d) => d.results || [])
    }
    const [movies, tv] = await Promise.all([pages('/discover/movie'), pages('/discover/tv')])
    return {
      id: info.id,
      name: info.name,
      logo: info.logo_path ? `https://image.tmdb.org/t/p/w300${info.logo_path}` : '',
      credits: [...movies.map((w) => work(w, 'movie')), ...tv.map((w) => work(w, 'tv'))],
    }
  },
}

module.exports = api
