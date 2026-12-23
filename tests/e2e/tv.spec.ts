// Box Android TV : aucune souris ni écran tactile, tout se fait avec les flèches, OK (Entrée) et Retour.
// L'aperçu ouvert avec « ?tv » active la même navigation que sur la box (src/lib/spatialNav.ts).
import { expect, test, type Page } from '@playwright/test'

const SERVER = `http://localhost:${Number(process.env.PW_MOCK_PORT) || 8799}`

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  ;(page as Page & { errors: string[] }).errors = errors
})
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors: string[] }).errors, 'erreurs dans la page').toEqual([])
})

const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null
  return { text: (el?.textContent || '').trim(), cls: el?.className || '', tag: el?.tagName || '', inputmode: el?.getAttribute('inputmode') }
})

/** Appuie sur une flèche jusqu'à ce que la sélection arrive sur l'élément voulu (au plus `max` fois). */
async function goTo(page: Page, key: string, match: (f: Awaited<ReturnType<typeof focused>>) => boolean, max = 12) {
  for (let i = 0; i < max; i++) {
    if (match(await focused(page))) return
    await page.keyboard.press(key)
  }
  expect(match(await focused(page)), `sélection introuvable avec ${key}`).toBe(true)
}

/** Barre du haut : on y entre par la flèche du haut, puis on va à gauche ou à droite jusqu'à l'entrée voulue. */
async function menu(page: Page, label: string) {
  await goTo(page, 'ArrowUp', (f) => f.cls.includes('nav-item'), 40)
  for (let i = 0; i < 8 && (await focused(page)).text !== label; i++) await page.keyboard.press('ArrowLeft')
  await goTo(page, 'ArrowRight', (f) => f.text === label)
  await page.keyboard.press('Enter')
}

/** Films / Séries : les catégories s'ouvrent d'abord, par-dessus les affiches ; OK sur « Tout » les referme. */
async function openFirstCategory(page: Page) {
  await expect.poll(async () => (await focused(page)).cls).toContain('cat')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await focused(page)).cls).toContain('poster')
}

async function login(page: Page) {
  await page.goto('/?tv')
  await expect(page.locator('html.platform-tv')).toHaveCount(1)
  // champ sélectionné : le clavier à l'écran ne s'ouvre pas tant qu'on n'appuie pas sur OK
  await goTo(page, 'ArrowUp', (f) => f.tag === 'INPUT')
  expect((await focused(page)).inputmode).toBe('none')
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).fill(SERVER)
  await page.getByRole('textbox', { name: 'Identifiant' }).fill('demo')
  await page.locator('input[type=password]').fill('demo')
  await goTo(page, 'ArrowDown', (f) => /Se connecter/.test(f.text))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
}

test('connexion sur la box : la sélection part du haut, rien n\'est caché', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 }) // télé 1080p, densité 2 (box Android TV)
  await page.goto('/?tv')
  await expect.poll(async () => (await focused(page)).tag).toBe('INPUT')
  await expect(page.locator('.login-brand')).toBeInViewport()
  await expect(page.getByRole('textbox', { name: 'Adresse du serveur' })).toBeInViewport()
})

test('OK dans un champ ouvre le clavier de la box (façon Netflix) ; Retour le ferme', async ({ page }) => {
  await page.goto('/?tv')
  await goTo(page, 'ArrowUp', (f) => f.tag === 'INPUT')
  const field = page.getByRole('textbox', { name: 'Adresse du serveur' })
  await field.fill('') // l'aperçu préremplit l'adresse du faux serveur
  await page.keyboard.press('Enter')
  const kb = page.locator('.tv-keyboard')
  await expect(kb).toBeVisible()
  // la sélection part de « a » : OK, droite, OK → « ab », écrit dans le champ au fil de la frappe
  expect((await focused(page)).text).toBe('a')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(field).toHaveValue('ab')
  // les flèches restent sur le clavier, même en insistant
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp')
  expect((await focused(page)).cls).toContain('kb-key')
  // raccourcis pour l'adresse du serveur
  await kb.getByRole('button', { name: 'http://' }).click()
  await expect(field).toHaveValue('abhttp://')
  // un vrai clavier branché sur la box écrit aussi
  await page.keyboard.press('Backspace')
  await page.keyboard.type('x')
  await expect(field).toHaveValue('abhttp:/x')
  // Retour (Échap) : le clavier se ferme, la sélection revient sur le champ, on reste sur l'écran
  await page.keyboard.press('Escape')
  await expect(kb).toBeHidden()
  expect((await focused(page)).tag).toBe('INPUT')
  await expect(field).toHaveValue('abhttp:/x')
})

