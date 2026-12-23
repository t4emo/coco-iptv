// Accès au moteur. Dans l'application, tout passe par window.nova (processus principal).
// Dans un simple navigateur (aperçu de développement), un mode démo parle directement au faux serveur.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { uuid } from './uuid'
import { downloadUrl, nativePlayOptions, type NativePlayOptions } from './nativePlay'
import { checkDownload, nextDownload, type DownloadItem, type DownloadRequest } from './downloads'
import { tmdbClient } from './tmdbClient'
import { wikidata } from './wikidata'
import { cacheable, checkCall, LIST_ACTIONS, normalizeServer, youtubeId } from './xtream'
import { isLocalHost } from './netguard'
import { t } from './i18n'
import type { SyncBody } from './homeSync'
import type { Account, TmdbArt, TmdbCollection, TmdbCompany, TmdbCompanyHit, TmdbDetails, TmdbPerson, TmdbPersonHit, TmdbWork, UserInfo } from '../types'

export interface PlayRequest {
  accountId: string
  kind: 'live' | 'movie' | 'episode'
  streamId: string | number
  ext?: string
  title: string
  startAt?: number
  /** épisode enchaîné automatiquement : sur PC, ignoré si le lecteur a été fermé entre-temps */
  auto?: boolean
  key: string
  /** identifiant unique de cette lecture : distingue deux lectures du même titre */
  sid: string
  prefs?: Record<string, unknown>
  /** ce qu'affiche l'interface du lecteur : ligne sous le titre, épisode suivant disponible, langue des boutons */
  ui?: { subtitle?: string; hasNext?: boolean; lang?: 'fr' | 'en'; episodes?: PlayerEpisode[] }
  /** formats de flux autorisés par le fournisseur (vide : inconnus) */
  formats?: string[]
}
/** Taille de l'interface : auto = suit la taille de la fenêtre ; scale = choix de l'utilisateur ; factor = zoom appliqué. */
export interface DisplayPrefs { auto: boolean; scale: number; factor: number; source?: 'shortcut' | 'settings' | 'window' }
/** Épisode proposé dans le choix « saison / épisode » du lecteur (Android et iPad). */
export interface PlayerEpisode { id: string; season: number; label: string }
/** goto : épisode choisi dans le lecteur (Android et iPad) ; le lecteur reste ouvert et l'attend. */
export interface PlayerEvent { sid: string; key: string; position: number | null; duration: number | null; now?: boolean; eof?: boolean; next?: boolean; goto?: string; message?: string }
type Unsub = () => void

