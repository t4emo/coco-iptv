// Cache des affiches sur tablette, téléphone et box (Capacitor). Les images passent par la couche native
// (adresse /_capacitor_http_interceptor_), dont les réponses ne sont jamais gardées par le moteur web : sans ce
// cache, chaque affiche serait retéléchargée à chaque lancement.
// Les images sont rangées dans IndexedDB (fichiers gérés par le moteur web, pas en mémoire), avec une taille
// maximale : les plus anciennes sont supprimées d'abord. Seules les adresses déjà vérifiées par img()
// (api.ts : jamais vers le réseau local, sauf le serveur IPTV) arrivent ici.

const DB = 'nova-img'
const STORE = 'b'

interface Entry { t: number; size: number; blob: Blob }

/** Entrées à supprimer pour revenir sous `max` octets : les plus anciennes d'abord (fonction pure, testée). */
export function lruEvict(entries: { key: string; t: number; size: number }[], max: number): string[] {
  let total = entries.reduce((s, e) => s + e.size, 0)
  if (total <= max) return []
  const out: string[] = []
  // on descend un peu sous la limite (90 %) : pas de nettoyage à chaque nouvelle affiche
  for (const e of [...entries].sort((a, b) => a.t - b.t)) {
    if (total <= max * 0.9) break
    out.push(e.key)
    total -= e.size
  }
  return out
}

let db: Promise<IDBDatabase> | null = null
let broken = false
const open = () => (db ??= new Promise<IDBDatabase>((ok, ko) => {
  const r = indexedDB.open(DB, 1)
  r.onupgradeneeded = () => r.result.createObjectStore(STORE)
  r.onsuccess = () => ok(r.result)
  r.onerror = () => ko(r.error)
}))
const req = <T,>(q: IDBRequest<T>) => new Promise<T>((ok, ko) => { q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error) })

let maxBytes = 80 * 1024 * 1024
let written = 0

/** Taille maximale du cache (plus petite sur une box : stockage serré). */
export function setImageCacheLimit(bytes: number) { maxBytes = bytes }

/** Image gardée (blob), ou null. */
export async function cachedImage(url: string): Promise<Blob | null> {
  if (broken) return null
  try {
    // lecture seule : les lectures ne s'attendent pas les unes les autres ni derrière les écritures
    // (les plus anciennes affiches rangées partent d'abord quand le cache est plein)
    const s = (await open()).transaction(STORE, 'readonly').objectStore(STORE)
    const e = await req<Entry | undefined>(s.get(url))
    return e?.blob ?? null
  } catch { broken = true; return null }
}

// téléchargements pour le cache : deux à la fois au plus, après l'affichage (jamais avant les images visibles)
const queue: string[] = []
const queued = new Set<string>()
let running = 0
let pumpScheduled = false
function schedulePump(ms: number) {
  if (pumpScheduled) return
  pumpScheduled = true
  setTimeout(() => { pumpScheduled = false; pump() }, ms)
}
function pump() {
  while (running < 2 && queue.length) {
    const url = queue.shift()!
    running++
    void store(url).finally(() => { running--; queued.delete(url); schedulePump(50) })
  }
}

async function store(url: string) {
  try {
    const r = await fetch(url)
    if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return
    const blob = await r.blob()
    // une « affiche » de plus de 2 Mo n'est pas gardée (fond d'écran géant…)
    if (!blob.size || blob.size > 2 * 1024 * 1024) return
    const s = (await open()).transaction(STORE, 'readwrite').objectStore(STORE)
    await req(s.put({ t: Date.now(), size: blob.size, blob } satisfies Entry, url))
    written += blob.size
    if (written > maxBytes / 10) { written = 0; void prune() }
  } catch { /* simple confort : l'image reste affichée sans cache */ }
}

/** À appeler une fois l'image affichée depuis le réseau : elle sera gardée pour les prochains lancements. */
export function keepImage(url: string) {
  if (broken || queued.has(url)) return
  // défilement rapide d'une grille : seules les 60 dernières affiches attendent (pas des centaines déjà sorties)
  if (queue.length >= 60) queued.delete(queue.shift()!)
  queued.add(url)
  queue.push(url)
  schedulePump(300)
}

// affiches déjà lues depuis le cache, gardées en mémoire (adresse blob:) : en revenant sur une rangée ou une
// grille, elles s'affichent tout de suite, sans nouvelle lecture ni case vide
const urls = new Map<string, string>()
// (l'accueil en montre environ 200 : en dessous, des affiches déjà lues étaient libérées puis retéléchargées en défilant)
const MAX_URLS = 400

/** Adresse en mémoire d'une affiche déjà lue, ou undefined. */
export function memoryImage(url: string): string | undefined {
  const u = urls.get(url)
  if (u) { urls.delete(url); urls.set(url, u) } // la plus récemment vue en dernier
  return u
}

/** Garde l'affiche lue en mémoire (les plus anciennes sont libérées au-delà de 400). */
export function rememberImage(url: string, blob: Blob): string {
  const known = urls.get(url)
  if (known) return known
  const u = URL.createObjectURL(blob)
  urls.set(url, u)
  while (urls.size > MAX_URLS) {
    const [k, old] = urls.entries().next().value as [string, string]
    urls.delete(k)
    URL.revokeObjectURL(old)
  }
  return u
}

/** Ramène le cache sous sa taille maximale (au démarrage, puis de temps en temps). */
export async function prune() {
  if (broken) return
  try {
    const s = (await open()).transaction(STORE, 'readonly').objectStore(STORE)
    const entries: { key: string; t: number; size: number }[] = []
    await new Promise<void>((ok) => {
      const q = s.openCursor()
      q.onsuccess = () => {
        const c = q.result
        if (!c) return ok()
        const v = c.value as Entry
        entries.push({ key: String(c.key), t: v.t || 0, size: v.size || 0 })
        c.continue()
      }
      q.onerror = () => ok()
    })
    const drop = lruEvict(entries, maxBytes)
    if (!drop.length) return
    const w = (await open()).transaction(STORE, 'readwrite').objectStore(STORE)
    for (const k of drop) w.delete(k)
  } catch { /* simple confort */ }
}
