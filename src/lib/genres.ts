// Genres reconnus dans la recherche : « comédie », « films d'horreur », « séries policières », « sf »…
// Identifiants des genres TMDB (films et séries) pour retrouver les titres populaires de ce genre.
import { norm } from './utils'
import type { TKey } from './i18n'

export interface Genre { name: TKey; movie?: number; tv?: number; words: string[] }

export const GENRES: Genre[] = [
  { name: 'genre.action', movie: 28, tv: 10759, words: ['action'] },
  { name: 'genre.adventure', movie: 12, tv: 10759, words: ['aventure', 'aventures', 'adventure'] },
  { name: 'genre.animation', movie: 16, tv: 16, words: ['animation', 'dessin anime', 'dessins animes', 'anime', 'animes', 'cartoon'] },
  { name: 'genre.comedy', movie: 35, tv: 35, words: ['comedie', 'comedies', 'comedy', 'humour', 'drole', 'droles'] },
  { name: 'genre.crime', movie: 80, tv: 80, words: ['policier', 'policiers', 'policiere', 'policieres', 'crime', 'polar', 'polars'] },
  { name: 'genre.documentary', movie: 99, tv: 99, words: ['documentaire', 'documentaires', 'documentary', 'docu', 'docus'] },
  { name: 'genre.drama', movie: 18, tv: 18, words: ['drame', 'drames', 'drama', 'dramatique'] },
  { name: 'genre.family', movie: 10751, tv: 10751, words: ['famille', 'familial', 'family', 'enfant', 'enfants', 'kids'] },
  { name: 'genre.fantasy', movie: 14, tv: 10765, words: ['fantastique', 'fantasy'] },
  { name: 'genre.history', movie: 36, words: ['historique', 'historiques', 'histoire', 'history'] },
  { name: 'genre.horror', movie: 27, words: ['horreur', 'horror', 'epouvante'] },
  { name: 'genre.music', movie: 10402, words: ['musique', 'musical', 'musicaux', 'music'] },
  { name: 'genre.mystery', movie: 9648, tv: 9648, words: ['mystere', 'mysteres', 'mystery', 'enquete', 'enquetes'] },
  { name: 'genre.romance', movie: 10749, words: ['romance', 'romances', 'romantique', 'romantiques', 'amour'] },
  { name: 'genre.sciencefiction', movie: 878, tv: 10765, words: ['science fiction', 'sf', 'scifi', 'sci fi'] },
  { name: 'genre.thriller', movie: 53, words: ['thriller', 'thrillers', 'suspense'] },
  { name: 'genre.war', movie: 10752, tv: 10768, words: ['guerre', 'war'] },
  { name: 'genre.western', movie: 37, tv: 37, words: ['western', 'westerns'] },
]

const MOVIE = new Set(['film', 'films', 'movie', 'movies'])
const SHOW = new Set(['serie', 'series', 'show', 'shows'])
const FILLER = new Set(['de', 'des', 'd', 'du', 'les', 'la', 'le', 'l', 'en', 'tv', 'top', 'meilleur', 'meilleurs', 'meilleures', 'best'])

/** Genre demandé dans la recherche (et « films » ou « séries » si précisé), ou null. */
export function genreOf(q: string): { genre: Genre; kind: 'movie' | 'tv' | null } | null {
  const words = norm(q).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean)
  const kind = words.some((w) => MOVIE.has(w)) ? 'movie' : words.some((w) => SHOW.has(w)) ? 'tv' : null
  const rest = words.filter((w) => !MOVIE.has(w) && !SHOW.has(w) && !FILLER.has(w)).join(' ')
  const genre = rest ? GENRES.find((g) => g.words.includes(rest)) : undefined
  return genre ? { genre, kind } : null
}