interface NovaApi {
  platform: string
  msStore?: boolean
  accounts: {
    list(): Promise<Account[]>
    login(form: { name?: string; server: string; username: string; password: string }): Promise<{ account: Account; userInfo: UserInfo }>
    remove(id: string): Promise<void>
    info(id: string): Promise<{ userInfo: UserInfo | null; serverInfo: Record<string, unknown> | null }>
  }
  xtream: {
    call<T = unknown>(accountId: string, action: string, params?: Record<string, string | number>, opts?: { cacheMs?: number; force?: boolean }): Promise<T>
    clearCache(accountId: string): Promise<void>
  }
  player: {
    detect(): Promise<{ mpv: boolean; vlc: boolean }>
    play(req: PlayRequest): Promise<{ engine: string; skipped?: boolean }>
    stop(): Promise<void>
    onProgress(cb: (e: PlayerEvent) => void): Unsub
    onExit(cb: (e: PlayerEvent) => void): Unsub
    onError(cb: (e: PlayerEvent) => void): Unsub
    /** Android : dernière position gardée par le lecteur lui-même (l'app a pu être fermée avant de la recevoir),
     *  puis oubliée. Avec « sid » : l'oublie seulement (l'app l'a reçue). */
    takeSaved?(sid?: string): Promise<{ sid: string; position: number; duration: number; at: number } | null>
  }
  store: { get<T = unknown>(key: string): Promise<T | null>; set(key: string, value: unknown): Promise<void> }
  /** Films et épisodes gardés sur l'appareil ; absent sur les anciennes versions du moteur PC */
  downloads?: DownloadsApi
  tmdb: {
    status(): Promise<{ configured: boolean; encrypted?: boolean }>
    setKey(key: string): Promise<void>
    clearKey(): Promise<void>
    searchPeople(q: string): Promise<TmdbPersonHit[]>
    searchTitles(q: string): Promise<TmdbWork[]>
    person(id: number): Promise<TmdbPerson>
    searchCompanies(q: string): Promise<TmdbCompanyHit[]>
    company(id: number): Promise<TmdbCompany>
    genre(kind: 'movie' | 'tv', id: number): Promise<TmdbWork[]>
    find(kind: 'movie' | 'tv', title: string, year?: string): Promise<TmdbArt | null>
    details(kind: 'movie' | 'tv', id: number): Promise<TmdbDetails>
    collection(id: number): Promise<TmdbCollection>
  }
  display: {
    get(): Promise<DisplayPrefs>
    set(patch: Partial<Pick<DisplayPrefs, 'auto' | 'scale'>>): Promise<DisplayPrefs>
    onChange(cb: (d: DisplayPrefs) => void): Unsub
  }
  openLink(name: 'tmdbApi' | 'tmdbSignup' | 'tmdb' | 'wikidata'): Promise<void>
  openTrailer(id: string): Promise<void>
  /** Serveur maison (coco-sync) : envoi de la progression ; PC : par le processus principal (réseau local seulement) */
  homeSync?(base: string, key: string, body: SyncBody): Promise<{ reply?: unknown; error?: 'key' | 'network' }>
  /** PC : langue de l'interface transmise au processus principal (menus, lecteur) ; absente sur les anciennes versions */
  setUiLang?: (lang: 'fr' | 'en') => Promise<void> | void
}

export interface DownloadsApi {
  list(): Promise<DownloadItem[]>
  add(reqs: DownloadRequest[]): Promise<void>
  pause(id: string): Promise<void>
  resume(id: string): Promise<void>
  remove(id: string): Promise<void>
  /** vrai pendant une lecture : le téléchargement en cours attend (une seule connexion chez le fournisseur) */
  hold(on: boolean): Promise<void>
  /** place libre sur l'appareil (null : inconnue) et place prise par les téléchargements, en octets */
  space(): Promise<{ free: number | null; used: number }>
  onChange(cb: (items: DownloadItem[]) => void): Unsub
  /** PC seulement : dossier des nouveaux téléchargements, choisi dans la fenêtre du système */
  folder?(): Promise<DownloadFolder>
  chooseFolder?(): Promise<DownloadFolder>
  resetFolder?(): Promise<DownloadFolder>
}
/** error « write » : Coco ne peut pas écrire dans le dossier choisi (rien n'est changé) */
export type DownloadFolder = { path: string; custom: boolean; error?: 'write' }

declare global {
  interface Window { nova?: NovaApi }
}

// ---------- mode démo navigateur ----------
/** App iPad (Capacitor) : même interface, mais réseau et images passent par la couche native d'iOS. */
export const isNative = !!(window as unknown as { Capacitor?: { isNativePlatform?(): boolean } }).Capacitor?.isNativePlatform?.()
/** App Android (téléphone, tablette ou TV) */
export const isAndroid = isNative && Capacitor.getPlatform() === 'android'
/** Android TV / box : tout se fait à la télécommande. L'app Android signale une box par « NovaTV » dans
 *  l'identité du navigateur (MainActivity.java) : la télécommande de certaines box a aussi une fonction souris.
 *  Aperçu navigateur seulement (npm run web, tests) : « ?tv » dans l'adresse imite une box, pour tester au clavier. */
