import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { App as CapApp } from '@capacitor/app'
import { adultLocked, api, errMsg, isAndroid, isTV, type PlayerEvent } from './api'
import { uuid } from './uuid'
import { watchDownloads } from './downloads'
import { closeTvKeyboard, tvKeyboardOpen } from '../components/TvKeyboard'
import { tvSelectOpen } from '../components/Select'
import { backToBar, barFocused, searchKey } from './spatialNav'
import { useHomeSync, type SyncStatus } from './useHomeSync'
import { remoteLaunchOpen } from './remoteState'
import { deviceLanguage, normalizeLang, NO_SUBS } from './langs'
import { adoptFavs, favList, toggleFavLog, type FavLog } from './homeSync'
import { catLabel, episodeTitle, isAdult, listSignature, playerEpisodes, previousChannel, progressWithoutAdult, pruneProgress, resumeGroup, withoutAdult } from './utils'
// « tx » : le nom « t » sert déjà à la cible de lecture plus bas
import { t as tx, uiLanguage, type TKey } from './i18n'
import type { Account, Catalog, Category, Episode, LiveStream, Progress, Route, SeriesItem, Settings, UserInfo } from '../types'

// audio dans la langue de l'appareil, aucun sous-titre au départ (sur toutes les plateformes)
export const DEFAULT_SETTINGS: Settings = { engine: 'mpv', iosEngine: 'auto', iosSubs: NO_SUBS, slang: NO_SUBS, alang: deviceLanguage(), subScale: 1, autoNext: true, hideAdult: true, syncUrl: '', syncKey: '' }
// ancien réglage par défaut (avant la version 0.10.10) : remplacé par la langue de l'appareil, sans sous-titres
const OLD_DEFAULT_LANG = 'fr,fre,fra,en,eng'

/** Réglages enregistrés, mis au goût du jour (langues) */
export function loadedSettings(s: Partial<Settings>): Settings {
  const m = { ...DEFAULT_SETTINGS, ...s }
  m.alang = s.alang === OLD_DEFAULT_LANG ? DEFAULT_SETTINGS.alang : normalizeLang(m.alang, DEFAULT_SETTINGS.alang)
  m.slang = s.slang === OLD_DEFAULT_LANG ? NO_SUBS : normalizeLang(m.slang, NO_SUBS)
  m.iosSubs = normalizeLang(m.iosSubs, NO_SUBS)
  return m
}

// hiddenResume : films et séries retirés de « Continuer à regarder », avec la date du retrait (lib/utils resumeList)
// favLog : dernier ajout ou retrait de chaque favori, partagé par le serveur maison ; favorites en est la liste affichée
interface UserData { favorites: string[]; favLog: FavLog; progress: Record<string, Progress>; recentLive: number[]; hiddenResume: Record<string, number> }
const EMPTY_USER: UserData = { favorites: [], favLog: {}, progress: {}, recentLive: [], hiddenResume: {} }
const HIDDEN_MAX = 300

// les titres terminés restent marqués « Vu » ; seules les positions de reprise sont oubliées, et les titres
// retirés n'apparaissent plus (séries : pour leur épisode suivant) jusqu'à la prochaine lecture
function forgetResume(u: UserData, groups: (g: string) => boolean): UserData {
  const now = Date.now()
  const done = (p: Progress) => p.duration > 0 && p.position / p.duration >= 0.95
  const progress = Object.fromEntries(Object.entries(u.progress).filter(([, p]) => !groups(resumeGroup(p)) || done(p)))
  const hidden = { ...u.hiddenResume }
  // noté pour chaque titre retiré (films aussi) : le serveur maison le retire aussi des autres appareils
  for (const p of Object.values(u.progress)) if (groups(resumeGroup(p))) hidden[resumeGroup(p)] = now
  return { ...u, progress, hiddenResume: Object.fromEntries(Object.entries(hidden).sort((a, b) => b[1] - a[1]).slice(0, HIDDEN_MAX)) }
}

export type PlayTarget =
  | { kind: 'live'; stream: LiveStream }
  | { kind: 'movie'; id: number; ext?: string; title: string; subtitle?: string; image?: string; startAt?: number }
  | { kind: 'episode'; series: SeriesItem; episode: Episode; queue: Episode[]; startAt?: number; auto?: boolean }

interface Toast { id: number; text: string; tone: 'info' | 'error' }

