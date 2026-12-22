// PC : lecteur mpv piloté par son tube de commande, avec un FAUX mpv (aucun vrai lecteur lancé).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshRequire, installFakeMpv, type Emitted, type FakeProc, type FakeSocket, type MpvWorld } from './fakeMpv'

interface PlayOpts {
  wid?: unknown; screens?: unknown
  url: string; title?: string; startAt?: number; key?: string; sid?: string; volume?: number; auto?: boolean
  prefs?: { engine?: string; slang?: string; alang?: string; subScale?: number; autoNext?: boolean }
  ui?: { subtitle?: string; live?: boolean; hasNext?: boolean }
}
interface Player {
  play(o: PlayOpts, emit: (event: string, data: Record<string, unknown>) => void): { engine: string; skipped?: boolean; embedded?: boolean }
  stop(now?: boolean): void
  hasFontsDir(versionText: string): boolean
}

const WAIT_NEXT = 15000
const PLAY_FAILED = 'Impossible de lire ce flux : il est peut-être indisponible, ou ton abonnement est déjà utilisé sur un autre appareil.'

let world: MpvWorld
let player: Player
let emitted: Emitted[]
const emit = (event: string, data: Record<string, unknown>) => { emitted.push({ event, data }) }
const events = (name: string) => emitted.filter((e) => e.event === name).map((e) => e.data)

const ep = (n: number, extra: Partial<PlayOpts> = {}): PlayOpts => ({
  url: `http://serveur.example/series/moi/mdp/${n}.mkv`, title: `Épisode ${n}`, key: `ep${n}`, sid: `sid${n}`,
  ui: { subtitle: `S1 · É${n}`, hasNext: true }, prefs: {}, ...extra,
})

function load(platform?: NodeJS.Platform, exists?: (p: string) => boolean) {
  world = installFakeMpv({ platform, exists })
  player = freshRequire<Player>('../../electron/player.cjs')
}

/** play() puis connexion au tube de commande (200 ms plus tard) */
function start(o: PlayOpts): { proc: FakeProc; sock: FakeSocket } {
  player.play(o, emit)
  const proc = world.procs.at(-1)!
  vi.advanceTimersByTime(200)
  const sock = world.sockets.at(-1)!
  sock.emit('connect')
  return { proc, sock }
}
const novaNext = (sock: FakeSocket) => sock.feed({ event: 'client-message', args: ['nova-next'] })
const argOf = (proc: FakeProc, name: string) => proc.args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)

