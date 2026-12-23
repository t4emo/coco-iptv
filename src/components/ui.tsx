import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Heart, Play, Star } from 'lucide-react'
import { img, isNative } from '../lib/api'
import { cachedImage, keepImage, memoryImage, rememberImage } from '../lib/imgCache'
import { useApp } from '../lib/state'
import { useT } from '../lib/i18n'
import { sizedPoster, usePerf } from '../lib/perf'
import { rememberFocus } from '../lib/spatialNav'

const FOCUSABLE_CELL = 'button, a[href], [tabindex]:not([tabindex="-1"])'

/** Image chargée paresseusement, avec fondu et repli élégant si elle manque. */
export function Img({ src, alt, className, fallback, onError }: { src?: string; alt: string; className?: string; fallback?: ReactNode; onError?(): void }) {
  const url = img(src)
  // l'état est lié à l'adresse : une image déjà en cache peut finir de charger avant que React
  // n'ait fini son rendu ; une remise à zéro après coup la laissait invisible pour toujours
  const [loaded, setLoaded] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const cached = useCachedSrc(url)
  const state = !url || failed === url ? 'err' : loaded === url ? 'ok' : 'loading'
  return (
    <div className={`img ${className || ''} ${state}`}>
      {state === 'err'
        ? (fallback ?? <div className="img-fallback"><span>{initials(alt)}</span></div>)
        : cached.src && <img src={cached.src} alt="" loading="lazy" decoding="async" draggable={false}
            ref={(el) => { if (el?.complete && el.naturalWidth > 0 && loaded !== url) setLoaded(url) }}
            onLoad={() => { setLoaded(url); if (cached.fromNetwork) keepImage(url) }}
            onError={() => { if (cached.retry()) return; setFailed(url); onError?.() }} />}
    </div>
  )
}
/** Tablette, box : l'image vient du cache des affiches si elle y est (sinon du réseau, puis elle y est rangée).
 *  Ailleurs (PC, aperçu), l'adresse telle quelle. */
function useCachedSrc(url: string): { src: string; fromNetwork: boolean; retry(): boolean } {
  const [res, setRes] = useState<{ url: string; src: string; hit: boolean } | null>(null)
  // déjà lue récemment (rangée revue, grille qui remonte) : affichée tout de suite, sans case vide
  const mem = isNative && url ? memoryImage(url) : undefined
  useEffect(() => {
    if (!isNative || !url || mem) return
    let alive = true
    cachedImage(url).then((b) => {
      if (!alive) return
      // l'adresse blob: appartient au cache en mémoire (libérée par lui, pas au démontage de l'image)
      if (b) setRes({ url, src: rememberImage(url, b), hit: true })
      else setRes({ url, src: url, hit: false })
    })
    return () => { alive = false }
  }, [url, mem])
  if (!isNative) return { src: url, fromNetwork: false, retry: () => false }
  const r = res?.url === url ? res : mem ? { url, src: mem, hit: true } : null
  return {
    src: r?.src || '',
    fromNetwork: !!r && !r.hit,
    // image gardée illisible : on la redemande au réseau (une fois)
    retry: () => { if (!r?.hit) return false; setRes({ url, src: url, hit: false }); return true },
  }
}

const initials = (s: string) => s.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

export function ProgressBar({ value }: { value: number }) {
  return <div className="pbar"><div style={{ width: `${Math.min(100, Math.max(2, value * 100))}%` }} /></div>
}

export function Rating({ value }: { value: string }) {
  if (!value) return null
  return <span className="rating"><Star size={12} fill="currentColor" />{value}</span>
}

/** Affiche de film ou de série. */
export function PosterCard(p: { title: string; year?: string; lang?: string; image?: string; rating?: string; favKey: string; progress?: number; onOpen(): void; onImageError?(): void }) {
  const { isFav, toggleFav } = useApp()
  const t = useT()
  const { params } = usePerf()
  const fav = isFav(p.favKey)
  return (
    <button className="poster" onClick={p.onOpen} title={p.title}>
      <div className="poster-art">
        <Img src={sizedPoster(p.image, params.tmdbPoster)} alt={p.title} onError={p.onImageError} />
        <div className="poster-shade" />
        <div className="poster-play"><Play size={22} fill="currentColor" /></div>
        {p.rating && <div className="poster-badge"><Rating value={p.rating} /></div>}
        <span
          role="button" tabIndex={-1} aria-label={t('common.favorite')}
          className={`poster-fav ${fav ? 'on' : ''}`}
          onClick={(e) => { e.stopPropagation(); toggleFav(p.favKey) }}
        ><Heart size={15} fill={fav ? 'currentColor' : 'none'} /></span>
        {p.progress != null && p.progress > 0.01 && <ProgressBar value={p.progress} />}
      </div>
      <div className="poster-meta">
        <div className="poster-title">{p.lang && <span className="poster-lang">{p.lang}</span>}{p.title}</div>
        {/* toujours présente : toutes les affiches ont la même hauteur (grilles virtuelles) */}
        <div className="poster-sub">{p.year || ' '}</div>
      </div>
    </button>
  )
}

