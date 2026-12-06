// Télécommande (Android TV) : choix de l'élément vers lequel une flèche déplace la sélection.
import { describe, expect, it } from 'vitest'
import { score } from '../../src/lib/spatialNav'

const box = (left: number, top: number, w = 100, h = 50) =>
  ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top }) as DOMRect

describe('Box TV : navigation aux flèches', () => {
  const from = box(100, 100)

  it('ignore ce qui est derrière', () => {
    expect(score(from, box(0, 100, 50), 'right')).toBeNull()
    expect(score(from, box(300, 100), 'left')).toBeNull()
    expect(score(from, box(100, 300), 'up')).toBeNull()
  })

  it('préfère le voisin sur la même ligne à un élément plus proche mais décalé', () => {
    const sameRow = score(from, box(260, 100), 'right')!
    const diagonal = score(from, box(210, 220), 'right')!
    expect(sameRow).toBeLessThan(diagonal)
  })

  it('vers le bas : la carte juste en dessous avant celle d’à côté', () => {
    const below = score(from, box(100, 170), 'down')!
    const belowRight = score(from, box(260, 170), 'down')!
    expect(below).toBeLessThan(belowRight)
  })

  it('tolère un léger chevauchement (éléments collés)', () => {
    expect(score(from, box(195, 100), 'right')).not.toBeNull()
  })
})
