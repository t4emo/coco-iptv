// Liste déroulante. PC, téléphone et tablette : la liste du système. Box TV : la liste d'Android est une grande
// fenêtre blanche à ronds verts, qui jure avec l'app ; on affiche à la place une liste sombre aux couleurs de l'app,
// qui se parcourt avec les flèches de la télécommande (OK choisit, Retour ferme).
import { Children, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { App as CapApp } from '@capacitor/app'
import { isAndroid, isTV } from '../lib/api'

type OptionProps = { value: string; children?: ReactNode }

let open = false
/** La liste de la box est ouverte : la touche Retour la ferme au lieu de revenir à l'écran précédent. */
export const tvSelectOpen = () => open

/** Texte d'une option : « Films (120) » arrive en morceaux (texte, nombre…). */
const text = (n: ReactNode): string =>
  n == null || typeof n === 'boolean' ? '' : Array.isArray(n) ? n.map(text).join('') : String(n)

export function Select({ value, onChange, className = '', children, 'aria-label': ariaLabel }: {
  value: string
  onChange(value: string): void
  className?: string
  children: ReactNode
  'aria-label'?: string
}) {
  if (!isTV) {
    return (
      <select className={`select ${className}`} value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel}>
        {children}
      </select>
    )
  }
  return <TvSelect value={value} onChange={onChange} className={className} aria-label={ariaLabel}>{children}</TvSelect>
}

function TvSelect({ value, onChange, className, children, 'aria-label': ariaLabel }: {
  value: string; onChange(value: string): void; className: string; children: ReactNode; 'aria-label'?: string
}) {
  const [shown, setShown] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const options = Children.toArray(children)
    .filter((c): c is ReactElement<OptionProps> => isValidElement(c))
    .map((c) => ({ value: String(c.props.value), label: text(c.props.children) }))
  const current = options.find((o) => o.value === value)
  open = shown

  const close = (next?: string) => {
    setShown(false)
    open = false
    if (next !== undefined && next !== value) onChange(next)
    btn.current?.focus()
  }
  const closeRef = useRef(close); closeRef.current = close

  // ouverture : la sélection va sur le choix en cours, au milieu de la liste
  useEffect(() => {
    if (!shown) return
    const el = list.current?.querySelector<HTMLElement>('[data-on]') || list.current?.querySelector<HTMLElement>('button')
    el?.focus()
    el?.scrollIntoView({ block: 'center' })
  }, [shown])

  // Retour / Échap ferment sans rien changer
  useEffect(() => {
    if (!shown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || e.key === 'Backspace') {
        e.preventDefault(); e.stopImmediatePropagation(); closeRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    // touche Retour d'Android : fermée juste après, pour que state.tsx voie encore la liste ouverte
    const sub = isAndroid ? CapApp.addListener('backButton', () => { setTimeout(() => closeRef.current(), 0) }) : null
    return () => { window.removeEventListener('keydown', onKey, true); sub?.then((h) => h.remove()) }
  }, [shown])

  // écran quitté pendant que la liste est ouverte
  useEffect(() => () => { open = false }, [])

  return (
    <>
      <button ref={btn} type="button" className={`select tv-select ${className}`} aria-label={ariaLabel} aria-haspopup="listbox"
        onClick={() => setShown(true)}>
        <span>{current?.label ?? ''}</span>
      </button>
      {shown && createPortal(
        <div className="tv-select-layer" onClick={() => close()}>
          <div className="tv-select-list" ref={list} role="listbox" aria-label={ariaLabel} onClick={(e) => e.stopPropagation()}>
            {options.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={o.value === value}
                data-on={o.value === value || undefined} className={o.value === value ? 'on' : ''} onClick={() => close(o.value)}>
                <span>{o.label}</span>
                {o.value === value && <Check size={18} />}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
