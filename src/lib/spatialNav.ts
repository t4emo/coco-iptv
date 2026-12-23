// Télécommande (Android TV) : les flèches déplacent le focus vers l'élément le plus proche dans leur direction,
// OK (Entrée) l'active. Aucune souris ni écran tactile sur une box TV : sans ça, l'app serait inutilisable.

// clavier de l'app ouvert par OK sur un champ (components/TvKeyboard.tsx) ; sans lui, celui d'Android
let fieldOpener: ((field: HTMLInputElement | HTMLTextAreaElement) => void) | null = null
export function setTextFieldOpener(fn: typeof fieldOpener) { fieldOpener = fn }

/** Bouton « recherche » (loupe) de la télécommande : dans TV en direct, la sélection va droit sur « Filtrer »
 *  (sans remonter toute la liste des chaînes) ; ailleurs, l'écran Rechercher s'ouvre. Le clavier s'ouvre aussitôt. */
export function searchKey(openSearch: () => void) {
  const pick = () => document.querySelector<HTMLInputElement>('.screen:not([hidden]) .live-list .search-box input, .screen:not([hidden]) .page.search .search-box input')
  const open = (f: HTMLInputElement) => {
    f.focus()
    const screen = f.closest<HTMLElement>('.screen')
    if (screen) lastFocus.set(screen, f)
    if (fieldOpener) fieldOpener(f)
  }
  const here = pick()
  if (here) { open(here); return }
  openSearch()
  // l'écran Rechercher arrive au rendu suivant
  setTimeout(() => { const f = pick(); if (f) open(f) }, 80)
}
const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])'
type Dir = 'up' | 'down' | 'left' | 'right'
export const REPEAT_MS = 160, REPEAT_FAST = 80
const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

// l'application n'utilise pas « visibility: hidden » : une taille nulle suffit (écran caché, menu fermé…)
const shown = (r: DOMRect) => r.width > 0 && r.height > 0
function visible(el: HTMLElement) {
  return shown(el.getBoundingClientRect())
}

/** Où chercher : la barre du haut et l'écran affiché (pas les écrans gardés en mémoire, cachés). */
function scopes(): HTMLElement[] {
  // clavier à l'écran ouvert : les flèches restent sur ses touches
  const kb = document.querySelector<HTMLElement>('.tv-keyboard')
  if (kb) return [kb]
  // liste déroulante ouverte (components/Select.tsx) : les flèches restent sur ses choix
  const list = document.querySelector<HTMLElement>('.tv-select-list')
  if (list) return [list]
  // question « télécommande sur le téléphone ? » de l'ouverture : les flèches restent sur Oui / Non merci
  const ask = document.querySelector<HTMLElement>('.remote-launch.ask')
  if (ask) return [ask]
  const screen = document.querySelector<HTMLElement>('.screen:not([hidden])')
  const side = document.querySelector<HTMLElement>('.sidebar')
  // bandeau « serveur injoignable » : son bouton « Réessayer » se rejoint avec la flèche du haut
  const banner = document.querySelector<HTMLElement>('.server-banner')
  if (!screen) return [document.body]
  return [side, banner, screen].filter((x): x is HTMLElement => !!x)
}

/** Distance pour aller de « from » à « to » dans la direction ; null si « to » n'est pas de ce côté. */
export function score(from: DOMRect, to: DOMRect, dir: Dir): number | null {
  const horizontal = dir === 'left' || dir === 'right'
  const gap = dir === 'right' ? to.left - from.right : dir === 'left' ? from.left - to.right
    : dir === 'down' ? to.top - from.bottom : from.top - to.bottom
  if (gap < -8) return null // derrière ou à côté : pas dans cette direction
  // décalage sur l'autre axe : nul si les deux éléments se recouvrent (même ligne / même colonne)
  const side = horizontal
    ? Math.max(0, to.top - from.bottom, from.top - to.bottom)
    : Math.max(0, to.left - from.right, from.left - to.right)
  const centre = horizontal
    ? Math.abs((to.top + to.bottom) / 2 - (from.top + from.bottom) / 2)
    : Math.abs((to.left + to.right) / 2 - (from.left + from.right) / 2)
  return Math.max(0, gap) + side * 4 + centre * 0.1
}

