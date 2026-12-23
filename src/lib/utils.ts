import type { Catalog, Category, EpgEntry, Episode, LiveStream, Progress } from '../types'
import { t, uiLocale } from './i18n'

export const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// nom normalisé d'un titre ou d'une chaîne, calculé une seule fois par objet du catalogue (recherche, filtres)
const normCache = new WeakMap<object, string>()
export function normName(x: { name: string }): string {
  let n = normCache.get(x)
  if (n === undefined) { n = norm(String(x.name ?? '')); normCache.set(x, n) }
  return n
}

// Préfixes ajoutés par les fournisseurs : « |FR| », « [FR] », « FR - », « VOSTFR: », « 4K | »…
// Liste fermée et sensible à la casse, pour ne pas couper « It: Chapitre 2 » ou « FBI: Most Wanted ».
const TAGS = 'FR|EN|VF|VFF|VFQ|VO|VOST|VOSTFR|MULTI|TRUEFRENCH|DE|IT|ES|PT|NL|PL|AR|TR|CH|BE|CA|QC|AF|4K|UHD|FHD|HD|SD'
const PREFIX = new RegExp(`^\\s*(?:[|\\[]\\s*[A-Z0-9]{2,10}\\s*[|\\]]|(?:${TAGS})\\s*[-|:]\\s)\\s*`)

/** « Dune (2024) » → { title: « Dune », year: « 2024 » } ; retire aussi les préfixes de fournisseur (« FR - », « |FR| »). */
export function splitTitle(name: string, year?: string) {
  let t = name.replace(PREFIX, '').trim()
  let y = year && /^\d{4}$/.test(year) ? year : ''
  const m = t.match(/^(.*?)[\s-]*\((\d{4})\)\s*$/)
  if (m) { t = m[1].trim(); y = y || m[2] }
  return { title: t, year: y }
}

/** Titre d'un épisode sans le rappel « Série - S01E03 - » ajouté par la plupart des serveurs. */
export const episodeTitle = (e: Episode) => (e.title || '').replace(/^.*?S\d+E\d+\s*[-–:]?\s*/i, '') || t('common.episodeN', { n: e.episode_num })

/** Note sur 10 ; 0 si absente ou impossible (certains serveurs mettent une date ou une année à la place :
 *  « 20230301 », « 2005 », qui se retrouvaient en tête des « mieux notés »). */
export const ratingValue = (r?: string | number) => {
  const n = Number(r)
  return Number.isFinite(n) && n > 0 && n <= 10 ? n : 0
}

export const rating = (r?: string | number) => {
  const n = ratingValue(r)
  return n ? n.toFixed(1) : ''
}

