import { describe, expect, it } from 'vitest'
import { catLangs, editDistance, fuzzyMatch, looseScore, searchWords } from '../../src/lib/utils'
import { genreOf } from '../../src/lib/genres'

describe('recherche tolérante aux fautes', () => {
  it('compte les lettres changées, ajoutées, retirées ou inversées', () => {
    expect(editDistance('avangers', 'avengers', 2)).toBe(1)
    expect(editDistance('titnaic', 'titanic', 2)).toBe(1)
    expect(editDistance('matrix', 'matrice', 1)).toBe(2) // au-delà du maximum : max + 1
  })
  it('trouve un titre malgré une faute, et pendant la frappe', () => {
    expect(fuzzyMatch(['avangers'], 'avengers endgame')).toBe(true)
    expect(fuzzyMatch(['avang'], 'avengers endgame')).toBe(true)
    expect(fuzzyMatch(['inceptoin'], 'inception (2010)')).toBe(true)
    expect(fuzzyMatch(['harry', 'poter'], 'harry potter a l ecole des sorciers')).toBe(true)
  })
  it('reste strict sur les mots courts et les titres sans rapport', () => {
    expect(fuzzyMatch(['lu'], 'le loup')).toBe(false)
    expect(fuzzyMatch(['avengers'], 'les vengeurs masques')).toBe(false)
    expect(fuzzyMatch(['titanic'], 'tintin')).toBe(false)
  })
})

describe('genres dans la recherche', () => {
  it('reconnaît un genre, en français ou en anglais, avec « films » ou « séries »', () => {
    expect(genreOf('Comédie')?.genre.movie).toBe(35)
    expect(genreOf('films d\'horreur')).toMatchObject({ genre: { movie: 27 }, kind: 'movie' })
    expect(genreOf('séries policières')).toMatchObject({ genre: { tv: 80 }, kind: 'tv' })
    expect(genreOf('science-fiction')?.genre.movie).toBe(878)
    expect(genreOf('horror')?.genre.movie).toBe(27)
  })
  it('ignore les titres qui contiennent un genre', () => {
    expect(genreOf('Action Man')).toBeNull()
    expect(genreOf('Titanic')).toBeNull()
  })
})

describe('langue des catégories sur les affiches', () => {
  it('donne la langue de chaque catégorie quand il y en a plusieurs', () => {
    const m = catLangs([{ category_id: '1', category_name: '|FR| Séries' }, { category_id: '2', category_name: '|PT| Séries' }, { category_id: '3', category_name: 'Action' }])
    expect(m.get('1')).toBe('FR')
    expect(m.get('2')).toBe('PT')
    expect(m.get('3')).toBeUndefined()
  })
  it('ne montre rien si tout le catalogue est dans la même langue', () => {
    expect(catLangs([{ category_id: '1', category_name: '|FR| Films' }, { category_id: '2', category_name: '|FR| Séries' }]).size).toBe(0)
  })
})

describe('recherche : petits mots, apostrophes, mots collés', () => {
  it('découpe la recherche sans accents ni ponctuation', () => {
    expect(searchWords('Anatomie d’une chute')).toEqual(['anatomie', 'd', 'une', 'chute'])
    expect(searchWords("L'Été dernier")).toEqual(['l', 'ete', 'dernier'])
  })
  it('les petits mots ne sont pas exigés (« de » au lieu de « d’ »)', () => {
    expect(fuzzyMatch(searchWords('anatomie de une chute'), "anatomie d'une chute")).toBe(true)
    expect(fuzzyMatch(searchWords('anatomie chute'), "anatomie d'une chute")).toBe(true)
    expect(fuzzyMatch(searchWords('anatomi de la chutte'), "anatomie d'une chute")).toBe(true)
  })
  it('mots collés ou séparés', () => {
    expect(fuzzyMatch(searchWords('anatomie dune chute'), "anatomie d'une chute")).toBe(true)
    expect(fuzzyMatch(searchWords('spiderman'), 'spider-man: no way home')).toBe(true)
    expect(fuzzyMatch(searchWords('spider man'), 'spiderman')).toBe(true)
  })
  it('reste strict quand le titre n’a rien à voir', () => {
    expect(fuzzyMatch(searchWords('anatomie de une chute'), 'la chute du faucon noir')).toBe(false)
    expect(fuzzyMatch(searchWords('the'), 'avatar')).toBe(false)
  })
  it('dernier recours : au moins la moitié des mots importants', () => {
    expect(looseScore(searchWords('anatomy of a fall'), "anatomie d'une chute")).toBe(1)
    expect(looseScore(searchWords('anatomy of a fall'), 'le loup de wall street')).toBe(0)
    expect(looseScore(searchWords('dune'), 'dune')).toBe(0) // un seul mot : déjà couvert par la recherche normale
  })
})
