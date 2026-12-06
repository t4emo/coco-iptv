// Langue de l'interface (français ou anglais) : un dictionnaire par langue (src/i18n/fr.ts, src/i18n/en.ts).
// Par défaut, la langue de l'appareil (français si elle commence par « fr », sinon anglais) ; choix manuel
// dans les Réglages, appliqué tout de suite et retrouvé au démarrage suivant.
import { Fragment, createElement, useSyncExternalStore, type ReactNode } from 'react'
import { fr } from '../i18n/fr'
import { en } from '../i18n/en'

export type UiLang = 'fr' | 'en'
/** réglage : « auto » suit la langue de l'appareil */
export type UiLangPref = 'auto' | UiLang
export type TKey = keyof typeof fr
type Vars = Record<string, string | number>
/** clés au pluriel : « x_one » (un seul) et « x_other » (plusieurs) */
export type PluralKey = TKey extends infer K ? K extends `${infer B}_one` ? B : never : never

const DICTS: Record<UiLang, Record<TKey, string>> = { fr, en }
/** noms des langues proposées, toujours écrits dans leur propre langue */
export const UI_LANG_NAMES: Record<UiLang, string> = { fr: 'Français', en: 'English' }
const STORE_KEY = 'uiLang'

/** Première langue de la liste de l'appareil : français si elle commence par « fr », sinon anglais. */
export function detectUiLang(list?: readonly (string | null | undefined)[]): UiLang {
  const first = (list || []).find((l) => typeof l === 'string' && l.trim())
  return first && /^fr\b/i.test(first.trim()) ? 'fr' : 'en'
}

const deviceList = (): string[] => {
  if (typeof navigator === 'undefined') return []
  return navigator.languages?.length ? [...navigator.languages] : navigator.language ? [navigator.language] : []
}
export const deviceUiLang = () => detectUiLang(deviceList())

const asPref = (v: unknown): UiLangPref => (v === 'fr' || v === 'en' ? v : 'auto')
// réglage enregistré relu tout de suite (sans attendre le stockage de l'app) : pas de clignotement au démarrage
const savedPref = (): UiLangPref => { try { return asPref(JSON.parse(localStorage.getItem('nova.' + STORE_KEY) || 'null')) } catch { return 'auto' } }

let pref: UiLangPref = savedPref()
let lang: UiLang = pref === 'auto' ? deviceUiLang() : pref
let snap = { pref, lang }
const listeners = new Set<() => void>()

/** Langue affichée en ce moment */
export const uiLanguage = (): UiLang => lang
/** Réglage choisi (auto, fr ou en) */
export const uiLangPref = (): UiLangPref => pref
/** Format des dates et des heures : « fr-FR » ou « en-US » */
export const uiLocale = () => (lang === 'fr' ? 'fr-FR' : 'en-US')

/** PC : le processus principal (menus, lecteur mpv) suit la langue de l'interface */
function tellElectron() {
  try {
    const nova = typeof window !== 'undefined' ? window.nova : undefined
    void Promise.resolve(nova?.setUiLang?.(lang)).catch(() => {})
  } catch { /* fonction absente ou refusée : sans effet sur l'interface */ }
}

function apply() {
  if (typeof document !== 'undefined') document.documentElement.lang = lang
  tellElectron()
}

/** Change la langue tout de suite (sans redémarrage) ; save : enregistre aussi le choix. */
export function setUiLangPref(p: UiLangPref, save = true) {
  pref = asPref(p)
  const next = pref === 'auto' ? deviceUiLang() : pref
  const changed = next !== lang
  lang = next
  snap = { pref, lang }
  if (save) {
    try { localStorage.setItem('nova.' + STORE_KEY, JSON.stringify(pref)) } catch { /* simple confort */ }
    // PC : le stockage de l'app (le stockage du navigateur de la fenêtre n'est pas toujours gardé)
    try { const nova = typeof window !== 'undefined' ? window.nova : undefined; void nova?.store.set(STORE_KEY, pref).catch(() => {}) } catch { /* idem */ }
  }
  if (changed || save) apply()
  listeners.forEach((f) => f())
}

/** Au démarrage : langue appliquée, puis réglage relu dans le stockage de l'app (PC). */
export async function initUiLang() {
  apply()
  try {
    const nova = typeof window !== 'undefined' ? window.nova : undefined
    if (!nova) return
    const stored = asPref(await nova.store.get(STORE_KEY))
    if (stored !== pref) setUiLangPref(stored, false)
  } catch { /* réglage illisible : langue de l'appareil */ }
}

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s)

/** Texte traduit, avec {nom} remplacé par vars.nom */
export function t(key: TKey, vars?: Vars): string {
  return fill(DICTS[lang][key] ?? DICTS.fr[key] ?? key, vars)
}

/** Pluriel : « x_one » pour 1 (et 0 en français), sinon « x_other » ; {n} vaut le nombre. */
export function tn(key: PluralKey, n: number, vars?: Vars): string {
  const one = lang === 'fr' ? Math.abs(n) < 2 : n === 1
  return t(`${key}_${one ? 'one' : 'other'}` as TKey, { n, ...vars })
}

/** Texte avec des éléments à l'intérieur (lien, touche du clavier…) : {nom} remplacé par nodes.nom */
export function tr(key: TKey, nodes: Record<string, ReactNode>): ReactNode {
  const parts = t(key).split(/\{(\w+)\}/)
  return createElement(Fragment, null, ...parts.map((p, i) => (i % 2 ? createElement(Fragment, { key: i }, nodes[p] ?? `{${p}}`) : p)))
}

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
const getSnap = () => snap

/** Composants : redessinés quand la langue change. Renvoie t (et la langue en cours). */
export function useT() {
  useSyncExternalStore(subscribe, getSnap, getSnap)
  return t
}
/** Langue et réglage en cours (écran des Réglages) */
export function useUiLang() {
  return useSyncExternalStore(subscribe, getSnap, getSnap)
}