export function firstBackdrop(b?: string[] | string) {
  if (Array.isArray(b)) return b.find((x) => /^https?:\/\//.test(x)) || ''
  return typeof b === 'string' && /^https?:\/\//.test(b) ? b : ''
}

const ADULT = /adult|xxx|\+18|18\+|porn|[eé]r[oó]ti|sexy|\bsex\b|hentai|nsfw/i
export const isAdult = (c?: Category) => !!c && ADULT.test(c.category_name)

/** Catalogue sans les titres adultes : catégories reconnues par leur nom, et titres signalés « is_adult » par le serveur. */
export function withoutAdult(c: Catalog): Catalog {
  const clean = <T extends { category_id: string }>(list: T[], cats: Category[]) => {
    const hidden = new Set(cats.filter(isAdult).map((x) => x.category_id))
    const out = list.filter((x) => !hidden.has(x.category_id) && Number((x as { is_adult?: unknown }).is_adult) !== 1)
    return out.length === list.length ? list : out // même tableau : les écrans n'ont rien à redessiner
  }
  const live = clean(c.live, c.liveCats), vod = clean(c.vod, c.vodCats), series = clean(c.series, c.seriesCats)
  return live === c.live && vod === c.vod && series === c.series ? c : { ...c, live, vod, series }
}

/** Titres commencés, sans ceux que `withoutAdult` a retirés du catalogue (rien n'est effacé : ils reviennent si le
 *  réglage change). Un titre qui n'est plus du tout au catalogue est gardé. */
export function progressWithoutAdult(progress: Record<string, Progress>, full: Catalog, shown: Catalog): Record<string, Progress> {
  if (full.vod === shown.vod && full.series === shown.series) return progress
  // un seul passage sur chaque liste, et seulement pour les titres commencés (box peu puissante)
  const removed = <T,>(kind: Progress['kind'], started: (p: Progress) => unknown, id: (x: T) => unknown, all: T[], kept: T[]) => {
    const ids = new Set(Object.values(progress).filter((p) => p.kind === kind).map((p) => String(started(p))))
    const out = new Set<string>()
    if (!ids.size) return out
    for (const x of all) if (ids.has(String(id(x)))) out.add(String(id(x)))
    for (const x of kept) out.delete(String(id(x)))
    return out
  }
  const movies = removed('movie', (p) => p.id, (x) => x.stream_id, full.vod, shown.vod)
  const series = removed('episode', (p) => p.seriesId, (x) => x.series_id, full.series, shown.series)
  if (!movies.size && !series.size) return progress
  return Object.fromEntries(Object.entries(progress).filter(([, p]) => !(p.kind === 'movie' ? movies.has(String(p.id)) : series.has(String(p.seriesId)))))
}

/** La dernière autre chaîne regardée, parmi celles qui sont affichées (jamais une chaîne masquée). */
export function previousChannel(recent: number[], current: number, live: LiveStream[]): LiveStream | undefined {
  for (const id of recent) {
    const c = id === current ? undefined : live.find((x) => x.stream_id === id)
    if (c) return c
  }
  return undefined
}

// ---------- noms de catégories ----------
// Chaque fournisseur écrit les siennes à sa façon : « |FR| ACTION | AVENTURE », « [FR] Films », « FR - Sport »,
// « FRANCE FHD | TV »… La langue du début est mise à part (boutons FR · IT…), le reste devient lisible.
const TAG = /^\s*(?:\|\s*([A-Za-z]{2,3})\s*\||\[\s*([A-Za-z]{2,3})\s*\]|\(\s*([A-Za-z]{2,3})\s*\))\s*[-:|]?\s*/
// en majuscules seulement : « No - Limit » ou « La - Liga » sont des noms, pas des langues
const WORD = /^\s*([A-Z]{2})\s*(?:-|:|\|)\s+/
const CODES2 = new Set('FR EN UK US IT DE ES PT BR NL BE CH AR TR PL RO RU GR AL CA QC MA DZ TN SE NO DK FI HU CZ SK BG HR RS BA SI MK IR IL JP KR CN IN PK AF LA EX UA LT LV EE IS IE AT LU MX AO SN CI CM VN TH ID PH GE AM AZ KZ TW'.split(' '))
const CODES3 = new Set('ENG FRA FRE ITA ESP SPA DEU GER POR ARA TUR NLD DUT POL RUS LAT'.split(' '))
// sigles gardés en majuscules (les mots sans voyelle le sont aussi : HD, FHD, 4K, SF, DC, TV)
const KEEP = new Set('VOD VOST VOSTFR VF VO UHD UK USA BBC HBO DAZN UFC WWE NBA NFL MMA OSN RAI AMC BEIN'.split(' '))
// petits mots en minuscules au milieu d'un nom (français, anglais, italien, espagnol, portugais)
const SMALL = new Set('et de du des la le les l d of and the e di da del della y en a au aux for to o do dos das'.split(' '))
const VOWEL = /[aeiouyàâäéèêëîïôöùûüœ]/i

function prettyPart(part: string): string {
  // nom déjà écrit normalement (« Films d'action ») : gardé tel quel
  if (part !== part.toUpperCase() || !/\p{L}/u.test(part)) return part
  return part.toLowerCase().split(' ').map((w, i) => {
    const up = w.toUpperCase()
    if (KEEP.has(up) || (/^[\p{L}\d]+$/u.test(w) && !VOWEL.test(w))) return up
    if (i > 0 && SMALL.has(w)) return w
    return w.charAt(0).toUpperCase() + w.slice(1)
  }).join(' ')
}

/** Nom de catégorie lisible et sa langue (« |FR| CRIME | DRAME » → FR, « Crime · Drame »). */
export function catLabel(name: string): { lang: string | null; label: string } {
  const raw = String(name ?? '')
  let rest = raw
  let lang: string | null = null
  const tag = rest.match(TAG)
  const code = tag ? (tag[1] || tag[2] || tag[3]).toUpperCase() : ''
  if (tag && (CODES2.has(code) || CODES3.has(code))) { lang = code; rest = rest.slice(tag[0].length) }
  else {
    const word = rest.match(WORD)
    if (word && CODES2.has(word[1].toUpperCase())) { lang = word[1].toUpperCase(); rest = rest.slice(word[0].length) }
  }
  const parts = rest.split(/\s*\|\s*/).map((x) => x.trim()).filter(Boolean)
  // « … | TV » des chaînes : dit seulement que c'est de la télé
  if (parts.length > 1 && /^(tv|live)$/i.test(parts[parts.length - 1])) parts.pop()
  const label = parts.map(prettyPart).join(' · ')
  return { lang, label: label || raw.trim() }
}

/** Catégories montrées en rangées sur l'accueil : les plus regardées (used : nombre de titres commencés ou gardés par
 *  catégorie), puis celles dans la langue de l'interface, dans l'ordre du serveur. Trop petites : laissées de côté. */
export function homeCategories(items: readonly { category_id: string }[], cats: readonly { category_id: string; category_name: string }[],
  used: ReadonlyMap<string, number>, lang: string, n: number, min = 8): { id: string; label: string }[] {
  const size = new Map<string, number>()
  for (const x of items) size.set(x.category_id, (size.get(x.category_id) || 0) + 1)
  return cats.filter((c) => (size.get(c.category_id) || 0) >= min)
    .map((c, i) => {
      const { lang: l, label } = catLabel(c.category_name)
      return { id: c.category_id, label, i, used: used.get(c.category_id) || 0, own: !l || l.toLowerCase() === lang ? 1 : 0 }
    })
    .sort((a, b) => b.used - a.used || b.own - a.own || a.i - b.i)
    .slice(0, n).map(({ id, label }) => ({ id, label }))
}

/** Décode le texte EPG (base64 UTF-8) en texte brut. */
function b64(s?: string) {
  if (!s) return ''
  try {
    const bin = atob(s)
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
  } catch { return s }
}
export function parseEpg(data: unknown): EpgEntry[] {
  const list = (data as { epg_listings?: Record<string, string>[] })?.epg_listings
  if (!Array.isArray(list)) return []
  return list
    .map((e) => ({ title: b64(e.title), description: b64(e.description), start: Number(e.start_timestamp) * 1000, stop: Number(e.stop_timestamp) * 1000 }))
    .filter((e) => e.title && e.stop > Date.now())
    .sort((a, b) => a.start - b.start)
}

export const hhmm = (ms: number) => new Date(ms).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' })

export function duration(secs?: number, text?: string) {
  let s = secs || 0
  if (!s && text) { const p = text.split(':').map(Number); if (p.length === 3) s = p[0] * 3600 + p[1] * 60 + p[2] }
  if (!s) return ''
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60)
  return h ? t('time.hm', { h, mm: String(m).padStart(2, '0') }) : t('time.min', { m })
}

