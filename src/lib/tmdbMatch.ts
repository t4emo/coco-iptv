// Retrouve dans le catalogue IPTV les titres renvoyés par TMDB (filmographie d'un acteur, films d'un studio).
// 1) par identifiant TMDB quand le serveur le fournit ; 2) sinon par titre (français ou original) et année (±1 an).
import { norm, splitTitle } from './utils'
import type { Catalog, SeriesItem, TmdbWork, VodStream } from '../types'

// lettres et chiffres de toutes les écritures (latin, arabe, cyrillique, japonais…) : un titre non latin
// ne doit jamais devenir une clé vide qui correspondrait à tous les autres
export const titleKey = (s: string) => norm(s).replace(/&/g, ' et ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

interface Entry<T> { item: T; year: number }
interface Index {
  movieById: Map<string, VodStream[]>
  movieByTitle: Map<string, Entry<VodStream>[]>
  seriesById: Map<string, SeriesItem[]>
  seriesByTitle: Map<string, Entry<SeriesItem>[]>
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }
const tmdbOf = (x: { tmdb?: string | number; tmdb_id?: string | number }) => {
  const v = String(x.tmdb ?? x.tmdb_id ?? '').trim()
  return /^\d+$/.test(v) && v !== '0' ? v : ''
}

const cache = new WeakMap<Catalog, Index>()
function indexOf(catalog: Catalog): Index {
  let idx = cache.get(catalog)
  if (idx) return idx
  idx = { movieById: new Map(), movieByTitle: new Map(), seriesById: new Map(), seriesByTitle: new Map() }
  for (const m of catalog.vod) {
    const id = tmdbOf(m)
    if (id) push(idx.movieById, id, m)
    const { title, year } = splitTitle(m.name, m.year)
    const k = titleKey(title)
    if (k) push(idx.movieByTitle, k, { item: m, year: Number(year) || 0 })
  }
  for (const s of catalog.series) {
    const id = tmdbOf(s)
    if (id) push(idx.seriesById, id, s)
    const { title, year } = splitTitle(s.name, s.year || s.releaseDate?.slice(0, 4))
    const k = titleKey(title)
    if (k) push(idx.seriesByTitle, k, { item: s, year: Number(year) || 0 })
  }
  cache.set(catalog, idx)
  return idx
}

function find<T>(w: TmdbWork, byId: Map<string, T[]>, byTitle: Map<string, Entry<T>[]>): T[] {
  const exact = byId.get(String(w.tmdb))
  if (exact) return exact
  const y = Number(w.year) || 0
  const out = new Set<T>()
  for (const t of new Set([titleKey(w.title), titleKey(w.original)])) {
    if (!t) continue
    for (const e of byTitle.get(t) || []) {
      if (!y || !e.year || Math.abs(e.year - y) <= 1) out.add(e.item)
    }
  }
  // titres étrangers : parfois très courants (« Hangover »), acceptés seulement si l'année le confirme
  if (y) for (const t of new Set((w.aka || []).map(titleKey))) {
    if (!t) continue
    for (const e of byTitle.get(t) || []) if (e.year && Math.abs(e.year - y) <= 1) out.add(e.item)
  }
  return [...out]
}

export interface Match<T> { item: T; work: TmdbWork }
export interface Matches { movies: Match<VodStream>[]; series: Match<SeriesItem>[] }

export function matchCatalog(works: TmdbWork[], catalog: Catalog): Matches {
  const idx = indexOf(catalog)
  const movies = new Map<number, Match<VodStream>>()
  const series = new Map<number, Match<SeriesItem>>()
  for (const w of works) {
    if (w.kind === 'movie') for (const m of find(w, idx.movieById, idx.movieByTitle)) { if (!movies.has(m.stream_id)) movies.set(m.stream_id, { item: m, work: w }) }
    else for (const s of find(w, idx.seriesById, idx.seriesByTitle)) { if (!series.has(s.series_id)) series.set(s.series_id, { item: s, work: w }) }
  }
  return { movies: [...movies.values()], series: [...series.values()] }
}
