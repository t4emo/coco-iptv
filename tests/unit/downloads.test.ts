// Téléchargements : seulement de la vidéo, jamais rien d'autre, avec les mêmes règles sur PC, Android et iPad.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeRequire } from './fakeElectron'
import * as ui from '../../src/lib/downloads'
import { downloadUrl, nativePlayOptions } from '../../src/lib/nativePlay'
import type { PlayRequest } from '../../src/lib/api'

const pc = nodeRequire('../../electron/downloads.cjs') as typeof ui & {
  validDir(d: unknown): string | null
  createDownloads(o: object): {
    list(): ui.DownloadItem[]; add(r: unknown[]): void; pause(id: string): void; resume(id: string): void
    remove(id: string): Promise<void>; hold(on: boolean): void; space(): Promise<{ free: number | null; used: number }>
    localFile(a: string, k: string, s: string): string | null
  }
}
const read = (p: string) => fs.readFileSync(path.join(__dirname, '../..', p), 'utf8')

// débuts de fichiers
const bytes = (...parts: (string | number[])[]) => {
  const out: number[] = []
  for (const p of parts) out.push(...(typeof p === 'string' ? Array.from(p, (c) => c.charCodeAt(0)) : p))
  while (out.length < 400) out.push(0)
  return new Uint8Array(out)
}
const MP4 = bytes([0, 0, 0, 0x20], 'ftypisom')
const MKV = bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])
const AVI = bytes('RIFF', [0, 0, 0, 0], 'AVI LIST')
const TS = (() => { const b = new Uint8Array(400); b[0] = b[188] = b[376] = 0x47; return b })()
const WMV = bytes([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])
const EXE = bytes('MZ', [0x90, 0])
const HTML = bytes('<!DOCTYPE html><html><body>Erreur</body></html>')
const ZIP = bytes('PK', [3, 4, 20, 0])
const ELF = bytes([0x7f], 'ELF', [2, 1, 1])
const APK = ZIP
const PDF = bytes('%PDF-1.7')
const SH = bytes('#!/bin/sh\nrm -rf ~')

const req = (o: Partial<ui.DownloadRequest> = {}): ui.DownloadRequest =>
  ({ accountId: 'acc-1', kind: 'movie', streamId: '42', ext: 'mkv', title: 'Zone Interdite', ...o })

describe('Téléchargements : seulement de la vidéo', () => {
  it('reconnaît les vraies vidéos (MP4, MKV, AVI, TS, WMV)', () => {
    for (const b of [MP4, MKV, AVI, TS, WMV]) {
      expect(ui.videoSignature(b)).toBe(true)
      expect(pc.videoSignature(b)).toBe(true)
    }
  })
  it('refuse programmes, pages web, archives, APK, scripts et documents', () => {
    for (const b of [EXE, HTML, ZIP, ELF, APK, PDF, SH, new Uint8Array(400), new Uint8Array(5)]) {
      expect(ui.videoSignature(b)).toBe(false)
      expect(pc.videoSignature(b)).toBe(false)
    }
  })
  it('refuse un programme ou une page web qui porte un mot de vidéo au bon endroit', () => {
    const tricks = ['ftyp', 'moov', 'mdat', 'free', 'wide'].flatMap((w) => [
      bytes('MZ', [0x90, 0], w), bytes('<!--', w, '--><script>'), bytes('rem ', w, ' & calc'), bytes('#!/b', w), bytes([0x7f], 'ELF', w), bytes('PK', [3, 4], w),
    ])
    for (const b of [...tricks, bytes('FLV & calc'), bytes([0, 0, 0, 2], 'ftyp')]) {
      expect(ui.videoSignature(b), String.fromCharCode(...b.slice(0, 12))).toBe(false)
      expect(pc.videoSignature(b), String.fromCharCode(...b.slice(0, 12))).toBe(false)
    }
  })
  it('garde les vraies vidéos MP4, MOV et FLV, quelle que soit la taille de leur premier bloc', () => {
    const ok = [bytes([0, 0, 0, 0x18], 'ftypmp42'), bytes([0, 0, 1, 0], 'ftypisom'), bytes([0, 0, 0, 8], 'wide'), bytes([0, 0, 0, 8], 'free'),
      bytes([0, 0x12, 0x34, 0x56], 'moov'), bytes([0, 0, 0, 1], 'mdat'), bytes([0, 0, 0, 0], 'mdat'), bytes([0x1f, 0, 0, 0], 'mdat'), bytes('FLV', [1, 5])]
    for (const b of ok) {
      expect(ui.videoSignature(b), String(b.slice(0, 8))).toBe(true)
      expect(pc.videoSignature(b), String(b.slice(0, 8))).toBe(true)
    }
  })
  it('refuse les pages d\'erreur annoncées par le serveur', () => {
    for (const t of ['text/html', 'text/html; charset=utf-8', 'application/json', 'application/xml', 'text/plain', 'image/png', 'application/xhtml+xml']) {
      expect(ui.videoContentType(t), t).toBe(false)
      expect(pc.videoContentType(t), t).toBe(false)
    }
    for (const t of ['video/mp4', 'video/x-matroska', 'application/octet-stream', 'video/mp2t', '', null]) {
      expect(ui.videoContentType(t), String(t)).toBe(true)
      expect(pc.videoContentType(t), String(t)).toBe(true)
    }
  })
})