/** Serveur IPTV joignable ? Vérifié au lancement, toutes les 2 minutes, au retour dans l'app et après une lecture ratée. */
export interface ServerState { status: 'checking' | 'ok' | 'down'; info: UserInfo | null; error?: string; refused?: boolean }
const SERVER_CHECK_MS = 2 * 60 * 1000

interface AppState {
  account: Account
  userInfo: UserInfo | null
  catalog: Catalog
  refreshing: boolean
  refresh(): Promise<void>
  logout(): void
  // navigation
  push(r: Route): void
  back(): void
  root(r: Route): void
  // réglages et données
  settings: Settings
  setSettings(p: Partial<Settings>): void
  isFav(key: string): boolean
  toggleFav(key: string): void
  favorites: string[]
  progress: Record<string, Progress>
  recentLive: number[]
  hiddenResume: Record<string, number>
  /** vide l'historique : chaînes récentes, ou lectures en cours (« Continuer à regarder ») */
  clearHistory(what: 'live' | 'resume'): void
  /** retire un seul film ou une seule série de « Continuer à regarder » (resumeGroup) */
  removeResume(group: string): void
  /** retire une seule chaîne de « Chaînes récentes » */
  removeRecentLive(id: number): void
  /** serveur maison : progression partagée entre les appareils (état, et envoi/réception tout de suite) */
  homeSync: { status: SyncStatus; run(): Promise<void> }
  // catégories visibles (filtre adulte)
  visible(cats: Category[]): Category[]
  allowed(categoryId: string, cats: Category[]): boolean
  // lecture
  play(t: PlayTarget): void
  nowPlaying: string | null
  toast(text: string, tone?: Toast['tone']): void
  // serveur IPTV
  server: ServerState
  checkServer(): Promise<void>
}

const Ctx = createContext<AppState | null>(null)
// pile des écrans à part : changer d'écran ne redessine pas toutes les affiches des écrans gardés en mémoire
const NavCtx = createContext<Route[]>([{ name: 'home' }])
export const useStack = () => useContext(NavCtx)

// touche Retour sur un écran du menu : l'écran peut s'en servir d'abord (Films sur la box : retour aux catégories)
let backHook: (() => boolean) | null = null
export function setBackHook(fn: (() => boolean) | null) { backHook = fn }
export const useApp = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp hors du fournisseur')
  return v
}

const TEXT_FIELDS = ['name', 'category_name', 'title', 'year', 'releaseDate', 'genre', 'plot', 'cast', 'director', 'rating']
// catégorie en texte, modifiée sur place : les listes viennent d'être lues (pas de copie de dizaines de
// milliers d'objets, qui doublerait la mémoire au démarrage sur une box)
const str = <T extends { category_id: unknown }>(list: unknown): T[] => {
  if (!Array.isArray(list)) return []
  const out = (list as T[]).filter((x) => x && typeof x === 'object')
  for (const x of out) {
    x.category_id = String(x.category_id ?? '')
    // textes du serveur toujours en texte : un nom absent ou un nombre ne fait plus planter l'affichage
    const o = x as Record<string, unknown>
    for (const k of TEXT_FIELDS) if (k in o && typeof o[k] !== 'string') o[k] = o[k] == null ? '' : String(o[k])
  }
  return out
}

/** Le catalogue gardé est actualisé en arrière-plan au-delà de 12 h. */
export const CATALOG_FRESH_MS = 12 * 3600 * 1000
/** Date de la dernière actualisation du catalogue d'un compte (api.store) */
export const catalogAtKey = (accountId: string) => `catalogAt.${accountId}`
// au démarrage, le catalogue gardé sert quel que soit son âge (affichage immédiat) ; il est actualisé ensuite
const ANY_AGE = 365 * 86400e3

const CATALOG_STEPS: [keyof Catalog, string, TKey][] = [
  ['liveCats', 'get_live_categories', 'catalog.liveCats'],
  ['vodCats', 'get_vod_categories', 'catalog.vodCats'],
  ['seriesCats', 'get_series_categories', 'catalog.seriesCats'],
  ['live', 'get_live_streams', 'catalog.live'],
  ['vod', 'get_vod_streams', 'catalog.vod'],
  ['series', 'get_series', 'catalog.series'],
]

/**
 * Actualisation en arrière-plan : les listes sont redemandées une par une et remplacées seulement si elles ont
 * changé (une box n'a jamais deux catalogues entiers en mémoire). Une erreur ou une réponse invalide du serveur
 * laisse l'ancienne liste en place (le cache garde la bonne réponse).
 */
