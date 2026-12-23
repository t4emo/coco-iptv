// Serveur maison : même « Continuer à regarder » sur tous les appareils (coco-sync sur le réseau de la maison).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { adoptFavs, checkReply, favList, favsToSend, mergeRemote, syncBase, syncProfile, toggleFavLog } from '../../src/lib/homeSync'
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
  const base = { favorites: [] as string[], favLog: {}, recentLive: [], progress: { e1: ep('e1', 1000) }, hiddenResume: {} as Record<string, number> }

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

describe('Serveur maison : « Ma liste » et favoris', () => {
  const base = { favorites: [] as string[], favLog: {}, recentLive: [], progress: {}, hiddenResume: {} }
  const remote = (favorites: Record<string, { on: boolean; at: number }>) => ({ progress: [], hidden: {}, favorites })

  it('la liste d’avant garde son ordre, les nouveaux titres passent devant', () => {
    const log = adoptFavs(['movie:3', 'series:1', 'live:9'], {})
    expect(favList(log)).toEqual(['movie:3', 'series:1', 'live:9'])
    expect(favList(toggleFavLog(log, 'movie:5', 1000))).toEqual(['movie:5', 'movie:3', 'series:1', 'live:9'])
    expect(favList(toggleFavLog(log, 'series:1', 1000))).toEqual(['movie:3', 'live:9'])
  })

  it('un titre ajouté ailleurs arrive ici, un titre retiré ailleurs disparaît', () => {
    const here = { ...base, favorites: ['movie:1'], favLog: { 'movie:1': { on: true, at: 1000 } } }
    const u = mergeRemote(here, remote({ 'series:2': { on: true, at: 2000 }, 'movie:1': { on: false, at: 3000 } }))
    expect(u.favorites).toEqual(['series:2'])
  })

  it('le dernier changement gagne', () => {
    const here = { ...base, favorites: ['movie:1'], favLog: { 'movie:1': { on: true, at: 5000 } } }
    expect(mergeRemote(here, remote({ 'movie:1': { on: false, at: 3000 } }))).toBe(here)
  })

  it('deux appareils avec chacun leur liste : tout est réuni, rien n’est perdu', () => {
    const here = { ...base, favorites: ['movie:1', 'movie:2'], favLog: adoptFavs(['movie:1', 'movie:2'], {}) }
    const u = mergeRemote(here, remote(adoptFavs(['series:8', 'movie:2'], {})))
    expect([...u.favorites].sort()).toEqual(['movie:1', 'movie:2', 'series:8'])
  })

  it('un appui ici l’emporte même si l’horloge d’un autre appareil avance', () => {
    const log = { 'movie:1': { on: true, at: 9000 } }
    expect(toggleFavLog(log, 'movie:1', 1000)['movie:1']).toEqual({ on: false, at: 9001 })
  })

  it('premier partage : toute la liste part ; ensuite, seulement ce qui a changé', () => {
    const log = { ...adoptFavs(['movie:1'], {}), 'movie:2': { on: true, at: 8000 } }
    expect(Object.keys(favsToSend(log, 5000, false)).sort()).toEqual(['movie:1', 'movie:2'])
    expect(Object.keys(favsToSend(log, 5000, true))).toEqual(['movie:2'])
  })

  it('réponse vérifiée ; un serveur maison pas encore à jour ne touche pas à la liste', () => {
    const r = checkReply({ instance: 'x', rev: 1, progress: [], hidden: {}, favorites: { 'movie:1': { on: true, at: 5 }, '<b>': { on: true, at: 5 }, 'movie:2': { on: 'oui', at: 5 }, 'movie:3': null } })
    expect(r.favorites).toEqual({ 'movie:1': { on: true, at: 5 } })
    const old = checkReply({ instance: 'x', rev: 1, progress: [], hidden: {} })
    expect(old.favorites).toBeUndefined()
    const here = { ...base, favorites: ['movie:1'], favLog: adoptFavs(['movie:1'], {}) }
    expect(mergeRemote(here, old)).toBe(here)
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