export const isTV = (isAndroid && (/\bNovaTV\b/.test(navigator.userAgent) || (typeof matchMedia === 'function' && matchMedia('(pointer: none)').matches)))
  || (!window.nova && !isNative && /[?&]tv(?:[=&]|$)/.test(location.search))

/** Lecteur natif de l'iPad (ios/App/App/NovaPlayer.swift) : lecteur d'Apple quand il sait lire le flux, sinon VLC. */
interface NativePlayerEvent { sid: string; position?: number; duration?: number; now?: boolean; eof?: boolean; next?: boolean; goto?: string; message?: string }
interface NovaPlayerPlugin {
  play(o: NativePlayOptions): Promise<{ engine: string }>
  stop(): Promise<void>
  addListener(event: 'progress' | 'exit' | 'error', cb: (e: NativePlayerEvent) => void): Promise<{ remove(): Promise<void> }>
  takeSaved(o: { sid?: string }): Promise<{ sid?: string; position?: number; duration?: number; at?: number }>
}
const NovaPlayer = isNative ? registerPlugin<NovaPlayerPlugin>('NovaPlayer') : null

/** Téléchargements d'Android et de l'iPad (NovaDownloads) : file d'attente et fichiers gérés par le système,
 *  pour continuer quand l'application est en arrière-plan. Le lien (avec le mot de passe) n'est jamais écrit
 *  sur le disque : après un redémarrage, l'application le redonne pour reprendre. */
interface NovaDownloadsPlugin {
  list(): Promise<{ items: DownloadItem[] }>
  add(o: { items: (DownloadRequest & { url: string })[] }): Promise<void>
  pause(o: { id: string }): Promise<void>
  resume(o: { id: string; url: string }): Promise<void>
  remove(o: { id: string }): Promise<void>
  hold(o: { on: boolean }): Promise<void>
  space(): Promise<{ free?: number; used?: number }>
  /** serveurs IPTV des profils : seuls à pouvoir être joints s'ils sont à la maison (NovaHttpGuard, NovaApiGuard) */
  servers(o: { urls: string[] }): Promise<void>
  addListener(event: 'change', cb: (e: { items: DownloadItem[] }) => void): Promise<{ remove(): Promise<void> }>
}
const NovaDownloads = isNative ? registerPlugin<NovaDownloadsPlugin>('NovaDownloads') : null

/** Trousseau d'iOS (mots de passe, clé TMDB) : chiffré par le système, propre à cet iPad. */
interface NovaKeychainPlugin {
  get(o: { key: string }): Promise<{ value: string | null }>
  set(o: { key: string; value: string }): Promise<void>
  remove(o: { key: string }): Promise<void>
}
const Keychain = isNative ? registerPlugin<NovaKeychainPlugin>('NovaKeychain') : null
const secret = {
  async get(key: string) { try { return (await Keychain?.get({ key }))?.value ?? null } catch { return null } },
  /** vrai si la valeur est bien rangée dans le trousseau */
  async set(key: string, value: string) { try { if (!Keychain) return false; await Keychain.set({ key, value }); return true } catch { return false } },
  async remove(key: string) { try { await Keychain?.remove({ key }) } catch { /* déjà absent */ } },
}

/**
 * Cache du catalogue sur tablette et box (comme le dossier de cache du PC) : les réponses du serveur IPTV sont
 * gardées telles quelles (texte JSON) dans IndexedDB, sans limite de 5 Mo ni écriture qui bloque l'écran.
 * En cas d'échec (stockage indisponible, navigation privée…), on fait simplement sans cache.
 */