beforeEach(() => {
  vi.useFakeTimers()
  emitted = []
})
afterEach(() => {
  world?.restore()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('PC : lancement de mpv', () => {
  beforeEach(() => load('linux'))

  it('arguments verrouillés, mpv reste ouvert (--idle=yes), interface Coco IPTV chargée', () => {
    const r = player.play(ep(1, { startAt: 125.7, volume: 140 }), emit)
    expect(r).toEqual({ engine: 'mpv', embedded: false })
    expect(world.procs).toHaveLength(1)
    const p = world.procs[0]
    expect(p.cmd).toBe('mpv')
    expect(p.opts).toMatchObject({ stdio: 'ignore' })
    for (const a of ['--no-config', '--load-scripts=no', '--ytdl=no', '--idle=yes', '--keep-open=no', '--osc=no'])
      expect(p.args).toContain(a)
    expect(argOf(p, 'script')).toMatch(/electron[\\/]mpv[\\/]nova-osc\.lua$/)
    // tube dans un dossier privé au nom imprévisible
    expect(argOf(p, 'input-ipc-server')).toMatch(/nova-mpv-test\d+[\\/]mpv\.sock$/)
    expect(argOf(p, 'start')).toBeUndefined() // envoyé par le tube, avec la vidéo
    expect(argOf(p, 'volume')).toBe('100') // borné à 100
    expect(p.args.filter((a) => a.startsWith('--script-opts-append='))).toEqual([
      '--script-opts-append=nova-subtitle=S1 · É1', '--script-opts-append=nova-live=no',
      '--script-opts-append=nova-next=yes', '--script-opts-append=nova-autonext=yes',
      '--script-opts-append=nova-lang=fr',
    ])
    // le lien (qui contient le mot de passe) n'est jamais en argument : invisible dans la liste des processus
    expect(p.args.join(' ')).not.toContain('serveur.example')
    expect(p.args).not.toContain('--')
  })

  it('la vidéo est envoyée par le tube une fois connecté : aucun message de mpv ne peut être manqué', () => {
    const { sock } = start(ep(1, { startAt: 125.7 }))
    expect(sock.commands().slice(4)).toEqual([
      ['set_property', 'start', '125'],
      ['loadfile', 'http://serveur.example/series/moi/mdp/1.mkv', 'replace'],
    ])
    // erreur de lecture immédiate : signalée, mpv fermé (il ne reste pas ouvert sur l'écran noir)
    sock.feed({ event: 'end-file', reason: 'error' })
    expect(events('player:error')).toEqual([{ sid: 'sid1', key: 'ep1', message: PLAY_FAILED }])
    expect(sock.commands().at(-1)).toEqual(['quit'])
  })

  it('mpv ne répond jamais sur son tube : fermé au bout des essais, avec un message', () => {
    player.play(ep(1), emit)
    vi.advanceTimersByTime(200)
    for (let i = 0; i < 41; i++) { world.sockets.at(-1)!.emit('error', new Error('ENOENT')); vi.advanceTimersByTime(150) }
    const proc = world.procs[0]
    expect(proc.kills).toBe(1)
    proc.exit(null)
    expect(events('player:error')).toEqual([{ sid: 'sid1', key: 'ep1', message: 'Le lecteur mpv ne répond pas.' }])
    expect(events('player:exit')).toHaveLength(1)
  })

  it('titre et sous-titre nettoyés : ni retour à la ligne, ni « $ » (pas d’injection d’options ou de propriétés)', () => {
    player.play(ep(1, { title: 'Mal\nveillant ${path} --fs\r--x', ui: { subtitle: 'a\nnova-live=yes' } }), emit)
    const p = world.procs[0]
    expect(argOf(p, 'title')).toBe('Mal veillant {path} --fs --x')
    expect(argOf(p, 'force-media-title')).toBe('Mal veillant {path} --fs --x')
    expect(p.args).toContain('--script-opts-append=nova-subtitle=a nova-live=yes')
    expect(p.args.filter((a) => a === '--fs')).toHaveLength(1) // seulement le nôtre
    expect(argOf(p, 'title')!.length).toBeLessThanOrEqual(200)
  })

  it('langues et taille des sous-titres invalides remplacées par les valeurs par défaut', () => {
    player.play(ep(1, { prefs: { slang: 'fr;rm -rf', alang: 'en', subScale: 99 } }), emit)
    const p = world.procs[0]
    expect(argOf(p, 'slang')).toBeUndefined() // valeur invalide : aucun sous-titre
    expect(argOf(p, 'sid')).toBe('no')
    expect(argOf(p, 'alang')).toBe('en')
    expect(argOf(p, 'sub-scale')).toBe('2')
  })

  it('sous-titres : aucun par défaut, ou la langue choisie dans les Réglages', () => {
    player.play(ep(1, { prefs: { slang: 'none' } }), emit)
    expect(argOf(world.procs[0], 'sid')).toBe('no')
    expect(argOf(world.procs[0], 'slang')).toBeUndefined()
    player.stop(true)
    player.play(ep(2, { prefs: { slang: 'en,eng' } }), emit)
    const p = world.procs[world.procs.length - 1]
    expect(argOf(p, 'slang')).toBe('en,eng')
    expect(argOf(p, 'sid')).toBeUndefined()
  })

  it('lien non http(s) refusé, aucun lecteur lancé', () => {
    for (const url of ['file:///etc/passwd', '--script=/tmp/x.lua', 'javascript:alert(1)', ''])
      expect(() => player.play({ url, sid: 's' }, emit)).toThrow('Lien de lecture refusé')
    expect(world.procs).toHaveLength(0)
  })

  it('se connecte au tube de commande et observe position, durée, volume, pause', () => {
    const { proc, sock } = start(ep(1))
    expect(sock.path).toBe(argOf(proc, 'input-ipc-server'))
    expect(sock.commands().slice(0, 4)).toEqual([
      ['observe_property', 1, 'time-pos'], ['observe_property', 2, 'duration'], ['observe_property', 3, 'volume'],
      ['observe_property', 4, 'pause'],
    ])
  })

  it('tube pas encore prêt : nouvel essai toutes les 150 ms, puis abandon après 40 essais', () => {
    player.play(ep(1), emit)
    vi.advanceTimersByTime(200)
    expect(world.sockets).toHaveLength(1)
    world.sockets[0].emit('error', new Error('ENOENT'))
    vi.advanceTimersByTime(150)
    expect(world.sockets).toHaveLength(2)
    for (let i = 0; i < 38; i++) { world.sockets.at(-1)!.emit('error', new Error('ENOENT')); vi.advanceTimersByTime(150) }
    expect(world.sockets).toHaveLength(40)
    world.sockets.at(-1)!.emit('connect') // connecté au dernier moment : la lecture démarre
    expect(world.sockets.at(-1)!.commands()[0]).toEqual(['observe_property', 1, 'time-pos'])
    expect(world.procs[0].kills).toBe(0)
  })

  it('lecteur introuvable (mpv absent) : erreur à l’interface, fin signalée', () => {
    player.play(ep(1), emit)
    world.procs[0].emit('error', new Error('spawn mpv ENOENT'))
    expect(events('player:error')).toEqual([{ sid: 'sid1', key: 'ep1', message: 'Impossible de lancer mpv : spawn mpv ENOENT' }])
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: null, duration: null, eof: false }])
    vi.advanceTimersByTime(1000)
    expect(world.sockets).toHaveLength(0) // pas de connexion à un lecteur qui n’existe pas
  })
})

