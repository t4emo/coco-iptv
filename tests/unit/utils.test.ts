import { describe, expect, it } from 'vitest'
import { catLabel, previousChannel, progressWithoutAdult, withoutAdult, duration, episodeQueue, episodeTitle, resumePoint, isAdult, norm, parseEpg, parseXtreamLink, rating, remaining, splitTitle } from '../../src/lib/utils'

describe('titres du catalogue', () => {
  it('retire les préfixes des fournisseurs et sépare l’année', () => {
    expect(splitTitle('|FR| Dune (2024)')).toEqual({ title: 'Dune', year: '2024' })
    expect(splitTitle('FR - Le Témoin')).toEqual({ title: 'Le Témoin', year: '' })
    expect(splitTitle('[MULTI] Oppenheimer (2023)')).toEqual({ title: 'Oppenheimer', year: '2023' })
    expect(splitTitle('VOSTFR: Shogun')).toEqual({ title: 'Shogun', year: '' })
  })

  it('ne coupe pas un vrai titre qui contient « : »', () => {
    expect(splitTitle('It: Chapitre 2').title).toBe('It: Chapitre 2')
    expect(splitTitle('FBI: Most Wanted').title).toBe('FBI: Most Wanted')
  })

  it('préfère l’année fournie par le serveur', () => {
    expect(splitTitle('Dune (2021)', '2024').year).toBe('2024')
    expect(splitTitle('Dune', 'abcd').year).toBe('')
  })

  it('nettoie le titre des épisodes', () => {
    expect(episodeTitle({ id: '1', episode_num: 3, title: 'Série - S01E03 - La tempête' })).toBe('La tempête')
    expect(episodeTitle({ id: '1', episode_num: 3, title: '' })).toBe('Épisode 3')
  })

  it('compare les textes sans accents ni majuscules', () => {
    expect(norm('Éléphant ÉTÉ')).toBe('elephant ete')
  })
})

describe('affichage', () => {
  it('note sur 10 avec une décimale', () => {
    expect(rating('7.26')).toBe('7.3')
    expect(rating(0)).toBe('')
    expect(rating('n/a')).toBe('')
  })

  it('durées lisibles', () => {
    expect(duration(5400)).toBe('1 h 30')
    expect(duration(2700)).toBe('45 min')
    expect(duration(0, '01:05:00')).toBe('1 h 05')
    expect(duration()).toBe('')
    expect(remaining(600, 4200)).toBe('1 h 00 restantes')
    expect(remaining(0, 1500)).toBe('25 min restantes')
  })

  it('reconnaît les catégories adultes', () => {
    expect(isAdult({ category_id: '1', category_name: 'XXX Adultes' } as never)).toBe(true)
    expect(isAdult({ category_id: '2', category_name: 'Films d’action' } as never)).toBe(false)
  })
})

describe('programme TV (EPG)', () => {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
  const now = Math.floor(Date.now() / 1000)

  it('décode les titres, retire les émissions finies et trie par heure', () => {
    const epg = parseEpg({
      epg_listings: [
        { title: b64('Météo'), description: b64('Le temps de demain'), start_timestamp: String(now + 3600), stop_timestamp: String(now + 4000) },
        { title: b64('Journal télévisé'), description: '', start_timestamp: String(now - 600), stop_timestamp: String(now + 1200) },
        { title: b64('Déjà fini'), description: '', start_timestamp: String(now - 7200), stop_timestamp: String(now - 3600) },
      ],
    })
    expect(epg.map((e) => e.title)).toEqual(['Journal télévisé', 'Météo'])
    expect(epg[1].description).toBe('Le temps de demain')
  })

  it('accepte une réponse vide ou cassée', () => {
    expect(parseEpg(null)).toEqual([])
    expect(parseEpg({ epg_listings: 'oups' })).toEqual([])
  })
})