/** Rangée horizontale avec flèches de défilement. */
export function Row({ title, action, className, children }: { title: string; action?: ReactNode; className?: string; children: ReactNode }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: true, end: false })
  const update = () => {
    const el = ref.current; if (!el) return
    const start = el.scrollLeft < 8, end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 8
    // pas de nouveau rendu tant que rien ne change (chaque défilement de la rangée appelle cette fonction)
    setEdges((p) => (p.start === start && p.end === end ? p : { start, end }))
  }
  useEffect(update, [children])
  const scroll = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: 'smooth' })
  return (
    <section className={`row ${className || ''}`}>
      <div className="row-head"><h2>{title}</h2>{action}</div>
      <div className="row-wrap">
        {!edges.start && <button className="row-arrow left" onClick={() => scroll(-1)} aria-label={t('common.previous')}><ChevronLeft /></button>}
        <div className="row-track" ref={ref} onScroll={update}>{children}</div>
        {!edges.end && <button className="row-arrow right" onClick={() => scroll(1)} aria-label={t('common.next')}><ChevronRight /></button>}
      </div>
    </section>
  )
}

/** Grille qui n'affiche les éléments que par paquets, pour rester fluide avec des milliers de titres. */
export function Grid<T>({ items, render, className, step }: { items: T[]; render(item: T): ReactNode; className?: string; step?: number }) {
  const { params } = usePerf()
  step ??= params.gridStep
  const [count, setCount] = useState(step)
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => setCount(step), [items, step])
  useEffect(() => {
    const el = sentinel.current; if (!el) return
    // la marge d'avance ne compte que par rapport au conteneur qui défile (sinon le paquet suivant n'arrive
    // qu'une fois le bas de la grille déjà visible, d'un coup)
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) setCount((c) => c + step) }, { root: scroller(el), rootMargin: '1200px 0px' })
    io.observe(el)
    return () => io.disconnect()
    // réabonné après chaque paquet : si la fin est encore proche, le suivant arrive aussitôt
  }, [items, step, count])
  return (
    <>
      <div className={className || 'grid'}>{items.slice(0, count).map(render)}</div>
      {count < items.length && <div ref={sentinel} className="grid-sentinel" />}
    </>
  )
}

/**
 * Grille « virtuelle » (Films, Séries) : seules les rangées visibles, plus une marge, existent dans la page,
 * comme la liste des chaînes. Des milliers d'affiches ne pèsent pas plus que quelques dizaines.
 * Télécommande : la rangée suivante est toujours dessinée d'avance ; sélectionner une affiche dessine aussi
 * les rangées autour d'elle avant l'appui suivant.
 */