describe('PC : plusieurs écrans', () => {
  beforeEach(() => load('linux'))
  const screens = { list: [{ x: 0, y: 0, width: 2560, height: 1440 }, { x: -1920, y: 174, width: 1920, height: 1080 }], current: 1 }

  it("s'ouvre sur l'écran de Coco IPTV et donne la liste des écrans à l'interface du lecteur", () => {
    player.play({ ...ep(1), screens } as PlayOpts, emit)
    const p = world.procs[0]
    expect(argOf(p, 'geometry')).toBe('960x540+-1440+444')
    expect(p.args).toContain('--script-opts-append=nova-screens=0:0:2560:1440;-1920:174:1920:1080')
    expect(p.args).toContain('--script-opts-append=nova-screen=2')
  })

  it('écrans absents ou douteux : mpv choisit lui-même (aucune option ajoutée)', () => {
    for (const bad of [undefined, { list: [] }, { list: [{ x: 'a', y: 0, width: 1, height: 1 }] }, { list: [{ x: 0, y: 0, width: 0, height: 9 }] }]) {
      player.play({ ...ep(1), screens: bad } as PlayOpts, emit)
      const p = world.procs.at(-1)!
      expect(argOf(p, 'geometry')).toBeUndefined()
      expect(p.args.join(' ')).not.toContain('nova-screen')
      player.stop(true)
    }
  })
})