export function textCache(name = 'nova-cache') {
  let db: Promise<IDBDatabase> | null = null
  const open = () => (db ??= new Promise<IDBDatabase>((ok, ko) => {
    const r = indexedDB.open(name, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('r')
    r.onsuccess = () => ok(r.result)
    r.onerror = () => ko(r.error)
  }))
  const run = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => {
    const s = (await open()).transaction('r', mode).objectStore('r')
    return new Promise<T>((ok, ko) => { const q = f(s); q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error) })
  }
  return {
    /** texte gardé il y a moins de maxAge ms, sinon null */
    async get(key: string, maxAge: number): Promise<string | null> {
      try {
        const v = await run<{ t: number; text: string } | undefined>('readonly', (s) => s.get(key))
        return v && Date.now() - v.t < maxAge ? v.text : null
      } catch { return null }
    },
    async set(key: string, text: string) { try { await run('readwrite', (s) => s.put({ t: Date.now(), text }, key)) } catch { /* simple confort */ } },
    /** supprime les réponses plus vieilles que maxAge (le stockage de la box est petit) */
    async prune(maxAge: number, keep: (key: string) => boolean = () => false) {
      try {
        const s = (await open()).transaction('r', 'readwrite').objectStore('r')
        const limit = Date.now() - maxAge
        await new Promise<void>((ok) => {
          const q = s.openCursor()
          q.onsuccess = () => {
            const c = q.result
            if (!c) return ok()
            if (!(c.value?.t > limit) && !keep(String(c.key))) c.delete()
            c.continue()
          }
          q.onerror = () => ok()
        })
      } catch { /* simple confort */ }
    },
    /** tout ce qui commence par prefix (les réponses d'un compte) */
    async clear(prefix: string) { try { await run('readwrite', (s) => s.delete(IDBKeyRange.bound(prefix, prefix + '\uffff'))) } catch { /* déjà absent */ } },
  }
}

