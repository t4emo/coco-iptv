// Clavier à l'écran de la box TV, comme Netflix et Amazon : lettres dans l'ordre A B C… sur une grille de 7 colonnes,
// chiffres et symboles à la suite, Espace / Effacer en haut. Il s'ouvre avec OK sur un champ de texte (spatialNav.ts),
// à la place du clavier d'Android, souvent absent ou pénible à la télécommande. Le texte arrive dans le champ au fil
// de la frappe : la recherche affiche ses résultats sans attendre « Valider ».
// Téléphones, tablettes et PC gardent leur clavier habituel ; un vrai clavier branché sur la box marche toujours.
import { useEffect, useRef, useState } from 'react'
import { ArrowBigUp, Check, Delete, Keyboard, Smartphone } from 'lucide-react'
import { App as CapApp } from '@capacitor/app'
import { isAndroid } from '../lib/api'
import { useT } from '../lib/i18n'
import { setTextFieldOpener } from '../lib/spatialNav'
import { remoteEnabled } from '../lib/remoteState'

type Field = HTMLInputElement | HTMLTextAreaElement

// 26 lettres + 10 chiffres + 6 symboles (adresses de serveur, identifiants) : 6 rangées de 7
const GRID = [...'abcdefghijklmnopqrstuvwxyz', ...'1234567890', '.', '-', '_', '@', ':', '/']
const SHORTCUTS = ['http://', 'https://', '.com']

/** Texte long : on montre sa fin, là où l'on tape. */
const tail = (s: string) => (s.length > 30 ? '…' + s.slice(-30) : s)

let open = false
let current: Field | null = null
let typer: ((text: string) => void) | null = null

/** Le clavier est ouvert : la touche Retour le ferme au lieu de revenir à l'écran précédent. */
export const tvKeyboardOpen = () => open

/** Champ en cours de saisie avec le clavier à l'écran (null : clavier fermé, ou champ qui n'est plus affiché). */
export const tvKeyboardField = () => (open && current?.isConnected ? current : null)

let closer: (() => void) | null = null
/** Ferme le clavier à l'écran (changement d'écran demandé depuis le téléphone). */
export function closeTvKeyboard() { closer?.() }

/** Remplace le texte en cours de saisie (texte tapé sur le téléphone, télécommande par QR code). */
export function typeInTvKeyboard(text: string) { typer?.(text) }

/** Écrit dans un champ géré par React (sa valeur est suivie par React : un simple « value = » serait ignoré). */
export function setFieldValue(field: Field, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

export function TvKeyboard() {
  const t = useT()
  const [field, setField] = useState<Field | null>(null)
  const [value, setValue] = useState('')
  const [upper, setUpper] = useState(false)
  // télécommande sur le téléphone activée : pas de grille A B C, on tape sur le téléphone (la grille reste à un
  // bouton près, si le téléphone n'est pas là)
  const [grid, setGrid] = useState(true)
  const ref = useRef<HTMLDivElement>(null)
  // dernière frappe venue d'un vrai clavier : Entrée valide (sinon Entrée = OK de la télécommande sur la touche choisie)
  const physical = useRef(false)

  useEffect(() => {
    setTextFieldOpener((f) => { setField(f); setValue(f.value); setUpper(false); setGrid(!remoteEnabled()) })
    return () => setTextFieldOpener(null)
  }, [])
  open = !!field
  current = field

  const close = () => {
    const f = field
    setField(null)
    open = false
    // retour sur le champ, prêt pour les flèches (le clavier d'Android reste fermé)
    if (f?.isConnected) { f.setAttribute('inputmode', 'none'); f.focus() }
  }
  const type = (next: string) => {
    if (!field) return
    const v = next.slice(0, field.maxLength > 0 ? field.maxLength : undefined)
    setValue(v)
    setFieldValue(field, v)
  }
  typer = type
  closer = close

  // ouverture : la sélection va sur « a » (une seule fois : ensuite elle reste là où l'on tape)
  useEffect(() => {
    physical.current = false
    if (field) ref.current?.querySelector<HTMLElement>(grid ? '[data-key="a"]' : '[data-hint-done]')?.focus()
  }, [field, grid])

  // Retour / Échap ferment ; un vrai clavier écrit directement
  useEffect(() => {
    if (!field) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') { e.preventDefault(); e.stopImmediatePropagation(); close(); return }
      if (e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); type(value.slice(0, -1)); return }
      if (e.key === 'Enter' && physical.current) { e.preventDefault(); e.stopImmediatePropagation(); close(); return }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault(); e.stopImmediatePropagation(); physical.current = true; type(value + e.key); return
      }
      // flèches : on revient aux touches à l'écran
      if (e.key.startsWith('Arrow')) physical.current = false
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  // touche Retour de la télécommande (Android) : ferme le clavier. Fermé juste après : les autres écouteurs de
  // Retour (state.tsx) voient encore le clavier ouvert et ne reviennent pas à l'écran précédent
  const isOpen = !!field
  useEffect(() => {
    if (!isOpen || !isAndroid) return
    const sub = CapApp.addListener('backButton', () => { setTimeout(() => closeRef.current(), 0) })
    return () => { sub.then((h) => h.remove()) }
  }, [isOpen])
  const closeRef = useRef(close); closeRef.current = close

  if (!field) return null
  const secret = field instanceof HTMLInputElement && field.type === 'password'
  const label = (field.getAttribute('aria-label') || field.labels?.[0]?.textContent || field.placeholder || '').trim()
  // adresse du serveur, lien M3U : raccourcis « http:// », « .com »
  const url = (field instanceof HTMLInputElement && field.type === 'url') || /serveur|server|url|m3u/i.test(label)
  const fieldLine = (
    <div className="kb-field">
      <span className="kb-label">{label}</span>
      <span className="kb-value">{tail(secret ? '•'.repeat(value.length) : value)}<span className="kb-caret" /></span>
    </div>
  )
  if (!grid) return (
    <div className="tv-keyboard hint" ref={ref} role="dialog" aria-label={t('kb.title')}>
      {fieldLine}
      <p className="kb-hint"><Smartphone size={20} />{t('kb.phoneHint')}</p>
      <div className="kb-bottom">
        <button className="kb-key wide" onClick={() => setGrid(true)}><Keyboard size={20} />{t('kb.tvKeyboard')}</button>
        <button className="kb-key wide primary" data-hint-done onClick={close}><Check size={20} />{t('kb.done')}</button>
      </div>
    </div>
  )
  return (
    <div className="tv-keyboard" ref={ref} role="dialog" aria-label={t('kb.title')}>
      {fieldLine}
      <div className="kb-top">
        <button className="kb-key wide" onClick={() => type(value + ' ')}>{t('kb.space')}</button>
        <button className="kb-key wide" onClick={() => type(value.slice(0, -1))} aria-label={t('kb.delete')}><Delete size={22} /></button>
        <button className={`kb-key ${upper ? 'on' : ''}`} onClick={() => setUpper((u) => !u)} aria-label={t('kb.shift')}><ArrowBigUp size={22} /></button>
      </div>
      <div className="kb-grid">
        {GRID.map((k) => {
          const c = upper ? k.toUpperCase() : k
          return <button key={k} className="kb-key" data-key={k} onClick={() => type(value + c)}>{c}</button>
        })}
      </div>
      <div className="kb-bottom">
        {url && SHORTCUTS.map((s) => <button key={s} className="kb-key wide" onClick={() => type(value + s)}>{s}</button>)}
        <button className="kb-key wide primary" onClick={close}><Check size={20} />{t('kb.done')}</button>
      </div>
    </div>
  )
}
