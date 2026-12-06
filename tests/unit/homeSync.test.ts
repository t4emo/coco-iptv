// Serveur maison : même « Continuer à regarder » sur tous les appareils (coco-sync sur le réseau de la maison).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkReply, mergeRemote, syncBase, syncProfile } from '../../src/lib/homeSync'
import { resumeList } from '../../src/lib/utils'
import type { Progress } from '../../src/types'

const ep = (key: string, updated: number, position = 600, extra: Partial<Progress> = {}): Progress =>
  ({ key, kind: 'episode', id: key, title: 'Les Explorateurs', seriesId: 7, season: 1, position, duration: 2700, updated, ...extra })
const movie = (key: string, updated: number, position = 600): Progress =>
  ({ key, kind: 'movie', id: key, title: 'Film', position, duration: 6000, updated })

describe('Serveur maison : adresse et profil', () => {
  it('accepte l’adresse telle qu’on la tape', () => {
    expect(syncBase('192.168.1.20:8790')).toBe('http://192.168.1.20:8790')
    expect(syncBase(' http://192.168.1.20:8790/ ')).toBe('http://192.168.1.20:8790')
    expect(syncBase('https://nas.local')).toBe('https://nas.local')
    expect(syncBase('')).toBeNull()
    expect(syncBase('ftp://x')).toBeNull()
    expect(syncBase('http://a:b@192.168.1.20')).toBeNull()
  })

  it('même abonnement = même profil sur tous les appareils, sans le nom en clair', () => {
    const a = syncProfile({ server: 'http://iptv.example:8080', username: 'Moi' })
    expect(a).toMatch(/^[a-f0-9]{16}$/)
    expect(syncProfile({ server: 'http://IPTV.example:8080/', username: ' moi ' })).toBe(a)
    expect(syncProfile({ server: 'http://iptv.example:8080', username: 'autre' })).not.toBe(a)
    expect(a).not.toContain('moi')
  })
})

describe('Serveur maison : fusion', () => {
  const base = { favorites: [], recentLive: [], progress: { e1: ep('e1', 1000) }, hiddenResume: {} as Record<string, number> }

  it('la position la plus récente gagne', () => {
    const newer = mergeRemote(base, { progress: [ep('e1', 2000, 1500)], hidden: {} })
    expect(newer.progress.e1.position).toBe(1500)
    const older = mergeRemote(base, { progress: [ep('e1', 500, 5)], hidden: {} })
    expect(older).toBe(base) // rien de changé : pas de nouvel enregistrement
  })

  it('un épisode regardé ailleurs apparaît dans « Continuer à regarder »', () => {
    const u = mergeRemote(base, { progress: [movie('m1', 3000)], hidden: {} })
    expect(resumeList(u.progress, u.hiddenResume).map((p) => p.key)).toEqual(['m1', 'e1'])
  })

  it('un titre retiré sur un autre appareil disparaît ici, sauf s’il a été relancé ici après', () => {
    const u = mergeRemote({ ...base, progress: { ...base.progress, m1: movie('m1', 1000) } }, { progress: [], hidden: { s7: 1500, m1: 1500 } })
    expect(u.progress.e1).toBeUndefined()
    expect(u.progress.m1).toBeUndefined()
    expect(resumeList(u.progress, u.hiddenResume)).toEqual([])
    const replayed = mergeRemote({ ...base, progress: { e1: ep('e1', 2000) } }, { progress: [], hidden: { s7: 1500 } })
    expect(replayed.progress.e1).toBeDefined()
    expect(resumeList(replayed.progress, replayed.hiddenResume)).toHaveLength(1)
  })

  it('un épisode fini reste marqué « Vu » même retiré ailleurs', () => {
    const u = mergeRemote({ ...base, progress: { e1: ep('e1', 1000, 2690) } }, { progress: [], hidden: { s7: 1500 } })
    expect(u.progress.e1).toBeDefined()
  })

  it('réponse vérifiée : ce qui n’a pas la bonne forme est ignoré', () => {
    expect(() => checkReply(null)).toThrow()
    expect(() => checkReply({ rev: 1 })).toThrow()
    const r = checkReply({ instance: 'x', rev: 3, progress: [ep('e1', 1), { key: 'bad' }, null], hidden: { s7: 4, bad: 'x' } })
    expect(r.progress.map((p) => p.key)).toEqual(['e1'])
    expect(r.hidden).toEqual({ s7: 4 })
  })
})

describe('Serveur maison : branché dans l’app', () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')

  it('Android signale la pause et le passage en arrière-plan (envoi tout de suite)', () => {
    const player = read('android/app/src/main/java/io/github/t4emo/novaiptv/PlayerActivity.java')
    const plugin = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaPlayerPlugin.java')
    expect(player).toContain('events.onProgress(options.sid, position, duration, now)')
    expect(plugin).toContain('if (now) e.put("now", true)')
  })

  it('PC : envoi par le processus principal, seulement vers le réseau local', () => {
    const main = read('electron/main.cjs')
    expect(main).toMatch(/'sync:post'[\s\S]*?isLocalHost\(u\.hostname\)/)
    expect(read('electron/preload.cjs')).toContain("ipcRenderer.invoke('sync:post'")
  })

  it('iPad : texte de la demande d’accès au réseau local', () => {
    expect(read('ios/App/App/Info.plist')).toContain('NSLocalNetworkUsageDescription')
  })
})
