import { describe, expect, it } from 'vitest'
import { nodeRequire } from './fakeElectron'

const xtream = nodeRequire('../../electron/xtream.cjs') as {
  normalizeServer(s: string): string
  streamUrl(a: object, kind: string, id: unknown, ext?: string): string
  call(a: object, action: string, params?: object): Promise<unknown>
  readLimited(res: Response, max: number): Promise<Buffer>
}
const account = { server: 'http://serveur.example:8080', username: 'moi', password: 'p@ss/word' }

describe('PC : adresse du serveur Xtream', () => {
  it('ajoute http:// et retire le chemin', () => {
    expect(xtream.normalizeServer('serveur.example:8080')).toBe('http://serveur.example:8080')
    expect(xtream.normalizeServer('https://serveur.example/get.php?x=1')).toBe('https://serveur.example')
  })

  it('refuse les autres protocoles et les identifiants dans l’adresse', () => {
    expect(() => xtream.normalizeServer('ftp://serveur.example')).toThrow('Adresse invalide')
    expect(() => xtream.normalizeServer('http://user:pw@serveur.example')).toThrow('Adresse invalide')
  })
})

describe('PC : liens de lecture', () => {
  it('construit le lien avec le bon dossier et encode le mot de passe', () => {
    expect(xtream.streamUrl(account, 'episode', 7001, 'mkv')).toBe('http://serveur.example:8080/series/moi/p%40ss%2Fword/7001.mkv')
    expect(xtream.streamUrl(account, 'live', 5)).toBe('http://serveur.example:8080/live/moi/p%40ss%2Fword/5.ts')
    expect(xtream.streamUrl(account, 'movie', 5, '../x')).toBe('http://serveur.example:8080/movie/moi/p%40ss%2Fword/5.mp4')
  })

  it('refuse un identifiant ou un type douteux', () => {
    expect(() => xtream.streamUrl(account, 'movie', '../../etc')).toThrow('Identifiant invalide')
    expect(() => xtream.streamUrl(account, 'autre', 5)).toThrow('Type de flux inconnu')
  })
})

describe('PC : requêtes au serveur', () => {
  it('n’envoie que les actions et paramètres autorisés', async () => {
    await expect(xtream.call(account, 'delete_everything')).rejects.toThrow('Action refusée')
    await expect(xtream.call(account, 'get_vod_info', { vod_id: '1&x=2' })).rejects.toThrow('Paramètre refusé')
    await expect(xtream.call(account, 'get_vod_info', { autre: '1' })).rejects.toThrow('Paramètre refusé')
  })

  it('coupe une réponse trop grosse', async () => {
    await expect(xtream.readLimited(new Response('x'.repeat(2000)), 1000)).rejects.toThrow('Réponse trop volumineuse')
    expect((await xtream.readLimited(new Response('petit'), 1000)).toString()).toBe('petit')
  })
})
