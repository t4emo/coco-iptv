// Rangées par catégorie de l'accueil : d'abord ce que la personne regarde, sinon l'ordre du serveur dans sa langue.
import { describe, expect, it } from 'vitest'
import { homeCategories } from '../../src/lib/utils'

const cats = ['|PT| Ação', '|FR| Action', '|FR| Comédie', '|FR| Horreur'].map((category_name, i) => ({ category_id: String(i + 1), category_name }))
const titles = (cat: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: Number(cat) * 100 + i, category_id: cat }))
const all = [...titles('1', 9), ...titles('2', 9), ...titles('3', 9), ...titles('4', 9)]

describe('rangées par catégorie de l\'accueil', () => {
  it('sans historique : la langue de l\'interface d\'abord, dans l\'ordre du serveur', () => {
    expect(homeCategories(all, cats, new Map(), 'fr', 3).map((r) => r.id)).toEqual(['2', '3', '4'])
    expect(homeCategories(all, cats, new Map(), 'fr', 4).map((r) => r.id)).toEqual(['2', '3', '4', '1'])
  })

  it('les catégories les plus regardées passent devant, même dans une autre langue', () => {
    expect(homeCategories(all, cats, new Map([['4', 3], ['1', 1]]), 'fr', 3).map((r) => r.id)).toEqual(['4', '1', '2'])
  })

  it('nom sans code de langue ; petites catégories laissées de côté', () => {
    const list = [...titles('2', 2), ...titles('3', 9)]
    expect(homeCategories(list, cats, new Map([['2', 5]]), 'fr', 3)).toEqual([{ id: '3', label: 'Comédie' }])
  })
})
