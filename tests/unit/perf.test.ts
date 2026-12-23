import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { medianFrame, pickTier, sizedPoster, tierParams } from '../../src/lib/perf'
import { lruEvict, memoryImage, rememberImage } from '../../src/lib/imgCache'
import { listSignature } from '../../src/lib/utils'

describe('fluidité : niveau selon l’appareil', () => {
  it('appareil modeste : léger (images lentes, peu de mémoire ou peu de cœurs)', () => {
    expect(pickTier({ device: 'tablet', platform: 'android', cores: 8, memoryGb: 8, frameMs: 33 })).toBe('light')
    expect(pickTier({ device: 'phone', platform: 'android', cores: 8, memoryGb: 2 })).toBe('light')
    expect(pickTier({ device: 'desktop', platform: 'electron', cores: 2 })).toBe('light')
  })

  it('box TV : jamais « riche », légère si elle a 4 cœurs ou moins (comme la Formuler)', () => {
    expect(pickTier({ device: 'tv', platform: 'android', cores: 4, memoryGb: 2, frameMs: 33 })).toBe('light')
    expect(pickTier({ device: 'tv', platform: 'android', cores: 4, memoryGb: 4, frameMs: 16.7 })).toBe('light')
    expect(pickTier({ device: 'tv', platform: 'android', cores: 8, memoryGb: 8, frameMs: 16.7 })).toBe('normal')
  })

  it('PC puissant : riche ; iPad et tablette moyenne : normal (défilement au doigt)', () => {
    expect(pickTier({ device: 'desktop', platform: 'electron', cores: 12, memoryGb: 8, frameMs: 16.7 })).toBe('rich')
    expect(pickTier({ device: 'tablet', platform: 'ios', cores: 2, frameMs: 16.7 })).toBe('normal') // 239 flous sur l'accueil : le défilement au doigt accrochait
    expect(pickTier({ device: 'tablet', platform: 'android', cores: 8, memoryGb: 4, frameMs: 16.7 })).toBe('normal')
    expect(pickTier({ device: 'tablet', platform: 'android', cores: 8, memoryGb: 8, frameMs: 16.7 })).toBe('rich')
  })

  it('sur une box TV, le niveau le plus riche ne charge jamais plus qu’avant (paquets de 40, 2 rangées d’avance)', () => {
    const rich = tierParams('rich', true)
    expect(rich.gridStep).toBe(40)
    expect(rich.overscanRows).toBeLessThanOrEqual(2)
    expect(tierParams('light', true).tmdbPoster).toBe('w185')
    expect(tierParams('rich', false).gridStep).toBe(72)
  })

  it('au doigt, plus de rangées dessinées d’avance (un geste rapide n’arrive pas sur du vide)', () => {
    expect(tierParams('normal', false, true).overscanRows).toBe(4)
    expect(tierParams('normal', false).overscanRows).toBe(2)
    expect(tierParams('light', false, true).overscanRows).toBe(1) // appareil modeste : inchangé
  })

  it('niveau « normal » : aucun flou d’arrière-plan', () => {
    const css = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.perf-normal \*, \.perf-light \* \{ backdrop-filter: none !important; \}/)
  })

  it('affiches TMDB réduites au niveau léger, les autres intactes', () => {
    expect(sizedPoster('https://image.tmdb.org/t/p/w342/a.jpg', 'w185')).toBe('https://image.tmdb.org/t/p/w185/a.jpg')
    expect(sizedPoster('https://image.tmdb.org/t/p/w342/a.jpg', 'w342')).toBe('https://image.tmdb.org/t/p/w342/a.jpg')
    expect(sizedPoster('http://iptv.example/p.jpg', 'w185')).toBe('http://iptv.example/p.jpg')
    expect(sizedPoster(undefined, 'w185')).toBeUndefined()
  })

  it('cadence des images : médiane, sans les blocages passagers', () => {
    expect(medianFrame([16, 17, 16, 500, 17, 16])).toBe(16)
    expect(medianFrame([16, 17])).toBeUndefined()
  })
})

describe('cache des affiches', () => {
  it('supprime les moins récemment vues jusqu’à 90 % de la taille maximale', () => {
    const e = [{ key: 'a', t: 3, size: 40 }, { key: 'b', t: 1, size: 40 }, { key: 'c', t: 2, size: 40 }]
    expect(lruEvict(e, 200)).toEqual([])
    expect(lruEvict(e, 100)).toEqual(['b'])
    expect(lruEvict(e, 80)).toEqual(['b', 'c'])
  })
})

describe('actualisation du catalogue en arrière-plan', () => {
  it('même liste : même empreinte ; liste changée : empreinte différente', () => {
    const a = [{ stream_id: 1, name: 'A' }, { stream_id: 2, name: 'B' }]
    expect(listSignature(a)).toBe(listSignature(a.map((x) => ({ ...x }))))
    expect(listSignature(a)).not.toBe(listSignature([...a, { stream_id: 3, name: 'C' }]))
    expect(listSignature(a)).not.toBe(listSignature([{ stream_id: 1, name: 'A' }, { stream_id: 2, name: 'B2' }]))
  })
})

describe('affiches gardées en mémoire', () => {
  it('une affiche déjà lue revient tout de suite ; au-delà de 400, les plus anciennes sont libérées', () => {
    const blob = new Blob(['x'], { type: 'image/png' })
    const first = rememberImage('https://a/0.jpg', blob)
    expect(memoryImage('https://a/0.jpg')).toBe(first)
    expect(rememberImage('https://a/0.jpg', blob)).toBe(first)
    for (let i = 1; i <= 410; i++) rememberImage(`https://a/${i}.jpg`, blob)
    expect(memoryImage('https://a/5.jpg')).toBeUndefined()
    expect(memoryImage('https://a/410.jpg')).toBeDefined()
  })
})
