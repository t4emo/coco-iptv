// Serveur maison : quand envoyer et recevoir la progression, « Ma liste » et les favoris.
// - à l'ouverture de l'app, au retour dans l'app et en revenant sur l'Accueil : on demande ce qui a changé ailleurs ;
// - pendant une lecture : toutes les 2 minutes, et tout de suite à la pause ou quand l'app passe en arrière-plan ;
// - quand « Continuer à regarder » ou un favori change ici (lecteur fermé, « Retirer », cœur, « Ma liste ») : quelques secondes après.
// Rien n'est envoyé quand rien ne se passe. Serveur injoignable : tout reste sur l'appareil, envoyé au prochain essai.
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { api } from './api'
import { favsToSend, mergeRemote, sendSync, syncBase, syncProfile, type FavLog } from './homeSync'
import type { Account, Progress } from '../types'

export type SyncStatus = { state: 'off' } | { state: 'busy' } | { state: 'ok'; at: number } | { state: 'error'; reason: 'key' | 'network' | 'address' }
/** rev : dernière version reçue du serveur ; sent : heure du dernier envoi réussi (ce qui a changé après part au suivant) ;
 *  favs : la liste entière a déjà été échangée avec ce serveur */
interface Saved { base: string; instance?: string; rev: number; sent: number; favs?: boolean }
type UserLike = { progress: Record<string, Progress>; hiddenResume: Record<string, number>; favorites: string[]; favLog: FavLog }

export const SYNC_PLAYING_MS = 2 * 60 * 1000
const CHANGE_DELAY_MS = 3000
const PULL_GAP_MS = 20 * 1000

export function useHomeSync<U extends UserLike>(o: { account: Account; url: string; secret: string; user: U; setUser: Dispatch<SetStateAction<U>>; ready: boolean }) {
  const { account, url, secret, user, setUser, ready } = o
  const base = syncBase(url)
  const on = !!(base && secret)
  const [status, setStatus] = useState<SyncStatus>({ state: 'off' })
  const storeKey = `sync.${account.id}`
  const saved = useRef<Saved | null>(null)
  const userRef = useRef(user); userRef.current = user
  const cfg = useRef({ base, secret, profile: syncProfile(account) }); cfg.current = { base, secret, profile: syncProfile(account) }
  const running = useRef(false)
  const again = useRef<{ extra?: Progress } | null>(null)
  const lastRun = useRef(0)
  const merged = useRef<UserLike | null>(null)

  const run = useCallback(async (extra?: Progress): Promise<void> => {
    const { base, secret, profile } = cfg.current
    if (!base || !secret) return
    if (running.current) { again.current = { extra: extra ?? again.current?.extra }; return }
    running.current = true
    lastRun.current = Date.now()
    setStatus((s) => (s.state === 'ok' ? s : { state: 'busy' }))
    try {
      let st = saved.current ?? await api.store.get<Saved>(storeKey).catch(() => null)
      if (!st || st.base !== base) st = { base, rev: 0, sent: 0 }
      const snap = Date.now()
      const u = userRef.current
      const progress = Object.values(u.progress).filter((p) => p.updated >= st!.sent)
      if (extra && (u.progress[extra.key]?.updated ?? -1) < extra.updated) progress.push(extra)
      const hidden = Object.fromEntries(Object.entries(u.hiddenResume).filter(([, ts]) => ts >= st!.sent))
      const reply = await sendSync(base, secret, { profile, since: st.rev, instance: st.instance, progress, hidden, favorites: favsToSend(u.favLog, st.sent, !!st.favs) })
      // serveur remis à zéro (ou autre serveur) : tout est renvoyé au prochain passage
      const reset = !!st.instance && st.instance !== reply.instance
      // premier échange de la liste (app ou serveur tout juste mis à jour) : on redemande tout une fois, les favoris
      // des autres appareils ont pu arriver avant la dernière version connue ici
      const first = !!reply.favorites && !st.favs
      const all = first && st.rev > 0
      st = { base, instance: reply.instance, rev: all ? 0 : reply.rev, sent: reset ? 0 : snap, favs: !reset && (st.favs || first) }
      saved.current = st
      void api.store.set(storeKey, st)
      setUser((cur) => { const n = mergeRemote(cur, reply); if (n !== cur) merged.current = n; return n })
      setStatus({ state: 'ok', at: Date.now() })
      if (reset || all) again.current = { extra: again.current?.extra }
    } catch (e) {
      setStatus({ state: 'error', reason: (e as Error)?.message === 'key' ? 'key' : 'network' })
    } finally {
      running.current = false
      const next = again.current
      again.current = null
      if (next) void run(next.extra)
    }
  }, [storeKey, setUser])

  // ouverture de l'app, réglage changé, autre profil
  useEffect(() => {
    saved.current = null
    if (!url.trim() && !secret) { setStatus({ state: 'off' }); return }
    if (!base) { setStatus({ state: 'error', reason: 'address' }); return }
    if (ready && on) void run()
  }, [ready, base, secret, account.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // changement ici (pas celui qui vient du serveur) : envoyé quelques secondes après
  useEffect(() => {
    if (!ready || !on) return
    if (merged.current && merged.current.progress === user.progress && merged.current.hiddenResume === user.hiddenResume && merged.current.favLog === user.favLog) return
    const t = setTimeout(() => void run(), CHANGE_DELAY_MS)
    return () => clearTimeout(t)
  }, [user.progress, user.hiddenResume, user.favLog]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Demande ce qui a changé ailleurs (pas plus d'une fois toutes les 20 s). */
  const pull = useCallback(() => {
    if (ready && Date.now() - lastRun.current >= PULL_GAP_MS) void run()
  }, [ready, run])

  // retour dans l'app
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') pull() }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [pull])

  // pendant une lecture : position envoyée toutes les 2 minutes, ou tout de suite (pause, arrière-plan)
  const playing = useRef(new Map<string, number>())
  const progress = useCallback((sid: string, p: Progress, now?: boolean) => {
    if (!cfg.current.base || !cfg.current.secret) return
    const last = playing.current.get(sid)
    const t = Date.now()
    if (last === undefined && !now) { playing.current.set(sid, t); return }
    if (!now && t - (last ?? 0) < SYNC_PLAYING_MS) return
    playing.current.set(sid, t)
    if (playing.current.size > 20) playing.current.delete(playing.current.keys().next().value!)
    void run(p)
  }, [run])

  return { status, run, pull, progress }
}
