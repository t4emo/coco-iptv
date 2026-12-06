import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Clock, Heart, History, LayoutGrid, Play, Search, Tv } from 'lucide-react'
import { api, isTV } from '../lib/api'
import { useApp } from '../lib/state'
import { catLabel, hhmm, norm, normName, parseEpg } from '../lib/utils'
import { LangChips, LangSelect, useCatLang } from '../components/CatLang'
import { Empty, Img, Spinner } from '../components/ui'
import { t, useT } from '../lib/i18n'
import type { EpgEntry, LiveStream } from '../types'
import { Select } from '../components/Select'

const ALL = '__all', FAV = '__fav', RECENT = '__recent'
/** Écran étroit (natel, petite fenêtre) : pas de place pour la fiche de la chaîne à droite (styles.css,
 *  .live-detail caché) : un toucher sur une chaîne la lance directement. */
const detailHidden = () => typeof matchMedia === 'function' && matchMedia('(max-width: 900px)').matches
const ROW = 62 // hauteur d'une ligne de chaîne (styles.css : .channel)
const OVERSCAN = 8 // lignes dessinées en plus, au-dessus et au-dessous de la partie visible
const CAT_KEY = 'nova.liveCategory'

// dernière catégorie choisie : retrouvée au prochain passage dans « TV en direct », même après un redémarrage
const savedCat = () => { try { return localStorage.getItem(CAT_KEY) || ALL } catch { return ALL } }
const saveCat = (id: string) => { try { localStorage.setItem(CAT_KEY, id) } catch { /* simple confort */ } }