export async function refreshCatalogParts(accountId: string, current: () => Catalog, onPart: (k: keyof Catalog, list: unknown[]) => void, alive: () => boolean = () => true) {
  // « force » : la réponse du serveur est demandée ; s'il échoue (box sans réseau…), une erreur arrête
  // l'actualisation sans toucher au catalogue, et la date d'actualisation n'est pas avancée (nouvel essai plus tard)
  const opts = { cacheMs: CATALOG_FRESH_MS, force: true }
  // réponse suspecte (liste vide alors qu'on en avait une) : l'ancienne reste, et on réessaiera plus tard
  let complete = true
  for (const [k, action] of CATALOG_STEPS) {
    // profil changé ou app fermée pendant l'actualisation : on n'analyse plus les grosses listes pour rien
    if (!alive()) return false
    const raw = await api.xtream.call(accountId, action, {}, opts)
    if (!Array.isArray(raw)) throw new Error(tx('errors.badResponse'))
    const list = str<{ category_id: unknown }>(raw)
    if (!list.length && (current()[k] as unknown[]).length) { complete = false; continue }
    if (listSignature(list) !== listSignature(current()[k] as unknown[])) onPart(k, list)
  }
  return complete
}

export async function loadCatalog(accountId: string, force = false, onStep?: (label: string, done: number) => void): Promise<Catalog> {
  const opts = { cacheMs: force ? CATALOG_FRESH_MS : ANY_AGE, force }
  const steps = CATALOG_STEPS
  let done = 0
  const out = {} as Record<keyof Catalog, unknown>
  const load = async ([k, action, label]: (typeof steps)[number]) => {
    const raw = await api.xtream.call(accountId, action, {}, opts)
    // « Actualiser » : une réponse qui n'est pas une liste (« auth: 0 »…) ne doit pas vider le catalogue
    if (force && !Array.isArray(raw)) throw new Error(tx('errors.badResponse'))
    out[k] = str(raw)
    onStep?.(tx(label), ++done)
  }
  // petites listes (catégories) ensemble, puis les trois grosses l'une après l'autre : sur une box à peu de
  // mémoire, trois énormes réponses lues en même temps peuvent faire planter le moteur web
  await Promise.all(steps.slice(0, 3).map(load))
  for (const step of steps.slice(3)) await load(step)
  return out as unknown as Catalog
}

type Meta = Omit<Progress, 'position' | 'duration' | 'updated'>
/** prev : chaîne regardée juste avant (direct), proposée par le bouton « Chaîne précédente » du lecteur */
interface Session { sid: string; key: string; target: PlayTarget; meta?: Meta; prev?: LiveStream }