test('clavier de la box : majuscules et Valider', async ({ page }) => {
  await page.goto('/?tv')
  await goTo(page, 'ArrowUp', (f) => f.tag === 'INPUT')
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).fill('')
  await page.keyboard.press('Enter')
  const kb = page.locator('.tv-keyboard')
  await kb.getByRole('button', { name: 'Majuscules' }).click()
  await kb.locator('[data-key="q"]').click()
  await kb.getByRole('button', { name: 'Valider' }).click()
  await expect(kb).toBeHidden()
  await expect(page.getByRole('textbox', { name: 'Adresse du serveur' })).toHaveValue('Q')
})

test('accueil : un bouton est sélectionné d’office, la barre du haut s’atteint par la flèche du haut', async ({ page }) => {
  await login(page)
  await expect(page.locator('.hero .btn.primary')).toBeVisible() // le film à la une arrive du serveur, après les rangées
  await expect.poll(async () => (await focused(page)).tag).toBe('BUTTON')
  // on entre dans le menu sur la rubrique en cours (comme sur Android TV), pas sur l'entrée à la même hauteur
  await expect.poll(async () => (await focused(page)).text).toBe('Lecture')
  const start = 'Lecture'
  await page.keyboard.press('ArrowUp')
  expect((await focused(page)).text).toBe('Accueil')
  // gauche / droite restent dans la barre ; bas : on revient là où on était
  await page.keyboard.press('ArrowRight')
  expect((await focused(page)).text).toBe('TV en direct')
  await page.keyboard.press('ArrowDown')
  expect((await focused(page)).text).toBe(start)
  // gauche au bord de la page : on y reste
  await page.keyboard.press('ArrowLeft')
  expect((await focused(page)).text).toBe(start)
  await menu(page, 'TV en direct')
  await expect(page.locator('.channel').first()).toBeVisible()
})

test('TV en direct : choisir une chaîne et la regarder à la télécommande', async ({ page }) => {
  await login(page)
  await menu(page, 'TV en direct')
  // l'écran s'ouvre sur « Regarder » ; la liste des chaînes est à gauche
  await expect.poll(async () => (await focused(page)).text).toBe('Regarder')
  await goTo(page, 'ArrowLeft', (f) => /\bchannels?\b/.test(f.cls), 20)
  const before = (await page.locator('.channel.on .ch-name').textContent())!.trim()
  await page.keyboard.press('ArrowDown')
  const name = (await page.locator('.channel:focus .ch-name').textContent())!.trim()
  expect(name).not.toBe(before)
  await expect(page.locator('.live-detail h2')).toHaveText(name)
  await page.keyboard.press('Enter')
  await expect(page.getByText(`Lecture avec démo : ${name}`)).toBeVisible()
})

test('fiche d’un film : Lecture sélectionné d’office, OK lance la lecture, Échap revient', async ({ page }) => {
  await login(page)
  await menu(page, 'Films')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await focused(page)).text).toMatch(/^(Lecture|Reprendre)$/)
  await page.keyboard.press('Enter')
  await expect(page.getByText(/Lecture avec démo/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.screen:not([hidden]) .poster').first()).toBeVisible()
})

test('téléchargement à la télécommande : film, épisode, puis page « Téléchargements »', async ({ page }) => {
  await login(page)
  await menu(page, 'Films')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await focused(page)).text).toMatch(/^(Lecture|Reprendre)$/)
  await goTo(page, 'ArrowRight', (f) => f.text === 'Télécharger')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Téléchargé' })).toBeVisible({ timeout: 10000 })
  await page.keyboard.press('Escape')
  await menu(page, 'Séries')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /Lecture S1 E1|Reprendre/ })).toBeVisible()
  // l'icône de téléchargement d'un épisode : flèche de droite depuis l'épisode
  await goTo(page, 'ArrowDown', (f) => f.cls.startsWith('episode'), 20)
  await page.keyboard.press('ArrowRight')
  expect((await focused(page)).cls).toContain('ep-dl')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Téléchargement ajouté').last()).toBeVisible() // celui du film peut être encore affiché
  await menu(page, 'Téléchargements')
  await expect(page.getByRole('heading', { name: 'Téléchargements' })).toBeVisible()
  await expect(page.locator('.dl-row')).toHaveCount(2)
})