export const remaining = (pos: number, dur: number) => {
  const m = Math.max(1, Math.round((dur - pos) / 60))
  return m >= 60 ? t('time.leftHm', { h: Math.floor(m / 60), mm: String(m % 60).padStart(2, '0') }) : t('time.leftMin', { m })
}

/** Analyse un lien M3U Xtream (get.php?username=…&password=…) pour en tirer les identifiants. */
export function parseXtreamLink(link: string) {
  try {
    const u = new URL(link.trim())
    const username = u.searchParams.get('username')
    const password = u.searchParams.get('password')
    if (!username || !password) return null
    return { server: u.origin, username, password }
  } catch { return null }
}

export const byAdded = <T extends { added?: string; last_modified?: string }>(a: T, b: T) =>
  Number(b.added || b.last_modified || 0) - Number(a.added || a.last_modified || 0)

/** Date d'ajout d'un titre (0 si inconnue). */
export const addedAt = (x: { added?: string; last_modified?: string }) => Number(x.added || x.last_modified || 0) || 0

/**
 * Les n meilleurs éléments selon une note (la plus haute d'abord ; à égalité, l'ordre de la liste), en un seul
 * passage : bien moins coûteux que trier des dizaines de milliers de titres pour n'en garder que 30.
 */
export function topBy<T>(list: readonly T[], key: (x: T) => number, n: number): T[] {
  const out: T[] = [], keys: number[] = []
  if (n <= 0) return out
  for (const x of list) {
    const k = key(x) || 0
    if (out.length === n && !(k > keys[n - 1])) continue
    let i = out.length
    while (i > 0 && keys[i - 1] < k) i--
    out.splice(i, 0, x); keys.splice(i, 0, k)
    if (out.length > n) { out.pop(); keys.pop() }
  }
  return out
}

