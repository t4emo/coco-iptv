// Faux mpv pour tester electron/player.cjs sans lancer de vrai lecteur :
// faux processus (spawn) et faux tube de commande (net.connect), installés à la place des vrais
// modules de Node le temps d'un test, puis remis en place.
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

const nodeRequire = createRequire(import.meta.url)
const cp = nodeRequire('node:child_process') as typeof import('node:child_process')
const net = nodeRequire('node:net') as typeof import('node:net')
const fs = nodeRequire('node:fs') as typeof import('node:fs')

/** Faux processus mpv (ou VLC). */
export class FakeProc extends EventEmitter {
  static nextPid = 4000
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  pid = FakeProc.nextPid++
  exitCode: number | null = null
  killed = false
  kills = 0
  constructor(public cmd: string, public args: string[], public opts: unknown) { super() }
  kill() {
    this.kills++
    this.killed = true
    return true
  }
  /** le processus se termine (Échap, fin, plantage…) */
  exit(code: number | null = 0) {
    this.exitCode = code
    this.emit('exit', code, code === null ? 'SIGTERM' : null)
  }
}

/** Faux tube de commande de mpv (type net.Socket). */
export class FakeSocket extends EventEmitter {
  written: string[] = []
  destroyed = false
  /** 'throw' : write lève une exception ; 'error' : comme Node, l'erreur arrive en événement */
  failWrites: false | 'throw' | 'error' = false
  encoding: string | null = null
  constructor(public path: string) { super() }
  setEncoding(e: string) { this.encoding = e; return this }
  write(s: string) {
    if (this.failWrites === 'throw') throw new Error('EPIPE')
    if (this.failWrites === 'error' || this.destroyed) {
      void Promise.resolve().then(() => this.emit('error', new Error('ERR_STREAM_DESTROYED')))
      return false
    }
    this.written.push(s)
    return true
  }
  destroy() {
    this.destroyed = true
    return this
  }
  /** commandes JSON envoyées à mpv */
  commands(): unknown[][] {
    return this.written.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l).command)
  }
  /** mpv répond : un objet (une ligne) ou du texte brut (morceau partiel possible) */
  feed(msg: object | string) {
    const text = typeof msg === 'string' ? msg : JSON.stringify(msg) + '\n'
    // avec setEncoding('utf8'), Node renvoie du texte (et recolle les caractères coupés)
    this.emit('data', this.encoding ? text : Buffer.from(text, 'utf8'))
  }
}

export interface Emitted { event: string; data: Record<string, unknown> }

export interface MpvWorld {
  procs: FakeProc[]
  sockets: FakeSocket[]
  rmCalls: string[]
  /** fichiers écrits (liste de lecture privée de VLC) : chemin → contenu et droits */
  files: Map<string, { data: string; mode?: number }>
  restore(): void
}

/** Remplace spawn / spawnSync / net.connect / fs.rm par des faux. À appeler AVANT de charger player.cjs. */
export function installFakeMpv(opts: { platform?: NodeJS.Platform; exists?: (p: string) => boolean } = {}): MpvWorld {
  const saved = {
    spawn: cp.spawn, spawnSync: cp.spawnSync, connect: net.connect, rm: fs.rm, existsSync: fs.existsSync, mkdtempSync: fs.mkdtempSync, writeFileSync: fs.writeFileSync,
    platform: Object.getOwnPropertyDescriptor(process, 'platform')!,
  }
  const world: MpvWorld = {
    procs: [], sockets: [], rmCalls: [], files: new Map(),
    restore() {
      cp.spawn = saved.spawn
      cp.spawnSync = saved.spawnSync
      net.connect = saved.connect
      fs.rm = saved.rm
      fs.existsSync = saved.existsSync
      fs.mkdtempSync = saved.mkdtempSync
      fs.writeFileSync = saved.writeFileSync
      Object.defineProperty(process, 'platform', saved.platform)
    },
  }
  if (opts.platform) Object.defineProperty(process, 'platform', { ...saved.platform, value: opts.platform })
  // détection : « mpv --version » et « vlc --version » répondent
  cp.spawnSync = (() => ({ status: 0 })) as never
  fs.existsSync = (opts.exists ?? (() => false)) as never
  cp.spawn = ((cmd: string, args: string[], o: unknown) => {
    const p = new FakeProc(cmd, args, o)
    world.procs.push(p)
    return p
  }) as never
  net.connect = ((p: string) => {
    const s = new FakeSocket(p)
    world.sockets.push(s)
    return s
  }) as never
  fs.rm = ((p: string, _o: unknown, cb: () => void) => { world.rmCalls.push(p); cb?.() }) as never
  // dossier privé du tube de commande : aucun vrai dossier créé pendant les tests
  let dirs = 0
  fs.mkdtempSync = ((prefix: string) => `${prefix}test${++dirs}`) as never
  fs.writeFileSync = ((p: string, data: string, o?: { mode?: number }) => { world.files.set(p, { data: String(data), mode: o?.mode }) }) as never
  return world
}

/** Charge une copie neuve d'un module (état interne remis à zéro). */
export function freshRequire<T>(file: string): T {
  const target = nodeRequire.resolve(file)
  delete nodeRequire.cache[target]
  return nodeRequire(target) as T
}