test('« Télécharger la saison » : la télécommande répond encore après', async ({ page }) => {
  await login(page)
  await menu(page, 'Séries')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /Lecture S1 E1|Reprendre/ })).toBeVisible()
  await goTo(page, 'ArrowDown', (f) => f.cls.startsWith('episode'), 20)
  await page.keyboard.press('ArrowRight') // icône de l'épisode, juste sous « Télécharger la saison »
  await goTo(page, 'ArrowUp', (f) => f.cls.includes('season-dl'))
  await page.keyboard.press('Enter')
  await expect(page.locator('.season-dl')).toBeDisabled()
  // le message affiché puis retiré change la page : la sélection ne doit pas sauter sur « Lecture »
  await expect(page.getByText(/épisodes ajoutés/)).toBeVisible()
  await expect(page.getByText(/épisodes ajoutés/)).toBeHidden({ timeout: 10000 })
  // la flèche repart de l'endroit où on était : vers le bas, le premier épisode
  await page.keyboard.press('ArrowDown')
  expect((await focused(page)).cls).toMatch(/episode|ep-dl/)
  await goTo(page, 'ArrowUp', (f) => /Lecture|Reprendre|Ma liste/.test(f.text), 20)
})

/** Numéro de la chaîne sélectionnée dans la liste */
const selNum = async (page: Page) => Number((await page.locator('.channel.on .ch-num').textContent()) || 0)

test('TV en direct : page suivante / précédente et chaîne + / − à la télécommande', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 }) // interface compacte de la box (main.tsx)
  await login(page)
  await menu(page, 'TV en direct')
  await expect.poll(async () => (await focused(page)).text).toBe('Regarder')
  await goTo(page, 'ArrowLeft', (f) => /\bchannel\b/.test(f.cls), 20)
  const start = await selNum(page)
  await page.keyboard.press('PageDown')
  const paged = await selNum(page)
  expect(paged - start).toBeGreaterThanOrEqual(4) // une page d'un coup
  // la sélection reste visible et garde le focus
  await expect(page.locator('.channel:focus')).toHaveClass(/\bon\b/)
  await expect(page.locator('.channel.on')).toBeInViewport()
  // touche « chaîne − » de la télécommande (inconnue du clavier d'un PC : envoyée comme la WebView d'Android)
  await page.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ChannelUp', bubbles: true, cancelable: true })))
  await expect.poll(() => selNum(page)).toBe(start)
  for (let i = 0; i < 30; i++) await page.keyboard.press('PageDown')
  await expect(page.locator('.channel.on')).toBeInViewport()
  expect(await page.locator('.channel').count()).toBeLessThan(80) // seules les lignes visibles sont dessinées
})

test('TV en direct : la catégorie choisie à la télécommande est retrouvée au redémarrage', async ({ page }) => {
  await login(page)
  await menu(page, 'TV en direct')
  await expect.poll(async () => (await focused(page)).text).toBe('Regarder')
  // sur l'écran d'une TV, les catégories sont dans la liste déroulante au-dessus des chaînes
  await goTo(page, 'ArrowLeft', (f) => /\bchannel\b/.test(f.cls), 20)
  await goTo(page, 'ArrowUp', (f) => f.cls.includes('cat-select'), 20)
  // OK ouvre la liste sombre de l'app (pas la fenêtre blanche d'Android) ; flèches puis OK choisissent Sport
  await page.keyboard.press('Enter')
  await expect(page.locator('.tv-select-list')).toBeVisible()
  await goTo(page, 'ArrowDown', (f) => f.text.startsWith('Sport'), 20)
  await page.keyboard.press('Enter')
  await expect(page.locator('.tv-select-list')).toHaveCount(0)
  expect((await focused(page)).cls).toContain('cat-select') // la sélection revient sur la liste fermée
  await expect(page.locator('.channel .ch-name').first()).toHaveText('Sport Arena')
  await page.reload() // le profil se rouvre tout seul
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await page.keyboard.press('Escape') // la question « télécommande sur le téléphone ? » de l'ouverture
  await menu(page, 'TV en direct')
  await expect(page.locator('.cat-select')).toHaveText(/^Sport/)
  await expect(page.locator('.channel .ch-name').first()).toHaveText('Sport Arena')
})