describe('lien M3U Xtream', () => {
  it('en tire le serveur et les identifiants', () => {
    expect(parseXtreamLink('http://serveur.example:80/get.php?username=abc&password=xyz&type=m3u_plus&output=ts'))
      .toEqual({ server: 'http://serveur.example', username: 'abc', password: 'xyz' })
  })

  it('refuse un lien incomplet ou invalide', () => {
    expect(parseXtreamLink('http://serveur.example/get.php?username=abc')).toBeNull()
    expect(parseXtreamLink('pas un lien')).toBeNull()
  })
})

describe('topBy : les n premiers sans tout trier', () => {
  it('même résultat qu’un tri complet stable, note manquante comptée 0', async () => {
    const { topBy } = await import('../../src/lib/utils')
    const list = Array.from({ length: 500 }, (_, i) => ({ i, k: (i * 7919) % 97 }))
    const expected = [...list].sort((a, b) => b.k - a.k).slice(0, 30)
    expect(topBy(list, (x) => x.k, 30)).toEqual(expected)
    expect(topBy([{ k: NaN }, { k: 2 }], (x) => x.k, 5).map((x) => x.k)).toEqual([2, NaN])
    expect(topBy(list, (x) => x.k, 0)).toEqual([])
  })
})

import { pruneProgress } from '../../src/lib/utils'
import { cacheable } from '../../src/lib/xtream'

describe('revue du 20 octobre (2e passage) : stockage', () => {
  it('historique limité aux plus récents', () => {
    const p = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, { updated: i }]))
    expect(Object.keys(pruneProgress(p, 3)).sort()).toEqual(['k7', 'k8', 'k9'])
    expect(pruneProgress(p, 50)).toBe(p)
  })
  it("une réponse d'erreur passagère n'écrase pas le catalogue gardé", () => {
    expect(cacheable('get_live_streams', [{ stream_id: 1 }])).toBe(true)
    expect(cacheable('get_live_streams', [])).toBe(false) // liste vide : la liste gardée n'est pas écrasée
    expect(cacheable('get_live_streams', { user_info: { auth: 0 } })).toBe(false)
    expect(cacheable('get_series', {})).toBe(false)
    expect(cacheable('get_vod_info', { info: {} })).toBe(true)
    expect(cacheable('get_vod_info', null)).toBe(false)
    expect(cacheable(undefined, { user_info: { auth: 0 } })).toBe(false)
  })
})

describe('reprise d’une série', () => {
  const queue = episodeQueue({ 2: [{ id: 'b1', episode_num: 1 }], 1: [{ id: 'a1', episode_num: 1 }, { id: 'a2', episode_num: 2 }] })
  it('épisodes dans l’ordre des saisons, chacun avec sa saison', () => {
    expect(queue.map((e) => [e.id, e.season])).toEqual([['a1', '1'], ['a2', '1'], ['b1', '2']])
    expect(episodeQueue(undefined)).toEqual([])
  })
  it('reprend l’épisode commencé, ou le suivant s’il est fini', () => {
    expect(resumePoint(queue, { id: 'a2', position: 600, duration: 2700 })).toMatchObject({ ep: { id: 'a2' }, at: 600 })
    expect(resumePoint(queue, { id: 'a2', position: 2650, duration: 2700 })).toMatchObject({ ep: { id: 'b1' }, at: 0 })
    expect(resumePoint(queue, { id: 'b1', position: 2650, duration: 2700 })).toBeNull()
    expect(resumePoint(queue, { id: 'zz', position: 10, duration: 2700 })).toBeNull()
  })
})

