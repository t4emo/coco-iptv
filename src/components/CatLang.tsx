// Catégories en plusieurs langues (« |FR| … », « |IT| … ») : la langue n'est plus répétée sur chaque ligne,
// des boutons « Tout · FR · IT… » (ou une liste sur la box et les petits écrans) choisissent celle qu'on voit.
// Chaque fois qu'on ouvre Films, Séries ou TV en direct : « Tout » d'abord, on trie par langue ensuite si on veut.
import { useMemo, useState } from 'react'
import { catLabel } from '../lib/utils'
import { t } from '../lib/i18n'
import type { Category } from '../types'
import { Select } from './Select'

export const ALL_LANGS = '*'

export function useCatLang(cats: Category[]) {
  const info = useMemo(() => new Map(cats.map((c) => [c.category_id, catLabel(c.category_name)])), [cats])
  const langs = useMemo(() => {
    const n = new Map<string, number>()
    for (const x of info.values()) if (x.lang) n.set(x.lang, (n.get(x.lang) || 0) + 1)
    return [...n.keys()].sort((a, b) => n.get(b)! - n.get(a)!) // la langue la plus fournie d'abord
  }, [info])
  const [pick, setLang] = useState(ALL_LANGS)
  const active = langs.length < 2 || !langs.includes(pick) ? ALL_LANGS : pick
  // catégories de la langue choisie (celles sans langue restent toujours)
  const shown = useMemo(() => (active === ALL_LANGS ? cats : cats.filter((c) => {
    const l = info.get(c.category_id)?.lang
    return !l || l === active
  })), [cats, info, active])
  const ids = useMemo(() => (active === ALL_LANGS ? null : new Set(shown.map((c) => c.category_id))), [shown, active])
  const label = (c: Category) => info.get(c.category_id)?.label || c.category_name
  return { langs, active, setLang, shown, ids, label }
}

/** Boutons « Tout · FR · IT… » au-dessus des catégories (rien si une seule langue). */
export function LangChips({ langs, active, set }: { langs: string[]; active: string; set(v: string): void }) {
  if (langs.length < 2) return null
  return (
    <div className="lang-chips" role="group" aria-label={t('browse.language')}>
      {[ALL_LANGS, ...langs].map((l) => (
        <button key={l} className={`lang-chip ${active === l ? 'on' : ''}`} onClick={() => set(l)}>{l === ALL_LANGS ? t('browse.all') : l}</button>
      ))}
    </div>
  )
}

/** Même choix en liste déroulante (box TV et petits écrans, où les catégories sont aussi en liste). */
export function LangSelect({ langs, active, set }: { langs: string[]; active: string; set(v: string): void }) {
  if (langs.length < 2) return null
  return (
    <Select className="cat-select lang-select" value={active} onChange={(v) => set(v)} aria-label={t('browse.language')}>
      {[ALL_LANGS, ...langs].map((l) => <option key={l} value={l}>{l === ALL_LANGS ? t('browse.allLangs') : l}</option>)}
    </Select>
  )
}
