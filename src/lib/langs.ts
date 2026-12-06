// Langues audio et sous-titres : codes compris par mpv (PC), VLC (Android, iPad) et le lecteur d'Apple.
// Par défaut : l'audio dans la langue de l'appareil, et aucun sous-titre (on les choisit pendant la lecture).
// Le nom affiché de chaque langue vient du dictionnaire de l'interface (clé « lang.xx »).
import type { TKey } from './i18n'

export const LANGS: [string, TKey][] = [
  ['fr,fre,fra', 'lang.fr'],
  ['en,eng', 'lang.en'],
  ['de,ger,deu', 'lang.de'],
  ['it,ita', 'lang.it'],
  ['es,spa', 'lang.es'],
  ['pt,por', 'lang.pt'],
  ['nl,dut,nld', 'lang.nl'],
  ['tr,tur', 'lang.tr'],
  ['ar,ara', 'lang.ar'],
]

/** Aucun sous-titre au départ */
export const NO_SUBS = 'none'

const first = (v: string) => v.split(',')[0]

/** Langue audio de l'appareil (réglage du téléphone, de la tablette, de la box ou de l'ordinateur) ; anglais sinon. */
export function deviceLanguage(prefs?: readonly string[]): string {
  const list = prefs ?? (typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [])
  for (const l of list) {
    const code = String(l || '').slice(0, 2).toLowerCase()
    const hit = LANGS.find(([v]) => first(v) === code)
    if (hit) return hit[0]
  }
  return 'en,eng'
}

/** Ancien réglage (« fr,fre,fra,en,eng »…) ramené à une entrée de la liste ; inconnu : la valeur par défaut. */
export function normalizeLang(v: unknown, fallback: string): string {
  if (typeof v !== 'string' || !v) return fallback
  if (v === NO_SUBS) return v
  return LANGS.find(([x]) => first(x) === first(v))?.[0] ?? fallback
}