const inSidebar = (el: Element) => !!el.closest('.sidebar')

// dernier élément sélectionné dans chaque écran : au retour sur cet écran (Retour), on y revient
const lastFocus = new WeakMap<HTMLElement, HTMLElement>()

/** Sélection choisie par l'utilisateur autrement qu'avec les flèches (page suivante dans une grille…) :
 *  retrouvée au retour sur cet écran, comme celles des flèches. */
export function rememberFocus(el: HTMLElement) {
  const screen = el.closest<HTMLElement>('.screen')
  if (screen) lastFocus.set(screen, el)
}

/** Élément de départ d'un écran : celui choisi la dernière fois sur cet écran, sinon son bouton principal
 *  (« Lecture »…), sinon le premier élément du contenu. */
function startElement(): HTMLElement | undefined {
  const screen = document.querySelector<HTMLElement>('.screen:not([hidden])') || document.body
  const remembered = lastFocus.get(screen)
  if (remembered?.isConnected && remembered.matches(FOCUSABLE) && visible(remembered)) return remembered
  // question « télécommande » affichée : on y répond d'abord
  const ask = document.querySelector<HTMLElement>('.remote-launch.ask .btn.primary')
  if (ask && visible(ask)) return ask
  // écran de connexion : le premier champ, en haut (sur « Se connecter », la page descendait et cachait
  // le logo, les onglets et l'adresse du serveur)
  const field = screen === document.body ? document.querySelector<HTMLElement>('.login-card input') : null
  if (field && visible(field)) return field
  const all = [...screen.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible)
  return all.find((el) => el.matches('.btn.primary')) || all.find((el) => el.matches('.channel, .cat-list [data-nav-current]'))
    || all.find((el) => !el.matches('.back-btn, select, .tv-select, input')) || all[0]
}

const nothingFocused = () => {
  const el = document.activeElement as HTMLElement | null
  return !el || el === document.body || !visible(el)
}

/** Bouton choisi à la télécommande puis désactivé par son propre appui (« Télécharger la saison »…) : il a perdu la
 *  sélection, mais la flèche suivante repart de là. */
function disabledStart(): HTMLElement | null {
  const el = lastFocus.get(document.querySelector<HTMLElement>('.screen:not([hidden])') || document.body)
  return el?.isConnected && !el.matches(FOCUSABLE) && visible(el) ? el : null
}

/** Rubrique en cours de la barre du haut (pas pendant le clavier, une liste ou une question : on y reste). */
function barEntry(): HTMLElement | undefined {
  const bar = scopes().find((s) => s.classList.contains('sidebar'))
  const el = bar?.querySelector<HTMLElement>('[data-nav-current]') || bar?.querySelector<HTMLElement>('.nav-item')
  return el && visible(el) ? el : undefined
}

/** Sélection dans la barre du haut (box TV) : Retour ne concerne plus la page (catégories de Films…). */
export const barFocused = () => !!document.activeElement && inSidebar(document.activeElement)

/** Touche Retour d'une box, sur l'écran principal d'une rubrique : la sélection remonte à la barre du haut.
 *  Faux si elle y est déjà, ou si on est déjà en haut de l'Accueil : Retour a alors son effet habituel. */
export function backToBar(home: boolean): boolean {
  const screen = document.querySelector<HTMLElement>('.screen:not([hidden])')
  const scrolled = (screen?.scrollTop ?? 0) > 0
  if (barFocused() || (home && !scrolled)) return false
  const entry = barEntry()
  if (!entry) return false
  // page remontée : en redescendant, on repart du haut
  if (screen && scrolled) { screen.scrollTop = 0; lastFocus.delete(screen) }
  entry.focus()
  return true
}

