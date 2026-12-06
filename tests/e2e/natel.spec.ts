// Natel Android tenu en hauteur (écran d'un Pixel 7, au doigt) : onglets en bas, rien ne dépasse à droite,
// un toucher sur une chaîne la lance. Projet « natel » de playwright.config.ts.
import { expect, test, type Page } from '@playwright/test'

const SERVER = `http://localhost:${Number(process.env.PW_MOCK_PORT) || 8799}`

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
  ;(page as Page & { errors: string[] }).errors = errors
})
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors: string[] }).errors, 'erreurs dans la page').toEqual([])
})

async function login(page: Page) {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).fill(SERVER)
  await page.getByRole('textbox', { name: 'Identifiant' }).fill('demo')
  await page.locator('input[type=password]').fill('demo')
  await page.getByRole('button', { name: /Se connecter/ }).click()
  await expect(page.locator('.hero-content')).toBeVisible({ timeout: 20_000 })
}

const tab = (page: Page, name: string) => page.locator(`.sidebar [data-tab="${name}"]`)
const screen = (page: Page) => page.locator('.screen:not([hidden])')

/** Éléments de l'écran affiché qui sortent à droite (hors des rangées qui défilent de côté exprès). */
const overflowing = (page: Page) => page.evaluate(() => {
  const out: string[] = []
  for (const e of document.querySelectorAll('.screen:not([hidden]) *')) {
    // rangées qui défilent de côté exprès, grands fonds d'image (rognés, légèrement agrandis par l'animation)
    if (e.closest('.row-track, .hero-bg, .detail-bg')) continue
    const r = e.getBoundingClientRect()
    if (r.width > 0 && r.right > innerWidth + 1) out.push(`${e.tagName}.${e.className}`)
  }
  return out.slice(0, 5)
})

test('onglets en bas de l\'écran, dans l\'ordre du natel', async ({ page }) => {
  await login(page)
  const vh = page.viewportSize()!.height
  const bar = await page.locator('.sidebar').boundingBox()
  expect(bar!.y + bar!.height).toBeGreaterThanOrEqual(vh - 1)
  expect(bar!.height).toBeLessThan(90)
  const names = await page.locator('.sidebar .nav-item').evaluateAll((els) =>
    els.filter((e) => e.getBoundingClientRect().width > 0).sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
      .map((e) => (e as HTMLElement).dataset.tab))
  expect(names).toEqual(['home', 'live', 'movies', 'series', 'mylist', 'search', 'settings'])
  // nom court affiché sous l'icône
  expect(await tab(page, 'live').locator('span').evaluate((e) => getComputedStyle(e, '::after').content)).toBe('"TV"')
  for (const name of names) await expect(tab(page, name!)).toBeInViewport({ ratio: 1 })
  // le contenu s'arrête au-dessus des onglets
  const content = await page.locator('.content').boundingBox()
  expect(content!.y + content!.height).toBeLessThanOrEqual(bar!.y + 1)
})

test('aucun écran ne dépasse à droite', async ({ page }) => {
  await login(page)
  expect(await overflowing(page)).toEqual([])
  await tab(page, 'movies').tap()
  await expect(screen(page).locator('.grid .poster').first()).toBeVisible()
  expect(await overflowing(page)).toEqual([])
  // 3 affiches par ligne
  const xs = await screen(page).locator('.grid .poster').evaluateAll((els) => els.slice(0, 4).map((e) => Math.round(e.getBoundingClientRect().y)))
  expect(xs[0]).toBe(xs[2])
  expect(xs[3]).toBeGreaterThan(xs[0])
  await screen(page).locator('.grid .poster').first().tap()
  await expect(screen(page).locator('.detail-info h1')).toBeVisible()
  expect(await overflowing(page)).toEqual([])
  await tab(page, 'series').tap()
  await screen(page).locator('.grid .poster').first().tap()
  await expect(screen(page).locator('.episode').first()).toBeVisible()
  expect(await overflowing(page)).toEqual([])
  await tab(page, 'search').tap()
  await screen(page).locator('.search-box.big input').fill('the')
  await expect(screen(page).locator('.search-section').first()).toBeVisible()
  expect(await overflowing(page)).toEqual([])
  await tab(page, 'settings').tap()
  await expect(screen(page).locator('.card').first()).toBeVisible()
  expect(await overflowing(page)).toEqual([])
})

test('TV en direct : un toucher sur une chaîne la lance', async ({ page }) => {
  await login(page)
  await tab(page, 'live').tap()
  const first = screen(page).locator('.channel').first()
  await first.tap()
  await expect(first.locator('.live-dot')).toBeVisible()
})
