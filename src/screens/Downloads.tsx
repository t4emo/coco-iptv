// Téléchargements : bouton sur la fiche d'un film, icône sur chaque épisode, « Télécharger la saison »,
// et la page qui liste ce qui est gardé sur l'appareil. Le travail lui-même est fait par le moteur
// (electron/downloads.cjs sur PC, NovaDownloads sur Android et iPad).
import { useEffect, useMemo, useState } from 'react'
import { Check, Download, HardDriveDownload, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react'
import { api, errMsg } from '../lib/api'
import { useApp } from '../lib/state'
import { t, tn, useT, uiLanguage } from '../lib/i18n'
import { checkDownload, downloadId, downloadRatio, downloadSpeed, formatBytes, formatDuration, useDownloads, type DownloadItem, type DownloadRequest } from '../lib/downloads'
import { Empty, Img, ProgressBar } from '../components/ui'
import { episodeTitle } from '../lib/utils'
import type { Episode, SeriesItem } from '../types'

/** Téléchargement possible ici ? (moteur présent, format gardable dans un fichier) */
export const canDownload = (r: DownloadRequest) => !!api.downloads && !!checkDownload(r)

function useAdd() {
  const { toast } = useApp()
  return (reqs: DownloadRequest[], message: string) => {
    api.downloads?.add(reqs).then(() => toast(message), (e) => toast(errMsg(e), 'error'))
  }
}

const label = (x: DownloadItem) =>
  x.state === 'done' ? t('dl.done')
    : x.state === 'queued' ? t('dl.queued')
    : x.state === 'error' ? t(`dl.err.${x.error || 'network'}` as 'dl.err.network')
    : x.state === 'paused' ? `${t('dl.paused')} · ${t('dl.percent', { n: Math.floor(downloadRatio(x) * 100) })}`
    : withLeft(x, t('dl.percent', { n: Math.floor(downloadRatio(x) * 100) }))

/** « 24 % · reste 1 h 26 » quand on connaît la vitesse */
function withLeft(x: DownloadItem, s: string) {
  const v = downloadSpeed(x)
  return v?.left != null ? `${s} · ${t('dl.left', { t: formatDuration(v.left, uiLanguage()) })}` : s
}

/** Page « Téléchargements » : « 904 Mo sur 3,7 Go · 553 Ko/s » sous l'état */
function detail(x: DownloadItem, lang: 'fr' | 'en') {
  if (x.state === 'error' || x.size <= 0) return ''
  if (x.state === 'done' || x.state === 'queued') return ` · ${formatBytes(x.size, lang)}`
  const v = downloadSpeed(x)
  return ` · ${t('dl.of', { done: formatBytes(x.done, lang), size: formatBytes(x.size, lang) })}${v ? ` · ${t('dl.speed', { v: formatBytes(v.rate, lang) })}` : ''}`
}

/** Fiche d'un film : « Télécharger », puis l'avancement (appui : pause ou reprise), puis « Téléchargé ». */
export function DownloadButton({ req }: { req: DownloadRequest }) {
  useT()
  const list = useDownloads()
  const add = useAdd()
  if (!canDownload(req)) return null
  const x = list.find((d) => d.id === downloadId(req.accountId, req.kind, req.streamId))
  if (!x) return <button className="btn glass" onClick={() => add([req], t('dl.added'))}><Download size={18} />{t('dl.download')}</button>
  const tap = () => {
    if (x.state === 'running' || x.state === 'queued') void api.downloads?.pause(x.id)
    else if (x.state === 'paused' || x.state === 'error') void api.downloads?.resume(x.id)
  }
  const icon = x.state === 'done' ? <Check size={18} /> : x.state === 'running' ? <Pause size={18} /> : x.state === 'error' ? <RotateCcw size={18} /> : <Download size={18} />
  return (
    <button className={`btn glass dl-btn dl-${x.state}`} onClick={tap} aria-label={x.state === 'running' ? t('dl.pause') : x.state === 'done' ? t('dl.done') : t('dl.resume')}>
      {icon}{label(x)}
      {(x.state === 'running' || x.state === 'paused') && <span className="dl-btn-bar" style={{ width: `${downloadRatio(x) * 100}%` }} />}
    </button>
  )
}

/** Petite icône d'un épisode : télécharger, avancement, ou téléchargé. */
export function EpisodeDownload({ req }: { req: DownloadRequest }) {
  useT()
  const list = useDownloads()
  const add = useAdd()
  if (!canDownload(req)) return null
  const x = list.find((d) => d.id === downloadId(req.accountId, req.kind, req.streamId))
  const tap = () => {
    if (!x) add([req], t('dl.added'))
    else if (x.state === 'running' || x.state === 'queued') void api.downloads?.pause(x.id)
    else if (x.state === 'paused' || x.state === 'error') void api.downloads?.resume(x.id)
  }
  const pct = x ? Math.floor(downloadRatio(x) * 100) : 0
  return (
    <button className={`ep-dl ${x ? `dl-${x.state}` : ''}`} onClick={tap} title={x ? label(x) : t('dl.download')} aria-label={x ? label(x) : t('dl.download')}
      style={x?.state === 'running' || x?.state === 'paused' ? { background: `conic-gradient(var(--accent) ${pct}%, rgba(255,255,255,0.08) 0)` } : undefined}>
      <span>{!x ? <Download size={17} /> : x.state === 'done' ? <Check size={17} /> : x.state === 'running' ? <Pause size={15} /> : x.state === 'error' ? <RotateCcw size={15} /> : <Download size={15} />}</span>
    </button>
  )
}

/** « Télécharger la saison » : ajoute les épisodes pas encore téléchargés, l'un après l'autre. */
export function SeasonDownload({ reqs }: { reqs: DownloadRequest[] }) {
  useT()
  const list = useDownloads()
  const add = useAdd()
  const todo = reqs.filter((r) => canDownload(r) && !list.some((d) => d.id === downloadId(r.accountId, r.kind, r.streamId)))
  if (!api.downloads || !reqs.some(canDownload)) return null
  return (
    <button className="season-dl" disabled={!todo.length} onClick={() => add(todo, tn('dl.seasonAdded', todo.length))}>
      {todo.length ? <Download size={16} /> : <Check size={16} />}{t('dl.season')}
    </button>
  )
}

/** Demande de téléchargement d'un épisode (même identifiant et même format que la lecture). */
export function episodeRequest(accountId: string, series: SeriesItem, e: Episode, seriesTitle: string): DownloadRequest {
  const s = Number(e.season) || 1
  const label = `S${String(s).padStart(2, '0')} E${String(e.episode_num).padStart(2, '0')}`
  const title = episodeTitle(e)
  return {
    accountId, kind: 'episode', streamId: String(e.id), ext: String(e.container_extension || 'mp4'),
    title: seriesTitle, subtitle: `${label} · ${title}`, image: e.info?.movie_image || series.cover,
    seriesId: series.series_id, season: s, episodeNum: Number(e.episode_num) || 0, episodeTitle: title,
  }
}

// ---------------------------------------------------------------- page « Téléchargements »
export function DownloadsScreen() {
  const { account, catalog, play, progress, nowPlaying } = useApp()
  useT()
  const all = useDownloads()
  const items = useMemo(() => all.filter((x) => x.accountId === account.id).sort((a, b) => b.addedAt - a.addedAt), [all, account.id])
  const [space, setSpace] = useState<{ free: number | null; used: number } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const doneCount = items.filter((x) => x.state === 'done').length
  useEffect(() => { api.downloads?.space().then(setSpace).catch(() => setSpace(null)) }, [doneCount, items.length])
  useEffect(() => { if (!confirm) return; const id = setTimeout(() => setConfirm(null), 3000); return () => clearTimeout(id) }, [confirm])
  const lang = uiLanguage()

  const open = (x: DownloadItem) => {
    if (x.kind === 'movie') {
      const p = progress[`movie:${x.streamId}`]
      const at = p && p.position / p.duration < 0.95 ? Math.max(0, p.position - 5) : 0
      return play({ kind: 'movie', id: Number(x.streamId), ext: x.ext, title: x.title, image: x.image, startAt: at })
    }
    // épisode : la suite enchaîne sur les autres épisodes téléchargés de la même série
    const series: SeriesItem = catalog.series.find((s) => s.series_id === x.seriesId) ?? { name: x.title, series_id: x.seriesId ?? 0, cover: x.image } as SeriesItem
    const toEp = (d: DownloadItem): Episode => ({ id: d.streamId, episode_num: d.episodeNum ?? 0, title: d.episodeTitle, container_extension: d.ext, season: d.season ?? 1, info: { movie_image: d.image } })
    const queue = all.filter((d) => d.state === 'done' && d.accountId === x.accountId && d.kind === 'episode' && d.seriesId === x.seriesId)
      .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episodeNum ?? 0) - (b.episodeNum ?? 0)).map(toEp)
    const p = progress[`ep:${x.streamId}`]
    const at = p && p.position / p.duration < 0.95 ? Math.max(0, p.position - 5) : 0
    play({ kind: 'episode', series, episode: toEp(x), queue, startAt: at })
  }
  const remove = (x: DownloadItem) => {
    if (confirm !== x.id) return setConfirm(x.id)
    setConfirm(null)
    void api.downloads?.remove(x.id)
  }
  const stopped = items.filter((x) => x.state === 'paused' || x.state === 'error')
  const waiting = !!nowPlaying && items.some((x) => x.state === 'queued')

  return (
    <div className="page downloads">
      <h1 className="page-title pad">{t('dl.title')}</h1>
      {items.length === 0
        ? <Empty icon={<HardDriveDownload size={40} />} title={t('dl.emptyTitle')} text={t('dl.emptyText')} />
        : (
          <div className="pad dl-page">
            {space && (
              <div className="dl-space">
                <ProgressBar value={space.free != null && space.free + space.used > 0 ? space.used / (space.free + space.used) : 0} />
                <span className="muted">{t('dl.space', { used: formatBytes(space.used, lang), free: space.free != null ? formatBytes(space.free, lang) : '?' })}</span>
              </div>
            )}
            {stopped.length > 0 && (
              <button className="btn glass dl-all" onClick={() => stopped.forEach((x) => void api.downloads?.resume(x.id))}><RotateCcw size={18} />{t('dl.resumeAll')}</button>
            )}
            {waiting && <p className="muted dl-note">{t('dl.held')}</p>}
            <div className="dl-list">
              {items.map((x) => (
                <div key={x.id} className={`dl-row dl-${x.state}`}>
                  <div className="dl-thumb"><Img src={x.image} alt={x.title} /></div>
                  <div className="dl-meta">
                    <div className="dl-name">{x.title}</div>
                    {x.subtitle && <div className="muted dl-sub">{x.subtitle}</div>}
                    {(x.state === 'running' || x.state === 'paused') && <ProgressBar value={downloadRatio(x)} />}
                    <div className={`dl-state ${x.state === 'error' ? 'error' : 'muted'}`}>
                      {label(x)}{detail(x, lang)}
                    </div>
                  </div>
                  <div className="dl-actions">
                    {x.state === 'done' && <button className="dl-icon play" onClick={() => open(x)} aria-label={t('common.play')}><Play size={18} fill="currentColor" /></button>}
                    {(x.state === 'running' || x.state === 'queued') && <button className="dl-icon" onClick={() => void api.downloads?.pause(x.id)} aria-label={t('dl.pause')}><Pause size={18} /></button>}
                    {(x.state === 'paused' || x.state === 'error') && <button className="dl-icon" onClick={() => void api.downloads?.resume(x.id)} aria-label={t('dl.resume')}><RotateCcw size={18} /></button>}
                    <button className={`dl-icon ${confirm === x.id ? 'confirm' : ''}`} onClick={() => remove(x)} aria-label={confirm === x.id ? t('dl.confirmRemove') : t('dl.remove')}>
                      {confirm === x.id ? <><Trash2 size={16} /><span>{t('dl.confirmRemove')}</span></> : x.state === 'done' ? <Trash2 size={18} /> : <X size={18} />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
    </div>
  )
}