export function move(dir: Dir): boolean {
  const lost = nothingFocused()
  const current = lost ? disabledStart() : document.activeElement as HTMLElement | null
  let best: HTMLElement | undefined
  if (!current) {
    best = startElement()
  } else {
    // gauche / droite restent du même côté (barre du haut ou contenu). La barre s'atteint par le haut, quand il n'y a
    // plus rien au-dessus dans la page ; bas en revient, là où on était.
    // une seule mesure par élément, et seulement dans le menu et l'écran affiché : sur une box peu
    // puissante, parcourir toute la page (des milliers d'éléments) à chaque appui se ressent
    const side = inSidebar(current)
    // TV en direct : gauche depuis une chaîne va droit sur « Filtrer » (au lieu de remonter toute la liste)
    if (dir === 'left' && current.matches('.channel')) {
      const filter = current.closest('.live-list')?.querySelector<HTMLInputElement>('.search-box input')
      if (filter && visible(filter)) best = filter
    }
    // Films / Séries : droite depuis une catégorie va sur les affiches (pas sur « Trier » à la même hauteur)
    if (dir === 'right' && current.closest('.browse-cats')) {
      const main = current.closest('.page.browse')?.querySelector<HTMLElement>('.browse-main')
      const top = main?.getBoundingClientRect().top ?? 0
      const poster = [...(main?.querySelectorAll<HTMLElement>('.poster') ?? [])].find((p) => { const r = p.getBoundingClientRect(); return shown(r) && r.top >= top })
      if (poster) best = poster
    }
    if (side && dir === 'down') best = startElement()
    const from = current.getBoundingClientRect()
    let min = best ? -Infinity : Infinity
    for (const scope of best ? [] : scopes()) {
      if (scope.classList.contains('sidebar') !== side) continue
      for (const el of scope.querySelectorAll<HTMLElement>(FOCUSABLE)) {
        if (el === current) continue
        const r = el.getBoundingClientRect()
        if (!shown(r)) continue
        const s = score(from, r, dir)
        if (s !== null && s < min) { min = s; best = el }
      }
    }
  }
  if (!best && dir === 'up' && current && !inSidebar(current)) best = barEntry()
  // rien dans cette direction depuis un bouton désactivé : la sélection revient quand même à l'écran
  if (!best && lost) best = startElement()
  // en entrant dans une liste (chaînes…), on arrive sur son élément en cours plutôt que sur le plus proche
  const group = best?.closest('[data-nav-group]')
  if (best && group && !group.contains(current)) {
    const cur = group.querySelector<HTMLElement>('[data-nav-current]')
    if (cur && visible(cur)) best = cur
  }
  if (!best) return false
  best.focus()
  // choisi avec les flèches : retrouvé au retour sur cet écran (les sélections automatiques ne comptent pas)
  const screen = best.closest<HTMLElement>('.screen')
  if (screen) lastFocus.set(screen, best)
  reveal(best)
  return true
}

// marge gardée autour de la sélection : on voit ce qui vient ensuite (la ligne ou l'affiche suivante) et la page
// ne bouge pas par petits à-coups à chaque appui, la sélection collée au bord
const MARGIN_Y = 72
const MARGIN_X = 118 // une affiche de l'accueil

/** Conteneur qui défile vraiment sur cet axe (pas ceux en « overflow: hidden » : les faire défiler décalerait
 *  toute l'application) */
function scroller(el: HTMLElement, axis: 'x' | 'y'): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p)[axis === 'y' ? 'overflowY' : 'overflowX']
    if ((o === 'auto' || o === 'scroll') && (axis === 'y' ? p.scrollHeight > p.clientHeight : p.scrollWidth > p.clientWidth)) return p
  }
  return null
}

/** Rend la sélection visible, avec de la marge. Défilement immédiat : sur une box peu puissante, une animation
 *  de défilement à chaque appui saccade et retarde l'appui suivant. */
export function reveal(el: HTMLElement) {
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  for (const axis of ['y', 'x'] as const) {
    const box = scroller(el, axis)
    if (!box) continue
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect()
    // accueil et fiches : la page passe sous la barre du haut, la sélection doit rester en dessous
    const under = axis === 'y' && box.matches('.screen.full') ? document.querySelector('.sidebar')?.clientHeight ?? 0 : 0
    const [start, end, size, room] = axis === 'y'
      ? [r.top - b.top - under, b.bottom - r.bottom, b.height - under - r.height, MARGIN_Y]
      : [r.left - b.left, b.right - r.right, b.width - r.width, MARGIN_X]
    const m = Math.min(room, Math.max(0, size / 2))
    const shift = start < m ? start - m : end < m ? m - end : 0
    if (!shift) continue
    if (axis === 'y') box.scrollTop += shift
    else box.scrollLeft += shift
  }
}

