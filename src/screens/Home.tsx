import { useEffect, useMemo, useRef, useState, memo, type KeyboardEvent } from 'react'
import { Info, List, Play, Plus, Check, RotateCcw, Trash2, X } from 'lucide-react'
import { api, isTV } from '../lib/api'
import { useApp } from '../lib/state'
import { tmdbArt, useTmdbArt, useTmdbReady } from '../lib/tmdb'
import { addedAt, catLangs, episodeQueue, firstBackdrop, homeCategories, rating, ratingValue, remaining, resumeGroup, resumeList, resumePoint, splitTitle, topBy } from '../lib/utils'
import { Img, PosterCard, ProgressBar, Rating, Row } from '../components/ui'
import { t, uiLanguage, useT } from '../lib/i18n'
import { usePerf } from '../lib/perf'
import type { Progress, SeriesInfo, SeriesItem, VodInfo, VodStream } from '../types'

interface Featured { movie: VodStream; info: VodInfo['info']; hd?: string }

export function Home() {
  const { catalog, allowed, progress, hiddenResume, favorites, root, recentLive, clearHistory } = useApp()
  useT()
  const vod = useMemo(() => catalog.vod.filter((m) => allowed(m.category_id, catalog.vodCats)), [catalog, allowed])
  const series = useMemo(() => catalog.series.filter((s) => allowed(s.category_id, catalog.seriesCats)), [catalog, allowed])
  // les 30 premiers en un seul passage (pas de tri complet de tout le catalogue au démarrage)
  const { params } = usePerf()
  const n = params.rowItems
  const recentMovies = useMemo(() => topBy(vod, addedAt, n), [vod, n])
  const recentSeries = useMemo(() => topBy(series, addedAt, n), [series, n])
  const heroPicks = useMemo(() => recentMovies.filter((m) => m.stream_icon).slice(0, params.heroCount), [recentMovies, params.heroCount])
  // un 10/10 tout rond vient d'une fiche mal remplie par le serveur (aucun vrai film n'a 10 de moyenne) :
  // sans ce tri, la rangée se remplit de titres inconnus notés 10
  const topRated = useMemo(() => topBy(vod.filter((m) => { const r = ratingValue(m.rating); return r > 0 && r < 10 }), (m) => ratingValue(m.rating), 10), [vod])

  const resume = useMemo(() => resumeList(progress, hiddenResume), [progress, hiddenResume])

  // favoris retrouvés par leur identifiant (index construit une fois), pas en parcourant tout le catalogue
  const vodById = useMemo(() => new Map(vod.map((m) => [`movie:${m.stream_id}`, m])), [vod])
  const seriesById = useMemo(() => new Map(series.map((x) => [`series:${x.series_id}`, x])), [series])
  const favMovies = useMemo(() => favorites.map((k) => vodById.get(k)).filter(Boolean) as VodStream[], [favorites, vodById])
  const favSeries = useMemo(() => favorites.map((k) => seriesById.get(k)).filter(Boolean) as SeriesItem[], [favorites, seriesById])
  // rangées par catégorie : celles des titres commencés ou gardés dans « Ma liste » d'abord
  const [movieCats, seriesCats] = params.homeCats
  const lang = uiLanguage()
  const catRows = useMemo(() => {
    const used = new Map<string, number>()
    const count = (c?: string) => { if (c) used.set(c, (used.get(c) || 0) + 1) }
    const movies = new Set([...Object.values(progress).filter((p) => p.kind === 'movie').map((p) => `movie:${p.id}`), ...favorites])
    const shows = new Set([...Object.values(progress).filter((p) => p.seriesId).map((p) => `series:${p.seriesId}`), ...favorites])
    for (const k of movies) count(vodById.get(k)?.category_id)
    const m = homeCategories(vod, catalog.vodCats, used, lang, movieCats)
    used.clear()
    for (const k of shows) count(seriesById.get(k)?.category_id)
    const s = homeCategories(series, catalog.seriesCats, used, lang, seriesCats)
    return [
      ...m.map((c) => ({ ...c, kind: 'movies' as const, movies: topBy(vod.filter((x) => x.category_id === c.id), addedAt, 15), shows: [] as SeriesItem[] })),
      ...s.map((c) => ({ ...c, kind: 'series' as const, label: /s.rie/i.test(c.label) ? c.label : t('home.seriesCategory', { name: c.label }), movies: [] as VodStream[], shows: topBy(series.filter((x) => x.category_id === c.id), addedAt, 15) })),
    ]
    // (la progression change toutes les quelques secondes pendant une lecture : on compte les titres, pas les positions)
  }, [vod, series, vodById, seriesById, catalog, lang, movieCats, seriesCats, favorites, Object.keys(progress).length]) // eslint-disable-line react-hooks/exhaustive-deps

  const channels = useMemo(() => recentLive.map((id) => catalog.live.find((c) => c.stream_id === id)).filter(Boolean).slice(0, 14), [recentLive, catalog.live])

  return (
    <div className="page home">
      <Hero candidates={heroPicks} />
      <div className="home-rows">
        {resume.length > 0 && (
          <Row title={t('home.continue')} action={<ClearButton onConfirm={() => clearHistory('resume')} />}>
            {resume.map((p) => <ResumeCard key={p.key} p={p} />)}
          </Row>
        )}
        {channels.length > 0 && (
          <Row title={t('home.recentChannels')} action={<div className="row-actions"><ClearButton onConfirm={() => clearHistory('live')} /><button className="link" onClick={() => root({ name: 'live' })}>{t('common.seeAll')}</button></div>}>
            {channels.map((c) => c && <ChannelTile key={c.stream_id} id={c.stream_id} />)}
          </Row>
        )}
        {(favMovies.length > 0 || favSeries.length > 0) && (
          <Row title={t('common.myList')} action={<button className="link" onClick={() => root({ name: 'mylist' })}>{t('common.seeAll')}</button>}>
            {favMovies.map((m) => <MovieCard key={m.stream_id} m={m} />)}
            {favSeries.map((s) => <SeriesCard key={s.series_id} s={s} />)}
          </Row>
        )}
        <Row title={t('home.recentMovies')} action={<button className="link" onClick={() => root({ name: 'movies' })}>{t('common.seeAll')}</button>}>
          {recentMovies.map((m) => <MovieCard key={m.stream_id} m={m} />)}
        </Row>
        {topRated.length > 0 && (
          <Row title={t('home.topRated')} className="top10">
            {topRated.map((m, i) => <div className="top10-item" key={m.stream_id}><span className="top10-rank" aria-hidden="true">{i + 1}</span><MovieCard m={m} /></div>)}
          </Row>
        )}
        <Row title={t('home.newEpisodes')} action={<button className="link" onClick={() => root({ name: 'series' })}>{t('common.seeAll')}</button>}>
          {recentSeries.map((s) => <SeriesCard key={s.series_id} s={s} />)}
        </Row>
        {catRows.map((c) => (
          <Row key={`${c.kind}${c.id}`} title={c.label} action={<button className="link" onClick={() => root({ name: c.kind, categoryId: c.id })}>{t('common.seeAll')}</button>}>
            {c.movies.map((m) => <MovieCard key={m.stream_id} m={m} />)}
            {c.shows.map((s) => <SeriesCard key={s.series_id} s={s} />)}
          </Row>
        ))}
      </div>
    </div>
  )
}