test('marges de sécurité de la TV : tout tient à l’écran, menu entier visible', async ({ page }) => {
  await login(page)
  const pad = await page.evaluate(() => getComputedStyle(document.body).padding)
  expect(pad).toBe('27px 48px')
  const vp = page.viewportSize()!
  for (const sel of ['.sidebar', '.screen:not([hidden])']) {
    const b = (await page.locator(sel).boundingBox())!
    expect(b.x, sel).toBeGreaterThanOrEqual(48)
    expect(b.y, sel).toBeGreaterThanOrEqual(27)
    expect(b.x + b.width, sel).toBeLessThanOrEqual(vp.width - 48 + 1)
    expect(b.y + b.height, sel).toBeLessThanOrEqual(vp.height - 27 + 1)
  }
  // toutes les entrées du menu, Réglages compris, sont visibles
  for (const label of ['Accueil', 'TV en direct', 'Films', 'Séries', 'Réglages'])
    await expect(page.locator('.sidebar .nav-item', { hasText: label })).toBeInViewport({ ratio: 1 })
})

test('menu : on y entre sur la rubrique en cours (Films), pas sur l’entrée à la même hauteur', async ({ page }) => {
  await login(page)
  await menu(page, 'Films')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await goTo(page, 'ArrowUp', (f) => f.cls.includes('nav-item'), 30)
  expect((await focused(page)).text).toBe('Films')
})

test('réglages : les interrupteurs s’atteignent et basculent à la télécommande', async ({ page }) => {
  await login(page)
  await menu(page, 'Réglages')
  const row = page.locator('.toggle', { hasText: 'Masquer les catégories adultes' })
  const box = row.locator('input')
  const before = await box.isChecked()
  for (let i = 0; i < 40 && !(await row.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown')
  expect(await row.evaluate((el) => el === document.activeElement), 'interrupteur atteint').toBe(true)
  await page.keyboard.press('Enter')
  await expect(box).toBeChecked({ checked: !before })
})

test('accueil : le bandeau ne change pas de film pendant qu’un de ses boutons est sélectionné', async ({ page }) => {
  await login(page)
  await expect.poll(async () => (await focused(page)).cls).toContain('btn')
  await goTo(page, 'ArrowRight', (f) => /Plus d.infos/.test(f.text))
  const film = await page.locator('.hero h1').textContent()
  await page.waitForTimeout(9800) // le bandeau change normalement de film toutes les 9 s
  expect(await page.locator('.hero h1').textContent()).toBe(film)
  expect((await focused(page)).text).toMatch(/Plus d.infos/)
})

test('séries : après Retour, la sélection revient sur l’affiche ouverte', async ({ page }) => {
  await login(page)
  await menu(page, 'Séries')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  const chosen = (await focused(page)).text
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: /Lecture S1 E1|Reprendre/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await focused(page)).text).toBe(chosen)
})

