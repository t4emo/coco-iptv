import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, Clapperboard, Play, Plus, RotateCcw, MonitorPlay } from 'lucide-react'
import { api, errMsg } from '../lib/api'
import { useApp } from '../lib/state'
import { tmdbIdOf, useTmdbCollection, useTmdbDetails } from '../lib/tmdb'
import { matchCatalog } from '../lib/tmdbMatch'
import { youtubeId } from '../lib/xtream'
import { duration, episodeQueue, episodeTitle, firstBackdrop, rating, remaining, resumePoint, splitTitle } from '../lib/utils'
import { Empty, Img, ProgressBar, Rating, Row, Spinner } from '../components/ui'
import { MovieCard, SeriesCard } from './Home'
import { Names } from './People'
import { DownloadButton, EpisodeDownload, SeasonDownload, episodeRequest } from './Downloads'
// « tx » : « t » désigne déjà la fiche TMDB dans ces écrans
import { t as tx, tn, tr, useT } from '../lib/i18n'
import type { Episode, SeriesInfo, TmdbCastMember, TmdbDetails, VodInfo } from '../types'

function useInfo<T>(action: string, params: Record<string, number>) {
  const { account } = useApp()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const key = JSON.stringify(params)
  useEffect(() => {
    let alive = true
    setData(null); setError('')
    api.xtream.call<T>(account.id, action, params, { cacheMs: 3 * 86400e3 })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(errMsg(e)))
    return () => { alive = false }
  }, [account.id, action, key]) // eslint-disable-line
  return { data, error }
}

function Backdrop({ src }: { src?: string }) {
  return (
    <div className="detail-bg">
      <Img src={src} alt="" fallback={<div />} />
      <div className="detail-shade" />
    </div>
  )
}

function BackBtn() {
  const { back } = useApp()
  useT()
  return <button className="back-btn" onClick={back}><ArrowLeft size={18} />{tx('common.back')}</button>
}

// ---------------------------------------------------------------- enrichissements TMDB
/** Casting en portraits : un clic ouvre la page de l'acteur. */
function CastRow({ cast }: { cast: TmdbCastMember[] }) {
  const { push } = useApp()
  useT()
  if (!cast.length) return null
  // un acteur qui joue deux rôles apparaît deux fois chez TMDB : une seule carte
  const seen = new Set<number>()
  const people = cast.filter((c) => !seen.has(c.id) && !!seen.add(c.id))
  return (
    <Row title={tx('details.cast')}>
      {people.map((c) => (
        <button key={c.id} className="cast-card" onClick={() => push({ name: 'person', id: c.id })}>
          <Img src={c.photo} alt={c.name} className="cast-photo" />
          <b>{c.name}</b>
          {c.character && <small className="muted">{c.character}</small>}
        </button>
      ))}
    </Row>
  )
}

/** Titres similaires et saga : uniquement ceux présents dans le catalogue. */
function Related({ t, currentId }: { t: TmdbDetails; currentId: number }) {
  const { catalog, allowed } = useApp()
  const saga = useTmdbCollection(t.collection?.id)
  useT()
  const similar = useMemo(() => {
    const found = matchCatalog(t.similar, catalog)
    return t.kind === 'movie'
      ? found.movies.filter((x) => x.item.stream_id !== currentId && allowed(x.item.category_id, catalog.vodCats)).slice(0, 24)
      : found.series.filter((x) => x.item.series_id !== currentId && allowed(x.item.category_id, catalog.seriesCats)).slice(0, 24)
  }, [t, catalog, allowed, currentId])
  const parts = useMemo(() => (saga ? matchCatalog(saga.parts, catalog).movies : []), [saga, catalog])
  return (
    <>
      {parts.length > 1 && saga && (
        <Row title={tx('details.saga', { name: saga.name.replace(/\s*[-–]\s*(Saga|Collection)$/i, '').replace(/^(Saga|Collection)\s+/i, '') })}>
          {parts.map((p) => <MovieCard key={p.item.stream_id} m={p.item} />)}
        </Row>
      )}
      {similar.length > 0 && (
        <Row title={tx('details.similar')}>
          {similar.map((x) => ('series_id' in x.item ? <SeriesCard key={x.item.series_id} s={x.item} /> : <MovieCard key={x.item.stream_id} m={x.item} />))}
        </Row>
      )}
    </>
  )
}