/** « Effacer » puis « Confirmer » : deux clics pour éviter une suppression par erreur. */
function ClearButton({ onConfirm }: { onConfirm(): void }) {
  const [armed, setArmed] = useState(false)
  useT()
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return armed
    ? <button className="clear-btn armed" onClick={() => { setArmed(false); onConfirm() }}><Trash2 size={14} />{t('common.confirm')}</button>
    : <button className="clear-btn" onClick={() => setArmed(true)}><Trash2 size={14} />{t('common.clear')}</button>
}

// cartes mémorisées : une grille qui reçoit un nouveau paquet ne redessine pas les centaines déjà affichées
export const MovieCard = memo(function MovieCard({ m }: { m: VodStream }) {
  const { push, progress, catalog } = useApp()
  const { title, year } = splitTitle(m.name, m.year)
  const p = progress[`movie:${m.stream_id}`]
  // affiche absente ou lien mort chez le fournisseur : on la complète avec TMDB
  const [broken, setBroken] = useState(false)
  const art = useTmdbArt('movie', title, year, !m.stream_icon || broken)
  return <PosterCard title={title} year={year} lang={catLangs(catalog.vodCats).get(m.category_id)} image={(!broken && m.stream_icon) || art?.poster} rating={rating(m.rating)} favKey={`movie:${m.stream_id}`}
    progress={p ? p.position / p.duration : undefined} onOpen={() => push({ name: 'movie', id: m.stream_id })} onImageError={() => setBroken(true)} />
})

