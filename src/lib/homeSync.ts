// Serveur maison (coco-sync, un petit serveur sur le réseau de la maison) : la progression de « Continuer à regarder » est la
// même sur tous les appareils. Chaque appareil envoie ce qui a changé chez lui et reçoit ce qui a changé ailleurs ;
// pour chaque épisode ou film, la position la plus récente gagne.
import type { Account, Progress } from '../types'
import { resumeGroup } from './utils'

export interface SyncBody { profile: string; since: number; instance?: string; progress: Progress[]; hidden: Record<string, number> }
export interface SyncReply { instance: string; rev: number; progress: Progress[]; hidden: Record<string, number> }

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
export function mergeRemote<T extends { progress: Record<string, Progress>; hiddenResume: Record<string, number> }>(u: T, r: Pick<SyncReply, 'progress' | 'hidden'>): T {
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
  return progress === u.progress && hiddenResume === u.hiddenResume ? u : { ...u, progress, hiddenResume }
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
  return { instance: o.instance, rev: o.rev, progress, hidden }
}

/** Envoi par le bon chemin : processus principal sur PC, sinon directement. */
export async function sendSync(base: string, key: string, body: SyncBody): Promise<SyncReply> {
  const viaMain = window.nova?.homeSync
  if (!viaMain) return postSync(base, key, body)
  const r = await viaMain(base, key, body)
  if (r.error) throw new Error(r.error)
  return checkReply(r.reply)
}
