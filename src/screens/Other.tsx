import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, CheckCircle2, Film, FolderOpen, HardDriveDownload, History, HomeIcon, KeyRound, LayoutGrid, LogOut, RefreshCw, Search as SearchIcon, ShieldCheck, ShieldAlert, Smartphone, Trash2, X } from 'lucide-react'
import { adultLocked, api, errMsg, isDemo, isNative, type DisplayPrefs, type DownloadFolder } from '../lib/api'
import { useApp } from '../lib/state'
import { useDownloads } from '../lib/downloads'
import { LANGS, NO_SUBS } from '../lib/langs'
import { catLabel, fuzzyMatch, looseScore, norm, normName, searchWords } from '../lib/utils'
import { genreOf } from '../lib/genres'
import { Empty, Grid, Img, Spinner } from '../components/ui'
import { MovieCard, SeriesCard } from './Home'
import { TmdbHitCard } from './People'
import { matchCatalog, titleKey } from '../lib/tmdbMatch'
import { refreshTmdb, useTmdbReady } from '../lib/tmdb'
import { remoteAvailable, stopRemote } from '../lib/remote'
import { remoteEnabled } from '../lib/remoteState'
import { RemoteQrCode, remoteUrl } from '../components/RemoteQr'
import { setUiLangPref, t, tn, tr, uiLocale, useT, useUiLang, UI_LANG_NAMES, type TKey, type UiLangPref } from '../lib/i18n'
import type { Category, SeriesItem, TmdbCompanyHit, TmdbPersonHit, UserInfo, VodStream } from '../types'
import { Select } from '../components/Select'

// ---------------------------------------------------------------- Recherche
const RECENT_MAX = 8

