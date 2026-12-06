import { describe, expect, it } from 'vitest'
import { score } from '../../src/lib/spatialNav'
import { uuid } from '../../src/lib/uuid'

const box = (left: number, top: number, w = 100, h = 150) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h }) as DOMRect

describe('télécommande : choix de l’élément suivant', () => {
  const from = box(100, 100)

  it('droite : la voisine sur la même ligne passe avant une affiche en diagonale', () => {
    const sameRow = score(from, box(220, 100), 'right')!
    const diagonal = score(from, box(220, 400), 'right')!
    expect(sameRow).toBeLessThan(diagonal)
  })

  it('rien derrière : un élément à gauche n’est pas candidat pour « droite »', () => {
    expect(score(from, box(-50, 100), 'right')).toBeNull()
    expect(score(from, box(100, -200), 'down')).toBeNull()
  })

  it('bas : l’élément juste en dessous passe avant un plus éloigné', () => {
    expect(score(from, box(100, 270), 'down')!).toBeLessThan(score(from, box(100, 600), 'down')!)
  })
})

describe('identifiants uniques (moteurs web anciens)', () => {
  it('format UUID v4, jamais deux fois le même', () => {
    const a = uuid(), b = uuid()
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(a).not.toBe(b)
  })
})
