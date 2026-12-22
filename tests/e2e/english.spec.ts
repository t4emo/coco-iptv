// Interface en anglais : appareil réglé en anglais (en-US), puis passage au français dans les Réglages.
import { expect, test, type Page } from '@playwright/test'

const SERVER = `http://localhost:${Number(process.env.PW_MOCK_PORT) || 8799}`

test.use({ locale: 'en-US' })

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
  ;(page as Page & { errors: string[] }).errors = errors
})
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors: string[] }).errors, 'erreurs dans la page').toEqual([])
})

async function login(page: Page, password = 'demo') {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { name: 'Connect to your server' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Server address' }).fill(SERVER)
  await page.getByRole('textbox', { name: 'Username' }).fill('demo')
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: /Sign in/ }).click()
}

// la souris quitte ensuite le menu : resté survolé, il s'ouvre et cache le début de la page (selon la vitesse de l'ordinateur)
const nav = async (page: Page, label: string) => {
  await page.locator('.sidebar .nav-item', { hasText: label }).click()
  const v = page.viewportSize()
  await page.mouse.move((v?.width ?? 1280) - 20, (v?.height ?? 800) / 2)
}

test('anglais : mauvais mot de passe, message en anglais', async ({ page }) => {
  await login(page, 'wrong')
  await expect(page.getByText('Wrong username or password')).toBeVisible()
})

test('anglais : accueil, films, fiche, réglages, puis passage au français', async ({ page }) => {
  await login(page)
  // accueil
  await expect(page.getByRole('heading', { name: 'Recently added movies' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'New episodes' })).toBeVisible()
  for (const label of ['Search', 'Home', 'Live TV', 'Movies', 'Series', 'My list', 'Settings'])
    await expect(page.locator('.sidebar .nav-item', { hasText: label })).toHaveCount(1)
  await expect(page.locator('.hero').getByRole('button', { name: 'More info' })).toBeVisible()

  // films
  await nav(page, 'Movies')
  await expect(page.getByRole('heading', { name: 'Movies', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'All movies' })).toBeVisible()
  await expect(page.locator('.browse-head .muted')).toHaveText(/^\d+ titles?$/)
  await expect(page.getByPlaceholder('Filter…')).toBeVisible()

  // fiche d'un film
  await page.locator('.poster').first().click()
  await expect(page.getByRole('button', { name: 'Back' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(page.locator('.detail-info').getByRole('button', { name: 'My list' })).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByText(/^Playing with demo: /)).toBeVisible()

  // réglages
  await nav(page, 'Settings')
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refresh now' })).toBeVisible()
  await expect(page.locator('label.toggle', { hasText: 'Hide adult categories' })).toBeVisible()
  const select = page.getByRole('combobox', { name: 'App language' })
  await expect(select).toHaveValue('auto')
  await expect(select.locator('option')).toHaveText(['Automatic', 'Français', 'English'])
  // noms des langues audio traduits
  await expect(page.getByRole('combobox', { name: 'Preferred audio language' }).locator('option').first()).toHaveText('French')

  // passage au français : tout change tout de suite, sans redémarrage
  await select.selectOption('fr')
  await expect(page.getByRole('heading', { name: 'Compte' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await expect(page.locator('.sidebar .nav-item', { hasText: 'Réglages' })).toHaveCount(1)
  await expect(page.getByRole('combobox', { name: "Langue de l'interface" }).locator('option')).toHaveText(['Automatique', 'Français', 'English'])
  await expect(page.getByRole('combobox', { name: 'Langue audio préférée' }).locator('option').first()).toHaveText('Français')
  // l'écran Films (gardé en mémoire) est traduit lui aussi
  await nav(page, 'Films')
  await expect(page.getByRole('heading', { name: 'Tous les films' })).toBeVisible()

  // choix retrouvé au redémarrage
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  // retour à « Automatique » : la langue de l'appareil (anglais)
  await nav(page, 'Réglages')
  await page.getByRole('combobox', { name: "Langue de l'interface" }).selectOption('auto')
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

test('anglais : série et TV en direct', async ({ page }) => {
  await login(page)
  await nav(page, 'Series')
  await page.locator('.poster').first().click()
  await expect(page.getByRole('button', { name: /Play S1 E1|Resume/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Season 1' })).toBeVisible()
  await nav(page, 'Live TV')
  await expect(page.getByRole('heading', { name: 'Live TV' })).toBeVisible()
  await expect(page.getByPlaceholder('Filter channels…')).toBeVisible()
  await page.locator('.channel').nth(1).click()
  await expect(page.locator('.live-detail').getByText('LIVE', { exact: true })).toBeVisible()
  await expect(page.locator('.live-detail').getByRole('button', { name: 'Watch' })).toBeVisible()
})
