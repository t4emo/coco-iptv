import { describe, expect, it } from 'vitest'
import { nativePlayOptions } from '../../src/lib/nativePlay'
import type { PlayRequest } from '../../src/lib/api'
import { deviceUiLang } from '../../src/lib/i18n'

const account = { server: 'http://serveur.example:8080', username: 'moi', password: 'p@ss/word' }
const req = (r: Partial<PlayRequest>): PlayRequest => ({ accountId: 'a', kind: 'movie', streamId: 42, title: 'Titre', key: 'k', sid: 's', ...r })

describe('iPad : choix du lecteur et liens de lecture', () => {
  it('film MKV : directement VLC (le lecteur d’Apple ne sait pas le lire)', () => {
    const o = nativePlayOptions(account, req({ ext: 'mkv' }))
    expect(o.appleUrl).toBeUndefined()
    expect(o.vlcUrl).toBe('http://serveur.example:8080/movie/moi/p%40ss%2Fword/42.mkv')
  })

  it('film MP4 : lecteur d’Apple d’abord, VLC en secours sur le même lien', () => {
    const o = nativePlayOptions(account, req({ ext: 'MP4' }))
    expect(o.appleUrl).toBe(o.vlcUrl)
    expect(o.vlcUrl.endsWith('/42.mp4')).toBe(true)
  })

  it('réglage « Toujours VLC » : jamais le lecteur d’Apple', () => {
    expect(nativePlayOptions(account, req({ ext: 'mp4', prefs: { iosEngine: 'vlc' } })).appleUrl).toBeUndefined()
  })

  it('direct : HLS pour Apple si le fournisseur l’autorise, .ts pour VLC', () => {
    const o = nativePlayOptions(account, req({ kind: 'live', ext: 'ts', formats: ['ts', 'm3u8'] }))
    expect(o.live).toBe(true)
    expect(o.appleUrl).toBe('http://serveur.example:8080/live/moi/p%40ss%2Fword/42.m3u8')
    expect(o.vlcUrl).toBe('http://serveur.example:8080/live/moi/p%40ss%2Fword/42.ts')
  })

  it('direct sans HLS chez le fournisseur : directement VLC', () => {
    expect(nativePlayOptions(account, req({ kind: 'live', ext: 'ts', formats: ['ts'] })).appleUrl).toBeUndefined()
  })

  it('épisode : dossier « series », bouton suivant, intro, enchaînement', () => {
    const o = nativePlayOptions(account, req({ kind: 'episode', streamId: '7001', ext: 'mkv', ui: { hasNext: true, subtitle: 'S01 E02' }, prefs: { autoNext: false } }))
    expect(o.vlcUrl).toBe('http://serveur.example:8080/series/moi/p%40ss%2Fword/7001.mkv')
    expect(o).toMatchObject({ episode: true, hasNext: true, autoNext: false, subtitle: 'S01 E02' })
  })

  it('épisode : liste des épisodes transmise pour le bouton « Épisodes » (Android)', () => {
    const episodes = [{ id: '7001', season: 1, label: '1. Pilote' }, { id: '7002', season: 2, label: '1. Retour' }]
    const o = nativePlayOptions(account, req({ kind: 'episode', streamId: 7001, ui: { episodes } }))
    expect(o).toMatchObject({ episodes, currentEpisode: '7001' })
    // film : jamais de liste, même si une demande en contient une
    expect(nativePlayOptions(account, req({ kind: 'movie', ui: { episodes } })).episodes).toBeUndefined()
  })

  it('par défaut : audio préféré transmis, aucun sous-titre au départ', () => {
    const o = nativePlayOptions(account, req({ prefs: { alang: 'fr,fre,fra,en,eng' } }))
    expect(o.audioLanguages).toBe('fr,fre,fra,en,eng')
    expect(o.subtitleLanguages).toBe('none')
    expect(nativePlayOptions(account, req({ prefs: { iosSubs: 'en,eng' } })).subtitleLanguages).toBe('en,eng')
  })

  it('ignore une extension ou une langue douteuses', () => {
    const o = nativePlayOptions(account, req({ ext: '../../x', prefs: { alang: 'fr;rm -rf' } }))
    expect(o.vlcUrl.endsWith('/42.mp4')).toBe(true)
    expect(o.audioLanguages).toBe('')
  })

  it("langue des boutons du lecteur : celle de l'interface (uiLang)", () => {
    expect(nativePlayOptions(account, req({ ui: { lang: 'en' } })).uiLang).toBe('en')
    expect(nativePlayOptions(account, req({ ui: { lang: 'fr', subtitle: 'x' } })).uiLang).toBe('fr')
    // ancienne demande sans langue : celle de l'appareil
    expect(nativePlayOptions(account, req({})).uiLang).toBe(deviceUiLang())
    expect(nativePlayOptions(account, req({ ui: { lang: 'de' as 'fr' } })).uiLang).toBe(deviceUiLang())
  })
})