test.describe('box réglée en anglais', () => {
  test.use({ locale: 'en-US' })

  test('menu et écrans en anglais, passage au français à la télécommande', async ({ page }) => {
    await page.goto('/?tv')
    await goTo(page, 'ArrowUp', (f) => f.tag === 'INPUT')
    await page.getByRole('textbox', { name: 'Server address' }).fill(SERVER)
    await page.getByRole('textbox', { name: 'Username' }).fill('demo')
    await page.locator('input[type=password]').fill('demo')
    await goTo(page, 'ArrowDown', (f) => /Sign in/.test(f.text))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Recently added movies' })).toBeVisible()
    // menu entier visible, en anglais
    for (const label of ['Home', 'Live TV', 'Movies', 'Series', 'Settings'])
      await expect(page.locator('.sidebar .nav-item', { hasText: label })).toBeInViewport({ ratio: 1 })
    await menu(page, 'Live TV')
    await expect.poll(async () => (await focused(page)).text).toBe('Watch')
    await menu(page, 'Settings')
    await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
    // liste « App language » atteinte aux flèches, puis Français choisi
    const select = page.locator('.field', { hasText: 'App language' }).locator('.tv-select')
    for (let i = 0; i < 40 && !(await select.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown')
    expect(await select.evaluate((el) => el === document.activeElement), 'liste atteinte').toBe(true)
    await page.keyboard.press('Enter')
    // Retour ferme la liste sans rien changer ni quitter les Réglages
    await page.keyboard.press('Escape')
    await expect(page.locator('.tv-select-list')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
    await page.keyboard.press('Enter')
    await goTo(page, 'ArrowDown', (f) => f.text === 'Français', 20)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Compte' })).toBeVisible()
    await expect(page.locator('.sidebar .nav-item', { hasText: 'Réglages' })).toBeInViewport({ ratio: 1 })
  })
})

test('Réglages de la box : télécommande sur le téléphone par QR code, sans choix de fluidité', async ({ page }) => {
  await login(page)
  await menu(page, 'Réglages')
  const card = page.locator('.remote-card')
  await expect(card.getByRole('heading', { name: 'Télécommande sur le téléphone' })).toBeVisible()
  await card.getByRole('button', { name: 'Afficher le QR code' }).click()
  await expect(card.locator('.qr svg')).toBeVisible()
  // marge blanche de 4 cases autour du code (sinon beaucoup de téléphones ne le lisent pas)
  expect(await card.locator('.qr svg path').getAttribute('d')).toMatch(/^M24,24/)
  // l'adresse est affichée sans le code secret
  await expect(card.getByText('http://192.168.1.40:8765/')).toBeVisible()
  await card.getByRole('button', { name: 'Désactiver' }).click()
  await expect(card.locator('.qr')).toHaveCount(0)
  // la fluidité est toujours automatique : plus de choix dans les Réglages
  await expect(page.getByRole('heading', { name: 'Fluidité' })).toHaveCount(0)
})

test('connexion sur la box : télécommande sur le téléphone proposée, puis plus de clavier A B C', async ({ page }) => {
  await page.goto('/?tv')
  const prompt = page.locator('.remote-prompt')
  await expect(prompt.getByText('Utiliser ton téléphone comme télécommande ?', { exact: false })).toBeVisible()
  await prompt.getByRole('button', { name: 'Oui' }).click()
  await expect(prompt.locator('.qr svg')).toBeVisible()
  // OK sur un champ : on tape sur le téléphone (message), la grille reste à un bouton près
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).focus()
  await page.keyboard.press('Enter')
  const kb = page.locator('.tv-keyboard')
  await expect(kb.getByText('Tape sur ton téléphone.')).toBeVisible()
  await expect(kb.locator('[data-key="a"]')).toHaveCount(0)
  await kb.getByRole('button', { name: 'Clavier de la télé' }).click()
  await expect(kb.locator('[data-key="a"]')).toBeVisible()
})

test('connexion sur la box : « Non merci » garde le clavier A B C et ne redemande plus', async ({ page }) => {
  await page.goto('/?tv')
  await page.locator('.remote-prompt').getByRole('button', { name: 'Non merci' }).click()
  await expect(page.locator('.remote-prompt')).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.tv-keyboard [data-key="a"]')).toBeVisible()
  await page.reload()
  await expect(page.locator('.remote-prompt')).toHaveCount(0)
})

test('ouverture de l’app sur la box : la télécommande est proposée, Retour ferme la question', async ({ page }) => {
  await login(page) // la question de l'écran de connexion est restée sans réponse
  await page.reload()
  const card = page.locator('.remote-launch.ask')
  await expect(card.getByText('Piloter Coco IPTV avec ton téléphone ?')).toBeVisible()
  await expect.poll(async () => (await focused(page)).text).toBe('Oui')
  // les flèches restent sur Oui / Non merci
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await focused(page)).text).toBe('Non merci')
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await menu(page, 'Films')
  await openFirstCategory(page)
  await expect(page.getByRole('heading', { name: 'Tous les films' })).toBeVisible()
})

test('bouton loupe de la télécommande : dans TV en direct, droit sur « Filtrer » avec le clavier ; ailleurs, Rechercher', async ({ page }) => {
  await login(page)
  await menu(page, 'TV en direct')
  await expect.poll(async () => (await focused(page)).text).toBe('Regarder')
  await goTo(page, 'ArrowLeft', (f) => /\bchannel\b/.test(f.cls), 20)
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown') // loin dans la liste
  // sans bouton loupe : gauche depuis une chaîne va droit sur « Filtrer » ; Retour mène à la barre du haut, bas en revient
  await page.keyboard.press('ArrowLeft')
  expect((await focused(page)).tag).toBe('INPUT')
  await page.evaluate(() => window.dispatchEvent(new Event('nova-back')))
  expect((await focused(page)).text).toBe('TV en direct')
  await page.keyboard.press('ArrowDown')
  expect((await focused(page)).tag).toBe('INPUT')
  await goTo(page, 'ArrowDown', (f) => /\bchannel\b/.test(f.cls), 5)
  await page.evaluate(() => window.dispatchEvent(new Event('nova-search-key')))
  await expect(page.locator('.tv-keyboard')).toBeVisible()
  await page.keyboard.type('sport')
  await expect(page.locator('.live-list .search-box input')).toHaveValue('sport')
  await page.keyboard.press('Escape')
  await menu(page, 'Accueil')
  await page.evaluate(() => window.dispatchEvent(new Event('nova-search-key')))
  await expect(page.locator('.page.search')).toBeVisible()
  await expect(page.locator('.tv-keyboard')).toBeVisible()
})