export function AppProvider(props: { account: Account; userInfo: UserInfo | null; catalog: Catalog; onLogout(): void; children: ReactNode }) {
  const { account, userInfo, onLogout } = props
  const [catalog, setCatalog] = useState(props.catalog)
  const [refreshing, setRefreshing] = useState(false)
  const [stack, setStack] = useState<Route[]>([{ name: 'home' }])
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS)
  const [user, setUser] = useState<UserData>(EMPTY_USER)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [nowPlaying, setNowPlaying] = useState<string | null>(null)
  const userKey = `user.${account.id}`
  // position de la lecture en cours : écrite directement sur le disque toutes les 5 s,
  // sans passer par l'état React (sinon tout l'écran se redessinerait à chaque fois)
  const pendingKey = `pending.${account.id}`
  // titre de chaque lecture récente, aussi sur le disque : si iOS recharge l'interface pendant que le lecteur
  // reste ouvert, sa progression et sa fin sont encore reconnues (sinon la position était perdue)
  const metasKey = `sessions.${account.id}`
  const savedMetas = useRef<Record<string, Meta>>({})
  const loaded = useRef(false)
  const [ready, setReady] = useState(false)

  // ---------- chargement / sauvegarde ----------
  useEffect(() => {
    api.store.get<Record<string, Meta>>(metasKey).then((m) => { if (m && typeof m === 'object') savedMetas.current = { ...m, ...savedMetas.current } }).catch(() => {})
    Promise.all([api.store.get<Settings>('settings'), api.store.get<UserData>(userKey), api.store.get<Progress>(pendingKey),
      api.store.get<Record<string, Meta>>(metasKey), api.player.takeSaved?.().catch(() => null) ?? null]).then(([s, u, pending, metas, saved]) => {
      if (s) setSettingsState(loadedSettings(s))
      const data = { ...EMPTY_USER, ...u }
      if (!data.hiddenResume || typeof data.hiddenResume !== 'object') data.hiddenResume = {}
      data.favLog = adoptFavs(data.favorites, data.favLog && typeof data.favLog === 'object' ? data.favLog : {})
      // lecture interrompue brutalement (plantage, coupure, app fermée par Android pendant la pause) : on récupère
      // sa dernière position, celle reçue par l'app ou celle gardée par le lecteur d'Android, la plus récente
      const meta = saved && metas && typeof metas === 'object' ? metas[saved.sid] : undefined
      const kept = meta && saved ? { ...meta, position: saved.position, duration: saved.duration, updated: saved.at } : null
      for (const p of [pending, kept]) {
        if (p && (!data.progress[p.key] || data.progress[p.key].updated < p.updated)) data.progress = { ...data.progress, [p.key]: p }
      }
      data.progress = pruneProgress(data.progress)
      // fusion : un favori ou une chaîne lancée pendant le chargement n'est pas perdu
      setUser((cur) => (cur === EMPTY_USER ? data : {
        favLog: { ...data.favLog, ...cur.favLog },
        favorites: favList({ ...data.favLog, ...cur.favLog }),
        progress: { ...data.progress, ...cur.progress },
        recentLive: [...new Set([...cur.recentLive, ...data.recentLive])].slice(0, 20),
        hiddenResume: { ...data.hiddenResume, ...cur.hiddenResume },
      }))
      // récupérée une fois pour toutes : sinon elle reviendrait à chaque démarrage, même après « Effacer »
      if (pending) api.store.set(pendingKey, null)
      loaded.current = true
      setReady(true)
    }).catch(() => { loaded.current = true; setReady(true) }) // lecture impossible : on enregistre quand même la suite
  }, [userKey, pendingKey, metasKey])
  useEffect(() => { if (loaded.current) api.store.set(userKey, user) }, [user, userKey])

  // ---------- serveur maison : même « Continuer à regarder », « Ma liste » et favoris sur tous les appareils ----------
  const sync = useHomeSync({ account, url: settings.syncUrl, secret: settings.syncKey, user, setUser, ready })
  const syncProgress = useRef(sync.progress); syncProgress.current = sync.progress
  // retour sur l'Accueil : ce qui a été regardé ailleurs entre-temps
  const atHome = stack.length === 1 && stack[0].name === 'home'
  useEffect(() => { if (atHome) sync.pull() }, [atHome, sync.pull]) // eslint-disable-line react-hooks/exhaustive-deps
  const homeSync = useMemo(() => ({ status: sync.status, run: sync.run }), [sync.status, sync.run])

  const setSettings = useCallback((p: Partial<Settings>) => {
    setSettingsState((s) => { const n = { ...s, ...p }; api.store.set('settings', n); return n })
  }, [])

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t.slice(-2), { id, text, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 7000 : 4200)
  }, [])

  // ---------- taille de l'interface : message seulement pour les raccourcis clavier ----------
  useEffect(() => api.display.onChange((d) => {
    if (d.source === 'shortcut') toast(tx(d.auto ? 'toast.uiScaleAuto' : 'toast.uiScale', { pct: Math.round(d.scale * 100) }))
  }), [toast])

  // ---------- navigation ----------
  const push = useCallback((r: Route) => setStack((s) => [...s, r]), [])
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), [])
  const root = useCallback((r: Route) => setStack([r]), [])

  // Android : le bouton « retour » (téléphone ou télécommande) revient à l'écran précédent ; sur une box,
  // il remonte ensuite à la barre du haut ; depuis Films, Séries,
  // TV en direct… il ramène à l'Accueil, et depuis l'Accueil il faut appuyer deux fois pour mettre l'app en arrière-plan
  const depth = useRef(1); depth.current = stack.length
  const rootName = useRef('home'); rootName.current = stack[0].name
  const lastBack = useRef(0)
  useEffect(() => {
    const onBack = () => {
      if (tvKeyboardOpen()) return // Retour ferme d'abord le clavier à l'écran (TvKeyboard)
      if (tvSelectOpen()) return // … ou la liste déroulante ouverte (Select)
      if (remoteLaunchOpen()) return // … ou la carte « télécommande » de l'ouverture (RemoteLaunch)
      if (depth.current > 1) { back(); return }
      if (!(isTV && barFocused()) && backHook?.()) return
      if (isTV && backToBar(rootName.current === 'home')) return
      if (rootName.current !== 'home') {
        closeTvKeyboard()
        root({ name: 'home' }) // l'Accueil place lui-même la sélection sur le film à la une
        return
      }
      const now = Date.now()
      if (now - lastBack.current < 3000) { lastBack.current = 0; if (isAndroid) CapApp.minimizeApp(); return }
      lastBack.current = now
      toast(tx('toast.backAgain'))
    }
    // « nova-back » : même chose sans Android (tests de la box dans le navigateur)
    window.addEventListener('nova-back', onBack)
    const sub = isAndroid ? CapApp.addListener('backButton', onBack) : null
    return () => { window.removeEventListener('nova-back', onBack); sub?.then((h) => h.remove()) }
  }, [back, root, toast])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select')
      if (e.key === 'Escape' || (e.key === 'Backspace' && !typing)) back()
      if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (e.key === '/' && !typing)) { e.preventDefault(); root({ name: 'search' }) }
      // bouton loupe d'une télécommande (quand la WebView le reçoit comme une touche)
      if (e.key === 'BrowserSearch') { e.preventDefault(); searchKey(() => root({ name: 'search' })) }
    }
    const onMouse = (e: MouseEvent) => { if (e.button === 3) back() }
    // texte tapé sur le téléphone sans champ choisi sur la box : la recherche s'ouvre (lib/remote.ts)
    const onSearch = () => root({ name: 'search' })
    window.addEventListener('nova-open-search', onSearch)
    // onglets de la télécommande du téléphone
    const onNav = (e: Event) => {
      const to = (e as CustomEvent<string>).detail
      if (to !== 'home' && to !== 'movies' && to !== 'series' && to !== 'live' && to !== 'search') return
      // le clavier ouvert sur un champ de l'écran quitté se ferme (sinon le texte du téléphone y partirait)
      closeTvKeyboard()
      root({ name: to })
    }
    window.addEventListener('nova-nav', onNav)
    // bouton loupe de la télécommande de la box, transmis par l'app Android (MainActivity.java)
    const onSearchKey = () => { closeTvKeyboard(); searchKey(() => root({ name: 'search' })) }
    window.addEventListener('nova-search-key', onSearchKey)
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mouseup', onMouse); window.removeEventListener('nova-open-search', onSearch); window.removeEventListener('nova-nav', onNav); window.removeEventListener('nova-search-key', onSearchKey) }
  }, [back, root])

  // ---------- favoris ----------
  const favSet = useMemo(() => new Set(user.favorites), [user.favorites])
  const isFav = useCallback((k: string) => favSet.has(k), [favSet])
  const clearHistory = useCallback((what: 'live' | 'resume') => {
    setUser((u) => what === 'live' ? { ...u, recentLive: [] } : forgetResume(u, () => true))
  }, [])
  const removeResume = useCallback((group: string) => setUser((u) => forgetResume(u, (g) => g === group)), [])
  const removeRecentLive = useCallback((id: number) => setUser((u) => ({ ...u, recentLive: u.recentLive.filter((x) => x !== id) })), [])

  const toggleFav = useCallback((k: string) => {
    setUser((u) => { const favLog = toggleFavLog(u.favLog, k); return { ...u, favLog, favorites: favList(favLog) } })
  }, [])

  // ---------- catégories ----------
  // version du Microsoft Store : toujours masquées, quel que soit le réglage
  const hideAdult = settings.hideAdult || adultLocked
  // titres adultes retirés à la source : Ma liste, chaînes récentes et favoris ne peuvent plus les montrer
  const shownCatalog = useMemo(() => (hideAdult ? withoutAdult(catalog) : catalog), [catalog, hideAdult])
  const shownProgress = useMemo(() => progressWithoutAdult(user.progress, catalog, shownCatalog), [user.progress, catalog, shownCatalog])
  const visible = useCallback((cats: Category[]) => (hideAdult ? cats.filter((c) => !isAdult(c)) : cats), [hideAdult])
  // ensemble des catégories masquées, calculé une fois par liste : vérifier un titre coûte O(1)
  const hidden = useMemo(() => new WeakMap<Category[], Set<string>>(), [hideAdult]) // eslint-disable-line
  const allowed = useCallback((id: string, cats: Category[]) => {
    if (!hideAdult) return true
    let set = hidden.get(cats)
    if (!set) { set = new Set(cats.filter(isAdult).map((c) => c.category_id)); hidden.set(cats, set) }
    return !set.has(id)
  }, [hideAdult, hidden])

  // ---------- lecture ----------
  // chaque lecture a son propre identifiant (sid) : relancer le même titre ne mélange pas les deux sessions
  const sessions = useRef(new Map<string, Session>())
  const current = useRef<Session | null>(null)
  const pendingSid = useRef<string | null>(null)
  // dernière position reçue de chaque lecture : gardée si le lecteur se ferme sans la donner (erreur, flux coupé)
  const lastProgress = useRef(new Map<string, Progress>())
  const settingsRef = useRef(settings); settingsRef.current = settings
  const recentLiveRef = useRef(user.recentLive); recentLiveRef.current = user.recentLive
  // formats de flux autorisés par le fournisseur (certains n'acceptent que le HLS .m3u8)
  const formats = useRef<string[] | undefined>(userInfo?.allowed_output_formats)

  // ---------- serveur IPTV : joignable ou coupé ----------
  // le catalogue gardé reste affiché quand le serveur est coupé : un bandeau le dit (sinon on ne le découvre
  // qu'en lançant un film)
  const [server, setServer] = useState<ServerState>({ status: 'checking', info: userInfo })
  const serverRef = useRef(server); serverRef.current = server
  const checking = useRef<Promise<void> | null>(null)
  const checkServer = useCallback(() => (checking.current ??= (async () => {
    const wasDown = serverRef.current.status === 'down'
    if (serverRef.current.status !== 'ok') setServer((s) => ({ ...s, status: 'checking' }))
    try {
      const r = await api.accounts.info(account.id)
      if (!r.userInfo) throw new Error(tx('server.down'))
      // le serveur répond mais refuse le compte (mot de passe changé, abonnement coupé) : mêmes règles qu'à la connexion
      if (r.userInfo.auth != null && Number(r.userInfo.auth) !== 1) {
        setServer((s) => ({ ...s, status: 'down', refused: true, error: tx('server.refused') }))
        return
      }
      formats.current = r.userInfo.allowed_output_formats ?? formats.current
      setServer({ status: 'ok', info: r.userInfo })
      if (wasDown) toast(tx('server.back'))
    } catch (e) {
      setServer((s) => ({ ...s, status: 'down', refused: false, error: errMsg(e) }))
    } finally {
      checking.current = null
    }
  })()), [account.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const checkRef = useRef(checkServer); checkRef.current = checkServer
  useEffect(() => {
    void checkRef.current()
    const timer = setInterval(() => { void checkRef.current() }, SERVER_CHECK_MS)
    // retour dans l'app (box rallumée, fenêtre réaffichée) ou réseau revenu : on revérifie tout de suite
    const again = () => { if (document.visibilityState === 'visible') void checkRef.current() }
    document.addEventListener('visibilitychange', again)
    window.addEventListener('online', again)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again); window.removeEventListener('online', again) }
  }, [account.id])

  // téléchargements : la liste suit le moteur ; ils reprennent quelques secondes après la fin d'une lecture
  // (pas entre deux épisodes enchaînés)
  useEffect(() => { watchDownloads(api.downloads) }, [])
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const releaseDownloads = useCallback(() => {
    clearTimeout(releaseTimer.current)
    releaseTimer.current = setTimeout(() => { if (!current.current) void api.downloads?.hold(false).catch(() => {}) }, 4000)
  }, [])

  const play = useCallback((t: PlayTarget) => {
    const sid = uuid()
    let req: Parameters<typeof api.player.play>[0]
    let meta: Meta | undefined
    let prev: LiveStream | undefined
    if (t.kind === 'live') {
      const catName = catalog.liveCats.find((c) => c.category_id === t.stream.category_id)?.category_name
      const category = catName ? catLabel(catName).label : ''
      const f = formats.current
      const ext = !f?.length || f.includes('ts') ? 'ts' : f.includes('m3u8') ? 'm3u8' : f[0]
      // la dernière autre chaîne regardée : bouton « Chaîne précédente » dans le lecteur (comme la touche des télécommandes)
      prev = previousChannel(recentLiveRef.current, t.stream.stream_id, shownCatalog.live)
      req = { accountId: account.id, kind: 'live', streamId: t.stream.stream_id, ext, title: t.stream.name, key: `live:${t.stream.stream_id}`, sid, ui: { subtitle: category || tx('nav.live'), hasNext: !!prev, lang: uiLanguage() }, formats: f }
      setUser((u) => ({ ...u, recentLive: [t.stream.stream_id, ...u.recentLive.filter((x) => x !== t.stream.stream_id)].slice(0, 20) }))
    } else if (t.kind === 'movie') {
      const key = `movie:${t.id}`
      req = { accountId: account.id, kind: 'movie', streamId: t.id, ext: t.ext, title: t.title, startAt: t.startAt, key, sid, ui: { subtitle: t.subtitle, lang: uiLanguage() } }
      meta = { key, kind: 'movie', id: String(t.id), title: t.title, image: t.image, ext: t.ext }
    } else {
      const ep = t.episode
      const key = `ep:${ep.id}`
      const s = Number(ep.season) || 1
      const label = `S${String(s).padStart(2, '0')} E${String(ep.episode_num).padStart(2, '0')}`
      const at = t.queue.findIndex((x) => x.id === ep.id)
      const hasNext = at >= 0 && at < t.queue.length - 1
      // Android et iPad : toute la série, pour choisir une autre saison ou un autre épisode depuis le lecteur
      const episodes = playerEpisodes(t.queue, api.platform)
      req = { accountId: account.id, kind: 'episode', streamId: ep.id, ext: ep.container_extension, title: t.series.name, startAt: t.startAt, key, sid, ui: { subtitle: `${label} · ${episodeTitle(ep)}`, hasNext, lang: uiLanguage(), episodes }, auto: t.auto }
      meta = { key, kind: 'episode', id: ep.id, title: t.series.name, subtitle: label, image: ep.info?.movie_image || t.series.cover, ext: ep.container_extension, seriesId: t.series.series_id, season: s, last: at >= 0 && at === t.queue.length - 1 }
    }
    if (meta) {
      savedMetas.current = Object.fromEntries([...Object.entries(savedMetas.current).slice(-9), [sid, meta]])
      void api.store.set(metasKey, savedMetas.current)
    }
    const { engine, iosEngine, iosSubs, slang, alang, subScale, autoNext } = settingsRef.current
    req.prefs = { engine, iosEngine, iosSubs, slang, alang, subScale, autoNext }
    const session: Session = { sid, key: req.key, target: t, meta, prev }
    sessions.current.set(sid, session)
    current.current = session
    setNowPlaying(req.key)
    // un seul téléchargement à la fois, en pause pendant la lecture (une connexion chez le fournisseur)
    clearTimeout(releaseTimer.current)
    void api.downloads?.hold(true).catch(() => {})
    api.player.play(req)
      .then((r) => {
        // lecteur fermé avant l'arrivée de l'épisode suivant : rien n'est relancé
        if (r.skipped) {
          sessions.current.delete(sid)
          if (current.current?.sid === sid) { current.current = null; setNowPlaying(null) }
          return
        }
        toast(tx('toast.playing', { engine: r.engine, title: req.title }))
      })
      .catch((e) => {
        sessions.current.delete(sid)
        if (current.current?.sid === sid) { current.current = null; setNowPlaying(null); releaseDownloads() }
        toast(errMsg(e), 'error')
        void checkRef.current() // serveur coupé ? le bandeau le dira
      })
  }, [account.id, catalog.liveCats, shownCatalog.live, toast, metasKey, releaseDownloads])

  useEffect(() => {
    const entry = (e: PlayerEvent): Progress | null => {
      const meta = sessions.current.get(e.sid)?.meta ?? savedMetas.current[e.sid]
      if (!meta || !e.duration || e.position == null) return null
      return { ...meta, position: e.position, duration: e.duration, updated: Date.now() }
    }
    const offP = api.player.onProgress((e) => {
      const p = entry(e)
      if (!p) return
      lastProgress.current.set(e.sid, p)
      pendingSid.current = e.sid
      api.store.set(pendingKey, p)
      syncProgress.current(e.sid, p, e.now)
    })
    const offE = api.player.onExit((e) => {
      // la position finale est enregistrée même si une autre lecture a déjà pris le relais ; fermé sans position
      // (erreur, flux coupé) : la dernière reçue
      const p = entry(e) ?? lastProgress.current.get(e.sid) ?? null
      lastProgress.current.delete(e.sid)
      const s = sessions.current.get(e.sid)
      sessions.current.delete(e.sid)
      if (p) setUser((u) => ({ ...u, progress: { ...u.progress, [p.key]: p } }))
      if (pendingSid.current === e.sid) { pendingSid.current = null; api.store.set(pendingKey, null) }
      // reçue : celle gardée par le lecteur d'Android ne doit pas revenir au démarrage (après « Retirer »…)
      void api.player.takeSaved?.(e.sid).catch(() => null)
      const c = current.current
      if (!s || !c || c.sid !== e.sid) return
      current.current = null
      setNowPlaying(null)
      releaseDownloads()
      // « Chaîne précédente » demandée dans le lecteur
      if (c.target.kind === 'live' && e.next && s.prev) play({ kind: 'live', stream: s.prev })
      if (c.target.kind === 'episode' && (e.goto || e.next || (e.eof && settingsRef.current.autoNext))) {
        const { queue, episode, series } = c.target
        const i = queue.findIndex((x) => x.id === episode.id)
        // épisode choisi dans le lecteur (Android et iPad), sinon le suivant
        const next = e.goto ? queue.find((x) => String(x.id) === e.goto) : queue[i + 1]
        // le lecteur (PC, iPad, Android) est resté ouvert et attend l'épisode : on l'envoie tout de suite
        if (next) { toast(tx('toast.nextEpisode')); play({ kind: 'episode', series, episode: next, queue, auto: true }) }
      }
    })
    const offErr = api.player.onError((e) => { toast(e.message || tx('errors.player'), 'error'); void checkRef.current() })
    return () => { offP(); offE(); offErr() }
  }, [play, toast, pendingKey, releaseDownloads])

  // ---------- actualisation ----------
  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const next = await loadCatalog(account.id, true)
      const cur = catalogRef.current
      const kept = (Object.keys(next) as (keyof Catalog)[]).filter((k) => !next[k].length && cur[k].length)
      // plus aucun film, série ni chaîne : réponse anormale, le catalogue actuel est gardé
      if (kept.includes('live') && kept.includes('vod') && kept.includes('series')) throw new Error(tx('errors.badResponse'))
      setCatalog(Object.fromEntries((Object.keys(next) as (keyof Catalog)[]).map((k) => [k, kept.includes(k) ? cur[k] : next[k]])) as unknown as Catalog)
      if (!kept.length) void api.store.set(catalogAtKey(account.id), Date.now())
      toast(tx('toast.catalogUpdated'))
    }
    catch (e) { toast(errMsg(e), 'error') }
    finally { setRefreshing(false) }
  }, [account.id, toast])

  // catalogue gardé affiché tout de suite au démarrage, même ancien : au-delà de 12 h, il est actualisé en
  // arrière-plan, une liste après l'autre, sans perdre la position ni la sélection dans les écrans
  const catalogRef = useRef(catalog); catalogRef.current = catalog
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const key = catalogAtKey(account.id)
    api.store.get<number>(key).then((at) => {
      if (!alive || (at && Date.now() - at < CATALOG_FRESH_MS)) return
      // pas pendant le démarrage : l'accueil et ses images passent d'abord
      timer = setTimeout(() => {
        refreshCatalogParts(account.id, () => catalogRef.current, (k, list) => {
          if (alive) setCatalog((c) => ({ ...c, [k]: list }))
        }, () => alive).then((complete) => { if (alive && complete) void api.store.set(key, Date.now()) }).catch(() => { /* serveur injoignable : on garde le catalogue */ })
      }, 6000)
    }).catch(() => {})
    return () => { alive = false; clearTimeout(timer) }
  }, [account.id])

  // valeur stable : les écrans ne se redessinent que si une donnée qu'ils affichent change
  const value = useMemo<AppState>(() => ({
    account, userInfo, catalog: shownCatalog, refreshing, refresh, logout: onLogout,
    push, back, root, settings, setSettings, isFav, toggleFav, favorites: user.favorites,
    progress: shownProgress, recentLive: user.recentLive, hiddenResume: user.hiddenResume, clearHistory, removeResume, removeRecentLive, visible, allowed, play, nowPlaying, toast,
    server, checkServer, homeSync,
  }), [account, userInfo, shownCatalog, shownProgress, refreshing, refresh, onLogout, push, back, root, settings, setSettings, isFav, toggleFav, user, clearHistory, removeResume, removeRecentLive, visible, allowed, play, nowPlaying, toast, server, checkServer, homeSync])

  return (
    <Ctx.Provider value={value}>
      <NavCtx.Provider value={stack}>{props.children}</NavCtx.Provider>
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}
      </div>
    </Ctx.Provider>
  )
}
