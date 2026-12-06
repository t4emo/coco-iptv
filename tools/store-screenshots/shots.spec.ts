// Captures d'écran pour la fiche du Microsoft Store, avec le faux serveur de démo (aucun vrai contenu).
// Lancement : npx playwright test -c tools/store-screenshots/config.ts  →  build/store-screenshots/fr et /en
import { expect, test, type Page } from '@playwright/test'

const SERVER = `http://localhost:${Number(process.env.PW_MOCK_PORT) || 8799}`

const TEXTS = {
  fr: { server: 'Adresse du serveur', user: 'Identifiant', signIn: /Se connecter/, home: 'Accueil', live: 'TV en direct', movies: 'Films', series: 'Séries', play: 'Lecture', resume: 'Continuer à regarder' },
  en: { server: 'Server address', user: 'Username', signIn: /Sign in/, home: 'Home', live: 'Live TV', movies: 'Movies', series: 'Series', play: 'Play', resume: 'Continue watching' },
}

for (const lang of ['fr', 'en'] as const) {
  test.describe(lang, () => {
    test.use({ locale: lang === 'fr' ? 'fr-FR' : 'en-US' })

    test(`captures ${lang}`, async ({ page }) => {
      const t = TEXTS[lang]
      const dir = `build/store-screenshots/${lang}`
      const nav = (label: string) => page.locator('.sidebar .nav-item', { hasText: label }).click()
      const posters = () => expect.poll(() => page.locator('.poster .img.ok').count()).toBeGreaterThan(5)
      const shot = async (name: string) => { await page.mouse.move(0, 0); await page.waitForTimeout(800); await page.screenshot({ path: `${dir}/${name}.png` }) }

      await page.goto('/')
      await page.getByRole('textbox', { name: t.server }).fill(SERVER)
      await page.getByRole('textbox', { name: t.user }).fill('demo')
      await page.locator('input[type=password]').fill('demo')
      await page.getByRole('button', { name: t.signIn }).click()
      // le message « Lecture avec démo » de l'aperçu n'existe pas dans la vraie app
      await page.addStyleTag({ content: '.toasts { display: none !important }' })

      // un film commencé, pour que l'accueil montre « Continuer à regarder »
      await nav(t.movies)
      await page.locator('.poster').nth(2).click()
      await page.getByRole('button', { name: t.play, exact: true }).click()

      await nav(t.home)
      await expect(page.getByRole('heading', { name: t.resume })).toBeVisible()
      await posters()
      await page.mouse.move(900, 600)
      await page.mouse.wheel(0, 320)
      await shot('1-accueil')

      await nav(t.movies)
      await posters()
      await shot('2-films')

      await page.locator('.poster').nth(4).click()
      await page.waitForTimeout(1500)
      await shot('3-fiche-film')

      await nav(t.series)
      await posters()
      await page.locator('.poster').first().click()
      await expect(page.getByRole('button', { name: lang === 'fr' ? 'Saison 1' : 'Season 1' })).toBeVisible()
      await page.waitForTimeout(1500)
      await shot('4-serie')

      await nav(t.live)
      await expect.poll(() => page.locator('.channel').count()).toBeGreaterThan(5)
      await page.locator('.channel').nth(1).click()
      await expect(page.locator('.live-detail')).toBeVisible()
      await shot('5-tv-en-direct')
    })
  })
}
