// Réglage automatique de la fluidité selon la puissance de l'appareil.
// Au démarrage : nombre de cœurs, mémoire (Chrome / Android seulement), durée réelle des premières images et type
// d'appareil (box TV, tablette, téléphone, PC). Le niveau trouvé est gardé (localStorage) : le démarrage suivant
// ne mesure rien et l'interface est réglée dès la première image. Une nouvelle mesure a lieu de temps en temps,
// en arrière-plan, pour le démarrage d'après.
//
// Trois niveaux :
//  - « light » (léger)  : aucun effet coûteux (flous, ombres, animations), petites affiches, peu d'avance ;
//  - « normal »         : effets légers, sans flous d'arrière-plan ni animations décoratives ;
//  - « rich » (riche)   : tous les effets.
// Toujours automatique : aucun choix dans les Réglages (le moins de réglages possible).
// Sur une box TV, rien n'est jamais ajouté : le mode TV (styles .platform-tv) est déjà au plus léger, et le
// niveau « light » allège encore un peu (affiches plus petites, moins d'images d'avance).
import { useSyncExternalStore } from 'react'

export type Tier = 'light' | 'normal' | 'rich'
export type DeviceKind = 'tv' | 'phone' | 'tablet' | 'desktop'

export interface PerfMetrics {
  /** navigator.hardwareConcurrency (absent : inconnu) */
  cores?: number
  /** navigator.deviceMemory en Go, arrondi par le navigateur (0.25 … 8) ; absent hors Chrome / Android */
  memoryGb?: number
  /** durée médiane d'une image en ms (16,7 = 60 images/s), mesurée au démarrage */
  frameMs?: number
  device: DeviceKind
  platform: 'android' | 'ios' | 'electron' | 'web'
}

/** Niveau conseillé pour ces mesures (fonction pure, testée). */
export function pickTier(m: PerfMetrics): Tier {
  const { cores, memoryGb, frameMs } = m
  // Safari (iPad) annonce souvent peu de cœurs, quel que soit l'appareil : on ne s'y fie pas
  const coresKnown = cores != null && cores > 0 && m.platform !== 'ios'
  const slowFrames = frameMs != null && frameMs > 28 // moins de ~35 images par seconde
  const okFrames = frameMs == null || frameMs <= 20 // 50 images par seconde ou plus
  // signes d'un appareil modeste : un seul suffit
  if (slowFrames) return 'light'
  if (memoryGb != null && memoryGb <= 2) return 'light'
  if (coresKnown && cores! <= 2) return 'light'
  // box TV : au mieux « normal » (le mode TV n'ajoute jamais d'effets) ; 4 cœurs ou moins = box d'entrée de gamme
  if (m.device === 'tv') return coresKnown && cores! <= 4 ? 'light' : 'normal'
  if (!okFrames) return 'normal'
  if (memoryGb != null && memoryGb < 4) return 'normal'
  // iPad, iPhone : jamais « riche ». Les flous de chaque affiche (note, cœur) sont recalculés à chaque image pendant
  // le défilement au doigt, qui accroche même sur un iPad puissant
  if (m.platform === 'ios') return 'normal'
  if (m.platform === 'electron' || m.device === 'desktop') return !coresKnown || cores! >= 6 ? 'rich' : 'normal'
  // Android (tablette, téléphone) : riche seulement pour un appareil haut de gamme
  return coresKnown && cores! >= 8 && memoryGb != null && memoryGb >= 6 ? 'rich' : 'normal'
}

export interface PerfParams {
  /** rangées d'affiches dessinées en plus, au-dessus et au-dessous de la partie visible (grilles virtuelles) */
  overscanRows: number
  /** paquet d'affiches des petites grilles (recherche, Ma liste) */
  gridStep: number
  /** films proposés dans le bandeau de l'accueil */
  heroCount: number
  /** l'image précédente du bandeau reste le temps du fondu */
  heroKeepPrev: boolean
  /** titres par rangée de l'accueil */
  rowItems: number
  /** rangées par catégorie sur l'accueil : films, séries */
  homeCats: [number, number]
  /** taille des affiches TMDB (w185 : petite, w342 : normale) */
  tmdbPoster: 'w185' | 'w342'
}

const PARAMS: Record<Tier, PerfParams> = {
  light: { overscanRows: 1, gridStep: 40, heroCount: 4, heroKeepPrev: false, rowItems: 20, homeCats: [2, 1], tmdbPoster: 'w185' },
  normal: { overscanRows: 2, gridStep: 60, heroCount: 6, heroKeepPrev: true, rowItems: 30, homeCats: [3, 2], tmdbPoster: 'w342' },
  rich: { overscanRows: 3, gridStep: 72, heroCount: 6, heroKeepPrev: true, rowItems: 30, homeCats: [3, 2], tmdbPoster: 'w342' },
}
// box TV : le réglage d'avant (paquets de 40, 6 films au bandeau, 30 par rangée) est le plus lourd permis
const TV_MAX: PerfParams = { overscanRows: 2, gridStep: 40, heroCount: 6, heroKeepPrev: true, rowItems: 30, homeCats: [2, 1], tmdbPoster: 'w342' }