describe('noms de catégories', () => {
  it('langue mise à part et nom lisible, quelle que soit la façon du fournisseur', () => {
    expect(catLabel('|FR| CRIME | DRAME | THRILLER')).toEqual({ lang: 'FR', label: 'Crime · Drame · Thriller' })
    expect(catLabel('|FR| MARVEL ET DC COMICS')).toEqual({ lang: 'FR', label: 'Marvel et DC Comics' })
    expect(catLabel('|FR| TÉLÉ-RÉALITÉ')).toEqual({ lang: 'FR', label: 'Télé-réalité' })
    expect(catLabel('|AR| MAGHREB VOSTFR')).toEqual({ lang: 'AR', label: 'Maghreb VOSTFR' })
    expect(catLabel('[IT] Film Antico')).toEqual({ lang: 'IT', label: 'Film Antico' })
    expect(catLabel('FR - Sport')).toEqual({ lang: 'FR', label: 'Sport' })
    expect(catLabel('|ENG| ACTION')).toEqual({ lang: 'ENG', label: 'Action' })
  })

  it('sans langue : rien d’enlevé à tort, « | TV » des chaînes retiré', () => {
    expect(catLabel('FRANCE FHD | TV')).toEqual({ lang: null, label: 'France FHD' })
    expect(catLabel('SKY GERMANY | TV')).toEqual({ lang: null, label: 'Sky Germany' })
    expect(catLabel('TV - Sport')).toEqual({ lang: null, label: 'TV - Sport' }) // « TV » n'est pas une langue
    expect(catLabel('|VOD| Films')).toEqual({ lang: null, label: 'VOD · Films' })
    // pas des langues : qualité d'image, ou simples mots en début de nom
    expect(catLabel('|HD| Sports')).toEqual({ lang: null, label: 'HD · Sports' })
    expect(catLabel('[TV] Sport')).toEqual({ lang: null, label: '[TV] Sport' })
    expect(catLabel('No - Limit')).toEqual({ lang: null, label: 'No - Limit' })
    expect(catLabel('La - Liga')).toEqual({ lang: null, label: 'La - Liga' })
    expect(catLabel('Films d’action')).toEqual({ lang: null, label: 'Films d’action' })
    expect(catLabel('')).toEqual({ lang: null, label: '' })
  })
})

describe('filtre adulte', () => {
  const cat = (category_id: string, category_name: string) => ({ category_id, category_name, parent_id: 0 })
  it('reconnaît les écritures courantes', () => {
    for (const n of ['|FR| EROTIQUE', 'Érotique', 'Erotik', 'Erótico', 'SEX', 'Hentai', 'XXX Adultes', 'For Adults']) expect(isAdult(cat('1', n)), n).toBe(true)
    for (const n of ['Action', 'Sussex', 'Héroïque', 'Comédie']) expect(isAdult(cat('1', n)), n).toBe(false)
  })
  it('retire les titres des catégories adultes et ceux signalés is_adult', () => {
    const c = {
      liveCats: [cat('1', 'Info'), cat('2', 'For Adults')], vodCats: [cat('3', 'Action')], seriesCats: [],
      live: [{ category_id: '1', name: 'a' }, { category_id: '2', name: 'b' }],
      vod: [{ category_id: '3', name: 'c' }, { category_id: '3', name: 'd', is_adult: '1' }],
      series: [],
    } as never as Parameters<typeof withoutAdult>[0]
    const out = withoutAdult(c)
    expect(out.live.map((x) => x.name)).toEqual(['a'])
    expect(out.vod.map((x) => x.name)).toEqual(['c'])
    expect(out.series).toBe(c.series)
  })
  it('rien à retirer : le même catalogue (les écrans ne se redessinent pas)', () => {
    const c = { liveCats: [cat('1', 'Info')], live: [{ category_id: '1', name: 'a' }], vodCats: [], vod: [], seriesCats: [], series: [] } as never as Parameters<typeof withoutAdult>[0]
    expect(withoutAdult(c)).toBe(c)
  })
})