describe('Téléchargements : demandes vérifiées (PC = Android = iPad)', () => {
  it('accepte un film ou un épisode en format vidéo', () => {
    const ok = ui.checkDownload(req())
    expect(ok).toMatchObject({ kind: 'movie', streamId: '42', ext: 'mkv' })
    expect(pc.checkDownload(req())).toEqual(ok)
    expect(ui.downloadFileName(ok!)).toBe('movie-42-acc-1.mkv')
    expect(pc.downloadFileName(ok!)).toBe('movie-42-acc-1.mkv')
  })
  it('refuse les formats qui ne sont pas des vidéos, et les listes HLS', () => {
    for (const ext of ['exe', 'apk', 'sh', 'html', 'm3u8', 'zip', 'js', 'mkv.exe', '']) {
      expect(ui.checkDownload(req({ ext })), ext).toBeNull()
      expect(pc.checkDownload(req({ ext })), ext).toBeNull()
    }
  })
  it('refuse un identifiant qui pourrait sortir du dossier', () => {
    for (const streamId of ['../x', 'a/b', '..', 'a\\b', 'x.exe', '', 'a'.repeat(65)]) {
      expect(ui.checkDownload(req({ streamId })), streamId).toBeNull()
      expect(pc.checkDownload(req({ streamId })), streamId).toBeNull()
    }
    expect(ui.checkDownload({ ...req(), kind: 'live' as 'movie' })).toBeNull()
    expect(ui.checkDownload(req({ accountId: '../../x' }))).toBeNull()
  })
  it('nettoie les textes venus du serveur', () => {
    const r = req({ title: 'A\u0000B\nC'.padEnd(300, 'x'), image: 'javascript:alert(1)', subtitle: '  ' })
    for (const ok of [ui.checkDownload(r)!, pc.checkDownload(r)!]) {
      expect(ok.title).not.toMatch(/[\u0000-\u001f]/)
      expect(ok.title.length).toBe(200)
      expect(ok.image).toBeUndefined()
      expect(ok.subtitle).toBeUndefined()
    }
  })
  it('mêmes formats, mêmes limites partout', () => {
    expect(pc.DOWNLOAD_FORMATS).toEqual(ui.DOWNLOAD_FORMATS)
    expect(pc.DOWNLOAD_MAX_BYTES).toBe(ui.DOWNLOAD_MAX_BYTES)
    expect(pc.DOWNLOAD_MARGIN_BYTES).toBe(ui.DOWNLOAD_MARGIN_BYTES)
    expect(pc.SIGNATURE_BYTES).toBe(ui.SIGNATURE_BYTES)
    const java = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaDownloads.java')
    const swift = read('ios/App/App/NovaDownloads.swift')
    const list = ui.DOWNLOAD_FORMATS.map((f) => `"${f}"`).join(', ')
    expect(java).toContain(`Arrays.asList(${list})`)
    expect(swift).toContain(`["${ui.DOWNLOAD_FORMATS.join('", "')}"]`)
    expect(java).toContain('MAX_BYTES = 20L * 1024 * 1024 * 1024')
    expect(swift).toContain('novaDownloadMaxBytes: Int64 = 20 * 1024 * 1024 * 1024')
    expect(java).toContain('SIGNATURE_BYTES = 380')
    expect(swift).toContain('novaSignatureBytes = 380')
  })
  it('les signatures vidéo sont les mêmes sur Android et iPad', () => {
    const java = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaDownloads.java')
    const swift = read('ios/App/App/NovaDownloads.swift')
    for (const sig of ['"ftyp"', '"RIFF"', '"AVI "', '"moov"', '"mdat"']) {
      expect(java).toContain(sig)
      expect(swift).toContain(sig)
    }
    expect(java).toContain('0x1a, 0x45, 0xdf, 0xa3')
    expect(swift).toContain('0x1a, 0x45, 0xdf, 0xa3')
    expect(java).toContain('0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11')
    expect(swift).toContain('0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11')
  })
  it('place et taille', () => {
    const G = 1024 ** 3
    for (const f of [ui.spaceCheck, pc.spaceCheck]) {
      expect(f(2 * G, 0, 10 * G)).toBeNull()
      expect(f(2 * G, 0, 2.2 * G)).toBe('space')
      expect(f(2 * G, 1.9 * G, 1 * G)).toBeNull()
      expect(f(21 * G, 0, 100 * G)).toBe('size')
      expect(f(0, 0, 0.1 * G)).toBe('space')
      expect(f(0, 0, null)).toBeNull()
    }
  })
  it('un seul à la fois, et rien pendant une lecture', () => {
    const items = [{ state: 'queued', addedAt: 2 }, { state: 'queued', addedAt: 1 }, { state: 'done', addedAt: 0 }] as ui.DownloadItem[]
    expect(ui.nextDownload(items, false)?.addedAt).toBe(1)
    expect(pc.nextDownload(items, false)?.addedAt).toBe(1)
    expect(ui.nextDownload(items, true)).toBeNull()
    expect(ui.nextDownload([...items, { state: 'running', addedAt: 5 } as ui.DownloadItem], false)).toBeNull()
  })
})

