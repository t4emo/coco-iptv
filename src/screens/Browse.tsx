import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { Clapperboard, Heart, LayoutGrid, Search } from 'lucide-react'
import { setBackHook, useApp } from '../lib/state'
import { byAdded, norm, normName, ratingValue, splitTitle } from '../lib/utils'
import { Empty, VirtualGrid } from '../components/ui'
import { MovieCard, SeriesCard } from './Home'
import { LangChips, LangSelect, useCatLang } from '../components/CatLang'
import { t, tn, uiLocale, useUiLang } from '../lib/i18n'
import type { SeriesItem, VodStream } from '../types'
import { Select } from '../components/Select'
import { isTV } from '../lib/api'

type Sort = 'added' | 'az' | 'rating' | 'year'
const ALL = '__all', FAV = '__fav'

export function Browse({ kind, initialCategory }: { kind: 'movies' | 'series'; initialCategory?: string }) {
  const { catalog, visible, allowed, isFav, favorites } = useApp()
  const isMovies = kind === 'movies'
  const { lang } = useUiLang()
  const rawCats = isMovies ? catalog.vodCats : catalog.seriesCats
  const cats = useMemo(() => visible(rawCats), [rawCats, visible])
  const items = (isMovies ? catalog.vod : catalog.series) as (VodStream | SeriesItem)[]
  const [cat, setCat] = useState(initialCategory ?? ALL)
  // langue des catégories (« |FR| … ») : boutons Tout · FR · IT…, « Tout » ne montre que cette langue
  const catLang = useCatLang(cats)
  const inLang = catLang.ids
  // catégorie choisie qui n'est plus dans la liste (autre langue, catalogue actualisé) : retour à « Tout »
  useEffect(() => {
    if (cat !== ALL && cat !== FAV && !catLang.shown.some((c) => c.category_id === cat)) setCat(ALL)
  }, [catLang.shown, cat])
  const [sort, setSort] = useState<Sort>('added')
  const [q, setQ] = useState('')
  // le filtre parcourt des milliers de titres : la saisie reste fluide, la grille suit juste après
  const query = useDeferredValue(q)

  const counts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const x of items) m[x.category_id] = (m[x.category_id] || 0) + 1
    return m
  }, [items])

  // les favoris ne changent la liste que dans le filtre « Favoris » : ailleurs, cocher un cœur
  // ne doit pas recalculer la grille (elle reviendrait au début)
  const favDep = cat === FAV ? favorites : null
  // clés de recherche et de tri calculées une seule fois par titre (et non à chaque comparaison du tri :
  // des centaines de milliers d'appels sur un gros catalogue, plusieurs secondes sur une box)
  const keyOf = useMemo(() => {
    const m = new Map<VodStream | SeriesItem, { n: string; t: string; y: number }>()
    return (x: VodStream | SeriesItem) => {
      let k = m.get(x)
      if (!k) {
        const st = splitTitle(x.name, 'releaseDate' in x ? x.releaseDate?.slice(0, 4) : x.year)
        k = { n: normName(x), t: splitTitle(x.name).title, y: Number(st.year || 0) }
        m.set(x, k)
      }
      return k
    }
  }, [items])
  const list = useMemo(() => {
    const favKey = (x: VodStream | SeriesItem) => ('series_id' in x ? `series:${x.series_id}` : `movie:${x.stream_id}`)
    let l = items.filter((x) => allowed(x.category_id, rawCats))
    if (cat === FAV) l = l.filter((x) => isFav(favKey(x)))
    else if (cat !== ALL) l = l.filter((x) => x.category_id === cat)
    else if (inLang) l = l.filter((x) => inLang.has(x.category_id))
    if (query.trim()) { const n = norm(query); l = l.filter((x) => keyOf(x).n.includes(n)) }
    const sorted = l // déjà une copie (filter) : triée sur place
    if (sort === 'added') sorted.sort(byAdded)
    if (sort === 'az') { const coll = new Intl.Collator(uiLocale()); sorted.sort((a, b) => coll.compare(keyOf(a).t, keyOf(b).t)) }
    if (sort === 'rating') sorted.sort((a, b) => ratingValue(b.rating) - ratingValue(a.rating))
    if (sort === 'year') sorted.sort((a, b) => keyOf(b).y - keyOf(a).y)
    return sorted
  }, [items, rawCats, cat, query, sort, allowed, favDep, keyOf, lang, inLang]) // eslint-disable-line
  const allCount = useMemo(() => items.filter((x) => allowed(x.category_id, rawCats) && (!inLang || inLang.has(x.category_id))).length, [items, rawCats, allowed, inLang])

  // box TV : les catégories s'ouvrent par-dessus les affiches (comme MyTVOnline) ; une fois choisie, le panneau
  // se referme et les affiches prennent toute la largeur. Gauche depuis la première colonne le rouvre.
  // ouvert depuis la recherche sur une catégorie : directement les affiches
  const [drawer, setDrawer] = useState(isTV && !initialCategory)
  const catsRef = useRef<HTMLElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const focusLater = (pick: () => HTMLElement | null | undefined) => requestAnimationFrame(() => {
    const el = pick()
    if (el) { el.focus(); el.scrollIntoView({ block: 'nearest' }) }
  })
  const choose = (id: string) => {
    setCat(id)
    if (!isTV) return
    setDrawer(false)
    mainRef.current?.scrollTo({ top: 0 })
    focusLater(() => mainRef.current?.querySelector<HTMLElement>('.poster'))
  }
  const onMainKey = (e: KeyboardEvent) => {
    if (!isTV || e.key !== 'ArrowLeft' || drawer) return
    const el = document.activeElement as HTMLElement | null
    if (!el?.closest('.poster')) return
    // première colonne : rien à gauche dans la grille
    const r = el.getBoundingClientRect()
    const left = [...(mainRef.current?.querySelectorAll<HTMLElement>('.poster') ?? [])].some((p) => {
      const q = p.getBoundingClientRect()
      return q.width > 0 && q.right <= r.left && q.bottom > r.top && q.top < r.bottom
    })
    if (left) return
    e.preventDefault()
    setDrawer(true)
    focusLater(() => catsRef.current?.querySelector<HTMLElement>('[data-nav-current]'))
  }

  useEffect(() => { if (isTV && initialCategory) focusLater(() => mainRef.current?.querySelector<HTMLElement>('.poster')) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // touche Retour sur la box : depuis les affiches, retour aux catégories ; depuis les catégories, l'Accueil
  const drawerRef = useRef(drawer); drawerRef.current = drawer
  useEffect(() => {
    if (!isTV) return
    setBackHook(() => {
      if (drawerRef.current) return false
      flushSync(() => setDrawer(true)) // affiché tout de suite : fermé, ses catégories ne peuvent pas être sélectionnées
      focusLater(() => catsRef.current?.querySelector<HTMLElement>('[data-nav-current]'))
      return true
    })
    return () => setBackHook(null)
  }, [])

  const catName = cat === ALL ? t(isMovies ? 'browse.allMovies' : 'browse.allSeries') : cat === FAV ? t('common.favorites') : catLang.label(cats.find((c) => c.category_id === cat) ?? { category_id: '', category_name: '' })

  return (
    <div className="page browse">
      <aside className={`browse-cats ${drawer ? 'open' : ''}`} ref={catsRef}
        onBlur={(e) => { if (isTV && !e.currentTarget.contains(e.relatedTarget as Node | null)) setDrawer(false) }}>
        <h1 className="page-title">{t(isMovies ? 'common.movies' : 'common.series')}</h1>
        {/* box TV : pas de choix de langue, juste Tout et Favoris en haut */}
        {!isTV && <LangChips langs={catLang.langs} active={catLang.active} set={catLang.setLang} />}
        {/* box TV : en entrant dans la liste (flèche gauche), on arrive sur la catégorie en cours */}
        <div className="cat-list" data-nav-group="">
          <button className={`cat ${cat === ALL ? 'on' : ''}`} data-nav-current={cat === ALL || undefined} onClick={() => choose(ALL)}><LayoutGrid size={16} /><span className="cat-name">{t('browse.all')}</span><span className="cat-count">{allCount}</span></button>
          <button className={`cat ${cat === FAV ? 'on' : ''}`} data-nav-current={cat === FAV || undefined} onClick={() => choose(FAV)}><Heart size={16} /><span className="cat-name">{t('common.favorites')}</span></button>
          <div className="cat-sep" />
          {catLang.shown.map((c) => (
            <button key={c.category_id} className={`cat ${cat === c.category_id ? 'on' : ''}`} data-nav-current={cat === c.category_id || undefined} onClick={() => choose(c.category_id)} title={c.category_name}>
              <span className="cat-name">{catLang.label(c)}</span><span className="cat-count">{counts[c.category_id] || 0}</span>
            </button>
          ))}
        </div>
      </aside>
      <section className="browse-main" ref={mainRef} onKeyDown={onMainKey}>
        <header className="browse-head">
          <div>
            <h2>{catName}</h2>
            <span className="muted">{tn('browse.titles', list.length)}</span>
          </div>
          <div className="browse-tools">
            <LangSelect langs={catLang.langs} active={catLang.active} set={catLang.setLang} />
            <Select className="cat-select" value={cat} onChange={(v) => setCat(v)} aria-label={t('common.category')}>
              <option value={ALL}>{t('browse.all')} ({allCount})</option>
              <option value={FAV}>{t('common.favorites')}</option>
              {catLang.shown.map((c) => <option key={c.category_id} value={c.category_id}>{catLang.label(c)} ({counts[c.category_id] || 0})</option>)}
            </Select>
            <div className="search-box small">
              <Search size={16} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('browse.filter')} />
            </div>
            <Select value={sort} onChange={(v) => setSort(v as Sort)}>
              <option value="added">{t('browse.sortAdded')}</option>
              <option value="az">{t('browse.sortAz')}</option>
              <option value="rating">{t('browse.sortRating')}</option>
              <option value="year">{t('browse.sortYear')}</option>
            </Select>
          </div>
        </header>
        {list.length === 0
          ? <Empty icon={<Clapperboard size={40} />} title={t('browse.emptyTitle')} text={t(cat === FAV ? 'browse.emptyFav' : 'browse.emptyNoMatch')} />
          : <VirtualGrid items={list} render={(x) => ('series_id' in x ? <SeriesCard key={x.series_id} s={x} /> : <MovieCard key={x.stream_id} m={x} />)} />}
      </section>
    </div>
  )
}