describe('PC : vidéo dans la fenêtre de Coco IPTV', () => {
  beforeEach(() => load('linux'))
  const screens = { list: [{ x: 0, y: 0, width: 2560, height: 1440 }, { x: -1920, y: 174, width: 1920, height: 1080 }], current: 1 }
  const inside = (extra: Partial<PlayOpts> = {}) => ({ ...ep(1), screens, wid: '81264', ...extra }) as PlayOpts

  it('mpv dessine dans la fenêtre donnée : pas de plein écran ni de position à lui', () => {
    const r = player.play(inside(), emit)
    expect(r).toEqual({ engine: 'mpv', embedded: true })
    const p = world.procs[0]
    expect(argOf(p, 'wid')).toBe('81264')
    expect(p.args).not.toContain('--fs')
    expect(argOf(p, 'geometry')).toBeUndefined()
    expect(p.args).toContain('--script-opts-append=nova-embed=yes')
    // le bouton « écran » reste là : c'est l'application qui déplace sa fenêtre
    expect(p.args).toContain('--script-opts-append=nova-screens=0:0:2560:1440;-1920:174:1920:1080')
  })

  it('sans fenêtre, ou avec autre chose qu\u2019un nombre : fenêtre à part, comme avant', () => {
    for (const bad of [undefined, '', '0', '12a', '--fs', '1;rm', '1'.repeat(21), 42.5]) {
      const r = player.play({ ...inside(), wid: bad } as PlayOpts, emit)
      const p = world.procs.at(-1)!
      expect(r.embedded).toBe(false)
      expect(argOf(p, 'wid')).toBeUndefined()
      expect(p.args).toContain('--fs')
      expect(p.args.join(' ')).not.toContain('nova-embed')
      player.stop(true)
    }
  })

  it('plein écran et changement d\u2019écran demandés par le lecteur : transmis à l\u2019application', () => {
    const { sock } = start(inside())
    sock.feed({ event: 'client-message', args: ['nova-fullscreen'] })
    sock.feed({ event: 'client-message', args: ['nova-screen'] })
    expect(emitted.map((e) => e.event)).toEqual(['player:fullscreen', 'player:screen'])
  })

  it('dans une fenêtre à part, ces messages ne font rien', () => {
    const { sock } = start(ep(1))
    sock.feed({ event: 'client-message', args: ['nova-fullscreen'] })
    expect(emitted).toEqual([])
  })

  it('fermé : l\u2019application le sait une seule fois (et pas si un autre lecteur prend sa place dans la fenêtre)', () => {
    const { proc } = start(inside())
    proc.exit(0)
    proc.emit('exit', 0)
    expect(events('player:closed')).toHaveLength(1)
    emitted = []
    const a = start(inside({ sid: 'a' }))
    player.play(inside({ sid: 'b' }), emit) // nouveau film : le premier lecteur est fermé
    a.proc.exit(0)
    expect(events('player:closed')).toHaveLength(0)
  })

  it('touches de la fenêtre transmises au lecteur, rien d\u2019autre', () => {
    const p = player as Player & { key(k: string): boolean; mpvKey(k: string): string | null }
    expect(p.key(' ')).toBe(false) // aucun lecteur
    const { sock } = start(inside())
    sock.written = []
    for (const k of [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Enter', 'F', 'm']) expect(p.key(k)).toBe(true)
    for (const k of ['Tab', 'F5', 'é', 'ab', '"', 'Control']) expect(p.key(k)).toBe(false)
    expect(sock.commands()).toEqual(['SPACE', 'LEFT', 'RIGHT', 'UP', 'DOWN', 'ESC', 'ENTER', 'f', 'm'].map((k) => ['keypress', k]))
  })

  it('lecteur dans une fenêtre à part : les touches ne lui sont pas envoyées par l\u2019application', () => {
    const p = player as Player & { key(k: string): boolean }
    start(ep(1))
    expect(p.key(' ')).toBe(false)
  })

  it('l\u2019interface du lecteur demande le plein écran à l\u2019application quand elle est dans sa fenêtre', () => {
    const lua = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../electron/mpv/nova-osc.lua'), 'utf8') as string
    expect(lua).toMatch(/if opts\.embed == 'yes' then mp\.commandv\('script-message', 'nova-fullscreen'\) else mp\.command\('cycle fullscreen'\) end/)
    expect(lua).toMatch(/if opts\.embed == 'yes' then\s+flash\(.*\n\s+mp\.commandv\('script-message', 'nova-screen'\)\s+return/)
    // plus aucun plein écran direct de mpv en dehors de ce choix
    expect(lua.match(/cycle fullscreen/g)).toHaveLength(1)
  })
})

describe('PC : messages de mpv lus ligne par ligne', () => {
  beforeEach(() => load('linux'))

  it('messages coupés en morceaux, plusieurs messages d’un coup, ligne illisible ignorée', () => {
    const { sock } = start(ep(1))
    const lines = JSON.stringify({ event: 'property-change', name: 'duration', data: 1800 }) + '\n'
      + 'pas du json\n'
      + JSON.stringify({ event: 'property-change', name: 'time-pos', data: 61.5 }) + '\n'
      + JSON.stringify({ event: 'client-message', args: ['nova-next'] }) + '\n'
    for (let i = 0; i < lines.length; i += 7) sock.feed(lines.slice(i, i + 7))
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: 61.5, duration: 1800, eof: true, next: true }])
  })

  it('message incomplet (sans fin de ligne) : rien n’est traité tant qu’il manque la suite', () => {
    const { sock } = start(ep(1))
    sock.feed('{"event":"client-message","args":["nova-n')
    expect(events('player:exit')).toHaveLength(0)
    sock.feed('ext"]}\n')
    expect(events('player:exit')).toHaveLength(1)
  })

  it('progression envoyée toutes les 5 s (dès que la durée est connue) et volume relayé', () => {
    const { sock } = start(ep(1))
    vi.advanceTimersByTime(5000)
    expect(events('player:progress')).toHaveLength(0) // durée inconnue
    sock.feed({ event: 'property-change', name: 'duration', data: 2400 })
    sock.feed({ event: 'property-change', name: 'time-pos', data: 300 })
    sock.feed({ event: 'property-change', name: 'volume', data: 55 })
    sock.feed({ event: 'property-change', name: 'time-pos', data: null }) // ignoré (pas un nombre)
    vi.advanceTimersByTime(5000)
    expect(events('player:progress')).toEqual([{ sid: 'sid1', key: 'ep1', position: 300, duration: 2400 }])
    expect(events('player:volume')).toEqual([{ volume: 55 }])
  })

  it('reprise : la position de départ est renvoyée si l’on quitte avant que mpv n’ait parlé', () => {
    const { proc } = start(ep(1, { startAt: 900 }))
    proc.exit(0)
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: 900, duration: 0, eof: false, next: false }])
  })

  it('fin normale sans épisode suivant : position et fin renvoyées, mpv fermé', () => {
    const { proc, sock } = start(ep(1, { ui: { hasNext: false } }))
    sock.feed({ event: 'property-change', name: 'duration', data: 100 })
    sock.feed({ event: 'property-change', name: 'time-pos', data: 99.9 })
    sock.feed({ event: 'end-file', reason: 'eof' })
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: 99.9, duration: 100, eof: true, next: false }])
    expect(sock.commands().at(-1)).toEqual(['quit'])
    vi.advanceTimersByTime(800)
    expect(proc.kills).toBe(1)
    proc.exit(0)
    expect(events('player:exit')).toHaveLength(1) // fin signalée une seule fois
  })

  it('« end-file stop » (envoyé par l’interface après nova-next) n’est pas pris pour une fin', () => {
    const { sock } = start(ep(1))
    sock.feed({ event: 'end-file', reason: 'stop' })
    expect(events('player:exit')).toHaveLength(0)
  })
})