test('Films sur la box : les catégories s’ouvrent par-dessus les affiches, puis se referment une fois choisie', async ({ page }) => {
  await login(page)
  await menu(page, 'Films')
  const drawer = page.locator('.screen:not([hidden]) .browse-cats')
  await expect(drawer).toHaveClass(/open/)
  await expect.poll(async () => (await focused(page)).cls).toContain('cat')
  await expect(page.locator('.screen:not([hidden]) .browse-tools .cat-select:visible')).toHaveCount(0)
  // une vraie catégorie (après Tout et Favoris)
  await goTo(page, 'ArrowDown', (f) => f.cls.includes('cat') && !/^Tout|^Favoris/.test(f.text), 6)
  const name = (await page.evaluate(() => document.activeElement?.querySelector('.cat-name')?.textContent || '')).trim()
  await page.keyboard.press('Enter')
  // panneau refermé, affiches de la catégorie sur toute la largeur, sélection sur la première
  await expect(drawer).not.toHaveClass(/open/)
  await expect(page.locator('.browse-head h2')).toHaveText(name)
  await expect.poll(async () => (await focused(page)).cls).toContain('poster')
  // gauche depuis la première colonne : le panneau se rouvre sur la catégorie choisie
  await page.keyboard.press('ArrowLeft')
  await expect(drawer).toHaveClass(/open/)
  await expect.poll(async () => (await page.evaluate(() => document.activeElement?.querySelector('.cat-name')?.textContent || '')).trim()).toBe(name)
  // droite : retour sur les affiches, le panneau se referme
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await focused(page)).cls).toContain('poster')
  await expect(drawer).not.toHaveClass(/open/)
})
test('ouverture de l’app sur la box : « Oui » montre le QR code, puis un petit QR code aux ouvertures suivantes', async ({ page }) => {
  await login(page)
  await page.reload()
  await page.locator('.remote-launch.ask').getByRole('button', { name: 'Oui' }).click()
  await expect(page.locator('.remote-launch .qr svg')).toBeVisible()
  await page.reload()
  const qr = page.locator('.remote-launch')
  await expect(qr.getByText('Scanne-le, sur le Wi-Fi de la maison.')).toBeVisible()
  await expect(qr).not.toHaveClass(/ask/)
  // une touche de la télécommande le range (et garde son effet habituel)
  await page.keyboard.press('ArrowLeft')
  await expect(qr).toHaveCount(0)
  await expect.poll(async () => (await focused(page)).tag).not.toBe('BODY')
})

test('ouverture de l’app sur la box : après « Non merci », plus de question ni de QR code', async ({ page }) => {
  await page.goto('/?tv')
  await page.locator('.remote-prompt').getByRole('button', { name: 'Non merci' }).click()
  await login(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(page.locator('.remote-launch')).toHaveCount(0)
})

test('touche Retour : des affiches aux catégories, puis la barre, l\'Accueil, et deux fois pour quitter', async ({ page }) => {
  await login(page)
  await menu(page, 'Films')
  await openFirstCategory(page)
  const back = () => page.evaluate(() => window.dispatchEvent(new Event('nova-back')))
  await back()
  await expect(page.locator('.browse-cats.open')).toBeVisible()
  await expect.poll(async () => (await focused(page)).cls).toContain('cat')
  await back()
  expect((await focused(page)).text).toBe('Films')
  await back()
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await expect.poll(async () => (await focused(page)).text).toMatch(/^(Lecture|Reprendre)$/)
  await back()
  await expect(page.getByText('Encore Retour pour quitter')).toBeVisible()
})

test('accueil : Retour depuis une rangée du bas remonte en haut, sur la barre', async ({ page }) => {
  await login(page)
  await expect(page.locator('.hero .btn.primary')).toBeVisible() // le film à la une arrive du serveur, après les rangées
  await goTo(page, 'ArrowDown', (f) => f.cls.includes('poster'), 10)
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  const top = () => page.evaluate(() => document.querySelector('.screen:not([hidden])')!.scrollTop)
  expect(await top()).toBeGreaterThan(200)
  await page.evaluate(() => window.dispatchEvent(new Event('nova-back')))
  expect((await focused(page)).text).toBe('Accueil')
  expect(await top()).toBe(0)
  await expect(page.getByText('Encore Retour pour quitter')).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await expect.poll(async () => (await focused(page)).text).toMatch(/^(Lecture|Reprendre)$/)
})

test('barre du haut : l’affiche sélectionnée n’est jamais cachée derrière', async ({ page }) => {
  await login(page)
  await expect(page.locator('.hero .btn.primary')).toBeVisible() // le film à la une arrive du serveur, après les rangées
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowDown')
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ArrowUp')
    const r = await page.evaluate(() => ({ top: document.activeElement!.getBoundingClientRect().top, bar: document.querySelector('.sidebar')!.getBoundingClientRect().bottom }))
    expect(r.top).toBeGreaterThan(r.bar)
  }
})