/** Réglages d'un niveau ; sur une box TV, jamais plus lourds que le mode TV d'avant. */
export function tierParams(tier: Tier, tv: boolean, touch = false): PerfParams {
  const p = PARAMS[tier]
  // au doigt, un geste rapide traverse plusieurs rangées d'un coup : plus d'avance, sinon des cases vides passent
  if (!tv) return touch && tier !== 'light' ? { ...p, overscanRows: 4 } : p
  return {
    overscanRows: Math.min(p.overscanRows, TV_MAX.overscanRows),
    gridStep: Math.min(p.gridStep, TV_MAX.gridStep),
    heroCount: Math.min(p.heroCount, TV_MAX.heroCount),
    heroKeepPrev: p.heroKeepPrev && TV_MAX.heroKeepPrev,
    rowItems: Math.min(p.rowItems, TV_MAX.rowItems),
    homeCats: [Math.min(p.homeCats[0], TV_MAX.homeCats[0]), Math.min(p.homeCats[1], TV_MAX.homeCats[1])],
    tmdbPoster: p.tmdbPoster === 'w185' ? 'w185' : TV_MAX.tmdbPoster,
  }
}

/** Affiche TMDB à la taille du niveau (les affiches du fournisseur IPTV ne peuvent pas être réduites). */
export function sizedPoster(url: string | undefined, size: PerfParams['tmdbPoster']): string | undefined {
  if (!url || size === 'w342') return url
  return url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)w(?:342|500)\//, `$1${size}/`)
}

/** Durée médiane d'une image : `count` images après les `skip` premières (souvent ralenties par le démarrage). */
export function medianFrame(intervals: number[]): number | undefined {
  // un intervalle de plus de 100 ms est un blocage passager (calcul, lecture du catalogue), pas la cadence de l'écran
  const v = intervals.filter((x) => x > 0 && x < 100).sort((a, b) => a - b)
  return v.length >= 5 ? Math.round(v[Math.floor(v.length / 2)] * 10) / 10 : undefined
}

// ---------------------------------------------------------------- dans l'application

const CACHE_KEY = 'nova.perf'
const REMEASURE_MS = 3 * 24 * 3600e3 // nouvelle mesure tous les 3 jours

// v 2 : l'iPad passe de « riche » à « normal », l'ancien niveau gardé est oublié
interface Cached { v: 2; tier: Tier; metrics: PerfMetrics; t: number }

const read = <T,>(k: string): T | null => { try { const s = localStorage.getItem(k); return s ? JSON.parse(s) as T : null } catch { return null } }
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* simple confort */ } }

interface State { tier: Tier; params: PerfParams; metrics: PerfMetrics | null }
let tv = false
let touch = false
let state: State = { tier: 'normal', params: PARAMS.normal, metrics: null }
const listeners = new Set<() => void>()

function apply(tier: Tier, metrics: PerfMetrics | null) {
  state = { tier, params: tierParams(tier, tv, touch), metrics }
  const cl = document.documentElement.classList
  cl.remove('perf-light', 'perf-normal', 'perf-rich')
  cl.add(`perf-${tier}`)
  listeners.forEach((f) => f())
}

/** Mesure la durée des images pendant ~30 images (la première est ignorée). */
export function measureFrames(count = 30): Promise<number | undefined> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') return resolve(undefined)
    const times: number[] = []
    // onglet caché : requestAnimationFrame est suspendu, on n'attend pas indéfiniment
    const giveUp = setTimeout(() => resolve(undefined), 4000)
    const tick = (t: number) => {
      times.push(t)
      if (times.length < count + 2) { requestAnimationFrame(tick); return }
      clearTimeout(giveUp)
      resolve(medianFrame(times.slice(2).map((x, i) => x - times[i + 1])))
    }
    requestAnimationFrame(tick)
  })
}

function staticMetrics(device: DeviceKind, platform: PerfMetrics['platform']): PerfMetrics {
  const nav = navigator as Navigator & { deviceMemory?: number }
  return { cores: nav.hardwareConcurrency || undefined, memoryGb: nav.deviceMemory || undefined, device, platform }
}

/** Au démarrage (avant le premier rendu) : applique le niveau gardé, ou une première estimation puis la mesure. */
export function initPerf(o: { tv: boolean; device: DeviceKind; platform: PerfMetrics['platform'] }) {
  tv = o.tv
  touch = o.device === 'tablet' || o.device === 'phone'
  // ancien choix manuel (Réglages → Fluidité, retiré) : oublié
  try { localStorage.removeItem('nova.perfMode') } catch { /* simple confort */ }
  const cached = read<Cached>(CACHE_KEY)
  const valid = cached?.v === 2 && cached.metrics?.device === o.device && ['light', 'normal', 'rich'].includes(cached.tier)
  if (valid) apply(cached!.tier, cached!.metrics)
  else apply(pickTier(staticMetrics(o.device, o.platform)), null)
  const measure = async () => {
    const metrics = { ...staticMetrics(o.device, o.platform), frameMs: await measureFrames() }
    const tier = pickTier(metrics)
    write(CACHE_KEY, { v: 2, tier, metrics, t: Date.now() } satisfies Cached)
    console.info(`Coco IPTV perf: ${tier} ${JSON.stringify(metrics)}`)
    return { tier, metrics }
  }
  if (!valid) {
    // premier lancement : mesure tout de suite, appliquée dès qu'elle est connue
    void measure().then(({ tier, metrics }) => apply(tier, metrics))
  } else if (Date.now() - cached!.t > REMEASURE_MS || cached!.tier !== pickTier({ ...cached!.metrics, frameMs: undefined })) {
    // (niveau abaissé par la seule cadence des images : peut-être un ralentissement passager, mesure refaite)
    // de temps en temps : nouvelle mesure une fois l'app calme, gardée pour le prochain démarrage
    setTimeout(() => { void measure() }, 20_000)
  }
}

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
const snapshot = () => state

/** Niveau en cours (se met à jour quand il change). */
export function usePerf(): State {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