function demoApi(): NovaApi {
  const ls = {
    get: <T,>(k: string, d: T): T => { try { const v = localStorage.getItem('nova.' + k); return v ? JSON.parse(v) : d } catch { return d } },
    set: (k: string, v: unknown) => { try { localStorage.setItem('nova.' + k, JSON.stringify(v)) } catch {} },
  }
  // sur iPad, le mot de passe est dans le trousseau ; il ne reste ici que si le trousseau est indisponible
  type Stored = Account & { password?: string }
  const stored = () => ls.get<Stored[]>('accounts', [])
  // mot de passe lu une fois dans le trousseau, puis gardé en mémoire le temps de la session
  const passwords = new Map<string, string>()
  const full = async (id: string) => {
    const a = stored().find((x) => x.id === id)
    if (!a) throw new Error(t('errors.accountNotFound'))
    const password = a.password ?? passwords.get(id) ?? await secret.get(`account:${id}`)
    if (!password) throw new Error(t('errors.passwordMissing'))
    passwords.set(id, password)
    return { ...a, password }
  }
  /** range le mot de passe dans le trousseau si possible ; sinon il reste dans le stockage de l'app */
  const protect = async (a: Stored): Promise<Stored> => {
    if (a.password == null || !(await secret.set(`account:${a.id}`, a.password))) return { ...a, encrypted: false }
    const { password: _p, ...rest } = a
    return { ...rest, encrypted: true }
  }
  const savedTmdbKey = async () => (await secret.get('tmdb')) ?? ls.get<string | null>('tmdbKey', null)
  const tmdbKey = async () => {
    const k = await savedTmdbKey()
    if (!k) throw new Error(t('errors.tmdbKeyMissing'))
    return k
  }
  // mêmes règles que sur PC : actions et paramètres sur liste blanche, délai limité, JSON uniquement
  const cache = textCache()
  // au démarrage : réponses de plus de 3 jours supprimées (programmes TV, fiches déjà vues…)
  // anciennes réponses (fiches, programmes) effacées ; jamais le catalogue, gardé quel que soit son âge : avec le
  // serveur coupé depuis des jours, il reste affiché
  if (isNative) void cache.prune(3 * 24 * 3600 * 1000, (key) => LIST_ACTIONS.has(key.split('|')[1]))
  /** réponse du serveur, en texte JSON (vérifié lisible) */
  const callText = async (a: { server: string; username: string; password: string }, action?: string, params: Record<string, string | number> = {}, timeoutMs = 45000) => {
    checkCall(action, params)
    const u = new URL('/player_api.php', a.server)
    u.searchParams.set('username', a.username); u.searchParams.set('password', a.password)
    if (action) u.searchParams.set('action', action)
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v))
    await rememberHosts([a.server])
    let r: Response
    try {
      // AbortSignal.timeout n'existe qu'à partir d'iOS 16
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
      r = await fetch(u, { signal, headers: { Accept: 'application/json' } })
    } catch (e) {
      throw new Error(t((e as Error)?.name === 'TimeoutError' ? 'errors.timeout' : 'errors.network'))
    }
    if (!r.ok) throw new Error(t('errors.serverStatus', { status: r.status }))
    let text: string
    try { text = await r.text() } catch { throw new Error(t('errors.badResponse')) }
    return text
  }
  const parse = (text: string) => { try { return JSON.parse(text) } catch { throw new Error(t('errors.badResponse')) } }
  const call = async (a: { server: string; username: string; password: string }, action?: string, params: Record<string, string | number> = {}, timeoutMs = 45000) =>
    parse(await callText(a, action, params, timeoutMs))
  const listeners: Record<string, Set<(e: PlayerEvent) => void>> = { progress: new Set(), exit: new Set(), error: new Set() }
  const sub = (k: string) => (cb: (e: PlayerEvent) => void) => { listeners[k].add(cb); return () => listeners[k].delete(cb) }
  // iPad : les événements du lecteur natif sont relayés comme ceux de mpv sur PC
  const keys = new Map<string, string>()
  if (NovaPlayer) {
    for (const name of ['progress', 'exit', 'error'] as const) {
      NovaPlayer.addListener(name, (e) => {
        const ev: PlayerEvent = { sid: e.sid, key: keys.get(e.sid) || '', position: e.position ?? null, duration: e.duration ?? null, now: e.now || undefined, eof: e.eof, next: e.next, goto: e.goto || undefined, message: e.message }
        listeners[name].forEach((cb) => cb(ev))
      })
    }
  }
  return {
    platform: isNative ? Capacitor.getPlatform() : 'web',
    accounts: {
      list: async () => {
        // profils enregistrés avant le trousseau : le mot de passe y est déplacé
        let all = stored()
        if (Keychain && all.some((a) => a.password != null)) {
          all = await Promise.all(all.map((a) => (a.password != null ? protect(a) : a)))
          ls.set('accounts', all)
        }
        await rememberHosts(all.map((a) => a.server))
        return all.map(({ password: _p, ...a }) => a)
      },
      login: async (f) => {
        // même nettoyage que sur PC (adresse, identifiant sans espaces autour, nom de 40 caractères au plus)
        const server = normalizeServer(f.server)
        const username = String(f.username || '').trim()
        const password = String(f.password || '')
        if (!username || !password) throw new Error(t('errors.credentialsRequired'))
        const data = await call({ server, username, password }, undefined, {}, 20000)
        if (Number(data?.user_info?.auth) !== 1) throw new Error(t('errors.badCredentials'))
        const all = stored()
        const id = all.find((a) => a.server === server && a.username === username)?.id || uuid()
        const name = String(f.name || '').trim().slice(0, 40) || username
        const acc = await protect({ id, name, server, username, password, encrypted: false })
        passwords.set(id, password)
        ls.set('accounts', [...all.filter((a) => a.id !== id), acc])
        const { password: _p, ...pub } = acc
        // le mot de passe renvoyé par le serveur ne reste pas dans l'interface (comme sur PC)
        const { password: _up, ...userInfo } = data.user_info || {}
        return { account: pub, userInfo }
      },
      remove: async (id) => { ls.set('accounts', stored().filter((a) => a.id !== id)); passwords.delete(id); await secret.remove(`account:${id}`); await cache.clear(`${id}|`) },
      info: async (id) => {
        const d = await call(await full(id), undefined, {}, 20000)
        const { password: _up, ...userInfo } = d?.user_info || {}
        return { userInfo: d?.user_info ? userInfo : null, serverInfo: d?.server_info || null }
      },
    },
    xtream: {
      // mêmes règles que le PC : réponse gardée cacheMs, « force » pour actualiser, ancienne réponse si le serveur échoue
      call: async (id, action, params = {}, opts) => {
        const maxAge = Math.max(0, Number(opts?.cacheMs) || 0)
        const key = `${id}|${action}|${JSON.stringify(params)}`
        if (maxAge > 0 && !opts?.force) {
          const hit = await cache.get(key, maxAge)
          if (hit !== null) { try { return JSON.parse(hit) } catch { /* abîmé : redemandé au serveur */ } }
        }
        // « Actualiser » (force) : en cas d'échec, une erreur (pas l'ancienne réponse présentée comme neuve)
        const fallback = async () => {
          const stale = maxAge > 0 && !opts?.force ? await cache.get(key, Infinity) : null
          if (stale !== null) { try { return { ok: true as const, data: JSON.parse(stale) } } catch { /* abîmé */ } }
          return { ok: false as const }
        }
        try {
          const text = await callText(await full(id), action, params)
          const data = parse(text)
          if (maxAge > 0) {
            // réponse d'erreur passagère : pas gardée, la bonne réponse d'avant sert encore
            if (cacheable(action, data)) void cache.set(key, text)
            else { const f = await fallback(); if (f.ok) return f.data }
          }
          return data
        } catch (e) {
          const f = await fallback()
          if (f.ok) return f.data
          throw e
        }
      },
      clearCache: async (id) => { await cache.clear(`${id}|`) },
    },
    player: {
      detect: async () => ({ mpv: !isNative, vlc: !isNative }),
      play: async (req) => {
        if (NovaPlayer) {
          const a = await full(req.accountId)
          keys.set(req.sid, req.key)
          return NovaPlayer.play(nativePlayOptions(a, req))
        }
        // simulation : avance de 25 minutes puis s'arrête
        setTimeout(() => {
          const duration = req.kind === 'live' ? null : 45 * 60
          const position = duration ? Math.min(duration, (req.startAt || 0) + 25 * 60) : null
          listeners.exit.forEach((cb) => cb({ sid: req.sid, key: req.key, position, duration, eof: false }))
        }, 1500)
        return { engine: t('player.demo') }
      },
      stop: async () => { await NovaPlayer?.stop() },
      onProgress: sub('progress'), onExit: sub('exit'), onError: sub('error'),
      // seulement sur Android (l'iPad ne connaît pas cette commande : rien à récupérer)
      takeSaved: async (sid) => {
        if (!NovaPlayer || Capacitor.getPlatform() !== 'android') return null
        const r = await NovaPlayer.takeSaved(sid ? { sid } : {}).catch(() => null)
        return r?.sid && r.duration ? { sid: r.sid, position: r.position || 0, duration: r.duration, at: r.at || 0 } : null
      },
    },
    store: {
      get: async (k) => ls.get(k, null),
      set: async (k, v) => ls.set(k, v),
    },
    downloads: NovaDownloads ? nativeDownloads(NovaDownloads, full) : demoDownloads(),
    tmdb: {
      status: async () => {
        if (await secret.get('tmdb')) return { configured: true, encrypted: true }
        return { configured: !!ls.get<string | null>('tmdbKey', null), encrypted: false }
      },
      setKey: async (key) => {
        const k = String(key || '').trim()
        await tmdbClient.check(k)
        // trousseau d'iOS si possible ; sinon (aperçu navigateur) stockage de l'app
        if (await secret.set('tmdb', k)) ls.set('tmdbKey', null)
        else ls.set('tmdbKey', k)
      },
      clearKey: async () => { await secret.remove('tmdb'); ls.set('tmdbKey', null) },
      // recherche : TMDB avec une clé, sinon Wikidata, sans compte
      searchPeople: async (q) => { const k = await savedTmdbKey(); return k ? tmdbClient.searchPeople(k, q) : wikidata.searchPeople(q) },
      searchTitles: async (q) => { const k = await savedTmdbKey(); return k ? tmdbClient.searchTitles(k, q) : wikidata.searchTitles(q) },
      person: async (id) => { const k = await savedTmdbKey(); return k ? tmdbClient.person(k, id) : wikidata.person(id) },
      searchCompanies: async (q) => { const k = await savedTmdbKey(); return k ? tmdbClient.searchCompanies(k, q) : wikidata.searchCompanies(q) },
      company: async (id) => { const k = await savedTmdbKey(); return k ? tmdbClient.company(k, id) : wikidata.company(id) },
      genre: async (kind, id) => tmdbClient.genre(await tmdbKey(), kind, id),
      find: async (kind, title, year) => tmdbClient.find(await tmdbKey(), kind, title, year),
      details: async (kind, id) => tmdbClient.details(await tmdbKey(), kind, id),
      collection: async (id) => tmdbClient.collection(await tmdbKey(), id),
    },
    display: {
      get: async () => ({ auto: true, scale: 1, factor: 1 }),
      set: async (p) => ({ auto: p.auto ?? true, scale: p.scale ?? 1, factor: 1 }),
      onChange: () => () => {},
    },
    openLink: async (name) => { window.open({ tmdbApi: 'https://www.themoviedb.org/settings/api', tmdbSignup: 'https://www.themoviedb.org/signup', tmdb: 'https://www.themoviedb.org', wikidata: 'https://www.wikidata.org' }[name], '_blank') },
    openTrailer: async (value) => {
      const id = youtubeId(value)
      if (!id) throw new Error(t('errors.badTrailer'))
      window.open(`https://www.youtube.com/watch?v=${id}`, '_blank')
    },
  }
}