describe('PC : « Épisode suivant » dans le même mpv', () => {
  beforeEach(() => load('linux'))

  it('nova-next → l’interface est prévenue → le play() suivant réutilise le même mpv', () => {
    const { proc, sock } = start(ep(1))
    sock.feed({ event: 'property-change', name: 'duration', data: 1500 })
    sock.feed({ event: 'property-change', name: 'time-pos', data: 1490 })
    novaNext(sock)
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: 1490, duration: 1500, eof: true, next: true }])
    expect(sock.commands()).not.toContainEqual(['quit'])

    sock.written = []
    const r = player.play(ep(2, { startAt: 42, title: 'Ép\n2 $HOME' }), emit)
    expect(r).toEqual({ engine: 'mpv', embedded: false })
    expect(world.procs).toHaveLength(1) // pas de second mpv
    expect(world.sockets).toHaveLength(1)
    expect(sock.commands()).toEqual([
      ['change-list', 'script-opts', 'append', 'nova-subtitle=S1 · É2'],
      ['change-list', 'script-opts', 'append', 'nova-live=no'],
      ['change-list', 'script-opts', 'append', 'nova-next=yes'],
      ['change-list', 'script-opts', 'append', 'nova-autonext=yes'],
      ['change-list', 'script-opts', 'append', 'nova-lang=fr'],
      ['set_property', 'force-media-title', 'Ép 2 HOME'],
      ['set_property', 'title', 'Ép 2 HOME'],
      ['set_property', 'pause', false],
      ['set_property', 'alang', 'fr,fre,fra,en,eng'],
      ['set_property', 'sub-scale', 1],
      ['set_property', 'aid', 'auto'],
      ['set_property', 'sid', 'no'], // aucun sous-titre au départ (réglage par défaut)
      ['set_property', 'start', '42'],
      ['loadfile', 'http://serveur.example/series/moi/mdp/2.mkv', 'replace'],
    ])
    expect(proc.kills).toBe(0)

    // le nouvel épisode a sa propre progression et sa propre fin
    sock.feed({ event: 'property-change', name: 'duration', data: 1600 })
    sock.feed({ event: 'property-change', name: 'time-pos', data: 50 })
    vi.advanceTimersByTime(5000)
    expect(events('player:progress').at(-1)).toEqual({ sid: 'sid2', key: 'ep2', position: 50, duration: 1600 })
    vi.advanceTimersByTime(WAIT_NEXT * 2)
    expect(sock.commands()).not.toContainEqual(['quit']) // l’attente a bien été annulée
  })

  it('épisode suivant sans reprise : « start » remis à none (sinon reprendrait à l’ancienne position)', () => {
    const { sock } = start(ep(1, { startAt: 600 }))
    novaNext(sock)
    player.play(ep(2), emit)
    expect(sock.commands()).toContainEqual(['set_property', 'start', 'none'])
  })

  it('dernier épisode envoyé : nova-next=no transmis au lecteur', () => {
    const { sock } = start(ep(1))
    novaNext(sock)
    player.play(ep(2, { ui: { hasNext: false }, prefs: { autoNext: false } }), emit)
    expect(sock.commands()).toContainEqual(['change-list', 'script-opts', 'append', 'nova-next=no'])
    expect(sock.commands()).toContainEqual(['change-list', 'script-opts', 'append', 'nova-autonext=no'])
  })

  it('fin naturelle avec enchaînement automatique : mpv attend aussi le suivant', () => {
    const { sock } = start(ep(1))
    sock.feed({ event: 'end-file', reason: 'eof' })
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: 0, duration: 0, eof: true, next: false }])
    expect(sock.commands()).not.toContainEqual(['quit'])
    player.play(ep(2), emit)
    expect(world.procs).toHaveLength(1)
    expect(sock.commands().at(-1)).toEqual(['loadfile', 'http://serveur.example/series/moi/mdp/2.mkv', 'replace'])
  })

  it('enchaînement automatique désactivé : fin naturelle → mpv fermé', () => {
    const { sock } = start(ep(1, { prefs: { autoNext: false } }))
    sock.feed({ event: 'end-file', reason: 'eof' })
    expect(sock.commands().at(-1)).toEqual(['quit'])
    player.play(ep(2), emit)
    expect(world.procs).toHaveLength(2) // nouveau lecteur
  })

  it('nova-next répété (double appui) : une seule fin signalée', () => {
    const { sock } = start(ep(1))
    novaNext(sock)
    novaNext(sock)
    sock.feed({ event: 'end-file', reason: 'eof' })
    expect(events('player:exit')).toHaveLength(1)
  })

  it('aucun épisode avant WAIT_NEXT : mpv fermé proprement, minuteries nettoyées', () => {
    const { proc, sock } = start(ep(1))
    novaNext(sock)
    vi.advanceTimersByTime(WAIT_NEXT - 1)
    expect(sock.commands()).not.toContainEqual(['quit'])
    vi.advanceTimersByTime(1)
    expect(sock.commands().at(-1)).toEqual(['quit'])
    vi.advanceTimersByTime(799)
    expect(proc.kills).toBe(0) // mpv a le temps de se fermer seul
    vi.advanceTimersByTime(1)
    expect(proc.kills).toBe(1)
    proc.exit(null)
    expect(sock.destroyed).toBe(true)
    expect(world.rmCalls).toEqual([sock.path.replace(/[\\/]mpv\.sock$/, '')]) // dossier du tube supprimé
    expect(vi.getTimerCount()).toBe(0) // plus aucune minuterie (progression, attente…)
    expect(events('player:exit')).toHaveLength(1) // pas de seconde fin pour l’épisode 1
    player.play(ep(2), emit)
    expect(world.procs).toHaveLength(2) // nouveau lecteur
  })

  // corrigé : un lecteur en train de se fermer (fin de l'attente, arrêt) ne reçoit plus d'épisode
  it('play() juste après la fermeture par WAIT_NEXT relance un nouveau mpv', () => {
    const { proc, sock } = start(ep(1))
    novaNext(sock)
    vi.advanceTimersByTime(WAIT_NEXT)
    expect(sock.commands().at(-1)).toEqual(['quit'])
    sock.written = []
    player.play(ep(2), emit) // 0 à 800 ms après le quit, mpv n'est pas encore sorti
    expect(sock.commands()).not.toContainEqual(['loadfile', 'http://serveur.example/series/moi/mdp/2.mkv', 'replace'])
    expect(world.procs).toHaveLength(2)
    void proc
  })

  it('play() juste après player.stop() pendant l’attente relance un nouveau mpv', () => {
    const { sock } = start(ep(1))
    novaNext(sock)
    player.stop()
    player.play(ep(2), emit)
    expect(world.procs).toHaveLength(2)
  })

  it('Échap pendant l’attente (mpv se ferme) : rien envoyé au lecteur mort, le play() suivant relance mpv', () => {
    const { proc, sock } = start(ep(1))
    novaNext(sock)
    proc.exit(0)
    expect(events('player:exit')).toHaveLength(1) // déjà signalée par nova-next
    expect(vi.getTimerCount()).toBe(0)
    sock.written = []
    player.play(ep(2), emit)
    expect(sock.commands()).toEqual([]) // rien envoyé à l’ancien tube
    expect(world.procs).toHaveLength(2)
    vi.advanceTimersByTime(200)
    expect(world.sockets).toHaveLength(2)
    expect(world.sockets[1].path).not.toBe('')
    vi.advanceTimersByTime(WAIT_NEXT)
    expect(world.procs[1].kills).toBe(0) // l’ancienne attente ne ferme pas le nouveau lecteur
  })

  it('Échap pendant un épisode : position renvoyée, pas d’attente', () => {
    const { proc, sock } = start(ep(1))
    sock.feed({ event: 'property-change', name: 'time-pos', data: 120 })
    proc.exit(0)
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: 120, duration: 0, eof: false, next: false }])
    expect(events('player:error')).toHaveLength(0)
    player.play(ep(2), emit)
    expect(world.procs).toHaveLength(2)
  })
})

