// Recherche par acteur, réalisateur ou studio (via TMDB), limitée aux titres présents dans le catalogue.
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Building2, Clapperboard, KeyRound, UserRound } from 'lucide-react'
import { api, errMsg } from '../lib/api'
import { useApp } from '../lib/state'
import { matchCatalog } from '../lib/tmdbMatch'
import { useTmdbReady } from '../lib/tmdb'
import { Empty, Grid, Img, Spinner } from '../components/ui'
import { MovieCard, SeriesCard } from './Home'
import { t, tn, tr, useT, type TKey } from '../lib/i18n'
import type { TmdbCompany, TmdbCompanyHit, TmdbPerson, TmdbPersonHit, TmdbWork } from '../types'


export function TmdbSetup() {
  const { root } = useApp()
  useT()
  return (
    <div className="empty">
      <KeyRound size={40} />
      <h3>{t('people.setupTitle')}</h3>
      <p>{t('people.setupText')}</p>
      <button className="btn primary" onClick={() => root({ name: 'settings' })}>{t('people.setupButton')}</button>
    </div>
  )
}

// ---------------------------------------------------------------- résultats de recherche
/** Acteur ou studio trouvé sur TMDB : ouvre sa page (titres disponibles sur le serveur). */
export function TmdbHitCard({ hit: h }: { hit: TmdbPersonHit | TmdbCompanyHit }) {
  const { push } = useApp()
  return 'knownFor' in h ? (
    <button className="person-card" onClick={() => push({ name: 'person', id: h.id })}>
      <Img src={h.photo} alt={h.name} className="person-photo" />
      <div>
        <b>{h.name}</b>
        <small className="muted">{department(h.department)}{h.knownFor.length ? ` · ${h.knownFor.join(', ')}` : ''}</small>
      </div>
    </button>
  ) : (
    <button className="person-card company" onClick={() => push({ name: 'company', id: h.id, label: h.name })}>
      <Img src={h.logo} alt={h.name} className="company-logo" fallback={<div className="img-fallback"><Building2 size={22} /></div>} />
      <div><b>{h.name}</b>{(h.country || h.titles) && <small className="muted">{[h.country, h.titles ? tn('browse.titles', h.titles) : ''].filter(Boolean).join(' · ')}</small>}</div>
    </button>
  )
}

const DEPTS: Record<string, TKey> = { Acting: 'dept.acting', Directing: 'dept.directing', Writing: 'dept.writing', Production: 'dept.production' }
const department = (d: string) => (DEPTS[d] ? t(DEPTS[d]) : d)

// ---------------------------------------------------------------- page d'un acteur / réalisateur
export function PersonScreen({ id, query }: { id?: number; query?: string }) {
  const [person, setPerson] = useState<TmdbPerson | null>(null)
  const [error, setError] = useState('')
  const ready = useTmdbReady()
  useT()

  useEffect(() => {
    if (!ready) return
    let alive = true
    ;(async () => {
      try {
        // depuis une fiche, on n'a que le nom : on prend la personne la plus connue qui le porte
        const pid = id ?? (await api.tmdb.searchPeople(query || ''))[0]?.id
        if (!pid) throw new Error(t('people.unknown', { q: query || '' }))
        const p = await api.tmdb.person(pid)
        if (alive) setPerson(p)
      } catch (e) { if (alive) setError(errMsg(e)) }
    })()
    return () => { alive = false }
  }, [id, query, ready])

  if (ready === false) return <Page><TmdbSetup /></Page>
  if (error) return <Page><Empty icon={<UserRound size={40} />} title={t('common.notFound')} text={error} /></Page>
  if (!person) return <Page><Spinner /></Page>
  return (
    <Page>
      <header className="people-head">
        <Img src={person.photo} alt={person.name} className="person-photo big" />
        <div>
          <div className="eyebrow">{department(person.department)}</div>
          <h1>{person.name}</h1>
        </div>
      </header>
      <Credits name={person.name} works={person.credits} />
    </Page>
  )
}