function TmdbCredit() {
  useT()
  return (
    <p className="tmdb-credit">
      {tr('details.tmdbCredit', { tmdb: <button className="link" onClick={() => api.openLink('tmdb')}>TMDB</button> })}{' '}
      {tx('common.tmdbDisclaimer')}
    </p>
  )
}

/** Réalisateurs : liens directs vers TMDB quand on les connaît, sinon recherche par nom. */
function People({ tmdb, text }: { tmdb?: { id: number; name: string }[]; text?: string }) {
  const { push } = useApp()
  if (tmdb?.length) {
    return (
      <span className="names">
        {tmdb.map((d, i) => (
          <span key={d.id}><button className="name-link" onClick={() => push({ name: 'person', id: d.id })}>{d.name}</button>{i < tmdb.length - 1 && ', '}</span>
        ))}
      </span>
    )
  }
  return text ? <Names text={text} /> : null
}

// ---------------------------------------------------------------- Films
export function MovieDetail({ id }: { id: number }) {
  const { catalog, play, isFav, toggleFav, progress, account } = useApp()
  useT()
  const m = catalog.vod.find((x) => x.stream_id === id)
  const { data, error } = useInfo<VodInfo>('get_vod_info', { vod_id: id })
  const info = data?.info
  const base = m ? splitTitle(info?.name || m.name, m.year || info?.releasedate?.slice(0, 4)) : null
  // on attend la réponse du serveur (identifiant TMDB, vrai titre) : une seule recherche, pas de clignotement
  const infoDone = !!data || !!error
  const t = useTmdbDetails('movie', base && infoDone ? { tmdbId: tmdbIdOf(m) || tmdbIdOf(info), title: base.title, year: base.year } : null)
  if (!m) return <div className="page detail"><BackBtn /><Empty icon={<Clapperboard size={40} />} title={tx('details.movieNotFound')} /></div>

  const title = base!.title
  const year = base!.year || t?.year || ''
  // fond HD de TMDB en priorité ; sinon celui du serveur
  const backdrop = t?.backdrop || firstBackdrop(info?.backdrop_path) || info?.cover_big || m.stream_icon
  const poster = info?.movie_image || m.stream_icon || t?.poster
  const plot = info?.plot || info?.description || t?.overview
  const genre = info?.genre || t?.genres.join(', ')
  const runtime = duration(info?.duration_secs || (t?.runtime ? t.runtime * 60 : 0), info?.duration)
  const trailer = youtubeId(info?.youtube_trailer) || t?.trailer
  const p = progress[`movie:${id}`]
  const resumeAt = p && p.position / p.duration < 0.95 && p.position > 30 ? p.position : 0
  const ext = data?.movie_data?.container_extension || m.container_extension
  const fav = isFav(`movie:${id}`)
  const subtitle = [year, genre?.split(/[,/]/)[0]?.trim()].filter(Boolean).join(' · ')
  const go = (start = 0) => play({ kind: 'movie', id, ext, title, subtitle, image: poster, startAt: start })
  const cast = info?.cast || info?.actors

  return (
    <div className="page detail">
      <Backdrop src={backdrop} />
      <BackBtn />
      <div className="detail-body">
        <div className="detail-poster"><Img src={poster} alt={title} /></div>
        <div className="detail-info">
          <h1>{title}</h1>
          {t?.tagline && <p className="tagline">{t.tagline}</p>}
          <div className="meta-line">
            {year && <span>{year}</span>}
            {runtime && <span>{runtime}</span>}
            {genre && <span>{genre}</span>}
            {ext && <span className="tag">{ext.toUpperCase()}</span>}
            <Rating value={rating(info?.rating || m.rating || t?.rating)} />
          </div>
          {!data && !error && <Spinner />}
          {error && <p className="form-error">{error}</p>}
          {plot && <p className="plot">{plot}</p>}
          {resumeAt > 0 && (
            <div className="resume-line"><ProgressBar value={p.position / p.duration} /><span className="muted">{remaining(p.position, p.duration)}</span></div>
          )}
          <div className="actions">
            {resumeAt > 0 ? (
              <>
                <button className="btn primary" onClick={() => go(Math.max(0, resumeAt - 5))}><RotateCcw size={18} />{tx('common.resume')}</button>
                <button className="btn glass" onClick={() => go(0)}><Play size={18} />{tx('details.fromStart')}</button>
              </>
            ) : <button className="btn primary" onClick={() => go(0)}><Play size={18} fill="currentColor" />{tx('common.play')}</button>}
            <button className="btn glass" onClick={() => toggleFav(`movie:${id}`)}>{fav ? <Check size={18} /> : <Plus size={18} />}{tx('common.myList')}</button>
            <DownloadButton req={{ accountId: account.id, kind: 'movie', streamId: String(id), ext: String(ext || 'mp4'), title, subtitle, image: poster }} />
            {trailer && <button className="btn glass" onClick={() => api.openTrailer(trailer)}><MonitorPlay size={18} />{tx('common.trailer')}</button>}
          </div>
          <dl className="credits">
            {(t?.directors.length || info?.director) && <><dt>{tx('details.directing')}</dt><dd><People tmdb={t?.directors} text={info?.director} /></dd></>}
            {!t?.cast.length && cast && <><dt>{tx('common.starring')}</dt><dd><Names text={cast} /></dd></>}
            {info?.country && <><dt>{tx('details.country')}</dt><dd>{info.country}</dd></>}
          </dl>
        </div>
      </div>
      {t && (
        <div className="detail-more">
          <CastRow cast={t.cast} />
          <Related t={t} currentId={id} />
          <TmdbCredit />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Séries
export function SeriesDetail({ id }: { id: number }) {
  const { catalog, play, isFav, toggleFav, progress, account } = useApp()
  useT()
  const s = catalog.series.find((x) => x.series_id === id)
  const { data, error } = useInfo<SeriesInfo>('get_series_info', { series_id: id })
  const seasons = useMemo(() => Object.keys(data?.episodes || {}).sort((a, b) => Number(a) - Number(b)), [data])
  const queue = useMemo(() => episodeQueue(data?.episodes), [data])
  const [season, setSeason] = useState<string | null>(null)
  const base = s ? splitTitle(s.name, s.year || (data?.info?.releaseDate || s.releaseDate)?.slice(0, 4)) : null
  const t = useTmdbDetails('tv', base && (data || error) ? { tmdbId: tmdbIdOf(s) || tmdbIdOf(data?.info), title: base.title, year: base.year } : null)

  // dernier épisode commencé → saison affichée par défaut et bouton « Reprendre »
  const last = useMemo(() => {
    const mine = Object.values(progress).filter((p) => p.seriesId === id).sort((a, b) => b.updated - a.updated)[0]
    return mine ? resumePoint(queue, mine) : null
  }, [progress, id, queue])

  useEffect(() => { if (!season && seasons.length) setSeason(last ? String(last.ep.season) : seasons[0]) }, [seasons, last, season])

  if (!s) return <div className="page detail"><BackBtn /><Empty icon={<Clapperboard size={40} />} title={tx('details.seriesNotFound')} /></div>
  const info = { ...s, ...(data?.info || {}) }
  const title = base!.title
  const year = base!.year || t?.year || ''
  const backdrop = t?.backdrop || firstBackdrop(info.backdrop_path) || s.cover
  const poster = s.cover || t?.poster
  const plot = info.plot || t?.overview
  const genre = info.genre || t?.genres.join(', ')
  const trailer = youtubeId(info.youtube_trailer) || t?.trailer
  const fav = isFav(`series:${id}`)
  const series = { ...s, name: title }
  const playEp = (episode: Episode, startAt = 0) => play({ kind: 'episode', series, episode, queue, startAt })
  const episodes = season ? (data?.episodes?.[season] || []).map((e) => ({ ...e, season: e.season ?? season })) : []

  return (
    <div className="page detail">
      <Backdrop src={backdrop} />
      <BackBtn />
      <div className="detail-body">
        <div className="detail-poster"><Img src={poster} alt={title} /></div>
        <div className="detail-info">
          <h1>{title}</h1>
          {t?.tagline && <p className="tagline">{t.tagline}</p>}
          <div className="meta-line">
            {year && <span>{year}</span>}
            {seasons.length > 0 && <span>{tn('details.seasons', seasons.length)}</span>}
            {genre && <span>{genre}</span>}
            <Rating value={rating(info.rating || t?.rating)} />
          </div>
          {plot && <p className="plot">{plot}</p>}
          <div className="actions">
            {last ? (
              <button className="btn primary" onClick={() => playEp(last.ep, Math.max(0, last.at - 5))}>
                {last.at ? <RotateCcw size={18} /> : <Play size={18} fill="currentColor" />}
                {tx(last.at ? 'details.resumeEp' : 'details.continueEp', { s: last.ep.season ?? '', e: last.ep.episode_num })}
              </button>
            ) : queue[0] && <button className="btn primary" onClick={() => playEp(queue[0])}><Play size={18} fill="currentColor" />{tx('details.playFirst')}</button>}
            <button className="btn glass" onClick={() => toggleFav(`series:${id}`)}>{fav ? <Check size={18} /> : <Plus size={18} />}{tx('common.myList')}</button>
            {trailer && <button className="btn glass" onClick={() => api.openTrailer(trailer)}><MonitorPlay size={18} />{tx('common.trailer')}</button>}
          </div>
          <dl className="credits">
            {(t?.directors.length || info.director) && <><dt>{tx('details.createdBy')}</dt><dd><People tmdb={t?.directors} text={info.director} /></dd></>}
            {!t?.cast.length && info.cast && <><dt>{tx('common.starring')}</dt><dd><Names text={info.cast} /></dd></>}
          </dl>
        </div>
      </div>

      <section className="episodes">
        {!data && !error && <Spinner />}
        {error && <p className="form-error">{error}</p>}
        {seasons.length > 0 && (
          <div className="season-tabs">
            {seasons.map((n) => (
              <button key={n} className={season === n ? 'on' : ''} onClick={() => setSeason(n)}>{tx('details.season', { n })}</button>
            ))}
            <SeasonDownload reqs={episodes.map((e) => episodeRequest(account.id, series, e, title))} />
          </div>
        )}
        <div className="episode-list">
          {episodes.map((e) => {
            const p = progress[`ep:${e.id}`]
            const ratio = p ? p.position / p.duration : 0
            const epTitle = episodeTitle(e)
            return (
              <div key={e.id} className="episode-row">
              <button className={`episode ${ratio >= 0.95 ? 'seen' : ''}`} onClick={() => playEp(e, ratio > 0 && ratio < 0.95 ? Math.max(0, p.position - 5) : 0)}>
                <div className="ep-thumb">
                  <Img src={e.info?.movie_image || s.cover} alt={epTitle} />
                  <div className="ep-play"><Play size={20} fill="currentColor" /></div>
                  {ratio > 0.01 && <ProgressBar value={ratio} />}
                  {ratio >= 0.95 && <span className="ep-seen"><Check size={13} />{tx('details.seen')}</span>}
                </div>
                <div className="ep-meta">
                  <div className="ep-title"><span className="ep-num">{e.episode_num}</span>{epTitle}</div>
                  <div className="ep-sub muted">{duration(e.info?.duration_secs, e.info?.duration)}</div>
                  {e.info?.plot && <p className="muted clamp-2">{e.info.plot}</p>}
                </div>
              </button>
              <EpisodeDownload req={episodeRequest(account.id, series, e, title)} />
              </div>
            )
          })}
        </div>
      </section>
      {t && (
        <div className="detail-more">
          <CastRow cast={t.cast} />
          <Related t={t} currentId={id} />
          <TmdbCredit />
        </div>
      )}
    </div>
  )
}
