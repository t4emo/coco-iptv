import { describe, expect, it } from 'vitest'
import { matchCatalog } from '../../src/lib/tmdbMatch'
import type { Catalog, TmdbWork } from '../../src/types'

const movie = (stream_id: number, name: string, extra: Record<string, unknown> = {}) => ({ stream_id, name, ...extra })
const catalog = (vod: unknown[], series: unknown[] = []) =>
  ({ live: [], liveCats: [], vod, vodCats: [], series, seriesCats: [] }) as unknown as Catalog
const work = (w: Partial<TmdbWork>): TmdbWork => ({ tmdb: 1, kind: 'movie', title: '', original: '', year: '', role: '', ...w })

describe('retrouver un titre TMDB dans le catalogue IPTV', () => {
  it('par identifiant TMDB quand le serveur le donne', () => {
    const c = catalog([movie(1, 'Un autre nom (2010)', { tmdb: '27205' })])
    expect(matchCatalog([work({ tmdb: 27205, title: 'Inception', year: '2010' })], c).movies.map((m) => m.item.stream_id)).toEqual([1])
  })

  it('par titre, avec une année proche (±1 an) seulement', () => {
    const c = catalog([movie(1, '|FR| Dune (2021)'), movie(2, 'Dune (1984)')])
    const found = matchCatalog([work({ tmdb: 438631, title: 'Dune', year: '2020' })], c).movies.map((m) => m.item.stream_id)
    expect(found).toEqual([1])
  })

  it('par titre original quand le titre français diffère', () => {
    const c = catalog([movie(1, 'The Departed (2006)')])
    expect(matchCatalog([work({ title: 'Les Infiltrés', original: 'The Departed', year: '2006' })], c).movies).toHaveLength(1)
  })

  it('un titre sans lettres latines ne correspond pas à n’importe quoi', () => {
    const c = catalog([movie(1, 'Matrix (1999)'), movie(2, '千と千尋の神隠し (2001)')])
    const found = matchCatalog([work({ title: '千と千尋の神隠し', year: '2001' })], c).movies.map((m) => m.item.stream_id)
    expect(found).toEqual([2])
    expect(matchCatalog([work({ title: '!!!', year: '2001' })], c).movies).toEqual([])
  })

  it('les séries et les films restent séparés', () => {
    const c = catalog([movie(1, 'Fargo (1996)')], [{ series_id: 9, name: 'Fargo (2014)' }])
    const r = matchCatalog([work({ kind: 'tv', title: 'Fargo', year: '2014' })], c)
    expect(r.movies).toEqual([])
    expect(r.series.map((s) => s.item.series_id)).toEqual([9])
  })
})