// ---------------------------------------------------------------- page d'un studio
export function CompanyScreen({ id, label }: { id: number; label?: string }) {
  const [company, setCompany] = useState<TmdbCompany | null>(null)
  const [error, setError] = useState('')
  const ready = useTmdbReady()
  useT()
  useEffect(() => {
    if (!ready) return
    let alive = true
    api.tmdb.company(id).then((c) => alive && setCompany(c)).catch((e) => alive && setError(errMsg(e)))
    return () => { alive = false }
  }, [id, ready])

  if (ready === false) return <Page><TmdbSetup /></Page>
  if (error) return <Page><Empty icon={<Building2 size={40} />} title={t('common.notFound')} text={error} /></Page>
  if (!company) return <Page><div className="people-head"><h1>{label}</h1></div><Spinner /></Page>
  return (
    <Page>
      <header className="people-head">
        {company.logo
          ? <div className="studio-logo"><Img src={company.logo} alt={company.name} /></div>
          : <div className="studio-logo"><Building2 size={42} /></div>}
        <div>
          <div className="eyebrow">{t('people.studio')}</div>
          <h1>{company.name}</h1>
        </div>
      </header>
      <Credits name={company.name} works={company.credits} studio />
    </Page>
  )
}

function Page({ children }: { children: React.ReactNode }) {
  const { back } = useApp()
  useT()
  return (
    <div className="page people">
      <button className="back-btn" onClick={back}><ArrowLeft size={18} />{t('common.back')}</button>
      <div className="pad">{children}</div>
      <p className="tmdb-credit">{tr('people.data', { tmdb: <button className="link" onClick={() => api.openLink('tmdb')}>TMDB</button> })} {t('common.tmdbDisclaimer')}</p>
    </div>
  )
}

/** Titres de TMDB retrouvés dans le catalogue, groupés : films, séries, réalisations. */
function Credits({ name, works, studio }: { name: string; works: TmdbWork[]; studio?: boolean }) {
  const { catalog, allowed } = useApp()
  useT()
  const found = useMemo(() => {
    const ok = <T extends { category_id: string }>(cats: typeof catalog.vodCats) => (m: { item: T }) => allowed(m.item.category_id, cats)
    const acting = matchCatalog(works.filter((w) => w.as !== 'director'), catalog)
    const directing = matchCatalog(works.filter((w) => w.as === 'director'), catalog)
    return {
      movies: acting.movies.filter(ok(catalog.vodCats)),
      series: acting.series.filter(ok(catalog.seriesCats)),
      directed: [...directing.movies.filter(ok(catalog.vodCats)), ...directing.series.filter(ok(catalog.seriesCats))],
    }
  }, [works, catalog, allowed])
  const total = found.movies.length + found.series.length + found.directed.length

  if (total === 0) {
    return <Empty icon={<Clapperboard size={40} />} title={t('people.nothingTitle')}
      text={tn(studio ? 'people.nothingStudio' : 'people.nothingPerson', works.length, { name })} />
  }
  return (
    <>
      <p className="muted people-count">{tn('people.available', total)}</p>
      {found.movies.length > 0 && (
        <section className="search-section"><h2>{t('common.movies')}</h2>
          <Grid items={found.movies} render={(m) => <MovieCard key={m.item.stream_id} m={m.item} />} /></section>
      )}
      {found.series.length > 0 && (
        <section className="search-section"><h2>{t('common.series')}</h2>
          <Grid items={found.series} render={(s) => <SeriesCard key={s.item.series_id} s={s.item} />} /></section>
      )}
      {found.directed.length > 0 && (
        <section className="search-section"><h2>{t('people.directed')}</h2>
          <Grid items={found.directed} render={(d) => ('series_id' in d.item
            ? <SeriesCard key={`s${d.item.series_id}`} s={d.item} />
            : <MovieCard key={`m${d.item.stream_id}`} m={d.item} />)} /></section>
      )}
    </>
  )
}

/** « Tom Hanks, Robin Wright » → noms cliquables qui ouvrent la page de chaque personne. */
export function Names({ text, max = 8 }: { text: string; max?: number }) {
  const { push } = useApp()
  // un même nom peut figurer deux fois chez le fournisseur : affiché une seule fois
  const names = [...new Set(text.split(/\s*[,;/]\s*/).map((n) => n.trim()).filter((n) => n.length > 1))].slice(0, max)
  return (
    <span className="names">
      {names.map((n, i) => (
        <span key={n}>
          <button className="name-link" onClick={() => push({ name: 'person', query: n })}>{n}</button>
          {i < names.length - 1 && ', '}
        </span>
      ))}
    </span>
  )
}