export const SeriesCard = memo(function SeriesCard({ s }: { s: SeriesItem }) {
  const { push, catalog } = useApp()
  const { title, year } = splitTitle(s.name, s.year || s.releaseDate?.slice(0, 4))
  const [broken, setBroken] = useState(false)
  const art = useTmdbArt('tv', title, year, !s.cover || broken)
  return <PosterCard title={title} year={year} lang={catLangs(catalog.seriesCats).get(s.category_id)} image={(!broken && s.cover) || art?.poster} rating={rating(s.rating)} favKey={`series:${s.series_id}`}
    onOpen={() => push({ name: 'show', id: s.series_id })} onImageError={() => setBroken(true)} />
})

function ResumeCard({ p }: { p: Progress & { next?: boolean } }) {
  const { account, catalog, play, push, removeResume } = useApp()
  useT()
  const busy = useRef(false)
  const open = async () => {
    if (p.kind === 'movie') return play({ kind: 'movie', id: Number(p.id), ext: p.ext, title: p.title, image: p.image, startAt: Math.max(0, p.position - 5) })
    if (!p.seriesId || busy.current) return
    // épisode : il reprend tout de suite, comme un film (liste des épisodes nécessaire pour « Épisode suivant ») ;
    // série ou épisode introuvable, serveur injoignable : la fiche de la série s'ouvre
    const s = catalog.series.find((x) => x.series_id === p.seriesId)
    busy.current = true
    try {
      const info = s && await api.xtream.call<SeriesInfo>(account.id, 'get_series_info', { series_id: p.seriesId }, { cacheMs: 3 * 86400e3 })
      const queue = episodeQueue(info?.episodes)
      const at = resumePoint(queue, p)
      if (s && at) play({ kind: 'episode', series: { ...s, name: splitTitle(s.name).title }, episode: at.ep, queue, startAt: Math.max(0, at.at - 5) })
      else push({ name: 'show', id: p.seriesId })
    } catch {
      push({ name: 'show', id: p.seriesId })
    } finally { busy.current = false }
  }
  const remove = () => removeResume(resumeGroup(p))
  // film : l'affiche en hauteur remplissait mal la carte large ; on prend l'image large de sa fiche quand elle existe
  const [wide, setWide] = useState('')
  useEffect(() => {
    if (p.kind !== 'movie') return
    let alive = true
    api.xtream.call<VodInfo>(account.id, 'get_vod_info', { vod_id: Number(p.id) }, { cacheMs: 7 * 86400e3 })
      .then((r) => { if (alive) setWide(firstBackdrop(r?.info?.backdrop_path)) }).catch(() => {})
    return () => { alive = false }
  }, [account.id, p.kind, p.id])
  // série : sa fiche (tous les épisodes) s'ouvre par le titre, un appui long, ou « Épisodes » sous la carte (box TV)
  const show = p.seriesId ? () => push({ name: 'show', id: p.seriesId! }) : undefined
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopHold = () => { if (hold.current) clearTimeout(hold.current); hold.current = null }
  useEffect(() => stopHold, [])
  // box TV : OK maintenu ouvre la fiche ; OK bref relance l'épisode (au relâchement)
  const onKeyDown = (e: KeyboardEvent) => {
    if (!isTV || !show || e.key !== 'Enter') return
    e.preventDefault()
    if (!e.repeat && !hold.current) hold.current = setTimeout(() => { hold.current = null; show() }, 600)
  }
  const onKeyUp = (e: KeyboardEvent) => {
    if (!isTV || !show || e.key !== 'Enter') return
    e.preventDefault()
    if (hold.current) { stopHold(); void open() }
  }
  return (
    <div className="resume-item">
      <button className="resume" onClick={open} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={stopHold}
        onContextMenu={show && ((e) => { e.preventDefault(); show() })}>
        <div className="resume-art">
          <Img src={wide || p.image} alt={p.title} onError={() => setWide('')} />
          <div className="resume-shade" />
          <div className="resume-play"><Play size={20} fill="currentColor" /></div>
          {/* retire ce film ou cette série de la rangée (souris, toucher) */}
          {!isTV && <span role="button" tabIndex={-1} aria-label={t('home.removeResume')} title={t('home.removeResume')} className="resume-remove"
            onClick={(e) => { e.stopPropagation(); remove() }}><X size={15} /></span>}
          {!p.next && <ProgressBar value={p.position / p.duration} />}
        </div>
        <div className="resume-meta">
          {show && !isTV
            ? <span role="button" tabIndex={-1} className="resume-title link-title" title={t('home.seriesPage')}
              onClick={(e) => { e.stopPropagation(); show() }}>{splitTitle(p.title).title}</span>
            : <div className="resume-title">{splitTitle(p.title).title}</div>}
          <div className="resume-sub">{p.next ? t('home.nextEpisode') : `${p.subtitle ? `${p.subtitle} · ` : ''}${remaining(p.position, p.duration)}`}</div>
        </div>
      </button>
      {/* box TV : « Épisodes » (série) et « Retirer » sous la carte ; la flèche du bas y mène */}
      {isTV && <div className="resume-actions">
        {show && <button className="resume-remove-tv resume-series" onClick={show}><List size={15} />{t('home.seriesPage')}</button>}
        <button className="resume-remove-tv" onClick={remove}><X size={15} />{t('home.removeResume')}</button>
      </div>}
    </div>
  )
}

