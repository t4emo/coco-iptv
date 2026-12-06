import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fr } from '../../src/i18n/fr'
import { en } from '../../src/i18n/en'
import { detectUiLang, setUiLangPref, t, tn, uiLanguage, uiLocale } from '../../src/lib/i18n'
import { duration, remaining } from '../../src/lib/utils'
import { LANGS } from '../../src/lib/langs'

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('dictionnaires français et anglais', () => {
  it('exactement les mêmes clés', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort())
  })
  it('aucun texte vide', () => {
    for (const d of [fr, en]) for (const [k, v] of Object.entries(d)) expect(v.trim(), k).not.toBe('')
  })
  it('mêmes {valeurs} à insérer dans les deux langues', () => {
    for (const k of Object.keys(fr) as (keyof typeof fr)[]) expect(holes(en[k]), k).toEqual(holes(fr[k]))
  })
  it('pluriels complets (_one et _other)', () => {
    for (const k of Object.keys(fr)) {
      if (k.endsWith('_one')) expect(fr, k).toHaveProperty(k.replace(/_one$/, '_other'))
      if (k.endsWith('_other')) expect(fr, k).toHaveProperty(k.replace(/_other$/, '_one'))
    }
  })
  it('chaque langue audio a son nom traduit', () => {
    for (const [, key] of LANGS) { expect(fr[key]).toBeTruthy(); expect(en[key]).toBeTruthy() }
  })
})

describe("langue de l'interface", () => {
  it("français si la première langue de l'appareil est le français, sinon anglais", () => {
    expect(detectUiLang(['fr-FR', 'en-US'])).toBe('fr')
    expect(detectUiLang(['fr'])).toBe('fr')
    expect(detectUiLang(['FR-ca'])).toBe('fr')
    expect(detectUiLang(['en-GB', 'fr-FR'])).toBe('en')
    expect(detectUiLang(['de-DE'])).toBe('en')
    expect(detectUiLang(['', 'fr-BE'])).toBe('fr') // entrée vide ignorée
    expect(detectUiLang(['fry'])).toBe('en') // frison, pas français
    expect(detectUiLang([])).toBe('en')
    expect(detectUiLang(undefined)).toBe('en')
  })

  it('t() insère les valeurs ; pluriels ; changement immédiat', () => {
    setUiLangPref('fr', false)
    expect(uiLanguage()).toBe('fr')
    expect(t('toast.playing', { engine: 'mpv', title: 'Dune' })).toBe('Lecture avec mpv : Dune')
    expect(tn('browse.titles', 0)).toBe('0 titre')
    expect(tn('browse.titles', 2)).toBe('2 titres')
    expect(uiLocale()).toBe('fr-FR')
    expect(remaining(0, 90 * 60)).toBe('1 h 30 restantes')
    setUiLangPref('en', false)
    expect(t('toast.playing', { engine: 'mpv', title: 'Dune' })).toBe('Playing with mpv: Dune')
    expect(tn('browse.titles', 1)).toBe('1 title')
    expect(tn('browse.titles', 0)).toBe('0 titles')
    expect(uiLocale()).toBe('en-US')
    expect(duration(3900)).toBe('1h 05m')
    expect(remaining(0, 20 * 60)).toBe('20 min left')
    // valeur absente : l'emplacement reste visible plutôt que « undefined »
    expect(t('login.removeAria')).toBe('Remove {name}')
    setUiLangPref('fr', false)
  })
})

// ---------------------------------------------------------------- textes restés en dur
// Repère les textes français écrits directement dans le code de l'interface (au lieu du dictionnaire) :
// textes entre balises JSX, attributs lisibles (placeholder, title, aria-label, alt) et chaînes accentuées.
const SRC = join(__dirname, '../../src')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : []
})
/** retire les commentaires (pas les « // » des liens dans les chaînes) */
const code = (s: string) => s.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, '').replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1')
// textes qui ne se traduisent pas : nom de l'app, logiciels, touches
const ALLOWED = new Set(['N', 'Nova', 'Nova IPTV', 'Coco', 'Coco IPTV', 'IPTV', 'Aa', 'Xtream Codes', 'TMDB', 'VLC', 'mpv', 'themoviedb.org', 'http://localhost:8787', 'sudo apt install mpv', 'S', 'A', 'Z', 'X', 'Ctrl', '+', '-', '0'])

describe('aucun texte français en dur dans l’interface', () => {
  const list = files(SRC).filter((f) => !/[/\\]i18n[/\\]|[/\\]lib[/\\]i18n\.ts$/.test(f))

  it('textes entre balises et attributs lisibles', () => {
    const found: string[] = []
    for (const f of list.filter((x) => x.endsWith('.tsx'))) {
      const s = code(readFileSync(f, 'utf8')).replace(/=>|>=|<=/g, '  ')
      for (const m of s.matchAll(/>([^<>{}]*\p{L}{2,}[^<>{}]*)</gu)) {
        const txt = m[1].trim()
        // du code entre deux chevrons (types génériques, comparaisons) : pas du texte affiché
        if (/[()[\];=&|\n]|^(case|return)\b|^[,:?]/.test(txt)) continue
        if (txt && !ALLOWED.has(txt)) found.push(`${f}: ${txt}`)
      }
      for (const m of s.matchAll(/\b(placeholder|title|aria-label|alt)="([^"]*\p{L}[^"]*)"/gu)) {
        if (!ALLOWED.has(m[2])) found.push(`${f}: ${m[1]}="${m[2]}"`)
      }
    }
    expect(found).toEqual([])
  })

  it('aucune chaîne accentuée dans le code (hors dictionnaires)', () => {
    const found: string[] = []
    for (const f of list) {
      const s = code(readFileSync(f, 'utf8'))
      for (const m of s.matchAll(/(['"`])((?:(?!\1)[^\\\n]|\\.)*[àâçéèêëîïôûùüÿœÀÉÈ«»](?:(?!\1)[^\\\n]|\\.)*)\1/g)) found.push(`${f}: ${m[0]}`)
    }
    expect(found).toEqual([])
  })
})