export function Live({ initialCategory }: { initialCategory?: string }) {
  const { catalog, visible, allowed, isFav, toggleFav, recentLive, play, nowPlaying } = useApp()
  const cats = useMemo(() => visible(catalog.liveCats), [catalog.liveCats, visible])
  // langue des catégories (« |FR| … ») : boutons Tout · FR · IT…, « Toutes les chaînes » ne montre que cette langue
  const catLang = useCatLang(cats)
  const inLang = catLang.ids
  useT()
  const [cat, setCatState] = useState(() => {
    const id = initialCategory || savedCat()
    return [ALL, FAV, RECENT].includes(id) || cats.some((c) => c.category_id === id) ? id : ALL
  })
  const setCat = (id: string) => { setCatState(id); saveCat(id) }
  // catégorie choisie qui n'est plus dans la liste (autre langue, catalogue actualisé) : retour à « Toutes les chaînes »
  useEffect(() => {
    if (![ALL, FAV, RECENT].includes(cat) && !catLang.shown.some((c) => c.category_id === cat)) setCat(ALL)
  }, [catLang.shown, cat]) // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState('')
  // la recherche filtre des milliers de chaînes : la saisie reste fluide, la liste suit juste après
  const query = useDeferredValue(q)
  const [sel, setSel] = useState<LiveStream | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<number | null>(null)

  const counts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const c of catalog.live) m[c.category_id] = (m[c.category_id] || 0) + 1
    return m
  }, [catalog.live])
  // « Toutes les chaînes » : sans celles des catégories masquées (adultes)
  const total = useMemo(() => catalog.live.filter((c) => allowed(c.category_id, catalog.liveCats) && (!inLang || inLang.has(c.category_id))).length, [catalog, allowed, inLang])


  const channels = useMemo(() => {
    let list = catalog.live.filter((c) => allowed(c.category_id, catalog.liveCats))
    if (cat === FAV) list = list.filter((c) => isFav(`live:${c.stream_id}`))
    else if (cat === RECENT) list = recentLive.map((id) => list.find((c) => c.stream_id === id)).filter(Boolean) as LiveStream[]
    else if (cat !== ALL) list = list.filter((c) => c.category_id === cat)
    else if (inLang) list = list.filter((c) => inLang.has(c.category_id))
    if (query.trim()) { const n = norm(query); list = list.filter((c) => normName(c).includes(n)) }
    return list
  }, [catalog, cat, query, allowed, isFav, recentLive, inLang])

  // ---------- liste : seules les lignes visibles sont dessinées (il peut y avoir des dizaines de milliers de chaînes)
  const [view, setView] = useState({ top: 0, height: 900 })
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    let raf = 0
    const update = () => setView({ top: el.scrollTop, height: el.clientHeight })
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update) }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => { ro.disconnect(); el.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf) }
  }, [])
  const first = Math.max(0, Math.floor(view.top / ROW) - OVERSCAN)
  const last = Math.min(channels.length, Math.ceil((view.top + view.height) / ROW) + OVERSCAN)

  /** Fait défiler la liste juste assez pour que la ligne i soit visible avec une chaîne de plus au-dessus et
   *  au-dessous (on voit ce qui vient, la liste ne bouge pas collée au bord), ou la centre. */
  const reveal = (i: number, center = false) => {
    const el = listRef.current
    if (!el || i < 0) return
    const top = i * ROW
    const pad = el.clientHeight >= ROW * 4 ? ROW : 0
    if (center) el.scrollTop = Math.max(0, top - (el.clientHeight - ROW) / 2)
    else if (top - pad < el.scrollTop) el.scrollTop = Math.max(0, top - pad)
    else if (top + ROW + pad > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW + pad - el.clientHeight
    setView({ top: el.scrollTop, height: el.clientHeight })
  }

  // chaîne sélectionnée au départ : la dernière regardée si elle est dans la liste, sinon la première
  useEffect(() => {
    if (sel && channels.includes(sel)) return
    // catalogue actualisé en arrière-plan : la même chaîne reste sélectionnée, sans saut dans la liste
    const same = sel && channels.find((c) => c.stream_id === sel.stream_id)
    if (same) { setSel(same); return }
    const next = channels.find((c) => c.stream_id === recentLive[0]) || channels[0] || null
    setSel(next)
    if (next) reveal(channels.indexOf(next), true)
    else if (listRef.current) listRef.current.scrollTop = 0
  }, [channels]) // eslint-disable-line

  // télécommande : le focus suit la chaîne choisie, une fois sa ligne dessinée
  useLayoutEffect(() => {
    const id = pendingFocus.current
    if (id == null) return
    const row = listRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(String(id))}"]`)
    if (row) { row.focus({ preventScroll: true }); pendingFocus.current = null }
  })

  const move = (dir: number) => {
    if (!channels.length) return
    const i = sel ? channels.indexOf(sel) : -1
    const j = Math.min(channels.length - 1, Math.max(0, i + dir))
    const next = channels[j]
    setSel(next)
    reveal(j)
    if (listRef.current?.contains(document.activeElement)) pendingFocus.current = next.stream_id
  }
  const page = () => Math.max(1, Math.floor((listRef.current?.clientHeight || ROW * 8) / ROW) - 1)
  const onKey = (e: React.KeyboardEvent) => {
    // seulement dans la liste des chaînes : ailleurs (catégories, recherche, menu déroulant),
    // les flèches et OK gardent leur rôle habituel
    const t = e.target as HTMLElement
    if (!t.closest('.channels') || t.tagName === 'BUTTON') return
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    // en haut de la liste, la flèche haut quitte la liste (recherche, catégories) au lieu de rester bloquée
    if (e.key === 'ArrowUp' && !(sel && channels.indexOf(sel) <= 0)) { e.preventDefault(); move(-1) }
    // télécommande : touches chaîne + / chaîne − (ou page suivante / précédente) : une page d'un coup
    if (e.key === 'PageDown' || e.key === 'ChannelDown') { e.preventDefault(); move(page()) }
    if (e.key === 'PageUp' || e.key === 'ChannelUp') { e.preventDefault(); move(-page()) }
    if (e.key === 'Enter' && sel) play({ kind: 'live', stream: sel })
  }

  return (
    <div className="page live" onKeyDown={onKey}>
      <aside className="live-cats">
        <h1 className="page-title">{t('nav.live')}</h1>
        <LangChips langs={catLang.langs} active={catLang.active} set={catLang.setLang} />
        <div className="cat-list">
          <CatBtn id={ALL} label={t('live.allChannels')} icon={<LayoutGrid size={16} />} count={total} cur={cat} set={setCat} />
          <CatBtn id={FAV} label={t('common.favorites')} icon={<Heart size={16} />} cur={cat} set={setCat} />
          <CatBtn id={RECENT} label={t('live.recent')} icon={<History size={16} />} cur={cat} set={setCat} />
          <div className="cat-sep" />
          {catLang.shown.map((c) => <CatBtn key={c.category_id} id={c.category_id} label={catLang.label(c)} title={c.category_name} count={counts[c.category_id]} cur={cat} set={setCat} />)}
        </div>
      </aside>

      <section className="live-list">
        {/* petits écrans : les catégories passent dans un menu déroulant */}
        <LangSelect langs={catLang.langs} active={catLang.active} set={catLang.setLang} />
        <Select className="cat-select" value={cat} onChange={(v) => setCat(v)} aria-label={t('common.category')}>
          <option value={ALL}>{t('live.allChannels')} ({total})</option>
          <option value={FAV}>{t('common.favorites')}</option>
          <option value={RECENT}>{t('live.recent')}</option>
          {catLang.shown.map((c) => <option key={c.category_id} value={c.category_id}>{catLang.label(c)} ({counts[c.category_id] || 0})</option>)}
        </Select>
        <div className="search-box small">
          <Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('live.filter')} />
        </div>
        {/* télécommande : on entre dans la liste directement sur la chaîne en cours (le cadre de la liste
            n'est sélectionnable qu'au clavier du PC) */}
        <div className="channels" ref={listRef} tabIndex={isTV ? -1 : 0} data-nav-group="">
          {channels.length === 0 && <Empty icon={<Tv size={36} />} title={t('live.noChannels')} text={cat === FAV ? t('live.emptyFav') : undefined} />}
          <div className="channels-track" style={{ height: channels.length * ROW }}>
            <div style={{ transform: `translateY(${first * ROW}px)` }}>
              {channels.slice(first, last).map((c) => (
                <ChannelRow key={c.stream_id} c={c} active={sel?.stream_id === c.stream_id}
                  fav={isFav(`live:${c.stream_id}`)} playing={nowPlaying === `live:${c.stream_id}`}
                  select={setSel} play={play} toggleFav={toggleFav} />
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="live-detail">{sel ? <ChannelDetail key={sel.stream_id} c={sel} /> : null}</section>
    </div>
  )
}

function CatBtn({ id, label, title, icon, count, cur, set }: { id: string; label: string; title?: string; icon?: React.ReactNode; count?: number; cur: string; set(id: string): void }) {
  return (
    <button className={`cat ${cur === id ? 'on' : ''}`} onClick={() => set(id)} title={title}>
      {icon}<span className="cat-name">{label}</span>{count != null && <span className="cat-count">{count}</span>}
    </button>
  )
}

type RowProps = {
  c: LiveStream; active: boolean; fav: boolean; playing: boolean
  select(c: LiveStream): void; play(t: { kind: 'live'; stream: LiveStream }): void; toggleFav(key: string): void
}
/** Une ligne de la liste : redessinée seulement si elle change (sélection, favori, lecture en cours). */
const ChannelRow = memo(function ChannelRow({ c, active, fav, playing, select, play, toggleFav }: RowProps) {
  const onPlay = () => play({ kind: 'live', stream: c })
  useT()
  return (
    <div className={`channel ${active ? 'on' : ''}`} data-id={c.stream_id} tabIndex={0} data-nav-current={active ? '' : undefined}
      onFocus={() => select(c)} onClick={() => { select(c); if (detailHidden()) onPlay() }} onDoubleClick={() => { if (!detailHidden()) onPlay() }}>
      <span className="ch-num">{c.num ?? ''}</span>
      <Img src={c.stream_icon} alt={c.name} className="logo" />
      <span className="ch-name">{c.name}</span>
      {playing && <span className="live-dot" title={t('live.playing')} />}
      <button className={`icon-btn fav ${fav ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); toggleFav(`live:${c.stream_id}`) }} aria-label={t('common.favorite')}>
        <Heart size={15} fill={fav ? 'currentColor' : 'none'} />
      </button>
      <button className="icon-btn play" onClick={(e) => { e.stopPropagation(); onPlay() }} aria-label={t('common.watch')}><Play size={15} fill="currentColor" /></button>
    </div>
  )
})

function ChannelDetail({ c }: { c: LiveStream }) {
  const { account, play, isFav, toggleFav, catalog } = useApp()
  const [epg, setEpg] = useState<EpgEntry[] | null>(null)
  const [, tick] = useState(0)
  useT()
  // programme demandé seulement quand la sélection s'arrête sur une chaîne : en parcourant la liste à la
  // télécommande, on ne lance pas une requête au serveur à chaque chaîne survolée
  useEffect(() => {
    let alive = true
    setEpg(null)
    const t = setTimeout(() => {
      api.xtream.call(account.id, 'get_short_epg', { stream_id: c.stream_id, limit: 10 }, { cacheMs: 15 * 60e3 })
        .then((d) => alive && setEpg(parseEpg(d)))
        .catch(() => alive && setEpg([]))
    }, 350)
    return () => { alive = false; clearTimeout(t) }
  }, [c.stream_id, account.id])
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30e3); return () => clearInterval(t) }, [])

  const now = Date.now()
  const current = epg?.find((e) => e.start <= now && e.stop > now)
  const upcoming = epg?.filter((e) => e !== current).slice(0, 7) ?? []
  const pct = current ? ((now - current.start) / (current.stop - current.start)) * 100 : 0
  const fav = isFav(`live:${c.stream_id}`)
  const name = catalog.liveCats.find((x) => x.category_id === c.category_id)?.category_name
  const category = name ? catLabel(name).label : undefined

  return (
    <div className="ch-detail" key={c.stream_id}>
      <div className="ch-hero">
        <div className="ch-glow"><Img src={c.stream_icon} alt="" /></div>
        <Img src={c.stream_icon} alt={c.name} className="logo big" />
        <div>
          <div className="eyebrow">{category}</div>
          <h2>{c.name}</h2>
        </div>
      </div>

      <div className="now-card">
        <div className="now-label"><span className="live-pill">{t('live.onAir')}</span>{current && <span className="muted">{hhmm(current.start)} – {hhmm(current.stop)}</span>}</div>
        {epg === null ? <Spinner size={22} /> : current ? (
          <>
            <h3>{current.title}</h3>
            <div className="pbar inline"><div style={{ width: `${pct}%` }} /></div>
            {current.description && <p className="muted clamp-3">{current.description}</p>}
          </>
        ) : <p className="muted">{t('live.noEpg')}</p>}
        <div className="actions">
          <button className="btn primary" onClick={() => play({ kind: 'live', stream: c })}><Play size={18} fill="currentColor" />{t('common.watch')}</button>
          <button className={`btn glass round ${fav ? 'fav-on' : ''}`} onClick={() => toggleFav(`live:${c.stream_id}`)} title={t('common.favorite')}><Heart size={18} fill={fav ? 'currentColor' : 'none'} /></button>
        </div>
      </div>

      {upcoming.length > 0 && (
        <div className="epg-list">
          <h4><Clock size={15} />{t('live.upNext')}</h4>
          {upcoming.map((e) => (
            <div key={e.start} className="epg-item">
              <span className="epg-time">{hhmm(e.start)}</span>
              <span className="epg-title">{e.title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