describe('Android et iPad : lien et lecture du fichier téléchargé', () => {
  const account = { server: 'http://serveur.example:8080', username: 'moi', password: 'p@ss/word' }
  it('lien construit comme pour la lecture', () => {
    expect(downloadUrl(account, ui.checkDownload(req())!)).toBe('http://serveur.example:8080/movie/moi/p%40ss%2Fword/42.mkv')
    expect(downloadUrl(account, ui.checkDownload(req({ kind: 'episode', streamId: '7', ext: 'mp4' }))!)).toBe('http://serveur.example:8080/series/moi/p%40ss%2Fword/7.mp4')
    expect(() => downloadUrl(account, { ...req(), ext: 'exe' })).toThrow()
  })
  it('le lecteur natif reçoit l\'identifiant du téléchargement (films et épisodes, jamais le direct)', () => {
    const play = (kind: PlayRequest['kind']) => nativePlayOptions(account, { accountId: 'acc-1', kind, streamId: 42, ext: 'mkv', title: 'x', key: 'k', sid: 's' })
    expect(play('movie').localId).toBe('acc-1:movie:42')
    expect(play('episode').localId).toBe('acc-1:episode:42')
    expect(play('live').localId).toBeUndefined()
  })
  it('Android et iPad lisent le fichier trouvé par son identifiant, jamais un chemin venu de l\'interface', () => {
    const java = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaPlayerPlugin.java')
    expect(java).toMatch(/NovaDownloads\.get\(getContext\(\)\)\.localFile\(call\.getString\("localId"\)\)/)
    const swift = read('ios/App/App/NovaPlayer.swift')
    expect(swift).toMatch(/NovaDownloadStore\.shared\.localFile\(call\.getString\("localId"\)\)/)
    expect(swift).toContain('registerPluginInstance(NovaDownloadsPlugin())')
    expect(read('android/app/src/main/java/io/github/t4emo/novaiptv/MainActivity.java')).toContain('registerPlugin(NovaDownloadsPlugin.class)')
  })
  it('Android : service de téléchargement déclaré, lien vérifié et redirections contrôlées', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml')
    expect(manifest).toMatch(/android:name="\.DownloadService"\s+android:foregroundServiceType="dataSync"/)
    expect(manifest).toContain('android.permission.FOREGROUND_SERVICE_DATA_SYNC')
    const java = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaDownloads.java')
    expect(java).toContain('setInstanceFollowRedirects(false)')
    expect(java).toMatch(/if \(!urlMatches\(url, x\)\) continue;/)
    // la signature est vérifiée avant toute écriture
    expect(java.indexOf('if (!videoSignature(head, headLen)) throw new Stop("server");')).toBeLessThan(java.indexOf('for (byte[] p : pending) write(out, p, p.length);'))
    expect(java).toContain('for (byte[] p : pending) write(out, p, p.length);')
  })
  it('iPad : nouveau fichier bien ajouté au projet Xcode, identifiants uniques, réveil en arrière-plan', () => {
    const pbx = read('ios/App/App.xcodeproj/project.pbxproj')
    // fichier, compilation, groupe et liste des sources : quatre lignes
    expect(pbx.split('\n').filter((l) => l.includes('NovaDownloads.swift')).length).toBe(4)
    // chaque identifiant n'est défini qu'une fois
    const defs = [...pbx.matchAll(/^\t\t([0-9A-F]{24}) \/\*.*\*\/ = \{/gm)].map((m) => m[1])
    expect(new Set(defs).size).toBe(defs.length)
    expect(read('ios/App/App/AppDelegate.swift')).toContain('handleEventsForBackgroundURLSession')
    const swift = read('ios/App/App/NovaDownloads.swift')
    // redirections vérifiées avant d'être suivies : pendant l'essai ET pendant le téléchargement en arrière-plan
    expect(swift.match(/willPerformHTTPRedirection/g)?.length).toBe(2)
    // à la fin, l'adresse d'où vient vraiment le fichier est revérifiée avant de le garder
    expect(swift).toMatch(/if place != original && !checkedPlaces\.contains\(place\) && novaResolvesLocal\(h\) \{ ok = false \}/)
    expect(swift).toContain('isExcludedFromBackup = true')
    // le fichier reçu est revérifié avant d'être gardé
    expect(swift).toMatch(/ok = novaVideoSignature\(head\)/)
  })
})