describe('PC : erreurs pendant l’enchaînement', () => {
  beforeEach(() => load('linux'))

  it('épisode suivant illisible (end-file error) : erreur à l’interface, mpv fermé, état remis à zéro', () => {
    const { proc, sock } = start(ep(1))
    novaNext(sock)
    player.play(ep(2), emit)
    sock.feed({ event: 'end-file', reason: 'error', file_error: 'loading failed' })
    expect(events('player:error')).toEqual([{ sid: 'sid2', key: 'ep2', message: PLAY_FAILED }])
    expect(events('player:exit').at(-1)).toEqual({ sid: 'sid2', key: 'ep2', position: 0, duration: 0, eof: false, next: false })
    expect(sock.commands().at(-1)).toEqual(['quit'])
    vi.advanceTimersByTime(800)
    expect(proc.kills).toBe(1)
    proc.exit(0)
    expect(events('player:exit')).toHaveLength(2) // ép. 1 (next) + ép. 2 (erreur), pas de doublon
    expect(vi.getTimerCount()).toBe(0)
    player.play(ep(3), emit)
    expect(world.procs).toHaveLength(2)
  })

  it('mpv quitte avec le code 2 (fichier illisible) : erreur signalée', () => {
    const { proc } = start(ep(1))
    proc.exit(2)
    expect(events('player:error')).toEqual([{ sid: 'sid1', key: 'ep1', message: PLAY_FAILED }])
  })

  it('écriture qui lève une exception : aucune exception ne remonte', () => {
    const { sock } = start(ep(1))
    novaNext(sock)
    sock.failWrites = 'throw'
    expect(() => player.play(ep(2), emit)).not.toThrow()
    expect(() => player.stop()).not.toThrow()
  })

  it('tube fermé (écriture en erreur) : erreur absorbée, pas d’exception non gérée', async () => {
    const { proc, sock } = start(ep(1))
    novaNext(sock)
    sock.destroy()
    expect(() => player.play(ep(2), emit)).not.toThrow()
    await Promise.resolve() // laisse arriver les événements « error » du faux tube
    expect(sock.listenerCount('error')).toBeGreaterThan(0)
    expect(world.sockets).toHaveLength(1) // pas de reconnexion en boucle
    // mpv sort ensuite : la fin de l’épisode 2 est bien signalée
    proc.exit(0)
    expect(events('player:exit').at(-1)).toMatchObject({ sid: 'sid2', eof: false })
    expect(vi.getTimerCount()).toBe(0)
  })

  // BUG (mineur): electron/player.cjs:156-196 — aucun gestionnaire 'close' sur le tube. Si le tube se
  // ferme alors que le processus mpv reste vivant (mpv bloqué, tube cassé), adopt() envoie loadfile
  // dans le vide, l'attente WAIT_NEXT a été annulée (ligne 141) et l'interface n'est jamais prévenue :
  // fenêtre noire jusqu'à ce que l'utilisateur ferme mpv. Rare en pratique (le tube se ferme surtout
  // quand mpv sort, ce qui est bien géré par 'exit').
  it('tube fermé sans sortie de mpv : mpv est fermé (on ne peut plus le piloter)', () => {
    const { proc, sock } = start(ep(1))
    sock.feed({ event: 'property-change', name: 'time-pos', data: 30 })
    sock.emit('close', false)
    expect(proc.kills).toBe(1)
    proc.exit(null)
    expect(events('player:exit')).toEqual([expect.objectContaining({ sid: 'sid1', position: 30 })])
  })

  it('enchaînement automatique après Échap pendant l’attente : aucun lecteur rouvert', () => {
    const { proc, sock } = start(ep(1))
    novaNext(sock)
    proc.exit(0) // Échap
    expect(player.play(ep(2, { auto: true }), emit)).toEqual({ engine: 'mpv', skipped: true })
    expect(world.procs).toHaveLength(1)
  })

  it('messages coupés au milieu d’un caractère accentué : texte intact', () => {
    const { sock } = start(ep(1))
    expect(sock.encoding).toBe('utf8')
  })
})