/** Android et iPad : le lien est construit ici (comme pour la lecture), la file d'attente est native. */
function nativeDownloads(plugin: NovaDownloadsPlugin, full: (id: string) => Promise<{ server: string; username: string; password: string }>): DownloadsApi {
  const list = async () => (await plugin.list()).items ?? []
  return {
    list,
    add: async (reqs) => {
      const items: (DownloadRequest & { url: string })[] = []
      for (const r of reqs) {
        const ok = checkDownload(r)
        if (ok) items.push({ ...ok, url: downloadUrl(await full(ok.accountId), ok) })
      }
      if (items.length) await plugin.add({ items })
    },
    pause: async (id) => { await plugin.pause({ id }) },
    resume: async (id) => {
      const ok = checkDownload((await list()).find((x) => x.id === id))
      if (ok) await plugin.resume({ id, url: downloadUrl(await full(ok.accountId), ok) })
    },
    remove: async (id) => { await plugin.remove({ id }) },
    hold: async (on) => { await plugin.hold({ on }) },
    space: async () => { const r = await plugin.space(); return { free: r.free ?? null, used: r.used ?? 0 } },
    onChange: (cb) => {
      const h = plugin.addListener('change', (e) => cb(e.items ?? []))
      return () => { void h.then((x) => x.remove()) }
    },
  }
}