// ---------------------------------------------------------------- moteur PC, avec un faux serveur
function engine(serve: (headers: Record<string, string>) => Response | null, opts: { free?: number; dir?: () => string; saved?: unknown } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-dl-'))
  let saved: unknown = opts.saved ?? []
  const events: ui.DownloadItem[][] = []
  const urls: string[] = []
  const d = pc.createDownloads({
    dir: opts.dir ?? dir,
    load: () => saved,
    save: (x: unknown) => { saved = x },
    account: () => ({ server: 'http://serveur.example:8080', username: 'moi', password: 'pw' }),
    streamUrl: (_a: unknown, kind: string, id: string, ext: string) => `http://serveur.example:8080/${kind}/moi/pw/${id}.${ext}`,
    guardedFetch: async (url: string, o: { headers?: Record<string, string> }) => { urls.push(url); return serve(o.headers || {}) },
    emit: (x: ui.DownloadItem[]) => events.push(x),
    freeSpace: async () => opts.free ?? 100 * 1024 ** 3,
    wait: () => new Promise(() => {}), // pas de nouvel essai pendant les tests
  })
  const settle = async (id: string, states: string[] = ['done', 'error', 'paused']) => {
    for (let i = 0; i < 200; i++) {
      const x = d.list().find((y) => y.id === id)
      if (x && states.includes(x.state)) return x
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('trop long')
  }
  return { d, dir, settle, urls, events, saved: () => saved }
}
const video = (body: Uint8Array, type = 'video/x-matroska', status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': type, 'content-length': String(body.length), ...extra } })
const ID = 'acc-1:movie:42'

describe('PC : téléchargement d\'un film', () => {
  it('garde une vraie vidéo, sous un nom choisi par Coco, et la donne au lecteur', async () => {
    const body = new Uint8Array(200_000); body.set(MKV)
    const { d, dir, settle } = engine(() => video(body))
    d.add([req()])
    const x = await settle(ID)
    expect(x.state).toBe('done')
    expect(fs.readdirSync(dir)).toEqual(['movie-42-acc-1.mkv'])
    expect(fs.statSync(path.join(dir, 'movie-42-acc-1.mkv')).size).toBe(200_000)
    expect(d.localFile('acc-1', 'movie', '42')).toBe(path.join(dir, 'movie-42-acc-1.mkv'))
    expect(d.localFile('acc-1', 'movie', '43')).toBeNull()
  })
  it('un programme déguisé en vidéo n\'est jamais écrit sur le disque', async () => {
    for (const fake of [EXE, HTML, ZIP, SH, ELF]) {
      const body = new Uint8Array(100_000); body.set(fake)
      const { d, dir, settle } = engine(() => video(body, 'video/mp4'))
      d.add([req()])
      const x = await settle(ID)
      expect(x).toMatchObject({ state: 'error', error: 'server', done: 0 })
      expect(fs.readdirSync(dir)).toEqual([])
      expect(d.localFile('acc-1', 'movie', '42')).toBeNull()
    }
  })
  it('un tout petit fichier qui n\'est pas une vidéo n\'est pas écrit non plus', async () => {
    const { d, dir, settle } = engine(() => video(new Uint8Array([0x4d, 0x5a, 1, 2]), 'video/mp4'))
    d.add([req()])
    expect((await settle(ID)).error).toBe('server')
    expect(fs.readdirSync(dir)).toEqual([])
  })
  it('refuse une page d\'erreur du serveur', async () => {
    const { d, dir, settle } = engine(() => video(HTML, 'text/html'))
    d.add([req()])
    expect((await settle(ID)).error).toBe('server')
    expect(fs.readdirSync(dir)).toEqual([])
  })
  it('refuse un fichier trop gros, ou s\'il manque de la place', async () => {
    const huge = engine(() => new Response(MKV, { headers: { 'content-type': 'video/x-matroska', 'content-length': String(21 * 1024 ** 3) } }))
    huge.d.add([req()])
    expect((await huge.settle(ID)).error).toBe('size')
    const full = engine(() => video(MKV), { free: 100 })
    full.d.add([req()])
    expect((await full.settle(ID)).error).toBe('space')
  })
  it('reprend là où il s\'était arrêté (Range), en revérifiant le début déjà reçu', async () => {
    const body = new Uint8Array(100_000); body.set(MP4)
    let asked = ''
    const { d, dir, settle } = engine((h) => {
      asked = h.Range || ''
      return h.Range ? video(body.subarray(40_000), 'video/mp4', 206) : video(body, 'video/mp4')
    })
    fs.writeFileSync(path.join(dir, 'movie-42-acc-1.mkv.part'), body.subarray(0, 40_000))
    d.add([req()])
    expect((await settle(ID)).state).toBe('done')
    expect(asked).toBe('bytes=40000-')
    expect(Buffer.compare(fs.readFileSync(path.join(dir, 'movie-42-acc-1.mkv')), Buffer.from(body))).toBe(0)
  })
  it('un début déjà reçu qui n\'est pas une vidéo est jeté', async () => {
    const { d, dir, settle, urls } = engine(() => video(MKV))
    const bad = new Uint8Array(1000); bad.set(EXE)
    fs.writeFileSync(path.join(dir, 'movie-42-acc-1.mkv.part'), bad)
    d.add([req()])
    expect((await settle(ID)).error).toBe('server')
    expect(urls).toEqual([]) // rien n'est même demandé au serveur
    expect(fs.readdirSync(dir)).toEqual([])
  })
  it('pause : affichée tout de suite, et plus rien n\'est écrit, même si la connexion continue d\'envoyer', async () => {
    // serveur qui envoie sans fin et une connexion qui ne se coupe pas toute seule
    let sent = 0
    const endless = () => new Response(new ReadableStream({
      async pull(c) {
        await new Promise((r) => setTimeout(r, 5))
        const b = new Uint8Array(16_384); if (sent === 0) b.set(MKV)
        sent += b.length
        c.enqueue(b)
      },
    }), { headers: { 'content-type': 'video/x-matroska' } })
    const { d, dir, settle } = engine(endless)
    d.add([req()])
    await settle(ID, ['running'])
    while (sent < 100_000) await new Promise((r) => setTimeout(r, 5))
    d.pause(ID)
    expect(d.list()[0].state).toBe('paused') // sans attendre la connexion
    await new Promise((r) => setTimeout(r, 100))
    const size = fs.statSync(path.join(dir, 'movie-42-acc-1.mkv.part')).size
    await new Promise((r) => setTimeout(r, 100))
    expect(fs.statSync(path.join(dir, 'movie-42-acc-1.mkv.part')).size).toBe(size)
    expect(d.list()[0].state).toBe('paused')
  })
  it('reprise demandée juste après la pause : elle n\'est pas perdue', async () => {
    const body = new Uint8Array(400_000); body.set(MKV)
    const slow = () => new Response(new ReadableStream({
      i: 0,
      async pull(this: { i: number }, c) {
        await new Promise((r) => setTimeout(r, 5))
        if (this.i >= body.length) return c.close()
        c.enqueue(body.subarray(this.i, this.i + 16_384)); this.i += 16_384
      },
    } as UnderlyingDefaultSource & { i: number }), { headers: { 'content-type': 'video/x-matroska', 'content-length': String(body.length) } })
    const { d, dir, settle } = engine(slow)
    d.add([req()])
    await settle(ID, ['running'])
    await new Promise((r) => setTimeout(r, 30))
    d.pause(ID)
    d.resume(ID)
    expect((await settle(ID, ['done', 'error'])).state).toBe('done')
    expect(fs.statSync(path.join(dir, 'movie-42-acc-1.mkv')).size).toBe(400_000)
  })
  it('pause et reprise sont aussi immédiates sur Android et iPad', () => {
    const java = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaDownloads.java')
    const swift = read('ios/App/App/NovaDownloads.swift')
    expect(java).toMatch(/boolean running = x\.state\.equals\("running"\);\s*x\.state = "paused";\s*changed\(true\);\s*if \(running\) stop\("pause"\);/)
    expect(java).toMatch(/"pause"\.equals\(reason\)\) \{ if \(x\.state\.equals\("running"\)\) x\.state = "paused"; \}/)
    expect(swift).toMatch(/let running = x\.state == "running"\s*x\.state = "paused"\s*self\.changed\(\)\s*if running \{ self\.stop\("pause"\) \}/)
    expect(swift).toMatch(/reason == "pause" \{\s*if x\.state == "running" \{ x\.state = "paused" \}/)
  })
  it('ignore les demandes refusées (format, identifiant)', () => {
    const { d } = engine(() => null)
    d.add([req({ ext: 'exe' }), req({ streamId: '../x' }), { kind: 'live' }])
    expect(d.list()).toEqual([])
  })
  it('attend pendant une lecture, puis reprend', async () => {
    const body = new Uint8Array(50_000); body.set(MKV)
    const { d, settle } = engine(() => video(body))
    d.hold(true)
    d.add([req()])
    await new Promise((r) => setTimeout(r, 50))
    expect(d.list()[0].state).toBe('queued')
    d.hold(false)
    expect((await settle(ID)).state).toBe('done')
  })
  it('supprimer efface le fichier', async () => {
    const body = new Uint8Array(50_000); body.set(MKV)
    const { d, dir, settle } = engine(() => video(body))
    d.add([req()])
    await settle(ID)
    await d.remove(ID)
    expect(d.list()).toEqual([])
    expect(fs.readdirSync(dir)).toEqual([])
  })
  it('redirection refusée (réseau local) : rien n\'est téléchargé', async () => {
    const { d, dir, settle } = engine(() => null) // guardedFetch renvoie null quand il refuse
    d.add([req()])
    expect((await settle(ID)).error).toBe('server')
    expect(fs.readdirSync(dir)).toEqual([])
  })
})

// envoie « total » octets par petits morceaux ; sans total : sans fin
const trickle = (first: Uint8Array, total = Infinity, headers: Record<string, string> = {}, status = 200) => {
  let sent = 0
  return new Response(new ReadableStream({
    async pull(c) {
      await new Promise((r) => setTimeout(r, 5))
      if (sent >= total) return c.close()
      const b = new Uint8Array(Math.min(16_384, total - sent)); if (sent === 0) b.set(first.subarray(0, b.length))
      sent += b.length
      c.enqueue(b)
    },
  }), { status, headers: { 'content-type': 'video/x-matroska', ...headers } })
}
const pauseMs = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('PC : un téléchargement qui se passe mal ne casse rien', () => {
  it('disque qui refuse l\'écriture : une erreur claire, et le suivant part quand même', async () => {
    const good = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-dl-ok-'))
    let current = ''
    const e = engine(() => trickle(MKV, 100_000), { dir: () => current })
    // le fichier en cours ne peut pas être créé : un dossier porte déjà son nom
    fs.mkdirSync(path.join(e.dir, 'movie-42-acc-1.mkv.part', 'x'), { recursive: true })
    current = e.dir
    e.d.add([req()])
    current = good
    e.d.add([req({ streamId: '43' })])
    expect(await e.settle(ID)).toMatchObject({ state: 'error', error: 'disk' })
    expect((await e.settle('acc-1:movie:43')).state).toBe('done')
  })
  it.skipIf(!fs.existsSync('/dev/full'))('disque plein pendant le téléchargement : « pas assez de place », et la file continue', async () => {
    const e = engine(() => trickle(MKV, 400_000))
    fs.symlinkSync('/dev/full', path.join(e.dir, 'movie-42-acc-1.mkv.part'))
    e.d.add([req(), req({ streamId: '43' })])
    expect(await e.settle(ID)).toMatchObject({ state: 'error', error: 'space' })
    expect((await e.settle('acc-1:movie:43')).state).toBe('done')
  })
  it('deux profils qui téléchargent le même numéro gardent chacun leur film', async () => {
    const a = new Uint8Array(20_000); a.set(MKV)
    const b = new Uint8Array(30_000); b.set(MKV)
    const bodies = [a, b]
    const e = engine(() => video(bodies.shift()!))
    e.d.add([req()])
    await e.settle(ID)
    e.d.add([req({ accountId: 'acc-2' })])
    await e.settle('acc-2:movie:42')
    expect(fs.statSync(e.d.localFile('acc-1', 'movie', '42')!).size).toBe(20_000)
    expect(fs.statSync(e.d.localFile('acc-2', 'movie', '42')!).size).toBe(30_000)
    await e.d.remove('acc-2:movie:42')
    expect(fs.statSync(e.d.localFile('acc-1', 'movie', '42')!).size).toBe(20_000)
  })
  it('les films téléchargés avec une ancienne version sont retrouvés sous leur ancien nom', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-dl-old-'))
    fs.writeFileSync(path.join(dir, 'movie-42.mkv'), MKV)
    const saved = [{ ...req(), id: ID, state: 'done', done: 400, size: 400, addedAt: 1, dir }]
    expect(engine(() => null, { saved }).d.localFile('acc-1', 'movie', '42')).toBe(path.join(dir, 'movie-42.mkv'))
    // un nom enregistré inattendu n'est jamais suivi
    const bad = engine(() => null, { saved: [{ ...saved[0], file: '../../secret' }] })
    expect(bad.d.localFile('acc-1', 'movie', '42')).toBe(path.join(dir, 'movie-42.mkv'))
  })
  it('refus passager du serveur à la reprise : ce qui est déjà reçu est gardé', async () => {
    const part = new Uint8Array(40_000); part.set(MKV)
    const refusals: [string, () => Response | null][] = [
      ['refused', () => new Response('non', { status: 403 })],
      ['server', () => video(HTML, 'text/html')],
      ['server', () => null],
    ]
    for (const [error, answer] of refusals) {
      const e = engine(answer)
      fs.writeFileSync(path.join(e.dir, 'movie-42-acc-1.mkv.part'), part)
      e.d.add([req()])
      expect(await e.settle(ID)).toMatchObject({ state: 'error', error })
      expect(fs.statSync(path.join(e.dir, 'movie-42-acc-1.mkv.part')).size).toBe(40_000)
    }
  })
  it('après un refus, « Reprendre » continue au même endroit', async () => {
    const body = new Uint8Array(100_000); body.set(MKV); body.fill(7, 1000)
    let n = 0
    const e = engine((h) => (n++ ? video(body.subarray(40_000), 'video/x-matroska', 206, { 'content-range': 'bytes 40000-99999/100000' }) : new Response('non', { status: h.Range ? 403 : 500 })))
    fs.writeFileSync(path.join(e.dir, 'movie-42-acc-1.mkv.part'), body.subarray(0, 40_000))
    e.d.add([req()])
    await e.settle(ID)
    e.d.resume(ID)
    expect((await e.settle(ID, ['done'])).state).toBe('done')
    expect(Buffer.compare(fs.readFileSync(path.join(e.dir, 'movie-42-acc-1.mkv')), Buffer.from(body))).toBe(0)
  })
  it('serveur qui recommence au début au lieu de reprendre : le film n\'est pas abîmé', async () => {
    const body = new Uint8Array(100_000); body.set(MKV); body.fill(7, 1000)
    const e = engine(() => video(body, 'video/x-matroska', 206, { 'content-range': 'bytes 0-99999/100000' }))
    fs.writeFileSync(path.join(e.dir, 'movie-42-acc-1.mkv.part'), body.subarray(0, 40_000))
    e.d.add([req()])
    expect((await e.settle(ID)).state).toBe('done')
    expect(Buffer.compare(fs.readFileSync(path.join(e.dir, 'movie-42-acc-1.mkv')), Buffer.from(body))).toBe(0)
  })
  it('film remplacé sur le serveur depuis la pause : les deux morceaux ne sont pas collés', async () => {
    const body = new Uint8Array(100_000); body.set(MKV)
    const e = engine(() => video(body.subarray(40_000), 'video/x-matroska', 206, { 'content-range': 'bytes 40000-99999/100000' }),
      { saved: [{ ...req(), id: ID, state: 'paused', done: 40_000, size: 250_000, addedAt: 1, file: 'movie-42-acc-1.mkv' }] })
    fs.writeFileSync(path.join(e.dir, 'movie-42-acc-1.mkv.part'), body.subarray(0, 40_000))
    e.d.resume(ID)
    expect((await e.settle(ID)).state).not.toBe('done')
    expect(fs.readdirSync(e.dir)).toEqual([])
  })
  it('pause, puis film lancé aussitôt : le téléchargement reste en pause après le film', async () => {
    const e = engine(() => trickle(MKV))
    e.d.add([req()])
    await e.settle(ID, ['running'])
    await pauseMs(60)
    e.d.pause(ID)
    e.d.hold(true)
    await pauseMs(100)
    expect(e.d.list()[0].state).toBe('paused')
    e.d.hold(false)
    await pauseMs(50)
    expect(e.d.list()[0].state).toBe('paused')
  })
  it('un film lancé pendant un téléchargement en cours le met bien en attente', async () => {
    const e = engine(() => trickle(MKV))
    e.d.add([req()])
    await e.settle(ID, ['running'])
    await pauseMs(60)
    e.d.hold(true)
    await pauseMs(100)
    expect(e.d.list()[0].state).toBe('queued')
  })
})

describe('Téléchargements : mêmes protections sur Android et iPad', () => {
  const java = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaDownloads.java')
  const swift = read('ios/App/App/NovaDownloads.swift')
  it('le nom du fichier contient le profil, et un nom enregistré inattendu est ignoré', () => {
    expect(java).toContain('return x.kind + "-" + x.streamId + "-" + x.accountId.substring(0, Math.min(8, x.accountId.length())) + "." + x.ext;')
    expect(java).toContain('x.file = newName(x).equals(o.optString("file", "")) ? newName(x) : null;')
    expect(swift).toContain('"\\(kind)-\\(streamId)-\\(accountId.prefix(8)).\\(ext)"')
    expect(swift).toContain('x.file = raw.file == x.newName ? x.newName : nil')
  })
  it('une pause n\'est pas annulée par un film lancé aussitôt', () => {
    expect(java).toMatch(/"hold"\.equals\(reason\)\) \{ if \(x\.state\.equals\("running"\)\) x\.state = "queued"; \}/)
    expect(swift).toMatch(/reason == "hold" \{\s*if x\.state == "running" \{ x\.state = "queued" \}/)
  })
  it('un refus du serveur n\'efface pas ce qui est déjà reçu', () => {
    expect(java).toContain('throw new Stop(status >= 500 || status == 429 ? "network" : "refused");')
    expect(java).toContain('if (discard) { part.delete(); x.done = 0; }')
    expect(swift).toContain('"refused"')
  })
  it('mêmes règles pour les signatures piégées', () => {
    for (const src of [java, swift]) expect(src).toMatch(/0x46, 0x4c, 0x56, 0x01/)
    expect(java).toContain('static boolean box(')
    expect(swift).toContain('func box(')
  })
  it('Android : la reprise vérifie l\'endroit annoncé par le serveur, et le disque a son propre message', () => {
    expect(java).toContain('c.getHeaderField("Content-Range")')
    expect(java).toContain('"disk"')
  })
})

describe('Téléchargements : vitesse et temps restant affichés', () => {
  it('vitesse mesurée sur quelques secondes', () => {
    expect(ui.downloadRate([])).toBeNull()
    expect(ui.downloadRate([{ t: 0, done: 0 }, { t: 1000, done: 500 }])).toBeNull() // trop tôt
    expect(ui.downloadRate([{ t: 0, done: 0 }, { t: 10_000, done: 5_600_000 }])).toBe(560_000)
  })
  it('temps restant lisible, en français et en anglais', () => {
    expect(ui.formatDuration(30)).toBe('< 1 min')
    expect(ui.formatDuration(12 * 60)).toBe('12 min')
    expect(ui.formatDuration(86 * 60)).toBe('1 h 26')
    expect(ui.formatDuration(61 * 60, 'en')).toBe('1 h 01 min')
  })
  it('film lent (0,54 Mo/s, 3,7 Go) : la vitesse et le temps restant se voient, même si le pourcentage bouge peu', () => {
    const MB = 1024 * 1024
    const x = { id: 'a:movie:1', state: 'running', done: 880 * MB, size: 3790 * MB } as ui.DownloadItem
    ui.noteProgress([x], 0)
    ui.noteProgress([{ ...x, done: x.done + 5.4 * MB }], 10_000)
    const v = ui.downloadSpeed({ ...x, done: x.done + 5.4 * MB })!
    expect(v.rate / MB).toBeCloseTo(0.54, 2)
    expect(Math.round(v.left! / 60)).toBe(90)
    // en pause : plus de vitesse, et les mesures sont oubliées
    ui.noteProgress([{ ...x, state: 'paused' }], 20_000)
    expect(ui.downloadSpeed(x)).toBeNull()
  })
  it('un fichier qui repart de zéro remet la vitesse à zéro', () => {
    const x = { id: 'a:movie:2', state: 'running', done: 100, size: 1000 } as ui.DownloadItem
    ui.noteProgress([{ ...x, done: 900_000 }], 0)
    ui.noteProgress([{ ...x, done: 100 }], 5000)
    expect(ui.downloadSpeed(x)).toBeNull()
  })
})

describe('PC : choix du dossier des téléchargements', () => {
  const mkv = () => { const b = new Uint8Array(20_000); b.set(MKV); return b }
  it('les nouveaux téléchargements vont dans le dossier choisi, les anciens restent où ils sont', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-dl-autre-'))
    let current = ''
    const e = engine(() => video(mkv()), { dir: () => current })
    current = e.dir
    e.d.add([req()])
    await e.settle(ID)
    current = other // l'utilisateur choisit un autre disque
    e.d.add([req({ streamId: '43' })])
    await e.settle('acc-1:movie:43')
    expect(fs.readdirSync(e.dir)).toEqual(['movie-42-acc-1.mkv'])
    expect(fs.readdirSync(other)).toEqual(['movie-43-acc-1.mkv'])
    expect(e.d.localFile('acc-1', 'movie', '42')).toBe(path.join(e.dir, 'movie-42-acc-1.mkv'))
    expect(e.d.localFile('acc-1', 'movie', '43')).toBe(path.join(other, 'movie-43-acc-1.mkv'))
    // après un redémarrage, chacun est retrouvé dans son dossier
    const again = engine(() => null, { dir: () => current, saved: e.saved() })
    expect(again.d.list().map((x) => x.state)).toEqual(['done', 'done'])
    expect(again.d.localFile('acc-1', 'movie', '42')).toBe(path.join(e.dir, 'movie-42-acc-1.mkv'))
  })
  it('un dossier enregistré abîmé ou relatif est remplacé par le dossier courant', () => {
    expect(pc.validDir('relatif/films')).toBeNull()
    expect(pc.validDir('/films\0x')).toBeNull()
    expect(pc.validDir(42)).toBeNull()
    expect(pc.validDir(path.join(os.tmpdir(), 'a', '..', 'b'))).toBe(path.join(os.tmpdir(), 'b'))
    const e = engine(() => null, { saved: [{ ...req(), id: ID, state: 'paused', done: 0, size: 0, addedAt: 1, dir: '../../etc' }] })
    expect(e.d.list()[0].dir).toBe(e.dir)
  })
  it('le dossier se choisit seulement par la fenêtre du système ; l\'interface ne peut pas l\'écrire elle-même', () => {
    const main = read('electron/main.cjs')
    expect(main).toMatch(/dialog\.showOpenDialog/)
    expect(main).toContain("const ENGINE_KEYS = new Set(['downloads', 'downloadsDir'])")
    expect(main).toContain("ipcMain2.handle('store:get', (_e, key) => kv.get(userKey(key)))")
    expect(main).toContain("ipcMain2.handle('store:set', (_e, key, value) => kv.set(userKey(key), value))")
    // essai d'écriture avant d'accepter le dossier
    expect(main).toMatch(/if \(!\(await canWrite\(dir\)\)\) return/)
    expect(read('electron/preload.cjs')).not.toMatch(/chooseFolder: \(\w/) // aucun chemin passé par l'interface
  })
})
