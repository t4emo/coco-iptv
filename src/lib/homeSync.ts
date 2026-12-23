// Serveur maison (coco-sync, un petit serveur sur le réseau de la maison) : la progression de « Continuer à regarder » est la
// même sur tous les appareils, comme « Ma liste » et les favoris. Chaque appareil envoie ce qui a changé chez lui et reçoit ce qui a changé ailleurs ;
// pour chaque épisode ou film, la position la plus récente gagne ; pour chaque favori, le dernier ajout ou retrait.
import type { Account, Progress } from '../types'
import { resumeGroup } from './utils'

/** Dernier changement de chaque favori (« movie:12 », « series:7 », « live:3 ») : ajouté ou retiré, et quand. */
export type FavLog = Record<string, { on: boolean; at: number }>
export interface SyncBody { profile: string; since: number; instance?: string; progress: Progress[]; hidden: Record<string, number>; favorites: FavLog }
/** favorites absent : serveur maison pas encore mis à jour, la liste d'ici reste comme elle est */
export interface SyncReply { instance: string; rev: number; progress: Progress[]; hidden: Record<string, number>; favorites?: FavLog }

const FAV_KEY = /^(movie|series|live):\d{1,20}$/
const FAV_REMOVED_MAX = 500

/** Les favoris dans l'ordre d'affichage : le dernier ajouté en premier. */
export const favList = (log: FavLog): string[] => Object.entries(log).filter(([, f]) => f.on).sort((a, b) => b[1].at - a[1].at).map(([k]) => k)

/** Favoris enregistrés avant le partage : ajoutés au journal avec des dates minuscules, qui gardent leur ordre et
 *  s'effacent devant tout vrai changement. */
export function adoptFavs(favorites: string[], log: FavLog): FavLog {
  const missing = favorites.filter((k) => !log[k])
  return missing.length ? { ...Object.fromEntries(missing.map((k, i) => [k, { on: true, at: missing.length - i }])), ...log } : log
}

/** Ajoute ou retire un favori. Toujours plus récent que ce qu'on connaît, même si l'horloge d'un autre appareil avance.
 *  Les retraits les plus anciens sont oubliés. */
export function toggleFavLog(log: FavLog, key: string, now = Date.now()): FavLog {
  const next: FavLog = { ...log, [key]: { on: !log[key]?.on, at: Math.max(now, (log[key]?.at ?? 0) + 1) } }
  const removed = Object.entries(next).filter(([, f]) => !f.on)
  if (removed.length > FAV_REMOVED_MAX) for (const [k] of removed.sort((a, b) => b[1].at - a[1].at).slice(FAV_REMOVED_MAX)) delete next[k]
  return next
}

/** Favoris à envoyer : tous la première fois (shared = false), puis seulement ceux changés depuis le dernier envoi. */
export const favsToSend = (log: FavLog, sent: number, shared: boolean): FavLog =>
  (shared ? Object.fromEntries(Object.entries(log).filter(([, f]) => f.at >= sent)) : log)

/** Adresse tapée (« 192.168.1.20:8790 ») → « http://192.168.1.20:8790 » ; null si elle n'est pas valable. */
export function syncBase(input: string): string | null {
  const s = input.trim()
  if (!s || (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s))) return null
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`)
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname || u.username || u.password) return null
    return u.origin
  } catch { return null }
}

/** Même abonnement IPTV = même progression, quel que soit l'appareil. Le nom d'utilisateur ne part pas en clair. */
export function syncProfile(a: Pick<Account, 'server' | 'username'>): string {
  const text = `${a.server.trim().toLowerCase().replace(/\/+$/, '')}|${a.username.trim().toLowerCase()}`
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0
    h2 ^= h2 >>> 15
  }
  return (h1.toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'))
}

const done = (p: Progress) => p.duration > 0 && p.position / p.duration >= 0.95

/** Ajoute ce que le serveur a envoyé : la position la plus récente gagne ; un titre retiré ailleurs disparaît ici
 *  aussi (sa position de reprise est oubliée, il reste marqué « Vu » s'il était fini). */
export function mergeRemote<T extends { progress: Record<string, Progress>; hiddenResume: Record<string, number>; favorites: string[]; favLog: FavLog }>(u: T, r: Pick<SyncReply, 'progress' | 'hidden' | 'favorites'>): T {
  let progress = u.progress, hiddenResume = u.hiddenResume
  for (const p of r.progress) {
    const cur = progress[p.key]
    if (!cur || cur.updated < p.updated) progress = { ...progress, [p.key]: p }
  }
  for (const [g, ts] of Object.entries(r.hidden)) {
    if ((hiddenResume[g] || 0) >= ts) continue
    hiddenResume = { ...hiddenResume, [g]: ts }
    const gone = Object.values(progress).filter((p) => resumeGroup(p) === g && p.updated <= ts && !done(p))
    if (gone.length) { progress = { ...progress }; for (const p of gone) delete progress[p.key] }
  }
  let favLog = u.favLog
  for (const [k, f] of Object.entries(r.favorites ?? {})) if ((favLog[k]?.at ?? 0) < f.at) favLog = { ...favLog, [k]: f }
  if (progress === u.progress && hiddenResume === u.hiddenResume && favLog === u.favLog) return u
  return { ...u, progress, hiddenResume, favLog, favorites: favLog === u.favLog ? u.favorites : favList(favLog) }
}

/** Envoi au serveur maison (iPad, Android, aperçu navigateur) ; sur PC, le processus principal s'en charge. */
export async function postSync(base: string, key: string, body: SyncBody): Promise<SyncReply> {
  let r: Response
  try {
    const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(10000) : undefined
    r = await fetch(`${base}/v1/sync`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'X-Coco-Key': key }, body: JSON.stringify(body) })
  } catch { throw new Error('network') }
  if (r.status === 401) throw new Error('key')
  if (!r.ok) throw new Error('network')
  return checkReply(await r.json().catch(() => null))
}

/** Réponse vérifiée (forme attendue), sinon erreur. */
export function checkReply(x: unknown): SyncReply {
  const o = x as SyncReply | null
  if (!o || typeof o !== 'object' || typeof o.instance !== 'string' || typeof o.rev !== 'number' || !Array.isArray(o.progress) || !o.hidden || typeof o.hidden !== 'object') throw new Error('network')
  const progress = o.progress.filter((p) => p && typeof p.key === 'string' && typeof p.updated === 'number' && typeof p.position === 'number' && typeof p.duration === 'number' && (p.kind === 'movie' || p.kind === 'episode'))
  const hidden = Object.fromEntries(Object.entries(o.hidden).filter(([, v]) => typeof v === 'number'))
  if (!o.favorites || typeof o.favorites !== 'object') return { instance: o.instance, rev: o.rev, progress, hidden }
  const favorites: FavLog = Object.fromEntries(Object.entries(o.favorites)
    .filter(([k, f]) => FAV_KEY.test(k) && f && typeof f.on === 'boolean' && typeof f.at === 'number')
    .map(([k, f]) => [k, { on: f.on, at: f.at }]))
  return { instance: o.instance, rev: o.rev, progress, hidden, favorites }
}

/** Envoi par le bon chemin : processus principal sur PC, sinon directement. */
export async function sendSync(base: string, key: string, body: SyncBody): Promise<SyncReply> {
  const viaMain = window.nova?.homeSync
  if (!viaMain) return postSync(base, key, body)
  const r = await viaMain(base, key, body)
  if (r.error) throw new Error(r.error)
  return checkReply(r.reply)
}
