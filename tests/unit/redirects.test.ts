// Un serveur IPTV malveillant ne doit pas pouvoir renvoyer Coco vers la box Internet ou un autre appareil de la maison.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { loadEngine } from './fakeElectron'

const read = (p: string) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8')
const { mod: xtream } = loadEngine<{ call(a: object, action?: string, params?: object, ms?: number): Promise<unknown> }>('../../electron/xtream.cjs')

const servers: http.Server[] = []
const serve = async (answer: http.RequestListener) => {
  const s = http.createServer(answer)
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return (s.address() as AddressInfo).port
}
afterEach(() => { for (const s of servers.splice(0)) s.close() })
const json = (res: http.ServerResponse, x: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)) }

describe('Redirections du serveur IPTV', () => {
  it('PC : une redirection vers un appareil de la maison est refusée, sans le contacter', async () => {
    let touched = 0
    const box = await serve((_q, res) => { touched++; json(res, [{ secret: 1 }]) })
    const iptv = await serve((_q, res) => { res.writeHead(302, { location: `http://127.0.0.1:${box}/reboot` }); res.end() })
    await expect(xtream.call({ server: `http://127.0.0.1:${iptv}`, username: 'u', password: 'p' }, 'get_live_streams')).rejects.toThrow(/serveur/i)
    expect(touched).toBe(0)
  })
  it('PC : une redirection sur le même serveur est suivie (serveur installé à la maison compris)', async () => {
    const port = await serve((q, res) => {
      if (q.url?.startsWith('/player_api.php')) { res.writeHead(301, { location: '/api/v2' }); return res.end() }
      json(res, [{ name: 'Une' }])
    })
    expect(await xtream.call({ server: `http://127.0.0.1:${port}`, username: 'u', password: 'p' }, 'get_live_streams')).toEqual([{ name: 'Une' }])
  })
  it('Android : les demandes au serveur IPTV passent par le contrôle des redirections', () => {
    const main = read('android/app/src/main/java/io/github/t4emo/novaiptv/MainActivity.java')
    const guard = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaHttpGuard.java')
    expect(main).toContain('NovaHttpGuard.handles(request)')
    expect(guard).toContain('setInstanceFollowRedirects(false)')
    expect(guard).toContain('NovaDownloads.isLocal(')
  })
  it('iPad : les demandes au serveur IPTV passent par le contrôle des redirections', () => {
    expect(read('ios/App/App/NovaPlayer.swift')).toContain('URLProtocol.registerClass(NovaApiGuard.self)')
    const swift = read('ios/App/App/NovaDownloads.swift')
    expect(swift).toContain('final class NovaApiGuard: URLProtocol')
    expect(swift).toMatch(/data\(for: [^\n]*delegate: NovaApiGuard\.redirects\)/)
  })
  it('Android et iPad : les affiches aussi, pas seulement le catalogue', () => {
    const guard = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaHttpGuard.java')
    const handles = guard.slice(guard.indexOf('static boolean handles('), guard.indexOf('static boolean trusted('))
    expect(handles).not.toContain('player_api')
    expect(guard).toMatch(/if \(!trusted\(u\) && resolvesLocal\(u\.getHost\(\)\)\) return null;/)
    const swift = read('ios/App/App/NovaDownloads.swift')
    const can = swift.slice(swift.indexOf('override class func canInit('), swift.indexOf('override class func canonicalRequest('))
    expect(can).not.toContain('player_api')
    expect(can).toContain('forHTTPHeaderField: "Range") == nil') // l'essai des téléchargements a son propre contrôle
    expect(swift).toMatch(/if !trusted, await NovaApiGuard\.resolvesLocal\(host\)/)
  })
  it('Android et iPad : seule l\'app dit quels serveurs sont permis à la maison, jamais l\'adresse demandée', () => {
    // une affiche « http://piege.example/player_api.php » ne doit pas passer pour le serveur du profil
    const guard = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaHttpGuard.java')
    const swift = read('ios/App/App/NovaDownloads.swift')
    expect(guard).not.toContain('player_api')
    expect(swift.slice(swift.indexOf('final class NovaApiGuard'))).not.toContain('player_api')
    expect(read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaDownloadsPlugin.java')).toContain('NovaHttpGuard.allow(')
    expect(swift).toContain('CAPPluginMethod(name: "servers"')
    expect(swift).toContain('NovaApiGuard.allow(')
    // la liste est arrivée avant la première demande au serveur
    const api = read('src/lib/api.ts')
    expect(api).toMatch(/await rememberHosts\(\[a\.server\]\)[\s\S]{0,900}fetch\(u,/)
  })
  it('Android et iPad : un autre port du même appareil est vérifié aussi, à chaque étape (comme sur PC)', () => {
    // serveur IPTV à la maison sur le port 8080 : il ne peut pas renvoyer vers la page de réglages (port 80) du même appareil
    const downloads = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaDownloads.java')
    expect(downloads).toContain('if (!NovaHttpGuard.key(u).equals(home)) {')
    expect(downloads).not.toContain('host.equalsIgnoreCase(home)')
    const swift = read('ios/App/App/NovaDownloads.swift')
    expect(swift).not.toMatch(/host == (self\.)?home/)
    expect(swift).not.toMatch(/checkedHosts/)
    expect(swift).toMatch(/completionHandler\(self\.allowed\(place\) \|\| !novaResolvesLocal\(host\) \? request : nil\)/)
  })
  it('iPad : les réponses (adresses avec mot de passe) ne sont pas gardées sur le disque', () => {
    const swift = read('ios/App/App/NovaDownloads.swift')
    const guard = swift.slice(swift.indexOf('final class NovaApiGuard'))
    expect(guard).toContain('URLSessionConfiguration.ephemeral')
    expect(guard).toContain('config.urlCache = nil')
  })
  it('iPad : une page d\'erreur sans fin est coupée, sans perdre ce qui est déjà reçu', () => {
    const swift = read('ios/App/App/NovaDownloads.swift')
    expect(swift).toMatch(/if novaRefused\(downloadTask\.response\) \{\s*if totalBytesWritten > novaErrorPageMaxBytes[^\n]*stop\("refused"\)/)
  })
  it('l\'interface n\'appelle le serveur IPTV que par cette adresse', () => {
    expect(read('src/lib/api.ts')).toContain("new URL('/player_api.php', a.server)")
  })
})