function ChannelTile({ id }: { id: number }) {
  const { catalog, play, removeRecentLive } = useApp()
  const c = catalog.live.find((x) => x.stream_id === id)
  if (!c) return null
  const remove = () => removeRecentLive(id)
  return (
    <div className="resume-item">
      <button className="channel-tile" onClick={() => play({ kind: 'live', stream: c })} title={c.name}>
        <Img src={c.stream_icon} alt={c.name} className="logo" />
        <span>{c.name}</span>
        {/* retire cette chaîne de la rangée (souris, toucher) */}
        {!isTV && <span role="button" tabIndex={-1} aria-label={t('home.removeResume')} title={t('home.removeResume')} className="resume-remove"
          onClick={(e) => { e.stopPropagation(); remove() }}><X size={15} /></span>}
      </button>
      {/* box TV : « Retirer » sous la chaîne, comme pour « Continuer à regarder » */}
      {isTV && <button className="resume-remove-tv" onClick={remove}><X size={15} />{t('home.removeResume')}</button>}
    </div>
  )
}

function Hero({ candidates }: { candidates: VodStream[] }) {
  const { account, push, play, isFav, toggleFav, progress } = useApp()
  const [items, setItems] = useState<Featured[]>([])
  const [idx, setIdx] = useState(0)
  const tmdbReady = useTmdbReady()
  useT()
  // appareil peu puissant : pas d'image précédente gardée pour le fondu (une grande image de moins en mémoire)
  const keepPrev = usePerf().params.heroKeepPrev

  useEffect(() => {
    let alive = true
    Promise.all(candidates.map((m) =>
      api.xtream.call<VodInfo>(account.id, 'get_vod_info', { vod_id: m.stream_id }, { cacheMs: 7 * 86400e3 })
        .then((r) => ({ movie: m, info: r?.info })).catch(() => ({ movie: m, info: undefined }))
    )).then((all) => { if (alive) setItems(all) })
    return () => { alive = false }
  }, [candidates, account.id])

  // fonds en haute définition depuis TMDB, quand la clé est configurée
  useEffect(() => {
    if (!tmdbReady || !items.length || items.every((it) => it.hd !== undefined)) return
    let alive = true
    Promise.all(items.map((it) => {
      const { title, year } = splitTitle(it.movie.name, it.movie.year)
      return tmdbArt('movie', title, year).then((a) => a?.backdrop || '')
    })).then((hd) => { if (alive) setItems((cur) => cur.map((it, i) => ({ ...it, hd: hd[i] ?? '' }))) })
    return () => { alive = false }
  }, [tmdbReady, items])

  const heroRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (items.length < 2) return
    // pas de changement de film pendant qu'un bouton du bandeau est sélectionné (télécommande) :
    // OK lancerait sinon un autre film que celui choisi
    const t = setInterval(() => {
      if (heroRef.current?.contains(document.activeElement)) return
      // bandeau hors de l'écran : pas de grande image à décoder pendant qu'on fait défiler les rangées
      if ((heroRef.current?.getBoundingClientRect().bottom ?? 1) <= 0) return
      setIdx((i) => (i + 1) % items.length)
    }, 9000)
    return () => clearInterval(t)
  }, [items.length])

  // image précédente, gardée le temps du fondu
  const prev = useRef(-1)
  const shown = useRef(idx)
  if (shown.current !== idx) { prev.current = shown.current; shown.current = idx }

  const f = items[idx]
  if (!f) return <div className="hero placeholder" />
  const { title, year } = splitTitle(f.movie.name, f.movie.year)
  const plot = f.info?.plot || f.info?.description || ''
  const fav = isFav(`movie:${f.movie.stream_id}`)
  const p = progress[`movie:${f.movie.stream_id}`]
  const resumeAt = p && p.position / p.duration < 0.95 ? p.position : 0

  return (
    <section className="hero" ref={heroRef}>
      {/* seulement l'image affichée, la précédente (fondu) et la suivante (préchargée) : six grandes images
          décodées en même temps pèsent lourd sur une box */}
      {items.map((it, i) => (i === idx || (keepPrev && i === prev.current) || i === (idx + 1) % items.length) && (
        <div key={it.movie.stream_id} className={`hero-bg ${i === idx ? 'on' : ''}`}>
          <Img src={it.hd || firstBackdrop(it.info?.backdrop_path) || it.info?.cover_big || it.movie.stream_icon} alt="" />
        </div>
      ))}
      <div className="hero-shade" />
      <div className="hero-content" key={f.movie.stream_id}>
        <div className="eyebrow">{t('home.featured')}</div>
        <h1>{title}</h1>
        <div className="meta-line">
          {year && <span>{year}</span>}
          {f.info?.genre && <span>{f.info.genre.split(/[,/]/).slice(0, 2).join(' · ')}</span>}
          {f.info?.duration && <span>{f.info.duration.replace(/^0?(\d+):(\d+):\d+$/, (_, h, mm) => t('time.hm', { h, mm }))}</span>}
          <Rating value={rating(f.info?.rating ?? f.movie.rating)} />
        </div>
        {plot && <p className="hero-plot">{plot}</p>}
        <div className="actions">
          <button className="btn primary" onClick={() => play({ kind: 'movie', id: f.movie.stream_id, ext: f.movie.container_extension, title, subtitle: [year, f.info?.genre?.split(/[,/]/)[0]?.trim()].filter(Boolean).join(' · '), image: f.movie.stream_icon, startAt: resumeAt })}>
            {resumeAt ? <RotateCcw size={18} /> : <Play size={18} fill="currentColor" />}{resumeAt ? t('common.resume') : t('common.play')}
          </button>
          <button className="btn glass" onClick={() => push({ name: 'movie', id: f.movie.stream_id })}><Info size={18} />{t('home.moreInfo')}</button>
          <button className="btn glass round" onClick={() => toggleFav(`movie:${f.movie.stream_id}`)} title={t('common.myList')}>{fav ? <Check size={18} /> : <Plus size={18} />}</button>
        </div>
      </div>
      {items.length > 1 && (
        <div className="hero-dots">
          {items.map((it, i) => <button key={it.movie.stream_id} className={i === idx ? 'on' : ''} onClick={() => setIdx(i)} aria-label={t('home.slide', { n: i + 1 })} />)}
        </div>
      )}
    </section>
  )
}
