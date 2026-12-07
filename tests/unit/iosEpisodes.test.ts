// Bouton « Épisodes » dans le lecteur (Android et iPad) : choisir une autre saison ou un autre épisode sans revenir
// à la fiche. Le Swift ne compile pas sur Linux : on vérifie au moins le texte du code iPad.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { playerEpisodes } from '../../src/lib/utils'
import type { Episode } from '../../src/types'

const vlc = readFileSync(new URL('../../ios/App/App/NovaVLCPlayer.swift', import.meta.url), 'utf8')
const apple = readFileSync(new URL('../../ios/App/App/NovaPlayer.swift', import.meta.url), 'utf8')

const queue = [
  { id: 'a1', episode_num: 1, season: '1', title: 'Pilote' },
  { id: 'a2', episode_num: 2, season: '1', title: 'Série S01E02 - Le retour' },
  { id: 'b1', episode_num: 1, season: '2', title: '' },
] as unknown as Episode[]

describe('liste « Épisodes » envoyée au lecteur', () => {
  it('iPad et Android reçoivent toute la série, saison et titre compris', () => {
    for (const platform of ['ios', 'android']) {
      expect(playerEpisodes(queue, platform)).toEqual([
        { id: 'a1', season: 1, label: '1. Pilote' },
        { id: 'a2', season: 1, label: '2. Le retour' },
        { id: 'b1', season: 2, label: '1. Épisode 1' },
      ])
    }
  })

  it('numéro de saison borné (le lecteur iPad planterait sur un nombre énorme)', () => {
    const odd = [{ id: 'x1', episode_num: 1, season: '99999999999' }, { id: 'x2', episode_num: 2, season: '-3' }] as unknown as Episode[]
    expect(playerEpisodes(odd, 'ios')!.map((e) => e.season)).toEqual([1, 1])
    expect(vlc).toMatch(/Int32\(clamping: season\)/)
    expect(apple).toMatch(/max\(0, min\(9999,/)
  })

  it('rien sur PC, dans le navigateur, ni pour un seul épisode', () => {
    expect(playerEpisodes(queue, 'electron')).toBeUndefined()
    expect(playerEpisodes(queue, 'web')).toBeUndefined()
    expect(playerEpisodes(queue.slice(0, 1), 'ios')).toBeUndefined()
  })
})

describe('iPad : bouton « Épisodes »', () => {
  it('textes en français et en anglais', () => {
    expect(vlc).toMatch(/"episodes": "Épisodes"/)
    expect(vlc).toMatch(/"episodes": "Episodes"/)
    expect(vlc).toMatch(/"season": "Saison %d"/)
    expect(vlc).toMatch(/"season": "Season %d"/)
  })

  it('le choix est lu depuis l’application et renvoyé avec « goto »', () => {
    expect(apple).toMatch(/call\.getArray\("episodes"\)/)
    expect(apple).toMatch(/currentEpisode: call\.getString\("currentEpisode"\)/)
    expect(apple).toMatch(/data\["goto"\] = goto/)
    // VLC et le lecteur d'Apple transmettent tous deux l'épisode choisi
    expect(apple).toMatch(/goto: f\.goto/)
    expect(apple).toMatch(/emitExit\(position: position, duration: duration, eof: eof, next: next, goto: goto\)/)
  })

  it('VLC reste ouvert pour l’épisode choisi, même sans épisode suivant', () => {
    expect(vlc).toMatch(/goto != nil \|\| \(options\.hasNext && !options\.live/)
    expect(vlc).toMatch(/var hasEpisodes: Bool \{ episode && !live && episodes\.count > 1 \}/)
  })
})