test('touche Retour sur une box lente : la catégorie est sélectionnée même si l\'image suivante arrive avant l\'affichage', async ({ page }) => {
  await login(page)
  await menu(page, 'Films')
  await openFirstCategory(page)
  // box chargée imitée : la « prochaine image » passe avant que React ait redessiné l'écran
  await page.evaluate(() => {
    const real = window.requestAnimationFrame
    window.requestAnimationFrame = (cb) => { cb(performance.now()); return 0 }
    window.dispatchEvent(new Event('nova-back'))
    window.requestAnimationFrame = real
  })
  await expect(page.locator('.browse-cats.open')).toBeVisible()
  await expect.poll(async () => (await focused(page)).cls, { timeout: 3000 }).toContain('cat')
})

test('accueil : « Continuer à regarder » se retire à la télécommande (flèche du bas puis OK)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 }) // interface compacte de la box (main.tsx)
  await login(page)
  await menu(page, 'Films')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await focused(page)).text).toMatch(/^(Lecture|Reprendre)$/)
  await page.keyboard.press('Enter')
  // l'aperçu simule 25 minutes de lecture puis la fermeture du lecteur
  await page.waitForTimeout(2000)
  await menu(page, 'Accueil')
  const resume = page.getByRole('heading', { name: 'Continuer à regarder' })
  await expect(resume).toBeVisible()
  await goTo(page, 'ArrowDown', (f) => f.cls.split(' ').includes('resume'), 8)
  await page.keyboard.press('ArrowDown')
  expect((await focused(page)).cls).toContain('resume-remove-tv')
  await page.keyboard.press('Enter')
  await expect(resume).toBeHidden()
})

test('accueil : une série de « Continuer à regarder » ouvre sa fiche (« Épisodes » ou OK maintenu)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await login(page)
  await menu(page, 'Séries')
  await openFirstCategory(page)
  await goTo(page, 'ArrowRight', (f) => f.cls.includes('poster'), 20)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await focused(page)).text).toMatch(/Lecture S1 E1|Reprendre/)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(2000)
  await menu(page, 'Accueil')
  const resume = page.getByRole('heading', { name: 'Continuer à regarder' })
  await expect(resume).toBeVisible()
  await goTo(page, 'ArrowDown', (f) => f.cls.split(' ').includes('resume'), 8)
  // flèche du bas : « Épisodes » vient en premier, puis « Retirer » à droite
  await page.keyboard.press('ArrowDown')
  expect((await focused(page)).text).toBe('Épisodes')
  await page.keyboard.press('ArrowRight')
  expect((await focused(page)).text).toBe('Retirer')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Saison 1' })).toBeVisible()
  // retour à l'accueil : OK maintenu sur la carte ouvre aussi la fiche
  await menu(page, 'Accueil')
  await expect(resume).toBeVisible()
  // au retour, la sélection revient sur « Épisodes » ; la flèche du haut remonte sur la carte
  expect((await focused(page)).text).toBe('Épisodes')
  await page.keyboard.press('ArrowUp')
  expect((await focused(page)).cls.split(' ')).toContain('resume')
  await page.keyboard.down('Enter')
  await page.waitForTimeout(900)
  await page.keyboard.up('Enter')
  await expect(page.getByRole('button', { name: 'Saison 1' })).toBeVisible()
  // OK bref : l'épisode reprend (l'aperçu le lit jusqu'au bout), on reste sur l'accueil
  await menu(page, 'Accueil')
  await expect(resume).toBeVisible()
  expect((await focused(page)).cls.split(' ')).toContain('resume')
  await page.keyboard.press('Enter')
  await expect(page.locator('.resume-sub').first()).toHaveText('Épisode suivant')
  await expect(page.getByRole('button', { name: 'Saison 1' })).toBeHidden()
})

