// Accès TMDB côté interface : statut de la clé, fiches enrichies, sagas, affiches manquantes.
// Tout est mémorisé : une même fiche ou affiche n'est demandée qu'une fois par session.
import { useEffect, useState } from 'react'
import { api } from './api'
import type { TmdbArt, TmdbCollection, TmdbDetails } from '../types'

type Kind = 'movie' | 'tv'

// ---------- clé configurée ? (une seule demande partagée par tous les écrans) ----------
let readyPromise: Promise<boolean> | null = null
const readyListeners = new Set<(v: boolean) => void>()
const loadReady = () => (readyPromise ??= api.tmdb.status().then((s) => s.configured).catch(() => false))

/** À appeler quand la clé change (Réglages) : tous les écrans se mettent à jour. */
export function refreshTmdb() {
  readyPromise = null
  details.clear(); arts.clear(); collections.clear()
  loadReady().then((v) => readyListeners.forEach((cb) => cb(v)))
}

export function useTmdbReady() {
  const [ready, setReady] = useState<boolean | null>(null)
  useEffect(() => {
    let alive = true
    loadReady().then((v) => alive && setReady(v))
    readyListeners.add(setReady)
    return () => { alive = false; readyListeners.delete(setReady) }
  }, [])
  return ready
}

// ---------- mémoires ----------
const details = new Map<string, Promise<TmdbDetails | null>>()
const arts = new Map<string, Promise<TmdbArt | null>>()
const collections = new Map<number, Promise<TmdbCollection | null>>()

/** Mémorise une demande ; en cas d'échec, on retente au bout d'une minute plutôt que jamais. */
function remember<K, T>(map: Map<K, Promise<T | null>>, key: K, load: () => Promise<T | null>) {
  if (!map.has(key)) {
    map.set(key, load().catch(() => {
      setTimeout(() => map.delete(key), 60_000)
      return null
    }))
  }
  return map.get(key)!
}

const validId = (v?: string | number) => (/^\d+$/.test(String(v ?? '')) && String(v) !== '0' ? Number(v) : 0)

function findArt(kind: Kind, title: string, year?: string) {
  return remember(arts, `${kind}:${title.toLowerCase()}:${year || ''}`, () => api.tmdb.find(kind, title, year))
}

function getDetails(kind: Kind, ref: { tmdbId?: string | number; title: string; year?: string }) {
  const id = validId(ref.tmdbId)
  const key = id ? `${kind}#${id}` : `${kind}:${ref.title.toLowerCase()}:${ref.year || ''}`
  return remember(details, key, async () => {
    const tid = id || (await findArt(kind, ref.title, ref.year))?.id
    return tid ? api.tmdb.details(kind, tid) : null
  })
}

/** Affiche et fond TMDB d'un titre (mémorisé). */
export const tmdbArt = (kind: Kind, title: string, year?: string) => findArt(kind, title, year)

/** Fiche TMDB d'un titre du catalogue (par identifiant TMDB si connu, sinon par titre et année). */
export function useTmdbDetails(kind: Kind, ref: { tmdbId?: string | number; title: string; year?: string } | null) {
  const ready = useTmdbReady()
  const [data, setData] = useState<TmdbDetails | null>(null)
  const key = ref ? `${ref.tmdbId}|${ref.title}|${ref.year}` : ''
  useEffect(() => {
    setData(null)
    if (!ready || !ref || !ref.title) return
    let alive = true
    getDetails(kind, ref).then((d) => alive && setData(d))
    return () => { alive = false }
  }, [ready, kind, key]) // eslint-disable-line
  return data
}

/** Affiche et fond TMDB : seulement quand `enabled` (ex. affiche absente chez le fournisseur). */
export function useTmdbArt(kind: Kind, title: string, year: string | undefined, enabled: boolean) {
  const ready = useTmdbReady()
  const [art, setArt] = useState<TmdbArt | null>(null)
  useEffect(() => {
    if (!ready || !enabled || !title) return
    let alive = true
    findArt(kind, title, year).then((a) => alive && setArt(a))
    return () => { alive = false }
  }, [ready, enabled, kind, title, year])
  return art
}

export function useTmdbCollection(id?: number) {
  const [data, setData] = useState<TmdbCollection | null>(null)
  useEffect(() => {
    setData(null)
    if (!id) return
    let alive = true
    remember(collections, id, () => api.tmdb.collection(id)).then((c) => alive && setData(c))
    return () => { alive = false }
  }, [id])
  return data
}

export const tmdbIdOf = (x?: { tmdb?: string | number; tmdb_id?: string | number } | null) => validId(x?.tmdb ?? x?.tmdb_id) || undefined
