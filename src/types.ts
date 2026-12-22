export interface Account {
  id: string
  name: string
  server: string
  username: string
  encrypted?: boolean
}

export interface UserInfo {
  auth?: number | string
  username?: string
  status?: string
  exp_date?: string | null
  is_trial?: string
  active_cons?: string
  max_connections?: string
  created_at?: string
  message?: string
  allowed_output_formats?: string[]
}

export interface Category {
  category_id: string
  category_name: string
}

export interface LiveStream {
  num?: number
  name: string
  stream_id: number
  stream_icon?: string
  epg_channel_id?: string
  category_id: string
  added?: string
}

export interface VodStream {
  name: string
  stream_id: number
  stream_icon?: string
  rating?: string | number
  added?: string
  category_id: string
  container_extension?: string
  year?: string
  /** identifiant TMDB, fourni par certains serveurs (sous l'un ou l'autre nom) */
  tmdb?: string | number
  tmdb_id?: string | number
}

export interface SeriesItem {
  name: string
  series_id: number
  cover?: string
  plot?: string
  cast?: string
  director?: string
  genre?: string
  releaseDate?: string
  rating?: string | number
  backdrop_path?: string[] | string
  category_id: string
  last_modified?: string
  year?: string
  youtube_trailer?: string
  tmdb?: string | number
  tmdb_id?: string | number
}

export interface VodInfo {
  info?: {
    movie_image?: string
    cover_big?: string
    backdrop_path?: string[] | string
    plot?: string
    description?: string
    cast?: string
    actors?: string
    director?: string
    genre?: string
    releasedate?: string
    duration?: string
    duration_secs?: number
    rating?: string | number
    youtube_trailer?: string
    country?: string
    name?: string
    tmdb_id?: string | number
  }
  movie_data?: { stream_id: number; name: string; container_extension?: string }
}

export interface Episode {
  id: string
  episode_num: number | string
  title?: string
  container_extension?: string
  season?: number | string
  info?: { movie_image?: string; plot?: string; duration_secs?: number; duration?: string; rating?: string | number; releasedate?: string }
}

export interface SeriesInfo {
  info?: SeriesItem
  seasons?: { season_number: number; name?: string; cover?: string; episode_count?: number }[]
  episodes?: Record<string, Episode[]>
}

export interface EpgEntry {
  title: string
  description: string
  start: number
  stop: number
}

export interface Catalog {
  liveCats: Category[]
  live: LiveStream[]
  vodCats: Category[]
  vod: VodStream[]
  seriesCats: Category[]
  series: SeriesItem[]
}

/** Position de lecture mémorisée, pour « Continuer à regarder ». */
export interface Progress {
  key: string
  kind: 'movie' | 'episode'
  id: string
  title: string
  subtitle?: string
  image?: string
  ext?: string
  seriesId?: number
  season?: number
  /** dernier épisode de la série (pas de « suivant ») */
  last?: boolean
  position: number
  duration: number
  updated: number
}

export interface Settings {
  engine: 'mpv' | 'vlc'
  /** iPad : lecteur d'Apple quand c'est possible (sinon VLC), ou toujours VLC */
  iosEngine: 'auto' | 'vlc'
  /** iPad : sous-titres au départ (« none » : aucun, on les choisit pendant la lecture) */
  iosSubs: string
  slang: string
  alang: string
  subScale: number
  autoNext: boolean
  /** PC : vidéo dans la fenêtre de Coco IPTV (sinon mpv ouvre sa propre fenêtre) */
  inWindow: boolean
  hideAdult: boolean
  /** serveur maison (coco-sync) : adresse (« 192.168.1.20:8790 ») et clé ; vides = pas de partage */
  syncUrl: string
  syncKey: string
}

export type Route =
  | { name: 'home' }
  | { name: 'live'; categoryId?: string }
  | { name: 'movies'; categoryId?: string }
  | { name: 'series'; categoryId?: string }
  | { name: 'movie'; id: number }
  | { name: 'show'; id: number }
  | { name: 'search' }
  | { name: 'mylist' }
  | { name: 'downloads' }
  | { name: 'settings' }
  | { name: 'person'; id?: number; query?: string }
  | { name: 'company'; id: number; label?: string }

// ---------- TMDB ----------
export interface TmdbWork {
  tmdb: number
  kind: 'movie' | 'tv'
  title: string
  original: string
  year: string
  role: string
  as?: 'cast' | 'director'
}
export interface TmdbPersonHit { id: number; name: string; photo: string; department: string; knownFor: string[] }
export interface TmdbPerson { id: number; name: string; photo: string; department: string; credits: TmdbWork[] }
export interface TmdbCompanyHit { id: number; name: string; logo: string; country: string; titles?: number }
export interface TmdbCompany { id: number; name: string; logo: string; credits: TmdbWork[] }
export interface TmdbArt { id: number; poster: string; backdrop: string }
export interface TmdbCastMember { id: number; name: string; character: string; photo: string }
export interface TmdbDetails {
  id: number
  kind: 'movie' | 'tv'
  title: string
  overview: string
  tagline: string
  poster: string
  backdrop: string
  year: string
  runtime: number
  genres: string[]
  rating: number
  trailer: string
  cast: TmdbCastMember[]
  directors: { id: number; name: string }[]
  similar: TmdbWork[]
  collection: { id: number; name: string } | null
}
export interface TmdbCollection { id: number; name: string; overview: string; backdrop: string; parts: TmdbWork[] }
