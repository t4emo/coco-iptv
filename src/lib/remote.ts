// Télécommande sur le téléphone (box TV seulement) : la box sert une petite page sur le Wi-Fi
// (android/…/NovaRemotePlugin.java), ouverte en scannant un QR code. Les touches arrivent comme celles de la
// télécommande ; le texte tapé sur le téléphone arrive ici.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import qrcode from 'qrcode-generator'
import { isAndroid, isTV } from './api'
import { setFieldValue, tvKeyboardField, typeInTvKeyboard } from '../components/TvKeyboard'
import { remoteEnabled, setRemoteEnabled } from './remoteState'

interface NovaRemotePlugin {
  start(): Promise<{ url: string }>
  stop(): Promise<void>
  status(): Promise<{ enabled: boolean; url?: string }>
  addListener(event: 'text', cb: (d: { text: string }) => void): Promise<PluginListenerHandle>
  addListener(event: 'nav', cb: (d: { to: string }) => void): Promise<PluginListenerHandle>
}
const Remote = isAndroid && isTV ? registerPlugin<NovaRemotePlugin>('NovaRemote') : null

// aperçu (tests) : la télécommande activée est gardée d'un lancement à l'autre, comme sur la box
const DEMO_KEY = 'nova.demoRemote'
const demoSaved = (v?: boolean) => {
  try { if (v !== undefined) { if (v) localStorage.setItem(DEMO_KEY, '1'); else localStorage.removeItem(DEMO_KEY) } return localStorage.getItem(DEMO_KEY) === '1' }
  catch { return false }
}

/** La télécommande par téléphone existe sur cet appareil (box TV, ou aperçu « ?tv » pour les tests). */
export const remoteAvailable = isTV

/** Active la télécommande ; adresse à ouvrir sur le téléphone (aperçu : adresse d'exemple). */
export async function startRemote(): Promise<string> {
  const url = Remote ? (await Remote.start()).url : 'http://192.168.1.40:8765/?k=demo'
  if (!Remote) demoSaved(true)
  setRemoteEnabled(true)
  return url
}

/** Désactive la télécommande (l'ancien QR code ne marche plus) ; le clavier A B C revient sur la télé. */
export async function stopRemote() {
  await Remote?.stop()
  if (!Remote) demoSaved(false)
  setRemoteEnabled(false)
}

/** Au démarrage : télécommande déjà activée lors d'un lancement précédent ? Son adresse, si oui. */
export async function initRemote(): Promise<string | null> {
  if (!Remote) {
    if (demoSaved()) setRemoteEnabled(true)
    return remoteEnabled() ? 'http://192.168.1.40:8765/?k=demo' : null
  }
  try {
    const s = await Remote.status()
    setRemoteEnabled(s.enabled)
    return s.url ?? null
  } catch { return null }
}

/** Onglets de la page du téléphone (Accueil, Films, Séries, TV, Recherche). */
export function onRemoteNav(cb: (to: string) => void): () => void {
  if (!Remote) return () => {}
  const h = Remote.addListener('nav', (d) => cb(d.to))
  return () => { h.then((x) => x.remove()) }
}

/** QR code de l'adresse, en image SVG. */
export function qrSvg(url: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  // marge blanche de 4 cases tout autour (la norme des QR codes) : la marge se compte en pixels, pas en cases ;
  // trop fine, beaucoup de téléphones n'arrivent pas à lire le code
  const cell = 6
  return qr.createSvgTag({ cellSize: cell, margin: 4 * cell, scalable: true })
}

const typingField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button', 'submit'].includes(el.type))

/**
 * Texte tapé sur le téléphone : il remplace celui du champ choisi sur la box (clavier à l'écran ouvert, ou champ
 * sélectionné). Aucun champ choisi : `openSearch` ouvre la recherche, qui le reçoit.
 */
export function deliverRemoteText(text: string, openSearch: () => void) {
  if (tvKeyboardField()) return typeInTvKeyboard(text)
  const el = document.activeElement
  if (typingField(el)) return setFieldValue(el, el.maxLength > 0 ? text.slice(0, el.maxLength) : text)
  openSearch()
  // l'écran de recherche arrive au rendu suivant : son champ reçoit le texte dès qu'il existe
  let tries = 0
  const fill = () => {
    const field = document.querySelector<HTMLInputElement>('.screen:not([hidden]) input[type=search], .screen:not([hidden]) input')
    if (field) { field.focus(); setFieldValue(field, text); return }
    if (++tries < 30) requestAnimationFrame(fill)
  }
  requestAnimationFrame(fill)
}

/** Écoute le texte envoyé par le téléphone. */
export function onRemoteText(cb: (text: string) => void): () => void {
  if (!Remote) return () => {}
  const h = Remote.addListener('text', (d) => cb(d.text))
  return () => { h.then((x) => x.remove()) }
}
