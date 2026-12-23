// La recherche sans compte (Wikidata) existe deux fois : sur PC (electron/wikidata.cjs) et sur Android / iPad
// (src/lib/wikidata.ts). Les mêmes cas sont vérifiés sur les deux, pour qu'elles donnent toujours le même résultat.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWikidata, type Wikidata } from '../../src/lib/wikidata'
import { loadEngine } from './fakeElectron'

const pc = loadEngine<{ createWikidata: () => Wikidata }>('../../electron/wikidata.cjs').mod
const implementations: [string, () => Wikidata][] = [['PC', pc.createWikidata], ['Android et iPad', createWikidata]]

type Row = Record<string, string>
const Q = 'http://www.wikidata.org/entity/Q'
const bindings = (rows: Row[]) => ({ results: { bindings: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { value: v }]))) } })
const sent: string[] = []

/** Faux Wikidata : renvoie toujours ces lignes, et note chaque requête reçue. */
function fake(rows: Row[], { status = 200, headers = {} as Record<string, string>, body = '' } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const url = new URL(String(input))
    expect(url.origin).toBe('https://query.wikidata.org')
    sent.push(url.searchParams.get('query') || '')
    return new Response(body || JSON.stringify(bindings(rows)), { status, headers })
  }))
}

const HANGOVER: Row[] = [
  { i: `${Q}1`, k: 't', n: '0', name: 'Very Bad Trip', orig: 'The Hangover', y: '2009', tm: '18785', aka: 'The Hangover\u001FHangover\u001FVery Bad Trip' },
  { i: `${Q}2`, k: 't', n: '1', name: 'Tout autre chose', orig: 'Something Else', y: '2010', tm: '5', aka: '' },
  { i: `${Q}3`, k: 'p', n: '0', name: 'The Hangover Smith', d: 'acteur américain' },
  { i: `${Q}4`, k: 'c', n: '1', name: 'The Hangover Films', d: 'studio de cinéma' },
]

