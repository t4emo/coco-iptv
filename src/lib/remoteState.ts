// Télécommande sur le téléphone activée ou non (box TV). Tant qu'elle l'est, OK sur un champ de texte n'ouvre pas
// le clavier A B C de la télé : on tape sur le téléphone (voir components/TvKeyboard.tsx).
import { useSyncExternalStore } from 'react'

let enabled = false
let launchOpen = false

/** Carte « télécommande » de l'ouverture de l'app affichée (Retour la ferme au lieu de quitter Coco IPTV). */
export const remoteLaunchOpen = () => launchOpen
export function setRemoteLaunchOpen(v: boolean) { launchOpen = v }
const listeners = new Set<() => void>()

export const remoteEnabled = () => enabled

export function setRemoteEnabled(v: boolean) {
  if (enabled === v) return
  enabled = v
  listeners.forEach((f) => f())
}

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }

/** Télécommande activée (se met à jour quand on l'active ou la désactive). */
export function useRemoteEnabled(): boolean {
  return useSyncExternalStore(subscribe, remoteEnabled, remoteEnabled)
}
