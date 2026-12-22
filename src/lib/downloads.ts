// Téléchargements (films et épisodes gardés sur l'appareil). Règles communes à toutes les plateformes :
// le moteur PC (electron/downloads.cjs) applique les mêmes, et les tests le vérifient côte à côte.
// Un seul téléchargement à la fois, mis en pause pendant une lecture : il compte comme une connexion
// chez le fournisseur, comme regarder.
import { useEffect, useState } from 'react'
import { SAFE_VALUE } from './xtream'

export type DownloadState = 'queued' | 'running' | 'paused' | 'done' | 'error'
/** space : plus assez de place ; size : fichier trop gros ; server : le serveur n'envoie pas une vidéo ;
 *  refused : le serveur refuse (souvent passager) ; disk : disque débranché ou protégé ;
 *  network : connexion perdue ; format : format non téléchargeable */
export type DownloadError = 'space' | 'size' | 'server' | 'refused' | 'disk' | 'network' | 'format'

/** Ce que l'interface demande de télécharger (sans adresse : le moteur la construit lui-même). */
export interface DownloadRequest {
  accountId: string
  kind: 'movie' | 'episode'
  streamId: string
  ext: string
  title: string
  /** épisode : « S01 E02 · Titre » */
  subtitle?: string
  image?: string
  /** épisode : série, saison et numéro (pour le relire depuis la page Téléchargements) */
  seriesId?: number
  season?: number
  episodeNum?: number
  episodeTitle?: string
}

export interface DownloadItem extends DownloadRequest {
  id: string
  state: DownloadState
  /** octets reçus, et taille totale (0 : inconnue) */
  done: number
  size: number
  error?: DownloadError
  addedAt: number
  /** PC : dossier où ce téléchargement est rangé (choisi par le moteur, jamais par l'interface) */
  dir?: string
}

/** Formats gardés tels quels dans un fichier ; le reste (listes HLS .m3u8…) n'est pas téléchargeable. */
export const DOWNLOAD_FORMATS = ['mp4', 'mkv', 'avi', 'm4v', 'mov', 'ts', 'webm', 'mpg', 'mpeg', 'wmv', 'flv']
/** Taille maximale d'un fichier : un fichier anormal ne doit pas remplir l'appareil. */
export const DOWNLOAD_MAX_BYTES = 20 * 1024 ** 3
/** Place laissée libre sur l'appareil après le téléchargement. */
export const DOWNLOAD_MARGIN_BYTES = 500 * 1024 ** 2

export const downloadId = (accountId: string, kind: string, streamId: string | number) => `${accountId}:${kind}:${streamId}`

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '')
const int = (v: unknown, min: number, max: number) => {
  const n = Math.trunc(Number(v))
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined
}

/**
 * Demande vérifiée et nettoyée (tout vient du serveur IPTV : identifiant, format, titres), ou null si refusée.
 * Le nom du fichier n'utilise que l'identifiant et le format vérifiés ici.
 */
export function checkDownload(r: Partial<DownloadRequest> | null | undefined): DownloadRequest | null {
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

/** Nom du fichier sur l'appareil : choisi ici, jamais par le serveur. Le profil en fait partie : deux fournisseurs
 *  peuvent donner le même numéro à deux films différents. */
export const downloadFileName = (r: Pick<DownloadRequest, 'accountId' | 'kind' | 'streamId' | 'ext'>) => `${r.kind}-${r.streamId}-${r.accountId.slice(0, 8)}.${r.ext}`

/** Le serveur envoie-t-il bien une vidéo ? (une page d'erreur HTML ou JSON est refusée) */
export function videoContentType(type: string | null | undefined): boolean {
  const t = String(type || '').toLowerCase().split(';')[0].trim()
  if (!t) return true
  return !(t.startsWith('text/') || t.includes('json') || t.includes('xml') || t.includes('html') || t.startsWith('image/'))
}

/** Octets lus au début du fichier pour reconnaître une vidéo (MPEG-TS : deux paquets de 188 octets). */
export const SIGNATURE_BYTES = 380

/**
 * Le début du fichier est-il celui d'une vidéo ? Chaque format vidéo commence par une signature connue :
 * un programme, une page web ou une archive est refusé, quoi qu'annonce le serveur. Même règle sur PC,
 * Android et iPad (electron/downloads.cjs, NovaDownloadsPlugin.java, NovaDownloads.swift).
 */
export function videoSignature(b: Uint8Array): boolean {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x)
  const ascii = (i: number, s: string) => at(i, ...Array.from(s, (c) => c.charCodeAt(0)))
  if (b.length < 12) return false
  // MP4 et MOV : les 4 premiers octets donnent la taille du bloc ; un programme ou une page web y a ses propres
  // caractères (« MZ », « <!-- »…), ce qui ferait une taille impossible
  const size = b[0] * 0x1000000 + b[1] * 0x10000 + b[2] * 0x100 + b[3]
  const box = (name: string, max: number) => ascii(4, name) && size >= 8 && size <= max
  return box('ftyp', 0xffff) // MP4, M4V, MOV
    || at(0, 0x1a, 0x45, 0xdf, 0xa3) // MKV, WebM
    || (ascii(0, 'RIFF') && ascii(8, 'AVI ')) // AVI
    || (b.length >= 377 && b[0] === 0x47 && b[188] === 0x47 && b[376] === 0x47) // MPEG-TS
    || at(0, 0x00, 0x00, 0x01, 0xba) // MPEG (DVD)
    || at(0, 0x46, 0x4c, 0x56, 0x01) // FLV
    || at(0, 0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11) // WMV
    || box('moov', 0x1fffffff) || box('free', 0x1fffffff) || box('wide', 0xffff) // anciens MOV
    || box('mdat', 0x1fffffff) || (ascii(4, 'mdat') && size <= 1) // 0 : jusqu'à la fin ; 1 : taille écrite plus loin
}