test('flèche maintenue : la sélection avance calmement, les appuis un par un ne sont pas freinés', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await login(page)
  await menu(page, 'TV en direct')
  await expect.poll(async () => (await focused(page)).text).toBe('Regarder')
  await goTo(page, 'ArrowLeft', (f) => /\bchannels?\b/.test(f.cls), 20)
  const num = () => page.evaluate(() => Number(document.activeElement?.querySelector('.ch-num')?.textContent || 0))
  const start = await num()
  // touche gardée enfoncée : la télécommande envoie l'appui en rafale (ici 12 fois d'un coup)
  await page.evaluate(() => {
    for (let i = 0; i < 12; i++) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: i > 0, bubbles: true, cancelable: true }))
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true }))
  })
  expect(await num()).toBe(start + 1)
  // touche tenue 0,8 s (une répétition toutes les 40 ms, 20 en tout) : 5 chaînes environ, pas 20
  await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', repeat: i > 0, bubbles: true, cancelable: true }))
      await new Promise((r) => setTimeout(r, 40))
    }
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true }))
  })
  const held = (await num()) - start - 1
  expect(held).toBeGreaterThanOrEqual(3)
  expect(held).toBeLessThanOrEqual(7)
  const mid = await num()
  // appuis séparés, même rapides : chacun avance d'une chaîne
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown')
  expect(await num()).toBe(mid + 6)
  // de la marge sous la sélection (on voit les chaînes suivantes), et l'application ne se décale pas
  const room = await page.evaluate(() => {
    const list = document.querySelector('.channels')!, el = document.activeElement!
    const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 1
    return { gap: list.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom, atEnd,
      shifted: document.getElementById('root')!.scrollTop + document.querySelector('.content')!.scrollTop + document.scrollingElement!.scrollTop }
  })
  expect(room.atEnd || room.gap >= 60, JSON.stringify(room)).toBe(true)
  expect(room.shifted).toBe(0)
})

test('accueil : en avançant dans une rangée, l’affiche suivante reste visible et l’écran ne se décale pas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await login(page)
  await goTo(page, 'ArrowDown', (f) => f.cls.split(' ').includes('poster'), 10)
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight')
  const r = await page.evaluate(() => {
    const el = document.activeElement!, track = el.closest('.row-track')!
    const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1
    return { gap: track.getBoundingClientRect().right - el.getBoundingClientRect().right, atEnd,
      shifted: document.getElementById('root')!.scrollTop + document.querySelector('.content')!.scrollTop + document.querySelector('.content')!.scrollLeft }
  })
  expect(r.atEnd || r.gap >= 100, JSON.stringify(r)).toBe(true)
  expect(r.shifted).toBe(0)
})

test('accueil : une chaîne de « Chaînes récentes » se retire à la télécommande (flèche du bas puis OK)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await login(page)
  await menu(page, 'TV en direct')
  await expect.poll(async () => (await focused(page)).text).toBe('Regarder')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(2000) // l'aperçu ferme le lecteur
  await menu(page, 'Accueil')
  const recent = page.getByRole('heading', { name: 'Chaînes récentes' })
  await expect(recent).toBeVisible()
  await goTo(page, 'ArrowDown', (f) => f.cls.split(' ').includes('channel-tile'), 10)
  await page.keyboard.press('ArrowDown')
  expect((await focused(page)).cls).toContain('resume-remove-tv')
  await page.keyboard.press('Enter')
  await expect(recent).toBeHidden()
})

test('TV en direct sur une vraie box : les catégories ne sont affichées qu’une fois', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await login(page)
  await menu(page, 'TV en direct')
  await expect(page.locator('.live-cats .cat').first()).toBeVisible()
  await expect(page.locator('.live-list .cat-select')).toBeHidden()
  // elles s'atteignent par la gauche : chaîne, « Filtrer », catégories
  await goTo(page, 'ArrowLeft', (f) => /\bcat\b/.test(f.cls), 6)
})