/** Historique de lecture limité (le stockage de la tablette et de la box est petit) : les plus récents seulement. */
export function pruneProgress<T extends { updated?: number }>(p: Record<string, T>, max = 1500): Record<string, T> {
  const entries = Object.entries(p)
  if (entries.length <= max) return p
  return Object.fromEntries(entries.sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).slice(0, max))
}

/** Empreinte rapide d'une liste : nombre, identifiants et noms aux bords, somme des identifiants. Deux listes de
 *  même empreinte sont considérées identiques (l'écran n'est pas redessiné pour rien). */
export function listSignature(list: unknown[]): string {
  let sum = 0
  const id = (x: unknown) => {
    const o = x as Record<string, unknown>
    return String(o.stream_id ?? o.series_id ?? o.category_id ?? '')
  }
  for (const x of list) sum = (sum + (Number(id(x)) || 0)) % 1e12
  const edge = [...list.slice(0, 3), ...list.slice(-3)].map((x) => `${id(x)}:${(x as { name?: string; category_name?: string }).name ?? (x as { category_name?: string }).category_name ?? ''}`)
  return `${list.length}|${sum}|${edge.join(',')}`
}

/** Groupe de « Continuer à regarder » : une série entière (tous ses épisodes) ou un film. */
export const resumeGroup = (p: Pick<Progress, 'key' | 'seriesId'>) => (p.seriesId ? `s${p.seriesId}` : p.key)

/** Rangée « Continuer à regarder » : pour chaque film ou série, la lecture la plus récente.
 *  - film : entre 2 % et 95 % ;
 *  - série : l'épisode en cours (même à peine commencé, si la série a déjà été regardée), ou l'épisode fini
 *    (`next` : on reprendra au suivant), sauf si c'était le dernier ;
 *  - `hidden` : retirés de la rangée à cette date ; ils reviennent dès qu'on les regarde de nouveau. */
export function resumeList(progress: Record<string, Progress>, hidden: Record<string, number> = {}, max = 20): (Progress & { next?: boolean })[] {
  const all = Object.values(progress).filter((p) => p.duration > 0).sort((a, b) => b.updated - a.updated)
  const count = new Map<string, number>()
  for (const p of all) count.set(resumeGroup(p), (count.get(resumeGroup(p)) || 0) + 1)
  const seen = new Set<string>()
  const out: (Progress & { next?: boolean })[] = []
  for (const p of all) {
    const g = resumeGroup(p)
    if (seen.has(g)) continue
    seen.add(g)
    if ((hidden[g] || 0) >= p.updated) continue
    const f = p.position / p.duration
    if (p.kind === 'episode' && p.seriesId) {
      if (f >= 0.95) { if (!p.last) out.push({ ...p, next: true }) }
      else if (f > 0.02 || (count.get(g) || 0) > 1) out.push(p)
    } else if (f > 0.02 && f < 0.95) out.push(p)
    if (out.length >= max) break
  }
  return out
}

/** Tous les épisodes d'une série, saison après saison (chacun porte le numéro de sa saison). */
export function episodeQueue(episodes?: Record<string, Episode[]>): Episode[] {
  const seasons = Object.keys(episodes || {}).sort((a, b) => Number(a) - Number(b))
  return seasons.flatMap((n) => (episodes?.[n] || []).map((e) => ({ ...e, season: e.season ?? n })))
}

/** Liste du bouton « Épisodes » des lecteurs (Android et iPad) : identifiant, saison et « 3. Titre ».
 *  Rien sur PC ni avec un seul épisode (le bouton n'aurait pas de sens). */
export function playerEpisodes(queue: Episode[], platform: string): { id: string; season: number; label: string }[] | undefined {
  if ((platform !== 'android' && platform !== 'ios') || queue.length < 2) return undefined
  // numéro de saison venu du serveur : entier borné, 1 s'il est absent ou bizarre
  const season = (v: unknown) => { const n = Math.trunc(Number(v)); return n >= 0 && n <= 9999 ? n : 1 }
  return queue.map((x) => ({ id: String(x.id), season: season(x.season) || 1, label: `${x.episode_num}. ${episodeTitle(x)}` }))
}