describe('PC : fermeture et autres lecteurs', () => {
  it('fermeture de l’application : mpv tué tout de suite (même pendant l’attente)', () => {
    load('linux')
    const { proc, sock } = start(ep(1))
    novaNext(sock)
    player.stop(true)
    expect(sock.commands().at(-1)).toEqual(['quit'])
    expect(proc.kills).toBe(1)
  })

  it('arrêt demandé par l’interface : quit, puis tué 800 ms plus tard', () => {
    load('linux')
    const { proc, sock } = start(ep(1))
    player.stop()
    expect(sock.commands().at(-1)).toEqual(['quit'])
    expect(proc.kills).toBe(0)
    vi.advanceTimersByTime(800)
    expect(proc.kills).toBe(1)
  })

  it('stop() sans lecteur : ne fait rien', () => {
    load('linux')
    expect(() => player.stop(true)).not.toThrow()
  })

  it('nouvelle vidéo pendant qu’une autre joue : l’ancien mpv est fermé, un nouveau est lancé', () => {
    load('linux')
    const a = start(ep(1))
    const b = start(ep(5, { ui: {} }))
    expect(world.procs).toHaveLength(2)
    expect(a.sock.commands().at(-1)).toEqual(['quit'])
    vi.advanceTimersByTime(800)
    expect(a.proc.kills).toBe(1)
    a.proc.exit(null)
    expect(events('player:exit')).toEqual([expect.objectContaining({ sid: 'sid1' })])
    // la sortie de l’ancien ne casse pas le nouveau
    novaNext(b.sock)
    expect(events('player:exit').at(-1)).toMatchObject({ sid: 'sid5', next: true })
  })

  it('Windows : tube nommé \\\\.\\pipe\\nova-mpv-…, pas de fichier à supprimer', () => {
    // Windows : seulement le mpv livré avec l'application (jamais un « mpv » cherché dans le dossier courant)
    load('win32', (p) => p.endsWith('mpv.exe'))
    const { proc, sock } = start(ep(1))
    expect(argOf(proc, 'input-ipc-server')).toMatch(/^\\\\\.\\pipe\\nova-mpv-\d+-[0-9a-f]{16}$/)
    expect(sock.path).toBe(argOf(proc, 'input-ipc-server'))
    expect(proc.cmd).toMatch(/mpv\.exe$/)
    proc.exit(0)
    expect(world.rmCalls).toEqual([])
  })

  it('VLC choisi : lancé avec le titre et la reprise, fin signalée', () => {
    load('linux')
    player.play(ep(1, { prefs: { engine: 'vlc' }, startAt: 30, title: 'Film\n$x' }), emit)
    const p = world.procs[0]
    expect(p.cmd).toBe('vlc')
    expect(p.args.slice(0, 6)).toEqual(['--no-one-instance', '--fullscreen', '--play-and-exit', '--no-video-title-show', '--meta-title=Film x', '--start-time=30'])
    // le lien (avec le mot de passe) n'est pas en argument : il est dans une liste de lecture privée
    expect(p.args.join(' ')).not.toContain('mdp')
    const list = p.args[6]
    expect(list.endsWith('nova.m3u')).toBe(true)
    expect(world.files.get(list)?.data).toContain('http://serveur.example/series/moi/mdp/1.mkv')
    expect(world.files.get(list)?.mode).toBe(0o600)
    p.exit(0)
    expect(events('player:exit')).toEqual([{ sid: 'sid1', key: 'ep1', position: null, duration: null, eof: false }])
  })
})

