// Langue des parties natives (lecteurs PC, Android, iPad et messages du moteur PC) : français ou anglais.
// Chaque texte existe dans les deux langues, et la langue de l'interface arrive bien jusqu'aux lecteurs.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nodeRequire } from './fakeElectron'
import { freshRequire, installFakeMpv, type Emitted, type MpvWorld } from './fakeMpv'

const root = path.join(__dirname, '..', '..')
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8')

interface I18n {
  t(key: string, vars?: unknown[], lang?: string): string
  setLang(lang: string): string
  getLang(): string
  valid(lang: unknown): string | null
  fromLocale(locale: string): string
  MESSAGES: Record<string, Record<string, string>>
}
const i18n = nodeRequire('../../electron/i18n.cjs') as I18n

/** Clés d'une table Lua `fr = { … }` / `en = { … }` (dans `local T = { … }`). */
function luaTable(src: string, lang: string): string[] {
  const block = /local T = \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? ''
  const part = new RegExp(`\\n  ${lang} = \\{([\\s\\S]*?)\\n  \\},`).exec(block)?.[1] ?? ''
  return [...part.matchAll(/(\w+) = '/g)].map((m) => m[1])
}
/** Clés d'une table Swift `"fr": [ … ]` dans NovaText.table. */
function swiftTable(src: string, lang: string): string[] {
  const block = src.slice(src.indexOf('static let table'))
  const part = new RegExp(`"${lang}": \\[([\\s\\S]*?)\\n        \\],`).exec(block)?.[1] ?? ''
  return [...part.matchAll(/"(\w+)": "/g)].map((m) => m[1])
}
const xmlKeys = (src: string, translatable = true) =>
  [...src.matchAll(/<string name="(\w+)"( translatable="false")?>/g)].filter((m) => !translatable || !m[2]).map((m) => m[1])
const dupes = (keys: string[]) => keys.filter((k, i) => keys.indexOf(k) !== i)

describe('Textes en français et en anglais : mêmes clés partout', () => {
  it('moteur PC (electron/i18n.cjs)', () => {
    const fr = Object.keys(i18n.MESSAGES.fr), en = Object.keys(i18n.MESSAGES.en)
    expect(fr.length).toBeGreaterThan(20)
    expect(en.sort()).toEqual(fr.sort())
  })

  it('lecteur PC (nova-osc.lua)', () => {
    const src = read('electron/mpv/nova-osc.lua')
    const fr = luaTable(src, 'fr'), en = luaTable(src, 'en')
    expect(fr).toContain('next')
    expect(fr).toContain('lang_de')
    expect(dupes(fr)).toEqual([])
    expect(dupes(en)).toEqual([])
    expect([...en].sort()).toEqual([...fr].sort())
    // toutes les clés utilisées existent
    for (const m of src.matchAll(/\bL\('(\w+)'\)/g)) expect(fr).toContain(m[1])
  })

  it('Android (values/strings.xml et values-fr/strings.xml)', () => {
    const en = xmlKeys(read('android/app/src/main/res/values/strings.xml'))
    const fr = xmlKeys(read('android/app/src/main/res/values-fr/strings.xml'))
    expect(en).toContain('player_next')
    expect(dupes(en)).toEqual([])
    expect(dupes(fr)).toEqual([])
    expect([...fr].sort()).toEqual([...en].sort())
    // toutes les clés utilisées dans le code Java existent
    const java = ['PlayerActivity', 'CastService', 'NovaPlayerPlugin', 'NovaKeychainPlugin']
      .map((f) => read(`android/app/src/main/java/io/github/t4emo/novaiptv/${f}.java`)).join('\n')
    for (const m of java.matchAll(/R\.string\.(\w+)/g)) expect(en).toContain(m[1])
  })

  it('iPad (NovaText.table dans NovaVLCPlayer.swift)', () => {
    const src = read('ios/App/App/NovaVLCPlayer.swift')
    const fr = swiftTable(src, 'fr'), en = swiftTable(src, 'en')
    expect(fr).toContain('next')
    // une clé en double dans un dictionnaire Swift ferait planter l'app au lancement
    expect(dupes(fr)).toEqual([])
    expect(dupes(en)).toEqual([])
    expect([...en].sort()).toEqual([...fr].sort())
    const code = src + read('ios/App/App/NovaPlayer.swift')
    for (const m of code.matchAll(/\bL\("(\w+)"/g)) expect(fr).toContain(m[1])
    // noms des langues des pistes : chaque clé visée existe, sans doublon dans le dictionnaire
    const langs = /let langs: \[String: String\] = \[([\s\S]*?)\n {4}\]/.exec(src)?.[1] ?? ''
    const codes = [...langs.matchAll(/"(\w+)": "(\w+)"/g)]
    expect(codes.length).toBeGreaterThan(30)
    expect(dupes(codes.map((m) => m[1]))).toEqual([])
    for (const m of codes) expect(fr).toContain(m[2])
  })

  it('mêmes langues de pistes sur les trois lecteurs', () => {
    const lua = luaTable(read('electron/mpv/nova-osc.lua'), 'en').filter((k) => k.startsWith('lang_'))
    const android = xmlKeys(read('android/app/src/main/res/values/strings.xml')).filter((k) => k.startsWith('lang_'))
    const swift = swiftTable(read('ios/App/App/NovaVLCPlayer.swift'), 'en').filter((k) => k.startsWith('lang_'))
    expect(android.sort()).toEqual(lua.sort())
    expect(swift.sort()).toEqual(lua.sort())
  })
})

describe('Moteur PC : langue des messages', () => {
  afterEach(() => i18n.setLang('fr'))

  it('fr ou en seulement ; langue de l’ordinateur par défaut', () => {
    expect(i18n.valid('en')).toBe('en')
    expect(i18n.valid('de')).toBeNull()
    expect(() => i18n.setLang('de')).toThrow()
    expect(i18n.fromLocale('fr-FR')).toBe('fr')
    expect(i18n.fromLocale('fr')).toBe('fr')
    expect(i18n.fromLocale('en-US')).toBe('en')
    expect(i18n.fromLocale('de')).toBe('en')
    expect(i18n.fromLocale('')).toBe('en')
  })

  it('erreurs de xtream.cjs en anglais après setLang("en")', async () => {
    const xtream = nodeRequire('../../electron/xtream.cjs') as { normalizeServer(s: string): string; streamUrl(a: object, k: string, id: string): string; call(a: object, action: string): Promise<unknown> }
    expect(() => xtream.normalizeServer('ftp://x')).toThrow('Adresse invalide')
    i18n.setLang('en')
    expect(() => xtream.normalizeServer('ftp://x')).toThrow('Invalid address')
    expect(() => xtream.streamUrl({ server: 'http://a', username: 'u', password: 'p' }, 'zzz', '1')).toThrow('Unknown stream type')
    await expect(xtream.call({ server: 'http://a', username: 'u', password: 'p' }, 'delete_everything')).rejects.toThrow('Action refused: delete_everything')
  })

  it('valeurs dans les messages', () => {
    expect(i18n.t('serverError', [503], 'en')).toBe('Server error (503)')
    expect(i18n.t('serverError', [503], 'fr')).toBe('Erreur du serveur (503)')
  })
})

// ---------- processus principal (main.cjs) avec un faux Electron ----------
interface MainWorld { handlers: Record<string, (...a: unknown[]) => unknown>; ready: () => void; kv: Record<string, unknown> }
function loadMain(locale: string, saved: Record<string, unknown> = {}): MainWorld {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-test-'))
  if (Object.keys(saved).length) fs.writeFileSync(path.join(dir, 'userdata.json'), JSON.stringify(saved))
  const handlers: MainWorld['handlers'] = {}
  let ready = () => {}
  const noop = () => {}
  const webContents = { on: noop, send: noop, setZoomFactor: noop, setVisualZoomLevelLimits: noop }
  class BrowserWindow {
    webContents = webContents
    static getAllWindows() { return [] }
    once = noop; on = noop; loadURL = noop; show = noop
    getContentSize() { return [1600, 900] }
    isDestroyed() { return false }
  }
  const electron = {
    app: {
      isPackaged: true, getPath: () => dir, setPath: noop, setName: noop, getLocale: () => locale,
      requestSingleInstanceLock: () => true, hasSingleInstanceLock: () => true, on: noop, quit: noop,
      whenReady: () => ({ then: (cb: () => void) => { ready = cb } }),
    },
    BrowserWindow,
    // appels venus de l'interface de Coco IPTV (app://nova) ; un autre expéditeur est refusé (voir plus bas)
    ipcMain: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => { handlers[ch] = (e: unknown, ...a: unknown[]) => fn(e ?? { senderFrame: { url: 'app://nova/index.html' } }, ...a) } },
    protocol: { registerSchemesAsPrivileged: noop, handle: noop },
    session: { defaultSession: { setPermissionRequestHandler: noop, setPermissionCheckHandler: noop, setDevicePermissionHandler: noop, webRequest: { onBeforeRequest: noop } } },
    shell: { openExternal: noop },
    net: { fetch: noop },
    safeStorage: {
      isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
      encryptString: (s: string) => Buffer.from(s, 'utf8'), decryptString: (b: Buffer) => Buffer.from(b).toString('utf8'),
    },
  }
  const electronPath = nodeRequire.resolve('electron')
  nodeRequire.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: electron } as never
  for (const f of ['main', 'store', 'xtream', 'tmdb', 'player']) delete nodeRequire.cache[nodeRequire.resolve(`../../electron/${f}.cjs`)]
  nodeRequire('../../electron/main.cjs')
  return { handlers, ready: () => ready(), kv: saved }
}

describe('Moteur PC : processus principal', () => {
  afterEach(() => i18n.setLang('fr'))

  it('ordinateur en anglais : messages en anglais dès le démarrage', async () => {
    const w = loadMain('en-US')
    w.ready()
    expect(i18n.getLang()).toBe('en')
    await expect(Promise.resolve().then(() => w.handlers['accounts:login'](null, { server: 'a.example', username: '', password: '' }))).rejects.toThrow('Username and password required')
    await expect(Promise.resolve().then(() => w.handlers['xtream:call'](null, 'x', 'drop_all', {}))).rejects.toThrow('Action refused')
  })

  it('ordinateur en français, puis l’interface passe en anglais (app:setLang), puis revient', async () => {
    const w = loadMain('fr-FR')
    w.ready()
    expect(i18n.getLang()).toBe('fr')
    await expect(Promise.resolve().then(() => w.handlers['open:link'](null, 'nope'))).rejects.toThrow('Lien inconnu')
    // une page qui ne serait pas l'interface de Coco IPTV ne peut pas appeler le moteur
    expect(() => w.handlers['app:setLang']({ senderFrame: { url: 'https://evil.example/' } }, 'en')).toThrow('forbidden')
    expect(w.handlers['app:setLang'](null, 'en')).toBe('en')
    await expect(Promise.resolve().then(() => w.handlers['open:link'](null, 'nope'))).rejects.toThrow('Unknown link')
    await expect(Promise.resolve().then(() => w.handlers['open:trailer'](null, '../x'))).rejects.toThrow('Invalid trailer')
    // valeur invalide : ignorée
    expect(w.handlers['app:setLang'](null, 'de')).toBe('en')
    expect(w.handlers['app:setLang'](null, 'fr')).toBe('fr')
    await expect(Promise.resolve().then(() => w.handlers['open:link'](null, 'nope'))).rejects.toThrow('Lien inconnu')
  })

  it('langue choisie retenue d’un lancement à l’autre (avant l’appel de l’interface)', () => {
    const w = loadMain('fr-FR', { uiLang: 'en' })
    w.ready()
    expect(i18n.getLang()).toBe('en')
  })

  it('preload : setUiLang exposé à l’interface', () => {
    expect(read('electron/preload.cjs')).toContain("setUiLang: (lang) => ipcRenderer.invoke('app:setLang', lang)")
  })
})

// ---------- lecteur PC : langue transmise à mpv ----------
interface Player { play(o: object, emit: (e: string, d: Record<string, unknown>) => void): unknown }
describe('Lecteur PC : langue transmise à mpv (nova-lang)', () => {
  let world: MpvWorld
  let player: Player
  let emitted: Emitted[]
  const emit = (event: string, data: Record<string, unknown>) => { emitted.push({ event, data }) }
  const ep = (n: number, lang?: string) => ({
    url: `http://serveur.example/series/moi/mdp/${n}.mkv`, title: `Ep ${n}`, key: `ep${n}`, sid: `sid${n}`,
    ui: { subtitle: '', hasNext: true, ...(lang ? { lang } : {}) }, prefs: {},
  })
  const langArg = () => world.procs.at(-1)!.args.find((a) => a.startsWith('--script-opts-append=nova-lang='))

  beforeEach(() => {
    vi.useFakeTimers()
    emitted = []
    world = installFakeMpv({ platform: 'linux' })
    player = freshRequire<Player>('../../electron/player.cjs')
  })
  afterEach(() => {
    world.restore()
    vi.clearAllTimers()
    vi.useRealTimers()
    i18n.setLang('fr')
  })

  it('en', () => {
    player.play(ep(1, 'en'), emit)
    expect(langArg()).toBe('--script-opts-append=nova-lang=en')
  })

  it('fr', () => {
    player.play(ep(1, 'fr'), emit)
    expect(langArg()).toBe('--script-opts-append=nova-lang=fr')
  })

  it('absente ou invalide : la langue du moteur (setLang)', () => {
    player.play(ep(1, 'xx; rm'), emit)
    expect(langArg()).toBe('--script-opts-append=nova-lang=fr')
    i18n.setLang('en')
    player = freshRequire<Player>('../../electron/player.cjs')
    player.play(ep(2), emit)
    expect(langArg()).toBe('--script-opts-append=nova-lang=en')
  })

  it('épisode suivant dans le même mpv : langue renvoyée, erreurs dans cette langue', () => {
    player.play(ep(1, 'fr'), emit)
    vi.advanceTimersByTime(200)
    const sock = world.sockets.at(-1)!
    sock.emit('connect')
    sock.feed({ event: 'client-message', args: ['nova-next'] })
    sock.written = []
    player.play(ep(2, 'en'), emit)
    expect(sock.commands()).toContainEqual(['change-list', 'script-opts', 'append', 'nova-lang=en'])
    sock.feed({ event: 'end-file', reason: 'error' })
    expect(emitted.filter((e) => e.event === 'player:error').map((e) => e.data.message)).toEqual([
      'Unable to play this stream: it may be unavailable, or your subscription is already in use on another device.',
    ])
  })

  it('erreurs de lancement en anglais', () => {
    expect(() => player.play({ ...ep(1, 'en'), url: 'file:///etc/passwd' }, emit)).toThrow('Playback link refused')
    player.play(ep(1, 'en'), emit)
    world.procs[0].emit('error', new Error('ENOENT'))
    expect(emitted.find((e) => e.event === 'player:error')?.data.message).toBe('Unable to start mpv: ENOENT')
  })
})
