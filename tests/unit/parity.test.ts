// Mêmes règles de sécurité sur PC (electron/xtream.cjs) et sur iPad / Android (src/lib/xtream.ts) :
// chaque cas est vérifié sur les deux, pour qu'une plateforme ne devienne jamais plus permissive que l'autre.
import { describe, expect, it } from 'vitest'
import { nodeRequire } from './fakeElectron'
import * as mobile from '../../src/lib/xtream'
import { nativePlayOptions } from '../../src/lib/nativePlay'
import type { PlayRequest } from '../../src/lib/api'

const pc = nodeRequire('../../electron/xtream.cjs') as {
  normalizeServer(s: string): string
  streamUrl(a: object, kind: string, id: unknown, ext?: string): string
  call(a: object, action: string, params?: object): Promise<unknown>
  ACTIONS: Set<string>
}
const account = { server: 'http://serveur.example:8080', username: 'moi', password: 'p@ss/word' }

describe('PC et tablettes : adresse du serveur', () => {
  const ok: [string, string][] = [
    ['serveur.example:8080', 'http://serveur.example:8080'],
    ['  https://serveur.example/get.php?x=1  ', 'https://serveur.example'],
    ['HTTP://Serveur.Example:80/', 'http://serveur.example'],
    ['192.168.1.20:25461', 'http://192.168.1.20:25461'],
  ]
  for (const [input, want] of ok) {
    it(`« ${input.trim()} » → ${want}`, () => {
      expect(pc.normalizeServer(input)).toBe(want)
      expect(mobile.normalizeServer(input)).toBe(want)
    })
  }
  for (const bad of ['ftp://serveur.example', 'javascript://x', 'http://user:pw@serveur.example', 'file:///etc/passwd', 'http://']) {
    it(`refuse « ${bad} »`, () => {
      expect(() => pc.normalizeServer(bad)).toThrow('Adresse invalide')
      expect(() => mobile.normalizeServer(bad)).toThrow('Adresse invalide')
    })
  }
})

describe('PC et tablettes : demandes au serveur sur liste blanche', () => {
  it('même liste d’actions autorisées', () => {
    expect([...mobile.ACTIONS].sort()).toEqual([...pc.ACTIONS].sort())
  })

  it('refuse une action ou un paramètre inconnus ou douteux', async () => {
    for (const [action, params] of [['delete_everything', {}], ['get_vod_info', { vod_id: '1&x=2' }], ['get_vod_info', { autre: '1' }]] as const) {
      await expect(pc.call(account, action, params)).rejects.toThrow(/refusé/)
      expect(() => mobile.checkCall(action, params)).toThrow(/refusé/)
    }
  })

  it('accepte les demandes normales de l’interface', () => {
    expect(() => mobile.checkCall('get_short_epg', { stream_id: 12, limit: 10 })).not.toThrow()
    expect(() => mobile.checkCall(undefined)).not.toThrow() // connexion (infos du compte)
  })
})

describe('PC et tablettes : liens de lecture', () => {
  const req = (r: Partial<PlayRequest>): PlayRequest => ({ accountId: 'a', kind: 'movie', streamId: 42, title: 'T', key: 'k', sid: 's', ...r })

  it('même lien pour un épisode MKV', () => {
    expect(nativePlayOptions(account, req({ kind: 'episode', streamId: 7001, ext: 'mkv' })).vlcUrl)
      .toBe(pc.streamUrl(account, 'episode', 7001, 'mkv'))
  })

  it('identifiant douteux venant du serveur : refusé partout', () => {
    for (const id of ['../../etc', '1/2', '', 'a b', '1?x=2']) {
      expect(() => pc.streamUrl(account, 'movie', id)).toThrow('Identifiant invalide')
      expect(() => nativePlayOptions(account, req({ streamId: id }))).toThrow('Identifiant invalide')
    }
  })

  it('type de flux inconnu : refusé partout', () => {
    expect(() => pc.streamUrl(account, 'autre', 5)).toThrow('Type de flux inconnu')
    expect(() => nativePlayOptions(account, req({ kind: 'autre' as PlayRequest['kind'] }))).toThrow('Type de flux inconnu')
  })
})

describe('Bande-annonce venant du serveur', () => {
  it('identifiant YouTube seul', () => {
    expect(mobile.youtubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
  })

  it('lien complet (certains serveurs) → identifiant', () => {
    expect(mobile.youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10')).toBe('dQw4w9WgXcQ')
    expect(mobile.youtubeId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(mobile.youtubeId('http://m.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
  })

  it('tout le reste est ignoré (pas de bouton)', () => {
    for (const bad of ['', null, undefined, 'https://exemple.com/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'abc', 'x&list=1#y', 'https://youtube.com/watch?v=a"b<c>']) {
      expect(mobile.youtubeId(bad)).toBe('')
    }
  })
})