/** Où reprendre une série après l'épisode `p` : le même épisode à sa position, ou le suivant s'il était fini
 *  (95 % vus). null : épisode introuvable, ou dernier épisode fini. */
export function resumePoint(queue: Episode[], p: Pick<Progress, 'id' | 'position' | 'duration'>): { ep: Episode; at: number } | null {
  const i = queue.findIndex((e) => e.id === p.id)
  if (i < 0) return null
  if (p.position / p.duration >= 0.95) return queue[i + 1] ? { ep: queue[i + 1], at: 0 } : null
  return { ep: queue[i], at: p.position }
}

// ---------- recherche tolérante aux fautes de frappe (« avangers » trouve « Avengers ») ----------
/** Distance entre deux mots (lettres changées, ajoutées, retirées ou inversées), arrêtée dès qu'elle dépasse max. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev2: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1)
      cur.push(v)
      if (v < best) best = v
    }
    if (best > max) return max + 1
    prev2 = prev
    prev = cur
  }
  return prev[b.length]
}

/** Fautes tolérées selon la longueur du mot tapé : aucune sous 4 lettres, 1 jusqu'à 8, 2 au-delà. */
export const typosAllowed = (w: string) => (w.length < 4 ? 0 : w.length < 9 ? 1 : 2)

/** Mots d'une recherche, sans accents ni ponctuation : « d'une » ou « d’une » → « d », « une » */
export const searchWords = (q: string) => norm(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

// petits mots (articles, « de », « of »…) : souvent oubliés, ajoutés ou changés (« anatomie de une chute ») ;
// la recherche tolérante ne les exige pas
const STOP = new Set('a an and au aux d da de del der des di die du el en et il l la las le les lo los of the to un una une y'.split(' '))
export const mainWords = (words: string[]) => words.filter((w) => !STOP.has(w))

const tokensOf = (key: string) => key.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
/** Le mot tapé est dans le titre, ou ressemble à un de ses mots (entier, ou son début pendant qu'on tape). */
function nearWord(w: string, key: string, tokens: () => string[]): boolean {
  if (key.includes(w)) return true
  const k = typosAllowed(w)
  if (!k) return false
  return tokens().some((t) => editDistance(w, t, k) <= k || (t.length > w.length && editDistance(w, t.slice(0, w.length), k) <= k))
}

/** Chaque mot important tapé est dans le titre ou y ressemble ; ou bien les mots, collés, y sont
 *  (« dune » pour « d'une », « spiderman » pour « Spider-Man »). */
export function fuzzyMatch(words: string[], key: string): boolean {
  let tokens: string[] | null = null
  const get = () => (tokens ??= tokensOf(key))
  const main = mainWords(words)
  if ((main.length ? main : words).every((w) => nearWord(w, key, get))) return true
  const joined = words.join('')
  return joined.length >= 4 && get().join('').includes(joined)
}

/** Dernier recours, quand rien d'autre n'est trouvé : nombre de mots importants (3 lettres ou plus) du titre
 *  cherché qui sont dans ce titre ou y ressemblent ; 0 si moins de la moitié. « anatomy of a fall » → les
 *  titres avec « anatomie ». */
export function looseScore(words: string[], key: string): number {
  const main = mainWords(words).filter((w) => w.length >= 3)
  if (main.length < 2) return 0
  let tokens: string[] | null = null
  const get = () => (tokens ??= tokensOf(key))
  // fautes tolérées seulement sur les mots longs : « fall » ne doit pas trouver « wall »
  const n = main.filter((w) => key.includes(w) || (w.length >= 5 && nearWord(w, key, get))).length
  return n * 2 >= main.length ? n : 0
}

/** Langue de chaque catégorie (« |PT| Séries » → PT), pour l'afficher sur les affiches : seulement si le catalogue
 *  en mélange plusieurs (sinon « FR » partout ne dirait rien). Calculée une fois par liste de catégories. */
const catLangCache = new WeakMap<object, Map<string, string>>()
export function catLangs(cats: { category_id: string; category_name: string }[]): Map<string, string> {
  let m = catLangCache.get(cats)
  if (!m) {
    m = new Map()
    for (const c of cats) { const l = catLabel(c.category_name).lang; if (l) m.set(c.category_id, l) }
    if (new Set(m.values()).size < 2) m.clear()
    catLangCache.set(cats, m)
  }
  return m
}