describe('PC : revue du 20 octobre (2e passage)', () => {
  beforeEach(() => load('linux'))

  it('mpv trop ancien (avant 0.36) : sans les options de dossier de polices', () => {
    expect(player.hasFontsDir('mpv 0.34.1 Copyright © 2000-2021 mpv/MPlayer/mplayer2 projects')).toBe(false)
    expect(player.hasFontsDir('mpv v0.35.1')).toBe(false)
    expect(player.hasFontsDir('mpv 0.37.0')).toBe(true)
    expect(player.hasFontsDir('mpv v0.39.0-120-gabcdef')).toBe(true)
    expect(player.hasFontsDir('mpv 20261017-git-abc')).toBe(true)
  })

  it("mpv qui refuse de démarrer (code 1 avant le tube) : message clair, pas « abonnement déjà utilisé »", () => {
    player.play(ep(1), emit)
    world.procs[0].exit(1)
    expect(String(events('player:error')[0]?.message)).toMatch(/trop ancien/)
  })

  it('deux lectures très rapprochées : le premier mpv est fermé sans lancer sa vidéo', () => {
    player.play(ep(1), emit)
    const first = world.procs[0]
    player.play(ep(2, { sid: 'sid2' }), emit) // avant même que le tube du premier soit branché
    expect(first.kills).toBe(1)
    vi.advanceTimersByTime(200)
    const s1 = world.sockets.find((s) => s.path.includes('test1'))
    s1?.emit('connect')
    expect(s1?.commands().some((c) => c[0] === 'loadfile') ?? false).toBe(false)
  })

  it("coupure en plein épisode (fin trop tôt) : reprise au même endroit, puis message après 3 essais", () => {
    const { sock } = start(ep(1))
    sock.feed({ event: 'property-change', name: 'duration', data: 2700 })
    sock.feed({ event: 'property-change', name: 'time-pos', data: 720 })
    for (let i = 0; i < 3; i++) {
      sock.written = []
      sock.feed({ event: 'end-file', reason: 'eof' })
      expect(sock.commands()).toEqual([['set_property', 'start', '720'], ['loadfile', 'http://serveur.example/series/moi/mdp/1.mkv', 'replace']])
    }
    expect(events('player:exit')).toEqual([])
    sock.feed({ event: 'end-file', reason: 'eof' })
    expect(events('player:error')[0]?.message).toBe('La connexion au flux a été perdue.')
    expect(events('player:exit')[0]).toMatchObject({ eof: false, next: false })
  })

  it('longue pause (30 s ou plus) : la vidéo est rouverte au même endroit à la reprise', () => {
    const { sock } = start(ep(1))
    const pause = (on: boolean) => sock.feed({ event: 'property-change', name: 'pause', data: on })
    sock.feed({ event: 'property-change', name: 'duration', data: 2700 })
    sock.feed({ event: 'property-change', name: 'time-pos', data: 720 })
    // pause courte : mpv reprend tout seul, rien n'est rouvert
    pause(true); vi.advanceTimersByTime(29_000); sock.written = []; pause(false)
    expect(sock.commands()).toEqual([])
    // longue pause, un saut fait pendant la pause compris
    pause(true); vi.advanceTimersByTime(10 * 60_000)
    sock.feed({ event: 'property-change', name: 'time-pos', data: 730 })
    sock.written = []; pause(false)
    expect(sock.commands()).toEqual([['set_property', 'start', '730'], ['loadfile', 'http://serveur.example/series/moi/mdp/1.mkv', 'replace']])
    expect(events('player:exit')).toEqual([])
  })

  it('chaîne en direct coupée : reprise en direct (sans position)', () => {
    const { sock } = start(ep(1, { ui: { live: true } }))
    sock.written = []
    sock.feed({ event: 'end-file', reason: 'eof' })
    expect(sock.commands()[0]).toEqual(['set_property', 'start', 'none'])
    expect(events('player:exit')).toEqual([])
  })

  it('volume invalide enregistré : 100 ; jamais au-dessus de 100 %', () => {
    player.play(ep(1, { volume: Number('abc') }), emit)
    expect(argOf(world.procs[0], 'volume')).toBe('100')
    expect(argOf(world.procs[0], 'volume-max')).toBe('100')
  })

  it('caractère NUL dans un titre venu du serveur : remplacé, mpv se lance', () => {
    expect(() => player.play(ep(1, { title: 'Bad\u0000Name' }), emit)).not.toThrow()
    expect(argOf(world.procs[0], 'title')).toBe('Bad Name')
  })
})