beforeEach(() => { sent.length = 0 })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe.each(implementations)('recherche sans compte (%s)', (_name, create) => {
  it('titre anglais : retrouve le titre français, ses autres titres et son identifiant TMDB', async () => {
    fake(HANGOVER)
    expect(await create().searchTitles('the hangover')).toEqual([
      { tmdb: 18785, kind: 'movie', title: 'Very Bad Trip', original: 'The Hangover', year: '2009', role: '', aka: ['The Hangover', 'Hangover'] },
    ])
  })

  it('titres, studios et acteurs : une seule demande pour une même recherche', async () => {
    fake(HANGOVER)
    const w = create()
    const [titles, people, companies] = await Promise.all([w.searchTitles('The Hangover'), w.searchPeople('the hangover '), w.searchCompanies('the  hangover')])
    expect([titles.length, people.length, companies.length]).toEqual([1, 1, 1])
    expect(people[0]).toEqual({ id: 3, name: 'The Hangover Smith', photo: '', department: 'acteur américain', knownFor: [] })
    expect(companies[0]).toEqual({ id: 4, name: 'The Hangover Films', logo: '', country: 'studio de cinéma' })
    expect(sent).toHaveLength(1)
  })

  it('acteurs et studios : seulement ceux dont le nom contient les mots tapés', async () => {
    fake([
      { i: `${Q}1`, k: 'p', n: '0', name: 'Reese Witherspoon', d: 'fondatrice de A24' },
      { i: `${Q}2`, k: 'p', n: '1', name: 'Léa Dupont' },
      { i: `${Q}3`, k: 'c', n: '2', name: 'Studio Dupont-Léa' },
      { i: `${Q}4`, k: 'c', n: '3', name: 'Autre studio' },
    ])
    const w = create()
    expect((await w.searchPeople('lea dupont')).map((p) => p.id)).toEqual([2])
    expect((await w.searchCompanies('Dupont Léa')).map((c) => c.id)).toEqual([3])
  })

  it('un titre connu comme film et comme série donne les deux', async () => {
    fake([{ i: `${Q}9`, k: 't', n: '0', name: 'Fargo', orig: 'Fargo', y: '2014', tm: '1', tt: '2', aka: '' }])
    expect((await create().searchTitles('fargo')).map((w) => [w.kind, w.tmdb])).toEqual([['movie', 1], ['tv', 2]])
  })

  it('les mots tapés ne peuvent pas modifier la requête', async () => {
    fake([])
    await create().searchTitles('L\'Été" } haswbstatement:P31 | OR \\ <x> 日本')
    const search = [...sent[0].matchAll(/mwapi:srsearch "([^"]*)"/g)].map((m) => m[1])
    expect(search).toHaveLength(2)
    for (const s of search) expect(s).toMatch(/^l ete haswbstatement p31 or x 日本 haswbstatement:P\d+(\|P\d+)*$/)
  })

  it('recherche sans lettre ni chiffre : rien n’est envoyé', async () => {
    fake([])
    await expect(create().searchTitles(' "?! ')).rejects.toThrow('Recherche vide')
    expect(sent).toHaveLength(0)
  })

  it('acteur ou réalisateur : ses titres, joués et réalisés', async () => {
    fake([
      { i: `${Q}35`, k: 'self', name: 'Jeanne Dupont', d: 'actrice française' },
      { i: `${Q}1`, k: 'cast', name: 'Film A', orig: 'Movie A', y: '2001', tm: '11', aka: 'Pelicula A' },
      { i: `${Q}2`, k: 'director', name: 'Série B', y: '2002', tt: '12', aka: '' },
    ])
    expect(await create().person(35)).toEqual({
      id: 35, name: 'Jeanne Dupont', photo: '', department: 'actrice française',
      credits: [
        { tmdb: 11, kind: 'movie', title: 'Film A', original: 'Movie A', year: '2001', role: '', aka: ['Pelicula A'], as: 'cast' },
        { tmdb: 12, kind: 'tv', title: 'Série B', original: '', year: '2002', role: '', aka: [], as: 'director' },
      ],
    })
    expect(sent[0]).toContain('wd:Q35')
  })

  it('studio : ses films et séries', async () => {
    fake([
      { i: `${Q}7`, k: 'self', name: 'A24' },
      { i: `${Q}1`, k: 'work', name: 'Film A', y: '2001', tm: '11', aka: '' },
    ])
    const c = await create().company(7)
    expect([c.id, c.name, c.logo, c.credits.map((w) => w.title)]).toEqual([7, 'A24', '', ['Film A']])
  })

  it('identifiant douteux refusé avant tout envoi', async () => {
    fake([])
    for (const bad of ['1 } DROP', '-1', '', '1.5', '12345678901']) {
      await expect(create().person(bad as never)).rejects.toThrow('Identifiant invalide')
      await expect(create().company(bad as never)).rejects.toThrow('Identifiant invalide')
    }
    expect(sent).toHaveLength(0)
  })

  it('personne inconnue : message clair', async () => {
    fake([])
    await expect(create().person(35)).rejects.toThrow('Introuvable')
  })

  it('trop de demandes : pause respectée, puis la recherche reprend', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    fake([], { status: 429, headers: { 'retry-after': '45' } })
    const w = create()
    await expect(w.searchTitles('un')).rejects.toThrow('Trop de recherches')
    await expect(w.searchTitles('deux')).rejects.toThrow('Trop de recherches')
    expect(sent).toHaveLength(1) // la seconde n'est pas partie
    vi.setSystemTime(Date.now() + 46_000)
    fake(HANGOVER)
    expect(await w.searchTitles('hangover')).toHaveLength(1)
  })

  it('panne : message clair, et une nouvelle demande peut repartir', async () => {
    const w = create()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('hors ligne') }))
    await expect(w.searchTitles('hangover')).rejects.toThrow('injoignable')
    fake(HANGOVER)
    expect(await w.searchTitles('hangover')).toHaveLength(1)
  })

  it('un blocage passager : un second essai, un seul', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (++calls === 1) throw new DOMException('trop long', 'TimeoutError')
      return new Response(JSON.stringify(bindings(HANGOVER)))
    }))
    expect(await create().searchTitles('hangover')).toHaveLength(1)
    expect(calls).toBe(2)
    calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => { calls++; throw new TypeError('hors ligne') }))
    await expect(create().searchTitles('hangover')).rejects.toThrow('injoignable')
    expect(calls).toBe(2)
  })

  it('aucun calcul dans MIN ou GROUP_CONCAT : une ligne vide effacerait les années et les titres étrangers', async () => {
    fake([])
    await create().searchTitles('hangover')
    expect(sent[0]).toContain('MIN(?yr)')
    expect(sent[0]).not.toMatch(/(MIN|GROUP_CONCAT)\((DISTINCT )?[A-Z]+\(/)
  })

  it('réponse illisible ou lignes abîmées : jamais de plantage', async () => {
    fake([], { body: '<html>' })
    await expect(create().searchTitles('hangover')).rejects.toThrow('injoignable')
    fake([], { body: '{"results":{}}' })
    expect(await create().searchTitles('hangover')).toEqual([])
    fake([{ i: 'javascript:alert(1)', k: 'p', name: 'Hangover' }, { i: `${Q}3`, k: 'p' }, { i: `${Q}4`, k: 't', name: 'Hangover', tm: 'x' }])
    const w = create()
    expect([await w.searchPeople('hangover'), await w.searchTitles('hangover')]).toEqual([[], []])
  })
})

it('PC et tablettes envoient exactement les mêmes requêtes', async () => {
  for (const [, create] of implementations) {
    const w = create()
    fake([{ i: `${Q}7`, k: 'self', name: 'X' }])
    await w.searchTitles('le témoin'); await w.person(7); await w.company(7)
  }
  expect(sent).toHaveLength(6)
  expect(sent.slice(0, 3)).toEqual(sent.slice(3))
})

it('PC : se présente avec la page publique du projet (règle de Wikimedia), et rien d\'autre', async () => {
  fake(HANGOVER)
  await pc.createWikidata().searchTitles('the hangover')
  const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit
  expect(init.headers).toEqual({ Accept: 'application/sparql-results+json', 'User-Agent': 'CocoIPTV/1.0 (https://github.com/t4emo/coco-iptv)' })
})