export function Search() {
  const { catalog, allowed, visible, play, root, account } = useApp()
  const [q, setQ] = useState('')
  const dq = useDeferredValue(q)
  const qt = dq.trim()
  useT()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])

  // ---- recherches récentes (montrées quand la case est vide), gardées quand on ouvre un résultat
  const recentKey = `recentSearches.${account.id}`
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => { api.store.get<string[]>(recentKey).then((l) => setRecent(Array.isArray(l) ? l.slice(0, RECENT_MAX) : [])).catch(() => {}) }, [recentKey])
  const saveRecent = (l: string[]) => { setRecent(l); void api.store.set(recentKey, l) }
  const remember = () => {
    if (qt.length < 2) return
    saveRecent([qt, ...recent.filter((x) => norm(x) !== norm(qt))].slice(0, RECENT_MAX))
  }

  // index normalisé, construit une seule fois
  const index = useMemo(() => ({
    live: catalog.live.filter((x) => allowed(x.category_id, catalog.liveCats)).map((x) => [normName(x), x] as const),
    vod: catalog.vod.filter((x) => allowed(x.category_id, catalog.vodCats)).map((x) => [normName(x), x] as const),
    series: catalog.series.filter((x) => allowed(x.category_id, catalog.seriesCats)).map((x) => [normName(x), x] as const),
  }), [catalog, allowed])

  const local = useMemo(() => {
    const words = searchWords(qt)
    if (!words.length) return null
    const match = <T,>(l: readonly (readonly [string, T])[], n: number, test: (k: string) => boolean, skip?: Set<T>) => {
      const out: T[] = []
      for (const [k, v] of l) { if (!skip?.has(v) && test(k)) { out.push(v); if (out.length >= n) break } }
      return out
    }
    const exact = (k: string) => words.every((w) => k.includes(w))
    const r = { live: match(index.live, 24, exact), vod: match(index.vod, 120, exact), series: match(index.series, 120, exact) }
    // peu de résultats : on tolère les fautes de frappe (« avangers », « titnaic »), à la suite des résultats exacts
    if (r.live.length + r.vod.length + r.series.length < 6) {
      const near = (k: string) => fuzzyMatch(words, k)
      r.live.push(...match(index.live, 12, near, new Set(r.live)))
      r.vod.push(...match(index.vod, 40, near, new Set(r.vod)))
      r.series.push(...match(index.series, 40, near, new Set(r.series)))
    }
    // toujours rien : les titres qui ont au moins la moitié des mots importants, les plus proches d'abord
    // (mot en trop ou oublié…) ; ceux de TMDB ou Wikidata, plus sûrs, passent devant
    if (!r.live.length && !r.vod.length && !r.series.length) {
      const best = <T,>(l: readonly (readonly [string, T])[], n: number) => {
        const hits: [number, T][] = []
        for (const [k, v] of l) { const s = looseScore(words, k); if (s) hits.push([s, v]) }
        return hits.sort((a, b) => b[0] - a[0]).slice(0, n).map((h) => h[1])
      }
      return { live: best(index.live, 12), vod: best(index.vod, 40), series: best(index.series, 40), loose: true }
    }
    return { ...r, loose: false }
  }, [qt, index])

  // ---- catégories du catalogue dont le nom correspond (« comédie », « sport », « Marvel »…), ou le genre demandé
  const genre = useMemo(() => genreOf(qt), [qt])
  const cats = useMemo(() => {
    const words = norm(qt).split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const gw = genre ? genre.genre.words.filter((w) => w.length >= 4) : []
    const fits = (c: Category) => {
      const k = titleKey(catLabel(c.category_name).label)
      return words.every((w) => k.includes(w)) || gw.some((w) => k.includes(w))
    }
    const pick = (kind: 'movies' | 'series' | 'live', l: Category[]) => visible(l).filter(fits).map((c) => ({ kind, c }))
    const wantMovies = genre?.kind !== 'tv', wantSeries = genre?.kind !== 'movie'
    return [
      ...(wantMovies ? pick('movies', catalog.vodCats) : []),
      ...(wantSeries ? pick('series', catalog.seriesCats) : []),
      ...(genre ? [] : pick('live', catalog.liveCats)),
    ].slice(0, 12)
  }, [qt, genre, catalog, visible])
  const openCat = (kind: 'movies' | 'series' | 'live', id: string) => {
    remember()
    root(kind === 'live' ? { name: 'live', categoryId: id } : { name: kind, categoryId: id })
  }

  const tmdbReady = useTmdbReady()
  const keep = (found: ReturnType<typeof matchCatalog>) => ({
    vod: found.movies.map((m) => m.item).filter((m) => allowed(m.category_id, catalog.vodCats)),
    series: found.series.map((x) => x.item).filter((x) => allowed(x.category_id, catalog.seriesCats)),
  })

  // sans clé TMDB, ces recherches passent par Wikidata (sans compte) : un peu plus de patience entre deux envois,
  // Wikidata limite le nombre de demandes
  const searchDelay = tmdbReady ? 400 : 700

  // autres titres du même film : anglais, original… (« The Invite » trouve « L'Invitation »).
  // Si le titre cherché n'est pas dans la liste : les titres proches qui y sont (« Proches de Dune »).
  const [other, setOther] = useState<{ q: string; vod: VodStream[]; series: SeriesItem[] } | null>(null)
  const [near, setNear] = useState<{ q: string; title: string; vod: VodStream[]; series: SeriesItem[] } | null>(null)
  useEffect(() => {
    if (tmdbReady === null || norm(qt).length < 3) return
    let alive = true
    const timer = setTimeout(() => {
      api.tmdb.searchTitles(qt).then(async (works) => {
        if (!alive) return
        const found = matchCatalog(works, catalog)
        setOther({ q: qt, ...keep(found) })
        // le titre tapé correspond exactement à un film ou une série que la liste n'a pas
        const want = titleKey(qt)
        const missing = works.slice(0, 3).find((w) => [w.title, w.original].some((x) => x && titleKey(x) === want)
          && !found.movies.some((m) => m.work.tmdb === w.tmdb) && !found.series.some((x) => x.work.tmdb === w.tmdb))
        if (!missing || !tmdbReady || local?.vod.length || local?.series.length) return
        const d = await api.tmdb.details(missing.kind as 'movie' | 'tv', missing.tmdb)
        if (alive) setNear({ q: qt, title: d.title || missing.title, ...keep(matchCatalog(d.similar, catalog)) })
      }).catch(() => { if (alive) setOther({ q: qt, vod: [], series: [] }) }) // injoignable : le catalogue suffit
    }, searchDelay)
    return () => { alive = false; clearTimeout(timer) }
  }, [qt, tmdbReady, catalog, allowed]) // eslint-disable-line react-hooks/exhaustive-deps

  // titres populaires du genre demandé (« comédie », « films d'horreur »…) qui sont dans la liste
  const [byGenre, setByGenre] = useState<{ q: string; vod: VodStream[]; series: SeriesItem[] } | null>(null)
  useEffect(() => {
    if (!tmdbReady || !genre) return
    let alive = true
    const { genre: g, kind } = genre
    const timer = setTimeout(() => {
      Promise.all([
        g.movie && kind !== 'tv' ? api.tmdb.genre('movie', g.movie).catch(() => []) : [],
        g.tv && kind !== 'movie' ? api.tmdb.genre('tv', g.tv).catch(() => []) : [],
      ]).then(([m, s]) => { if (alive) setByGenre({ q: qt, ...keep(matchCatalog([...m, ...s], catalog)) }) })
    }, 400)
    return () => { alive = false; clearTimeout(timer) }
  }, [qt, genre, tmdbReady, catalog, allowed]) // eslint-disable-line react-hooks/exhaustive-deps

  // studios et acteurs dans la même recherche, sans rien choisir : « Marvel », « A24 », « Brad Pitt »…
  // seulement ceux dont le nom contient tous les mots tapés (TMDB renvoie aussi des noms à peine ressemblants)
  const [names, setNames] = useState<{ q: string; companies: TmdbCompanyHit[]; people: TmdbPersonHit[] } | null>(null)
  useEffect(() => {
    const words = norm(qt).split(/\s+/).filter(Boolean)
    if (tmdbReady === null || norm(qt).length < 3 || genre) return
    let alive = true
    const hasWords = (name: string) => { const n = norm(name); return words.every((w) => n.includes(w)) }
    const timer = setTimeout(() => {
      Promise.all([
        api.tmdb.searchCompanies(qt).catch(() => [] as TmdbCompanyHit[]),
        api.tmdb.searchPeople(qt).catch(() => [] as TmdbPersonHit[]),
      ]).then(([companies, people]) => {
        if (!alive) return
        // déjà classés du studio le plus fourni au moins fourni : un seul par nom (le vrai « A24 », pas son homonyme)
        const seen = new Set<string>()
        const studios = companies.filter((c) => hasWords(c.name))
          .filter((c) => { const k = norm(c.name); if (seen.has(k)) return false; seen.add(k); return true }).slice(0, 4)
        setNames({ q: qt, companies: studios, people: people.filter((p) => hasWords(p.name)).slice(0, 6) })
      })
    }, searchDelay)
    return () => { alive = false; clearTimeout(timer) }
  }, [qt, tmdbReady, genre])
  const found = names && names.q === qt ? names : null
  const genreHits = byGenre && byGenre.q === qt && genre ? byGenre : null
  const nearHits = near && near.q === qt && (near.vod.length || near.series.length) ? near : null

  // résultats du catalogue d'abord, puis ceux trouvés grâce à TMDB ou Wikidata (sans doublons)
  const res = useMemo(() => {
    if (!local || !other || other.q !== qt) return local
    const vods = new Set(local.vod.map((m) => m.stream_id))
    const shows = new Set(local.series.map((x) => x.series_id))
    const vod = other.vod.filter((m) => !vods.has(m.stream_id)), series = other.series.filter((x) => !shows.has(x.series_id))
    return {
      live: local.live,
      vod: local.loose ? [...vod, ...local.vod] : [...local.vod, ...vod],
      series: local.loose ? [...series, ...local.series] : [...local.series, ...series],
    }
  }, [local, other, qt])

  const total = res ? res.live.length + res.vod.length + res.series.length + cats.length
    + (found ? found.companies.length + found.people.length : 0)
    + (genreHits ? genreHits.vod.length + genreHits.series.length : 0)
    + (nearHits ? nearHits.vod.length + nearHits.series.length : 0) : 0
  const waiting = norm(qt).length >= 3 && other?.q !== qt
  const genreName = genre ? t(genre.genre.name) : ''
  const catKind: Record<'movies' | 'series' | 'live', TKey> = { movies: 'common.movies', series: 'common.series', live: 'common.channels' }

  return (
    <div className="page search">
      <div className="search-hero">
        <div className="search-box big">
          <SearchIcon size={22} />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search.placeholderTitles')} />
          {q && <button className="link" onClick={() => setQ('')}>{t('common.clear')}</button>}
        </div>
        <p className="muted">{res ? tn('search.results', total) : t('search.stats', { movies: catalog.vod.length, series: catalog.series.length, channels: catalog.live.length })}</p>
      </div>
      {!res && recent.length > 0 && (
        <section className="search-section">
          <div className="search-section-head"><h2>{t('search.recent')}</h2><button className="link" onClick={() => saveRecent([])}>{t('common.clear')}</button></div>
          <div className="search-chips">
            {recent.map((r) => <button key={r} className="search-chip" onClick={() => setQ(r)}><History size={15} />{r}</button>)}
          </div>
        </section>
      )}
      {/* TMDB ou Wikidata cherche encore (titre en anglais…) : pas de « Aucun résultat » trop tôt */}
      {res && total === 0 && waiting && <p className="muted search-note">{t('search.searching')}</p>}
      {res && total === 0 && !waiting && <Empty icon={<SearchIcon size={40} />} title={t('common.noResults')} text={t('search.noMatch', { q })} />}
      {/* ouvrir un résultat garde la recherche dans « Recherches récentes » */}
      <div onClickCapture={(e) => { if ((e.target as HTMLElement).closest('button, a')) remember() }}>
        {res && res.live.length > 0 && (
          <section className="search-section">
            <h2>{t('common.channels')}</h2>
            <div className="chip-grid">
              {res.live.map((c) => (
                <button key={c.stream_id} className="channel-chip" onClick={() => play({ kind: 'live', stream: c })}>
                  <Img src={c.stream_icon} alt={c.name} className="logo" /><span>{c.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        {res && cats.length > 0 && (
          <section className="search-section"><h2>{t('search.categories')}</h2>
            <div className="search-chips">
              {cats.map(({ kind, c }) => (
                <button key={`${kind}-${c.category_id}`} className="search-chip" onClick={() => openCat(kind, c.category_id)}>
                  <LayoutGrid size={15} />{catLabel(c.category_name).label}<small>{t(catKind[kind])}</small>
                </button>
              ))}
            </div>
          </section>
        )}
        {genreHits && genreHits.vod.length + genreHits.series.length > 0 && (
          <section className="search-section"><h2>{t('search.genreTop', { genre: genreName })}</h2>
            <Grid items={[...genreHits.vod, ...genreHits.series]} render={(x) => ('series_id' in x ? <SeriesCard key={`s${x.series_id}`} s={x} /> : <MovieCard key={`m${x.stream_id}`} m={x} />)} />
          </section>
        )}
        {found && found.companies.length > 0 && (
          <section className="search-section"><h2>{t('search.tabCompanies')}</h2>
            <div className="people-grid">{found.companies.map((h) => <TmdbHitCard key={h.id} hit={h} />)}</div></section>
        )}
        {found && found.people.length > 0 && (
          <section className="search-section"><h2>{t('search.tabPeople')}</h2>
            <div className="people-grid">{found.people.map((h) => <TmdbHitCard key={h.id} hit={h} />)}</div></section>
        )}
        {res && res.vod.length > 0 && (
          <section className="search-section"><h2>{t('common.movies')}</h2><Grid items={res.vod} render={(m) => <MovieCard key={m.stream_id} m={m} />} /></section>
        )}
        {res && res.series.length > 0 && (
          <section className="search-section"><h2>{t('common.series')}</h2><Grid items={res.series} render={(s) => <SeriesCard key={s.series_id} s={s} />} /></section>
        )}
        {nearHits && (
          <section className="search-section">
            <h2>{t('search.near', { title: nearHits.title })}</h2>
            <p className="muted search-note">{t('search.notInList')}</p>
            <Grid items={[...nearHits.vod, ...nearHits.series]} render={(x) => ('series_id' in x ? <SeriesCard key={`s${x.series_id}`} s={x} /> : <MovieCard key={`m${x.stream_id}`} m={x} />)} />
          </section>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Ma liste
export function MyList() {
  const { favorites, catalog, account, push } = useApp()
  useT()
  const byKey = useMemo(() => new Map<string, VodStream | SeriesItem>([
    ...catalog.vod.map((m) => [`movie:${m.stream_id}`, m] as const),
    ...catalog.series.map((x) => [`series:${x.series_id}`, x] as const),
  ]), [catalog])
  const items = useMemo(() => favorites.map((k) => byKey.get(k)).filter(Boolean) as (VodStream | SeriesItem)[], [favorites, byKey])
  const downloads = useDownloads().filter((x) => x.accountId === account.id).length
  return (
    <div className="page mylist">
      <h1 className="page-title pad">{t('common.myList')}</h1>
      {downloads > 0 && (
        <div className="pad mylist-dl"><button className="btn glass" onClick={() => push({ name: 'downloads' })}><HardDriveDownload size={18} />{t('dl.title')} · {downloads}</button></div>
      )}
      {items.length === 0
        ? <Empty icon={<Bookmark size={40} />} title={t('mylist.emptyTitle')} text={t('mylist.emptyText')} />
        : <div className="pad"><Grid items={items} render={(x) => ('series_id' in x ? <SeriesCard key={`s${x.series_id}`} s={x} /> : <MovieCard key={`m${x.stream_id}`} m={x} />)} /></div>}
    </div>
  )
}

// ---------------------------------------------------------------- Réglages

export function SettingsScreen() {
  const { account, settings, setSettings, refresh, refreshing, logout, catalog, server, checkServer } = useApp()
  const [players, setPlayers] = useState<{ mpv: boolean; vlc: boolean } | null>(null)
  useT()
  // état de l'abonnement : revérifié en ouvrant les Réglages (le serveur répond-il toujours ?)
  useEffect(() => {
    void checkServer()
    api.player.detect().then(setPlayers)
  }, [account.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const info = server.info

  const exp = info?.exp_date ? new Date(Number(info.exp_date) * 1000) : null
  const days = exp ? Math.ceil((exp.getTime() - Date.now()) / 86400e3) : null

  return (
    <div className="page settings">
      <h1 className="page-title pad">{t('nav.settings')}</h1>
      <div className="settings-grid pad">
        <section className="card">
          <h3>{t('settings.account')}</h3>
          <div className="kv"><span>{t('settings.profile')}</span><b>{account.name}</b></div>
          <div className="kv"><span>{t('settings.server')}</span><b className="mono">{new URL(account.server).host}</b></div>
          <div className="kv"><span>{t('login.username')}</span><b className="mono">{account.username}</b></div>
          {server.status === 'down' ? (
            <div className="kv"><span>{t('settings.status')}</span>
              <span className="kv-action"><b className="warn">{t(server.refused ? 'server.refusedShort' : 'server.unreachable')}</b>
                <button className="btn glass small" onClick={() => void checkServer()}><RefreshCw size={14} />{t('common.retry')}</button></span>
            </div>
          ) : server.status === 'checking' && !info ? (
            <div className="kv"><span>{t('settings.status')}</span><span className="kv-checking muted"><Spinner size={14} />{t('server.checking')}</span></div>
          ) : info ? (
            <>
              <div className="kv"><span>{t('settings.status')}</span><b className={info.status === 'Active' ? 'ok' : 'warn'}>{info.status === 'Active' ? t('settings.active') : info.status}</b></div>
              <div className="kv"><span>{t('settings.expiry')}</span><b>{exp ? `${exp.toLocaleDateString(uiLocale(), { day: 'numeric', month: 'long', year: 'numeric' })} (${tn('settings.days', days ?? 0)})` : t('settings.unlimited')}</b></div>
            </>
          ) : null}
          <div className="kv"><span>{t('login.password')}</span>
            {isDemo ? <b className="warn">{t('settings.pwDemo')}</b>
              : account.encrypted ? <b className="ok"><ShieldCheck size={15} /> {t('settings.pwEncrypted')}</b>
              : <b className="warn"><ShieldAlert size={15} /> {t('settings.pwNoKeychain')}</b>}
          </div>
          <div className="btn-row">
            <button className="btn glass" onClick={logout}><LogOut size={16} />{t('common.switchProfile')}</button>
          </div>
        </section>

        <section className="card">
          <h3>{t('settings.catalog')}</h3>
          <div className="kv"><span>{t('common.channels')}</span><b>{catalog.live.length}</b></div>
          <div className="kv"><span>{t('common.movies')}</span><b>{catalog.vod.length}</b></div>
          <div className="kv"><span>{t('common.series')}</span><b>{catalog.series.length}</b></div>
          <p className="muted small">{t('settings.cacheNote')}</p>
          <div className="btn-row">
            <button className="btn glass" onClick={refresh} disabled={refreshing}>{refreshing ? <Spinner size={16} /> : <RefreshCw size={16} />}{t('settings.refreshNow')}</button>
            <button className="btn glass" onClick={() => api.xtream.clearCache(account.id)}><Trash2 size={16} />{t('settings.clearCache')}</button>
          </div>
          {!adultLocked && <Toggle label={t('settings.hideAdult')} value={settings.hideAdult} onChange={(v) => setSettings({ hideAdult: v })} />}
        </section>

        {api.platform === 'ios' ? (
          <section className="card">
            <h3>{t('settings.player')}</h3>
            <div className="player-choice">
              {([['auto', 'settings.iosAuto', 'settings.iosAutoHint'], ['vlc', 'settings.iosVlc', 'settings.iosVlcHint']] as const).map(([e, label, hint]) => (
                <button key={e} className={`choice ${settings.iosEngine === e ? 'on' : ''}`} onClick={() => setSettings({ iosEngine: e })}>
                  <Film size={18} />
                  <div><b>{t(label)}</b><small>{t(hint)}</small></div>
                  {settings.iosEngine === e && <CheckCircle2 size={16} className="ok" />}
                </button>
              ))}
            </div>
            <p className="muted small">{t('settings.iosNote')}</p>
            <Toggle label={t('settings.autoNext')} value={settings.autoNext} onChange={(v) => setSettings({ autoNext: v })} />
          </section>
        ) : api.platform === 'android' ? (
          <section className="card">
            <h3>{t('settings.player')}</h3>
            <div className="choice on"><Film size={18} /><div><b>VLC</b><small>{t('settings.androidVlcHint')}</small></div><CheckCircle2 size={16} className="ok" /></div>
            <Toggle label={t('settings.autoNext')} value={settings.autoNext} onChange={(v) => setSettings({ autoNext: v })} />
          </section>
        ) : (
        <section className="card">
          <h3>{t('settings.player')}</h3>
          <div className="player-choice">
            {(['mpv', 'vlc'] as const).map((e) => (
              <button key={e} className={`choice ${settings.engine === e ? 'on' : ''}`} onClick={() => setSettings({ engine: e })} disabled={players ? !players[e] : false}>
                <Film size={18} />
                <div><b>{e === 'mpv' ? 'mpv' : 'VLC'}</b><small>{t(e === 'mpv' ? 'settings.mpvHint' : 'settings.vlcHint')}</small></div>
                {players && (players[e] ? <CheckCircle2 size={16} className="ok" /> : <span className="warn small">{t('settings.notInstalled')}</span>)}
              </button>
            ))}
          </div>
          {players && !players.mpv && (
            <p className="muted small">{api.platform === 'win32' ? t('settings.mpvMissingWin') : tr('settings.mpvInstall', { cmd: <code>sudo apt install mpv</code> })}</p>
          )}
          <Toggle label={t('settings.autoNext')} value={settings.autoNext} onChange={(v) => setSettings({ autoNext: v })} />
        </section>
        )}

        {isNative ? (
          <section className="card">
            <h3>{t('settings.languages')}</h3>
            <UiLangField />
            <label className="field"><span>{t('settings.audioLang')}</span>
              <Select value={settings.alang} onChange={(v) => setSettings({ alang: v })}>
                {LANGS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
              </Select>
            </label>
            <label className="field"><span>{t('settings.subsStart')}</span>
              <Select value={settings.iosSubs} onChange={(v) => setSettings({ iosSubs: v })}>
                <option value={NO_SUBS}>{t('settings.subsNone')}</option>
                {LANGS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
              </Select>
            </label>
            <p className="muted small">{t('settings.nativeTracksNote')}{api.platform === 'ios' && <> {tr('settings.iosSubsStyle', { path: <b>{t('settings.iosSubsPath')}</b> })}</>}</p>
          </section>
        ) : (
        <section className="card">
          <h3>{t('settings.languages')}</h3>
            <UiLangField />
          <label className="field"><span>{t('settings.audioLang')}</span>
            <Select value={settings.alang} onChange={(v) => setSettings({ alang: v })}>
              {LANGS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
            </Select>
          </label>
          <label className="field"><span>{t('settings.subsStart')}</span>
            <Select value={settings.slang} onChange={(v) => setSettings({ slang: v })}>
              <option value={NO_SUBS}>{t('settings.subsNone')}</option>
              {LANGS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
            </Select>
          </label>
          <label className="field"><span>{t('settings.subSize', { pct: Math.round(settings.subScale * 100) })}</span>
            <input type="range" min={0.6} max={1.8} step={0.1} value={settings.subScale} onChange={(e) => setSettings({ subScale: Number(e.target.value) })} />
          </label>
          <p className="muted small">{tr('settings.pcTracksNote', { s: <kbd>S</kbd>, a: <kbd>A</kbd>, z: <kbd>Z</kbd>, x: <kbd>X</kbd> })}</p>
        </section>
        )}

        {!isNative && <DisplayCard />}
        <DownloadFolderCard />
        {remoteAvailable && <RemoteCard />}
        <TmdbCard />
        <SyncCard />
        <section className="card">
          <h3>{t('settings.about')}</h3>
          <p className="muted small">{t('settings.aboutLegal')}</p>
          <p className="muted small">{t('settings.aboutLicense')}</p>
          {isNative && <p className="muted small">{t('settings.webEngine', { v: /Chrome\/(\d+)/.exec(navigator.userAgent)?.[0] || /Version\/[\d.]+/.exec(navigator.userAgent)?.[0] || t('settings.unknown') })}</p>}
        </section>
      </div>
    </div>
  )
}

/** Langue de l'interface : automatique (celle de l'appareil), français ou anglais ; appliquée tout de suite. */
function UiLangField() {
  const { pref } = useUiLang()
  const options: [UiLangPref, string][] = [['auto', t('settings.uiLangAuto')], ['fr', UI_LANG_NAMES.fr], ['en', UI_LANG_NAMES.en]]
  return (
    <label className="field"><span>{t('settings.uiLanguage')}</span>
      <Select value={pref} onChange={(v) => setUiLangPref(v as UiLangPref)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select>
    </label>
  )
}

/** PC : dossier des téléchargements (un autre disque, par exemple). Choisi seulement par la fenêtre du système. */
function DownloadFolderCard() {
  useT()
  const [f, setF] = useState<DownloadFolder | null>(null)
  const [busy, setBusy] = useState(false)
  const dl = api.downloads
  useEffect(() => { dl?.folder?.().then(setF).catch(() => {}) }, [dl])
  if (!dl?.folder || !dl.chooseFolder || !f) return null
  const run = (p: Promise<DownloadFolder> | undefined) => {
    if (!p) return
    setBusy(true)
    p.then(setF).catch(() => {}).finally(() => setBusy(false))
  }
  return (
    <section className="card">
      <h3>{t('dl.folder')}</h3>
      <p className="dl-folder-path" title={f.path}>{f.path}</p>
      {f.error === 'write' && <p className="error small">{t('dl.folderError')}</p>}
      <div className="btn-row">
        <button className="btn glass" onClick={() => run(dl.chooseFolder?.())} disabled={busy}><FolderOpen size={16} />{t('dl.folderChange')}</button>
        {f.custom && <button className="btn glass" onClick={() => run(dl.resetFolder?.())} disabled={busy}>{t('dl.folderDefault')}</button>}
      </div>
      <p className="muted small">{t('dl.folderNote')}</p>
    </section>
  )
}

const SIZES: [number, TKey][] = [[0.85, 'display.compact'], [1, 'display.normal'], [1.2, 'display.large'], [1.5, 'display.tv']]
/** Taille de l'interface : automatique selon la fenêtre, multipliée par le choix de l'utilisateur. */
function DisplayCard() {
  const [d, setD] = useState<DisplayPrefs | null>(null)
  // pendant le glissement, seule la valeur affichée bouge : appliquer le zoom en direct déplacerait
  // le curseur sous la souris et la valeur s'emballerait
  const [draft, setDraft] = useState<number | null>(null)
  useT()
  useEffect(() => {
    api.display.get().then(setD)
    return api.display.onChange(setD)
  }, [])
  if (!d) return null
  const set = (p: Partial<Pick<DisplayPrefs, 'auto' | 'scale'>>) => api.display.set(p).then(setD)
  const commit = () => { if (draft != null) { set({ scale: draft }); setDraft(null) } }
  const shown = draft ?? d.scale
  return (
    <section className="card">
      <h3>{t('display.title')}</h3>
      <p className="muted small">{t('display.intro')}</p>
      <div className="size-choice">
        {SIZES.map(([v, label]) => (
          <button key={v} className={Math.abs(d.scale - v) < 0.01 ? 'on' : ''} onClick={() => set({ scale: v })}>
            <span className="size-demo" style={{ fontSize: 11 + v * 7 }}>Aa</span>{t(label)}
          </button>
        ))}
      </div>
      <label className="field"><span>{t('display.custom', { pct: Math.round(shown * 100) })}</span>
        <input type="range" min={0.6} max={2} step={0.05} value={shown} onChange={(e) => setDraft(Number(e.target.value))}
          onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      </label>
      <Toggle label={t('display.auto')} value={d.auto} onChange={(v) => set({ auto: v })} />
      <p className="muted small">{tr('display.shortcuts', { ctrl: <kbd>Ctrl</kbd>, plus: <kbd>+</kbd>, minus: <kbd>-</kbd>, zero: <kbd>0</kbd> })}</p>
    </section>
  )
}

/** Clé TMDB : sert uniquement à la recherche par acteur et par studio. */
/** Box TV : télécommande sur le téléphone. Le QR code ouvre une page servie par la box sur le Wi-Fi. */
function RemoteCard() {
  useT()
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const card = useRef<HTMLElement>(null)
  // déjà activée : le QR code est affiché tout de suite
  useEffect(() => { if (remoteEnabled()) remoteUrl().then(setUrl).catch(() => {}) }, [])
  const show = async () => {
    setBusy(true); setErr('')
    // le QR code apparaît au-dessus du bouton : l'écran défile pour le montrer en entier
    try { setUrl(await remoteUrl()); requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'center' })) }
    catch (e) { setErr(errMsg(e)) }
    finally { setBusy(false) }
  }
  const off = async () => { await stopRemote(); setUrl(null) }
  return (
    <section className="card remote-card" ref={card}>
      <h3>{t('remote.title')}</h3>
      <p className="muted small">{t('remote.intro')}</p>
      {url && <RemoteQrCode url={url} hint={t('remote.scan')} />}
      {err && <p className="form-error">{err}</p>}
      <div className="btn-row">
        {!url
          ? <button className="btn glass" onClick={show} disabled={busy}>{busy ? <Spinner size={16} /> : <Smartphone size={16} />}{t('remote.show')}</button>
          : <button className="btn glass" onClick={off}><X size={16} />{t('remote.off')}</button>}
      </div>
    </section>
  )
}

function TmdbCard() {
  const ready = useTmdbReady()
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [encrypted, setEncrypted] = useState(false)
  useT()
  useEffect(() => {
    setConfigured(ready)
    if (ready) api.tmdb.status().then((s) => setEncrypted(!!s.encrypted)).catch(() => {})
  }, [ready])

  const save = async () => {
    setBusy(true); setMsg(null)
    try {
      await api.tmdb.setKey(key)
      refreshTmdb()
      setConfigured(true); setKey('')
      setMsg({ ok: true, text: t('tmdb.saved') })
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }) }
    finally { setBusy(false) }
  }
  const remove = async () => { await api.tmdb.clearKey(); refreshTmdb(); setConfigured(false); setMsg(null) }

  return (
    <section className="card">
      <h3>{t('tmdb.title')}</h3>
      <p className="muted small">{t('tmdb.intro')}</p>
      <div className="kv"><span>{t('tmdb.key')}</span>
        {configured === null ? <Spinner size={16} />
          : configured ? (encrypted
            ? <b className="ok"><ShieldCheck size={15} /> {t('tmdb.savedEncrypted')}</b>
            : <b className="warn"><ShieldAlert size={15} /> {t('tmdb.savedPlain')}</b>)
          : <b className="warn">{t('tmdb.notSet')}</b>}
      </div>
      {configured === false && (
        <>
          <ol className="steps small">
            <li>{tr('tmdb.step1', { link: <button className="link" onClick={() => api.openLink('tmdbSignup')}>themoviedb.org</button> })}</li>
            <li>{tr('tmdb.step2', { link: <button className="link" onClick={() => api.openLink('tmdbApi')}>{t('tmdb.step2Link')}</button> })}</li>
            <li>{t('tmdb.step3')}</li>
          </ol>
          <label className="field"><span>{t('tmdb.keyLabel')}</span>
            <div className="with-icon"><KeyRound size={16} />
              <input value={key} onChange={(e) => setKey(e.target.value)} placeholder={t('tmdb.keyPlaceholder')} spellCheck={false} autoComplete="off" />
            </div>
          </label>
          <div className="btn-row">
            <button className="btn primary small" onClick={save} disabled={busy || key.trim().length < 20}>{busy ? <Spinner size={16} /> : t('tmdb.save')}</button>
          </div>
        </>
      )}
      {configured && <div className="btn-row"><button className="btn glass small" onClick={remove}><Trash2 size={15} />{t('tmdb.remove')}</button></div>}
      {msg && <p className={msg.ok ? 'ok small' : 'form-error'} style={{ marginTop: 12 }}>{msg.text}</p>}
      <p className="muted small" style={{ marginTop: 14 }}>{t('common.tmdbDisclaimer')}</p>
    </section>
  )
}

/** serveur maison (coco-sync, sur le réseau de la maison) : mêmes reprises, « Ma liste » et favoris sur tous les appareils. */
function SyncCard() {
  const { settings, setSettings, homeSync } = useApp()
  const [url, setUrl] = useState(settings.syncUrl)
  const [key, setKey] = useState(settings.syncKey)
  useT()
  const s = homeSync.status
  const changed = url.trim() !== settings.syncUrl || key.trim() !== settings.syncKey
  const set = !!(settings.syncUrl || settings.syncKey)
  const save = () => { if (changed) setSettings({ syncUrl: url.trim(), syncKey: key.trim() }); else void homeSync.run() }
  const remove = () => { setUrl(''); setKey(''); setSettings({ syncUrl: '', syncKey: '' }) }
  return (
    <section className="card">
      <h3>{t('sync.title')}</h3>
      <p className="muted small">{t('sync.intro')}</p>
      <div className="kv"><span>{t('sync.status')}</span>
        {s.state === 'off' ? <b className="warn">{t('sync.off')}</b>
          : s.state === 'busy' ? <b><Spinner size={15} /> {t('sync.busy')}</b>
          : s.state === 'ok' ? <b className="ok sync-state"><CheckCircle2 size={15} /> {t('sync.ok', { time: new Date(s.at).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' }) })}</b>
          : <b className="warn sync-state"><ShieldAlert size={15} /> {t(s.reason === 'key' ? 'sync.errKey' : s.reason === 'address' ? 'sync.errAddress' : 'sync.errNetwork')}</b>}
      </div>
      <label className="field"><span>{t('sync.address')}</span>
        <div className="with-icon"><HomeIcon size={16} />
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="192.168.1.20:8790" spellCheck={false} autoComplete="off" autoCapitalize="off" />
        </div>
      </label>
      <label className="field"><span>{t('sync.key')}</span>
        <div className="with-icon"><KeyRound size={16} />
          <input value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} autoComplete="off" autoCapitalize="off" />
        </div>
      </label>
      <div className="btn-row">
        <button className="btn primary small" onClick={save} disabled={!url.trim() || !key.trim() || s.state === 'busy'}>
          {changed || !set ? t('sync.save') : <><RefreshCw size={15} />{t('sync.now')}</>}
        </button>
        {set && <button className="btn glass small" onClick={remove}><Trash2 size={15} />{t('sync.remove')}</button>}
      </div>
    </section>
  )
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange(v: boolean): void }) {
  return (
    // toute la ligne est sélectionnable (télécommande, clavier) : OK ou Espace la fait basculer
    <label className="toggle" tabIndex={0} role="switch" aria-checked={value}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(!value) } }}>
      <span>{label}</span>
      <input type="checkbox" tabIndex={-1} checked={value} onChange={(e) => onChange(e.target.checked)} />
      <i />
    </label>
  )
}
