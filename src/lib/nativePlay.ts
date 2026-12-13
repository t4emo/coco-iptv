// iPad : à partir d'une demande de lecture, calcule ce que reçoit le lecteur natif (ios/App/App/NovaPlayer.swift).
// Fonction pure (sans réseau ni iOS) : c'est elle que vérifient les tests automatiques.
import type { PlayerEpisode, PlayRequest } from './api'
import { SAFE_VALUE } from './xtream'
import { deviceUiLang, t, type UiLang } from './i18n'
import { DOWNLOAD_FORMATS, downloadId, type DownloadRequest } from './downloads'

/** formats que le lecteur d'Apple sait lire ; le reste (MKV, AVI, .ts…) part directement vers VLC */
export const APPLE_FORMATS = ['mp4', 'm4v', 'mov']

export interface NativePlayOptions {
  /** lien essayé d'abord avec le lecteur d'Apple (absent : VLC directement) */
  appleUrl?: string
  /** lien lu par VLC, directement ou en secours */
  vlcUrl: string
  title: string; subtitle?: string; startAt?: number; sid: string; live: boolean
  /** « none » : aucun sous-titre au départ */
  audioLanguages?: string; subtitleLanguages?: string
  /** affiche le bouton « Épisode suivant » */
  hasNext?: boolean
  /** épisode de série (bouton « Passer l'intro ») ; enchaînement automatique à la fin */
  episode?: boolean; autoNext?: boolean
  /** Android et iPad : épisodes de la série, pour le bouton « Épisodes » (choix de la saison et de l'épisode) */
  episodes?: PlayerEpisode[]; currentEpisode?: string
  /** langue des boutons et messages du lecteur (celle de l'interface) */
  uiLang: UiLang
  /** film ou épisode téléchargé : le lecteur natif lit le fichier gardé sur l'appareil à la place du lien */
  localId?: string
}

const lang = (v: unknown) => (typeof v === 'string' && /^[a-z,]{0,40}$/i.test(v) ? v : '')

export function nativePlayOptions(account: { server: string; username: string; password: string }, req: PlayRequest): NativePlayOptions {
  // lien construit ici, comme sur PC : type et identifiant vérifiés (l'identifiant vient du serveur)
  const folder = ({ live: 'live', movie: 'movie', episode: 'series' } as Record<string, string>)[req.kind]
  if (!folder) throw new Error(t('errors.unknownStream'))
  if (!SAFE_VALUE.test(String(req.streamId))) throw new Error(t('errors.badId'))
  const live = req.kind === 'live'
  const ext = /^[a-z0-9]{1,5}$/i.test(req.ext || '') ? req.ext!.toLowerCase() : live ? 'ts' : 'mp4'
  const base = streamBase(account, folder, req.streamId)
  const vlcUrl = `${base}.${ext}`
  // automatique : le lecteur d'Apple (AirPlay, image dans l'image) quand il sait lire le flux —
  // le direct en HLS (.m3u8), les films en MP4 ; VLC prend le relais pour tout le reste ou si Apple échoue
  // (le direct HLS n'est tenté que si le fournisseur l'autorise, ou si on ne sait pas)
  const p = req.prefs || {}
  const hls = !req.formats?.length || req.formats.includes('m3u8')
  const appleUrl = p.iosEngine === 'vlc' ? undefined
    : live ? (hls ? `${base}.m3u8` : undefined)
    : APPLE_FORMATS.includes(ext) ? vlcUrl : undefined
  return {
    appleUrl, vlcUrl, live, title: req.title, subtitle: String(req.ui?.subtitle || ''), startAt: req.startAt || 0, sid: req.sid,
    audioLanguages: lang(p.alang), subtitleLanguages: lang(p.iosSubs) || 'none', hasNext: !!req.ui?.hasNext,
    episode: req.kind === 'episode', autoNext: p.autoNext !== false,
    ...(req.kind === 'episode' && req.ui?.episodes?.length ? { episodes: req.ui.episodes, currentEpisode: String(req.streamId) } : {}),
    // langue absente (ancienne demande) : celle de l'appareil
    uiLang: req.ui?.lang === 'en' ? 'en' : req.ui?.lang === 'fr' ? 'fr' : deviceUiLang(),
    ...(live ? {} : { localId: downloadId(req.accountId, req.kind, req.streamId) }),
  }
}

const streamBase = (account: { server: string; username: string; password: string }, folder: string, id: string | number) => {
  const u = encodeURIComponent
  return `${account.server}/${folder}/${u(account.username)}/${u(account.password)}/${id}`
}

/** Android et iPad : lien d'un film ou d'un épisode à télécharger (demande déjà vérifiée par checkDownload). */
export function downloadUrl(account: { server: string; username: string; password: string }, r: DownloadRequest): string {
  if (!SAFE_VALUE.test(r.streamId) || !DOWNLOAD_FORMATS.includes(r.ext)) throw new Error(t('errors.badId'))
  return `${streamBase(account, r.kind === 'movie' ? 'movie' : 'series', r.streamId)}.${r.ext}`
}
