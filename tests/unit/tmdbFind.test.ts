// La recherche TMDB existe deux fois : sur PC (electron/tmdb.cjs) et sur iPad (src/lib/tmdbClient.ts).
// Les mêmes cas sont vérifiés sur les deux, pour qu'elles donnent toujours le même résultat.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmdbClient } from '../../src/lib/tmdbClient'
import { loadEngine } from './fakeElectron'

type Find = (key: string, kind: string, title: string, year?: string) => Promise<{ id: number } | null>
const pc = loadEngine<{ find: Find }>('../../electron/tmdb.cjs').mod
const implementations: [string, Find][] = [['PC', pc.find], ['iPad', (k, kind, t, y) => tmdbClient.find(k, kind, t, y)]]

const KEY = '0123456789abcdef0123456789abcdef'

/** Faux TMDB : chaque titre recherché renvoie la liste de résultats donnée. */
function fakeTmdb(results: Record<string, unknown[]>, status = 200) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const url = new URL(String(input))
    const q = url.searchParams.get('query') || ''
    return new Response(JSON.stringify({ results: results[q] ?? [] }), { status, headers: { 'content-type': 'application/json' } })
  }))
}

afterEach(() => vi.unstubAllGlobals())

describe.each(implementations)('affiches TMDB (%s)', (name, find) => {
  // chaque cas utilise un titre différent : les réponses sont gardées en mémoire 24 h
  const t = (s: string) => `${s} ${name}`

  it('choisit le bon titre et une année proche, pas un titre qui ressemble', async () => {
    fakeTmdb({ [t('Le Témoin')]: [
      { id: 1, title: `${t('Le Témoin')} du mal`, release_date: '2026-01-01' },
      { id: 2, title: t('Le Témoin'), release_date: '2025-03-01' },
    ] })
    expect((await find(KEY, 'movie', t('Le Témoin'), '2026'))?.id).toBe(2)
  })

  it('rien plutôt qu’un autre film', async () => {
    fakeTmdb({ [t('Inconnu')]: [{ id: 3, title: 'Tout autre chose', release_date: '2020-01-01' }] })
    expect(await find(KEY, 'movie', t('Inconnu'), '2020')).toBeNull()
  })

  it('refuse une année trop éloignée', async () => {
    fakeTmdb({ [t('Dune')]: [{ id: 4, title: t('Dune'), release_date: '1984-12-14' }] })
    expect(await find(KEY, 'movie', t('Dune'), '2021')).toBeNull()
  })

  it('accepte le titre original et ignore les accents', async () => {
    fakeTmdb({ [t('Les Infiltres')]: [{ id: 5, title: 'Autre titre FR', original_title: t('Les Infiltrés'), release_date: '2006-10-05' }] })
    expect((await find(KEY, 'movie', t('Les Infiltres'), '2006'))?.id).toBe(5)
  })

  it('séries : date de première diffusion', async () => {
    fakeTmdb({ [t('Fargo')]: [{ id: 6, name: t('Fargo'), first_air_date: '2014-04-15' }] })
    expect((await find(KEY, 'tv', t('Fargo'), '2014'))?.id).toBe(6)
  })

  it('clé invalide ou refusée : message clair', async () => {
    await expect(find('pas-une-cle', 'movie', t('X'), '')).rejects.toThrow('Clé TMDB invalide')
    fakeTmdb({}, 401)
    await expect(find(KEY, 'movie', t('Refus'), '')).rejects.toThrow('Clé TMDB refusée')
  })
})