describe('titres adultes masqués : rien ne reste dans l\'historique', () => {
  const cat = (category_id: string, category_name: string) => ({ category_id, category_name })
  const full = {
    liveCats: [cat('1', 'Info'), cat('9', 'XXX')], live: [{ stream_id: 1, category_id: '1' }, { stream_id: 2, category_id: '9' }, { stream_id: 3, category_id: '1' }],
    vodCats: [cat('2', 'Action'), cat('8', 'Adultes')], vod: [{ stream_id: 10, category_id: '2' }, { stream_id: 11, category_id: '8' }, { stream_id: 12, category_id: '2', is_adult: '1' }],
    seriesCats: [cat('3', 'Drame'), cat('7', '+18')], series: [{ series_id: 20, category_id: '3' }, { series_id: 21, category_id: '7' }],
  } as never as Parameters<typeof withoutAdult>[0]
  const shown = withoutAdult(full)
  const p = (key: string, extra: object) => ({ key, title: key, position: 100, duration: 1000, updated: 1, ...extra }) as Progress
  const all = [
    p('movie:10', { kind: 'movie', id: '10' }), p('movie:11', { kind: 'movie', id: '11' }), p('movie:12', { kind: 'movie', id: '12' }),
    p('movie:99', { kind: 'movie', id: '99' }), // plus au catalogue : gardé
    p('ep:a', { kind: 'episode', id: 'a', seriesId: 20 }), p('ep:b', { kind: 'episode', id: 'b', seriesId: 21 }),
  ]
  const progress = Object.fromEntries(all.map((x) => [x.key, x]))
  it('« Continuer à regarder » ne montre ni film ni série adulte', () => {
    expect(Object.keys(progressWithoutAdult(progress, full, shown))).toEqual(['movie:10', 'movie:99', 'ep:a'])
  })
  it('rien de masqué : la même liste (les écrans ne se redessinent pas)', () => {
    expect(progressWithoutAdult(progress, full, full)).toBe(progress)
    const clean = { 'movie:10': progress['movie:10'] }
    expect(progressWithoutAdult(clean, full, shown)).toBe(clean)
  })
  it('« Chaîne précédente » saute les chaînes masquées', () => {
    expect(previousChannel([3, 2, 1], 3, shown.live)?.stream_id).toBe(1)
    expect(previousChannel([3, 2, 1], 3, full.live)?.stream_id).toBe(2)
    expect(previousChannel([3, 2], 3, shown.live)).toBeUndefined()
  })
})

import { resumeList } from '../../src/lib/utils'
import type { Progress } from '../../src/types'

describe('resumeList (« Continuer à regarder »)', () => {
  const ep = (id: string, position: number, updated: number, extra: Partial<Progress> = {}): Progress =>
    ({ key: `ep:${id}`, kind: 'episode', id, title: 'Série', seriesId: 7, position, duration: 2700, updated, ...extra })
  const map = (...l: Progress[]) => Object.fromEntries(l.map((p) => [p.key, p]))
  it('série dont l\'épisode est fini : proposée pour l\'épisode suivant', () => {
    expect(resumeList(map(ep('a1', 2690, 10)))).toMatchObject([{ id: 'a1', next: true }])
  })
  it('dernier épisode fini : la série disparaît', () => {
    expect(resumeList(map(ep('a9', 2690, 10, { last: true })))).toEqual([])
  })
  it('épisode suivant à peine commencé : la série reste, à cet épisode', () => {
    expect(resumeList(map(ep('a1', 2690, 10), ep('a2', 20, 20)))).toMatchObject([{ id: 'a2' }])
    expect(resumeList(map(ep('a2', 20, 20)))).toEqual([]) // série jamais regardée : lancement par erreur
  })
  it('retirée : cachée jusqu\'à la prochaine lecture', () => {
    expect(resumeList(map(ep('a1', 2690, 10)), { s7: 15 })).toEqual([])
    expect(resumeList(map(ep('a1', 2690, 10), ep('a2', 600, 20)), { s7: 15 })).toMatchObject([{ id: 'a2' }])
  })
  it('films : entre 2 et 95 %', () => {
    const m = (id: string, position: number): Progress => ({ key: `movie:${id}`, kind: 'movie', id, title: id, position, duration: 6000, updated: 1 })
    expect(resumeList(map(m('1', 10), m('2', 3000), m('3', 5900))).map((p) => p.id)).toEqual(['2'])
  })
})