export function VirtualGrid<T>({ items, render }: { items: T[]; render(item: T): ReactNode }) {
  const { params } = usePerf()
  const over = params.overscanRows
  const ref = useRef<HTMLDivElement>(null)
  // colonnes et hauteur d'une rangée (écart compris), mesurées sur les affiches dessinées
  const [layout, setLayout] = useState<{ cols: number; rowH: number } | null>(null)
  // rangées dessinées [first, last)
  const [range, setRange] = useState({ first: 0, last: 6 })
  const rows = layout ? Math.ceil(items.length / layout.cols) : 0

  const measure = () => {
    const el = ref.current
    const cell = el?.children[0]
    if (!el || !cell) return
    const cs = getComputedStyle(el)
    const cols = Math.max(1, cs.gridTemplateColumns.split(' ').filter(Boolean).length)
    const h = cell.getBoundingClientRect().height
    if (!(h > 0)) return
    const rowH = h + (parseFloat(cs.rowGap) || 0)
    setLayout((l) => (l && l.cols === cols && Math.abs(l.rowH - rowH) < 0.5 ? l : { cols, rowH }))
  }

  const update = () => {
    const el = ref.current
    // écran caché (fiche ouverte par-dessus) : rien ne change, l'affiche choisie reste là pour le retour
    if (!el || !layout || !el.getClientRects().length) return
    const sc = scroller(el)
    const viewTop = sc ? sc.scrollTop : window.scrollY
    const viewH = sc ? sc.clientHeight : window.innerHeight
    // haut de la grille dans le contenu qui défile
    const top = el.getBoundingClientRect().top - (sc ? sc.getBoundingClientRect().top : 0) + viewTop
    const first = Math.max(0, Math.floor((viewTop - top) / layout.rowH) - over)
    const last = Math.max(first + 1, Math.ceil((viewTop + viewH - top) / layout.rowH) + over)
    setRange((r) => (r.first === first && r.last === last ? r : { first, last }))
  }
  const live = useRef({ measure, update }); live.current = { measure, update }

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const sc = scroller(el)
    let raf = 0
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => live.current.update()) }
    // taille de la fenêtre, police chargée… : nouvelle mesure
    const ro = new ResizeObserver(() => { live.current.measure(); onScroll() })
    ro.observe(el)
    const target: HTMLElement | Window = sc || window
    target.addEventListener('scroll', onScroll, { passive: true })
    return () => { ro.disconnect(); target.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf) }
  }, [])
  // première mesure dès que des affiches existent ; puis zone visible recalculée (nouvelle liste, marge…)
  useLayoutEffect(() => { if (!layout) measure(); else update() }, [layout, items, over]) // eslint-disable-line

  // une affiche sélectionnée (télécommande, Tab) : les rangées juste au-dessus et au-dessous sont dessinées
  // tout de suite, sans attendre le défilement
  const onFocus = (e: React.FocusEvent) => {
    const el = ref.current
    if (!layout || !el) return
    let cell = e.target as HTMLElement | null
    while (cell && cell.parentElement !== el) cell = cell.parentElement
    if (!cell) return
    const row = Math.floor((start + Array.prototype.indexOf.call(el.children, cell)) / layout.cols)
    setRange((r) => (row - 1 >= r.first && row + 2 <= r.last ? r
      : { first: Math.max(0, Math.min(r.first, row - 1)), last: Math.max(r.last, row + 2) }))
  }

  // page suivante / précédente (et chaîne + / − de la télécommande) : la sélection descend d'un écran entier,
  // même vers des rangées pas encore dessinées (dessinées, puis sélectionnées)
  const pending = useRef<number | null>(null)
  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = ref.current
    const dir = e.key === 'PageDown' || e.key === 'ChannelDown' ? 1 : e.key === 'PageUp' || e.key === 'ChannelUp' ? -1 : 0
    if (!dir || !layout || !el || e.defaultPrevented) return
    let cell = e.target as HTMLElement | null
    while (cell && cell.parentElement !== el) cell = cell.parentElement
    if (!cell) return
    e.preventDefault()
    const sc = scroller(el)
    const viewH = sc ? sc.clientHeight : window.innerHeight
    const page = Math.max(1, Math.floor(viewH / layout.rowH))
    const i = start + Array.prototype.indexOf.call(el.children, cell)
    const target = Math.max(0, Math.min(items.length - 1, i + dir * page * layout.cols))
    if (target === i) return
    const row = Math.floor(target / layout.cols)
    pending.current = target
    // la rangée choisie en haut de l'écran (ou en bas en remontant), le reste suit au défilement
    const top = el.getBoundingClientRect().top - (sc ? sc.getBoundingClientRect().top : 0) + (sc ? sc.scrollTop : window.scrollY)
    const y = top + row * layout.rowH - (dir > 0 ? 0 : viewH - layout.rowH)
    if (sc) sc.scrollTop = y; else window.scrollTo(0, y)
    setRange({ first: Math.max(0, row - over - page), last: row + over + page + 1 })
  }
  useLayoutEffect(() => {
    const t = pending.current
    const el = ref.current
    if (t == null || !el || t < start || t >= end) return
    pending.current = null
    const target = el.children[t - start] as HTMLElement | undefined
    const focusable = target?.matches(FOCUSABLE_CELL) ? target : target?.querySelector<HTMLElement>(FOCUSABLE_CELL)
    if (focusable) { focusable.focus({ preventScroll: true }); rememberFocus(focusable) }
  })

  // tant que la mise en page n'est pas mesurée : un premier paquet, comme avant
  const first = layout ? Math.min(range.first, Math.max(0, rows - 1)) : 0
  const last = layout ? Math.min(range.last, rows) : 0
  const start = layout ? first * layout.cols : 0
  const end = layout ? Math.min(items.length, last * layout.cols) : Math.min(items.length, params.gridStep)
  const style = layout ? { paddingTop: first * layout.rowH, paddingBottom: Math.max(0, (rows - last) * layout.rowH) } : undefined
  return (
    <div className="grid virtual" ref={ref} style={style} onFocus={onFocus} onKeyDown={onKeyDown}>
      {items.slice(start, end).map(render)}
    </div>
  )
}

/** Premier parent qui défile verticalement (null : la fenêtre). */
export function scroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY
    if (o === 'auto' || o === 'scroll') return p
  }
  return null
}

export function Empty({ icon, title, text }: { icon: ReactNode; title: string; text?: string }) {
  return <div className="empty">{icon}<h3>{title}</h3>{text && <p>{text}</p>}</div>
}

export function Spinner({ size = 28 }: { size?: number }) {
  return <div className="spinner" style={{ width: size, height: size }} />
}