/** Aperçu navigateur (mode démo et tests) : téléchargement simulé, rien n'est écrit. */
const DEMO_FOLDER: DownloadFolder = { path: '/home/demo/Videos/Coco IPTV', custom: false }
function demoDownloads(): DownloadsApi {
  let folder = DEMO_FOLDER
  let items: DownloadItem[] = []
  let held = false
  const subs = new Set<(x: DownloadItem[]) => void>()
  const emit = () => { const copy = items.map((x) => ({ ...x })); subs.forEach((f) => f(copy)) }
  const set = (id: string, patch: Partial<DownloadItem>) => { items = items.map((x) => (x.id === id ? { ...x, ...patch } : x)); emit() }
  const SIZE = 1.5 * 1024 ** 3
  setInterval(() => {
    const run = items.find((x) => x.state === 'running')
    if (run && held) return set(run.id, { state: 'queued' })
    if (run) return set(run.id, run.done + SIZE / 8 >= SIZE ? { state: 'done', done: SIZE, size: SIZE } : { done: run.done + SIZE / 8, size: SIZE })
    const next = nextDownload(items, held)
    if (next) set(next.id, { state: 'running' })
  }, 400)
  return {
    list: async () => items.map((x) => ({ ...x })),
    add: async (reqs) => {
      const now = Date.now()
      reqs.forEach((r, i) => {
        const ok = checkDownload(r)
        const id = ok && `${ok.accountId}:${ok.kind}:${ok.streamId}`
        if (ok && id && !items.some((x) => x.id === id)) items = [...items, { ...ok, id, state: 'queued', done: 0, size: 0, addedAt: now + i }]
      })
      emit()
    },
    pause: async (id) => { if (items.some((x) => x.id === id && (x.state === 'running' || x.state === 'queued'))) set(id, { state: 'paused' }) },
    resume: async (id) => set(id, { state: 'queued', error: undefined }),
    remove: async (id) => { items = items.filter((x) => x.id !== id); emit() },
    hold: async (on) => { held = on },
    space: async () => ({ free: 41 * 1024 ** 3, used: items.reduce((n, x) => n + x.done, 0) }),
    // aperçu : la fenêtre du système est simulée par un autre disque
    folder: async () => folder,
    chooseFolder: async () => (folder = { path: '/media/disque2/Films', custom: true }),
    resetFolder: async () => (folder = DEMO_FOLDER),
    onChange: (cb) => { subs.add(cb); return () => subs.delete(cb) },
  }
}