/** Peut-on commencer ? (taille annoncée par le serveur, octets déjà reçus, place libre) */
export function spaceCheck(size: number, done: number, free: number | null): DownloadError | null {
  if (size > DOWNLOAD_MAX_BYTES) return 'size'
  if (free != null && size > 0 && free - (size - done) < DOWNLOAD_MARGIN_BYTES) return 'space'
  if (free != null && free < DOWNLOAD_MARGIN_BYTES) return 'space'
  return null
}

/** Prochain téléchargement à lancer : le plus ancien en attente, s'il n'y en a aucun en cours et pas de lecture. */
export function nextDownload<T extends Pick<DownloadItem, 'state' | 'addedAt'>>(items: T[], held: boolean): T | null {
  if (held || items.some((x) => x.state === 'running')) return null
  return items.filter((x) => x.state === 'queued').sort((a, b) => a.addedAt - b.addedAt)[0] ?? null
}

/** « 1,2 Go », « 350 Mo » */
export function formatBytes(n: number, lang: 'fr' | 'en' = 'fr'): string {
  const units = lang === 'fr' ? ['o', 'Ko', 'Mo', 'Go', 'To'] : ['B', 'KB', 'MB', 'GB', 'TB']
  let v = Math.max(0, n)
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  const digits = i >= 3 && v < 100 ? 1 : 0
  return `${v.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US', { maximumFractionDigits: digits })} ${units[i]}`
}

export const downloadRatio = (x: Pick<DownloadItem, 'done' | 'size' | 'state'>) =>
  x.state === 'done' ? 1 : x.size > 0 ? Math.min(1, x.done / x.size) : 0

/** Vitesse en octets par seconde, sur les dernières mesures (au moins 3 s d'écart), ou null si on ne sait pas encore. */
export function downloadRate(samples: { t: number; done: number }[]): number | null {
  if (samples.length < 2) return null
  const a = samples[0]
  const b = samples[samples.length - 1]
  const dt = (b.t - a.t) / 1000
  return dt >= 3 && b.done >= a.done ? (b.done - a.done) / dt : null
}

/** Temps restant lisible : « 1 h 26 », « 12 min », « < 1 min » (anglais : « 1 h 26 min »). */
export function formatDuration(sec: number, lang: 'fr' | 'en' = 'fr'): string {
  const m = Math.ceil(Math.max(0, sec) / 60)
  if (m <= 1) return '< 1 min'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = String(m % 60).padStart(2, '0')
  return lang === 'fr' ? `${h} h ${r}` : `${h} h ${r} min`
}

/** Vitesse et temps restant d'un téléchargement en cours, calculés ici (même chose sur PC, Android et iPad). */
export function downloadSpeed(x: Pick<DownloadItem, 'id' | 'state' | 'done' | 'size'>): { rate: number; left: number | null } | null {
  if (x.state !== 'running') return null
  const rate = downloadRate(samples.get(x.id) || [])
  if (!rate || rate <= 0) return null
  return { rate, left: x.size > x.done ? (x.size - x.done) / rate : null }
}

const RATE_WINDOW_MS = 15000
const samples = new Map<string, { t: number; done: number }[]>()
/** Note l'avancement reçu du moteur (fenêtre de 15 s ; tout recommence si le fichier repart de zéro). */
export function noteProgress(list: DownloadItem[], now = Date.now()) {
  const seen = new Set<string>()
  for (const x of list) {
    if (x.state !== 'running') continue
    seen.add(x.id)
    let s = samples.get(x.id) || []
    if (s.length && x.done < s[s.length - 1].done) s = []
    s = [...s, { t: now, done: x.done }].filter((p) => now - p.t <= RATE_WINDOW_MS)
    samples.set(x.id, s)
  }
  for (const id of [...samples.keys()]) if (!seen.has(id)) samples.delete(id)
}

// ---------- état partagé dans l'interface ----------
type Engine = {
  list(): Promise<DownloadItem[]>
  onChange(cb: (items: DownloadItem[]) => void): () => void
}
let items: DownloadItem[] = []
const subs = new Set<(x: DownloadItem[]) => void>()
let started = false

/** À appeler une fois avec le moteur : la liste suit ensuite ses changements. */
export function watchDownloads(engine: Engine | undefined) {
  if (started || !engine) return
  started = true
  const set = (x: DownloadItem[]) => { items = Array.isArray(x) ? x : []; noteProgress(items); subs.forEach((f) => f(items)) }
  engine.onChange(set)
  engine.list().then(set).catch(() => {})
}

/** Liste des téléchargements, mise à jour toute seule. */
export function useDownloads(): DownloadItem[] {
  const [x, setX] = useState(items)
  useEffect(() => { subs.add(setX); setX(items); return () => { subs.delete(setX) } }, [])
  return x
}