/** Champ de saisie de texte (pas une case à cocher ni un curseur) */
const typing = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement
  || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button', 'submit', 'color'].includes(el.type))

export function initSpatialNav() {
  // nouvel écran (fiche, liste…) : son bouton principal est sélectionné d'office, prêt pour OK ;
  // tant qu'on n'a touché à rien, la sélection suit l'écran qui finit de se charger (accueil)
  let pending = 0
  let touched = false
  new MutationObserver((changes) => {
    // changement d'écran : un écran caché / montré (fiche, retour) ou un nouvel écran depuis le menu
    const newScreen = (c: MutationRecord) => c.type === 'attributes'
      // (l'écran peut arriver dans un bloc parent, par exemple juste après la connexion)
      || [...c.addedNodes].some((n) => n instanceof HTMLElement && (n.classList.contains('screen') || !!n.querySelector('.screen')))
    if (changes.some(newScreen)) touched = false
    cancelAnimationFrame(pending)
    pending = requestAnimationFrame(() => {
      // (bouton désactivé par son propre appui : la prochaine flèche repart de lui, on ne saute pas ailleurs)
      if (touched && (!nothingFocused() || disabledStart())) return
      // fenêtre par-dessus l'écran (clavier, question de la télécommande) : la sélection y reste
      if (document.querySelector('.tv-keyboard, .tv-select-list, .remote-launch.ask')?.contains(document.activeElement)) return
      const el = startElement()
      if (el && el !== document.activeElement) { el.focus(); reveal(el) }
    })
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] })

  // le clavier ne s'ouvre qu'avec OK : sinon il s'ouvrirait au simple passage sur un champ
  // et bloquerait les flèches de la télécommande
  document.addEventListener('focusin', (e) => {
    if (typing(e.target) && !e.target.dataset.typing) e.target.setAttribute('inputmode', 'none')
  })
  document.addEventListener('focusout', (e) => {
    if (typing(e.target)) { delete e.target.dataset.typing; e.target.setAttribute('inputmode', 'none') }
  })

  // touche maintenue : la télécommande répète l'appui 20 à 30 fois par seconde et la sélection filait à travers
  // les listes sans qu'on puisse s'arrêter où on veut ; elle avance au plus toutes les 160 ms, un peu plus
  // vite après une seconde (longues listes de chaînes). Les appuis un par un ne sont jamais freinés.
  // Posé avant tout le reste (capture) : vaut aussi pour la liste des chaînes, le clavier, les menus…
  const held = new Map<string, number>()
  let lastPass = 0
  window.addEventListener('keydown', (e) => {
    if (!DIRS[e.key]) return
    const now = performance.now()
    const since = held.get(e.key)
    if (since === undefined && !e.repeat) { held.set(e.key, now); lastPass = now; return }
    if (since === undefined) held.set(e.key, now)
    if (now - lastPass < (now - (since ?? now) > 1000 ? REPEAT_FAST : REPEAT_MS)) { e.preventDefault(); e.stopImmediatePropagation(); return }
    lastPass = now
  }, true)
  window.addEventListener('keyup', (e) => held.delete(e.key), true)
  window.addEventListener('blur', () => held.clear())

  document.addEventListener('keydown', (e) => {
    touched = true
    const field = document.activeElement
    if (e.key === 'Enter' && typing(field) && !field.dataset.typing) {
      e.preventDefault()
      // clavier de l'app (façon Netflix) ; sinon celui d'Android
      if (fieldOpener) { fieldOpener(field); return }
      field.blur()
      field.dataset.typing = '1'
      field.removeAttribute('inputmode')
      field.focus()
      return
    }
    const dir = DIRS[e.key]
    if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    const el = document.activeElement as HTMLElement | null
    // dans un champ de texte, gauche / droite déplacent le curseur tant qu'il n'est pas au bord
    if (el instanceof HTMLInputElement && (dir === 'left' || dir === 'right')) {
      const atEdge = dir === 'left' ? el.selectionStart === 0 : el.selectionEnd === el.value.length
      if (!atEdge) return
    }
    if (move(dir)) e.preventDefault()
  })
}