export const api: NovaApi = window.nova ?? demoApi()
export const isDemo = !window.nova && !isNative

/**
 * Version du Microsoft Store : les catégories adultes sont toujours masquées, sans réglage pour les afficher
 * (le Store refuse les contenus pornographiques). Aperçu : « ?store » pour les tests.
 */
export const adultLocked = !!api.msStore || (isDemo && /[?&]store(?:[=&]|$)/.test(location.search))

/** Message d'erreur lisible : retire le préfixe technique ajouté par Electron aux erreurs du moteur. */
export function errMsg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** Adresse d'image sûre : passe par le cache vérifié du moteur dans l'application. */
export function img(url?: string | null): string {
  if (!url || !/^https?:\/\//i.test(url)) return ''
  if (window.nova) return `novaimg://img/?u=${encodeURIComponent(url)}`
  // iPad et Android : l'image est téléchargée par le système (pas de blocage des affiches en http dans l'app) ;
  // jamais vers le réseau local, sauf le serveur IPTV d'un profil installé chez soi
  if (isNative) {
    let host = ''
    try { host = new URL(url).host } catch { return '' }
    if (isLocalHost(new URL(url).hostname) && !accountHosts.has(host)) return ''
    return `${location.origin}/_capacitor_http_interceptor_?u=${encodeURIComponent(url)}`
  }
  return url
}

/** serveurs IPTV des profils enregistrés (leurs logos peuvent être sur le réseau local) */
const accountHosts = new Set<string>()
const allowed = new Map<string, Promise<void>>()
/** Le système doit connaître ces serveurs avant la première demande : c'est l'app qui les donne, jamais une adresse reçue. */
async function rememberHosts(list: string[]) {
  await Promise.all(list.map((server) => {
    let u: URL
    try { u = new URL(server) } catch { return undefined /* adresse invalide */ }
    accountHosts.add(u.host)
    if (!NovaDownloads) return undefined
    let p = allowed.get(u.origin)
    if (!p) allowed.set(u.origin, p = NovaDownloads.servers({ urls: [u.origin] }).catch(() => { allowed.delete(u.origin) }))
    return p
  }))
}
