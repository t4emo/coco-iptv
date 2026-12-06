// iPad : « Épisode suivant » (le Swift ne compile pas sur Linux : on vérifie au moins le texte du code).
// Bug de la 0.10.11 : le toucher sur la pastille arrivait aussi sur la vidéo, qui fermait le lecteur
// (ou annulait le toucher du bouton). Ces garde-fous évitent qu'il revienne.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const vlc = readFileSync(new URL('../../ios/App/App/NovaVLCPlayer.swift', import.meta.url), 'utf8')
const apple = readFileSync(new URL('../../ios/App/App/NovaPlayer.swift', import.meta.url), 'utf8')
const body = (src: string, start: string) => {
  const i = src.indexOf(start)
  expect(i, start).toBeGreaterThan(-1)
  let depth = 0
  for (let j = src.indexOf('{', i); j < src.length; j++) {
    if (src[j] === '{') depth++
    else if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1)
  }
  throw new Error(`fin introuvable : ${start}`)
}
// accolades équilibrées en dehors des chaînes et des commentaires
const balanced = (src: string) => {
  const code = src.replace(/\/\/.*$/gm, '').replace(/"(?:\\.|[^"\\])*"/g, '""')
  let depth = 0
  for (const c of code) { if (c === '{') depth++; else if (c === '}') depth--; if (depth < 0) return false }
  return depth === 0
}

describe('iPad : « Épisode suivant »', () => {
  it('les fichiers Swift ont des accolades équilibrées', () => {
    expect(balanced(vlc)).toBe(true)
    expect(balanced(apple)).toBe(true)
  })

  it('VLC : les touchers sur un bouton ne vont pas aux détecteurs de la vidéo', () => {
    const f = body(vlc, 'func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch)')
    expect(f).toMatch(/is UIControl \{ return false \}/)
  })

  it('la pastille garde son toucher (lecteur d’Apple et VLC)', () => {
    const f = body(vlc, 'override func gestureRecognizerShouldBegin(')
    expect(f).toMatch(/gestureRecognizer\.view !== self/)
    expect(f).toMatch(/return false/)
  })

  it('VLC : pendant l’attente de l’épisode suivant, le toucher qui l’a lancé ne ferme pas le lecteur', () => {
    const f = body(vlc, '@objc private func tapped(')
    expect(f).not.toMatch(/if waitingForNext \{ closeForGood\(\); return \}/)
    expect(f).toMatch(/waitingSince/)
    expect(body(vlc, 'private func beginWaitingForNext()')).toMatch(/waitingSince = Date\(\)/)
  })

  it('les deux pastilles VLC et celle du lecteur d’Apple demandent l’épisode suivant', () => {
    expect(vlc).toMatch(/nextButton\.addTarget\(self, action: #selector\(nextTapped\), for: \.touchUpInside\)/)
    expect(vlc).toMatch(/nextFloat\.addTarget\(self, action: #selector\(nextTapped\), for: \.touchUpInside\)/)
    expect(body(vlc, '@objc private func nextTapped()')).toMatch(/next: true/)
    expect(apple).toMatch(/#selector\(appleNextTapped\), for: \.touchUpInside/)
    const f = body(apple, '@objc private func appleNextTapped()')
    expect(f.indexOf('nextRequested = true')).toBeLessThan(f.indexOf('closeApple()'))
  })

  it('VLC resté ouvert : l’épisode suivant est chargé dans le même lecteur', () => {
    expect(apple).toMatch(/let vc = self\.vlc, vc\.waitingForNext/)
    expect(body(vlc, 'func load(_ newOptions: Options)')).toMatch(/waitingForNext = false/)
  })
})
