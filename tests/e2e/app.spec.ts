import { expect, test, type Page } from '@playwright/test'

const SERVER = `http://localhost:${Number(process.env.PW_MOCK_PORT) || 8799}`

// toute erreur de programmation dans la page fait échouer le test, même si l'écran a l'air correct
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
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).fill(SERVER)
  await page.getByRole('textbox', { name: 'Identifiant' }).fill('demo')
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: /Se connecter/ }).click()
}

// la souris quitte ensuite le menu : resté survolé, il s'ouvre et cache le début de la page (selon la vitesse de l'ordinateur)
const nav = async (page: Page, label: string) => {
  await page.locator('.sidebar .nav-item', { hasText: label }).click()
  const v = page.viewportSize()
  await page.mouse.move((v?.width ?? 1280) - 20, (v?.height ?? 800) / 2)
}

test('mauvais mot de passe : message clair', async ({ page }) => {
  await login(page, 'wrong')
  await expect(page.getByText('Identifiant ou mot de passe incorrect')).toBeVisible()
})

test('connexion puis accueil avec des affiches', async ({ page }) => {
  await login(page)
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Nouveaux épisodes de séries' })).toBeVisible()
  await expect.poll(() => page.locator('.poster .img.ok').count()).toBeGreaterThan(3)
})

test('film : fiche, lecture, « Continuer à regarder » puis effacer', async ({ page }) => {
  await login(page)
  await nav(page, 'Films')
  await page.locator('.poster').first().click()
  await page.getByRole('button', { name: 'Lecture', exact: true }).click()
  // l'aperçu simule 25 minutes de lecture puis la fermeture du lecteur
  await nav(page, 'Accueil')
  const resume = page.getByRole('heading', { name: 'Continuer à regarder' })
  await expect(resume).toBeVisible()
  await page.locator('.row', { has: resume }).getByRole('button', { name: 'Effacer' }).click()
  await page.locator('.row', { has: resume }).getByRole('button', { name: 'Confirmer' }).click()
  await expect(resume).toBeHidden()
})

test('série : saisons et épisodes', async ({ page }) => {
  await login(page)
  await nav(page, 'Séries')
  await page.locator('.poster').first().click()
  await expect(page.getByRole('button', { name: /Lecture S1 E1|Reprendre/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Saison 1' })).toBeVisible()
})

test('téléchargement : film, saison, page « Téléchargements », lecture puis suppression', async ({ page }) => {
  await login(page)
  await nav(page, 'Films')
  await page.locator('.poster').first().click()
  await page.getByRole('button', { name: 'Télécharger', exact: true }).click()
  await expect(page.getByText('Téléchargement ajouté')).toBeVisible()
  // l'aperçu simule le téléchargement en quelques secondes
  await expect(page.getByRole('button', { name: 'Téléchargé' })).toBeVisible({ timeout: 10000 })
  await nav(page, 'Séries')
  await page.locator('.poster').first().click()
  await page.getByRole('button', { name: 'Télécharger la saison' }).click()
  await expect(page.getByText(/épisodes? ajoutés?/)).toBeVisible()
  await nav(page, 'Téléchargements')
  await expect(page.getByRole('heading', { name: 'Téléchargements' })).toBeVisible()
  await expect(page.getByText(/utilisés · .* libres/)).toBeVisible()
  const movie = page.locator('.dl-row').last()
  await movie.getByRole('button', { name: 'Lecture' }).click()
  await expect(page.getByText(/Lecture avec/)).toBeVisible()
  // supprimer demande une confirmation
  await movie.getByRole('button', { name: 'Supprimer' }).click()
  await movie.getByRole('button', { name: 'Supprimer ?' }).click()
  await expect(page.locator('.dl-row')).not.toHaveCount(0)
  await expect(page.locator('.dl-row', { hasText: 'Zone Interdite' })).toHaveCount(0)
})

test('PC : dossier des téléchargements choisi dans les Réglages, puis retour au dossier par défaut', async ({ page }) => {
  await login(page)
  await nav(page, 'Réglages')
  const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Dossier des téléchargements' }) })
  await expect(card.getByText('/home/demo/Videos/Coco IPTV')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Par défaut' })).toHaveCount(0)
  // l'aperçu simule la fenêtre du système par un autre disque
  await card.getByRole('button', { name: 'Changer' }).click()
  await expect(card.getByText('/media/disque2/Films')).toBeVisible()
  await card.getByRole('button', { name: 'Par défaut' }).click()
  await expect(card.getByText('/home/demo/Videos/Coco IPTV')).toBeVisible()
})

test('série : « Continuer à regarder » relance l’épisode directement, sans passer par la fiche', async ({ page }) => {
  await login(page)
  await nav(page, 'Séries')
  await page.locator('.poster').first().click()
  await page.getByRole('button', { name: /Lecture S1 E1/ }).click()
  // l'aperçu simule 25 minutes de lecture sur 45, puis la fermeture du lecteur
  await nav(page, 'Accueil')
  const resume = page.getByRole('heading', { name: 'Continuer à regarder' })
  await expect(resume).toBeVisible()
  await page.locator('.row', { has: resume }).locator('.resume').first().click()
  // la lecture reprend (20 min) et va jusqu'à la fin : la série reste, pour l'épisode suivant ; on reste sur l'accueil
  const card = page.locator('.row', { has: resume }).locator('.resume').first()
  await expect(card.locator('.resume-sub')).toHaveText('Épisode suivant')
  await expect(page.getByRole('button', { name: 'Saison 1' })).toBeHidden()
  // le titre ouvre la fiche de la série (tous les épisodes)
  await card.locator('.resume-title').click()
  await expect(page.getByRole('button', { name: 'Saison 1' })).toBeVisible()
  await nav(page, 'Accueil')
  // la croix retire cette série seulement
  await card.locator('.resume-remove').click()
  await expect(resume).toBeHidden()
})

test('accueil : la croix retire une seule chaîne de « Chaînes récentes »', async ({ page }) => {
  await login(page)
  await nav(page, 'TV en direct')
  for (const i of [1, 2]) {
    await page.locator('.channel').nth(i).click()
    await page.locator('.live-detail').getByRole('button', { name: 'Regarder' }).click()
    await page.waitForTimeout(1800) // l'aperçu ferme le lecteur
  }
  await nav(page, 'Accueil')
  const row = page.locator('.row', { has: page.getByRole('heading', { name: 'Chaînes récentes' }) })
  await expect(row.locator('.channel-tile')).toHaveCount(2)
  // (la tuile se soulève au survol : clic direct sur la croix)
  await row.locator('.channel-tile').first().locator('.resume-remove').click({ force: true })
  await expect(row.locator('.channel-tile')).toHaveCount(1)
})

test('TV en direct : chaînes et programme', async ({ page }) => {
  await login(page)
  await nav(page, 'TV en direct')
  await expect.poll(() => page.locator('.channel').count()).toBeGreaterThan(5)
  await page.locator('.channel').nth(1).click()
  await expect(page.locator('.live-detail').getByText('EN DIRECT')).toBeVisible()
  await expect(page.locator('.live-detail').getByRole('button', { name: 'Regarder' })).toBeVisible()
})

test('TV en direct : des milliers de chaînes, seules les lignes visibles sont dessinées', async ({ page }) => {
  await login(page)
  await nav(page, 'TV en direct')
  await page.mouse.move(900, 300)
  await page.locator('.cat', { hasText: 'Toutes les chaînes' }).click()
  await expect.poll(() => page.locator('.channel').count()).toBeGreaterThan(5)
  expect(await page.locator('.channel').count()).toBeLessThan(80)
  // tout en bas de la liste : la dernière chaîne est bien là
  await page.locator('.channels').evaluate((el) => { el.scrollTop = el.scrollHeight })
  await expect(page.locator('.channel .ch-name', { hasText: 'Monde 5000' })).toBeVisible()
  expect(await page.locator('.channel').count()).toBeLessThan(80)
  // la recherche trouve une chaîne au milieu de la liste
  await page.getByPlaceholder('Filtrer les chaînes…').fill('monde 2500')
  await expect(page.locator('.channel')).toHaveCount(1)
  await expect(page.locator('.channel .ch-name')).toHaveText('Monde 2500')
})

test('TV en direct : la dernière catégorie choisie est retrouvée', async ({ page }) => {
  await login(page)
  await nav(page, 'TV en direct')
  await page.mouse.move(900, 300)
  await page.locator('.cat', { hasText: 'Sport' }).click()
  await expect(page.locator('.channel .ch-name').first()).toHaveText('Sport Arena')
  await nav(page, 'Films')
  await nav(page, 'TV en direct')
  await expect(page.locator('.cat.on')).toContainText('Sport')
  await expect(page.locator('.channel .ch-name').first()).toHaveText('Sport Arena')
})

test('recherche d’un film du catalogue', async ({ page }) => {
  await login(page)
  await nav(page, 'Films')
  const title = (await page.locator('.poster .poster-title').first().textContent())!.trim()
  await nav(page, 'Rechercher')
  await page.getByPlaceholder('Films, séries, chaînes, studios, acteurs…').fill(title)
  await expect(page.locator('.poster .poster-title', { hasText: title }).first()).toBeVisible()
})

test('favori ajouté puis retrouvé dans « Ma liste »', async ({ page }) => {
  await login(page)
  await nav(page, 'Films')
  const card = page.locator('.poster').first()
  const title = (await card.locator('.poster-title').textContent())!.trim()
  await card.hover()
  await card.getByRole('button', { name: 'Favori' }).click()
  await nav(page, 'Ma liste')
  await expect(page.locator('.poster .poster-title', { hasText: title })).toBeVisible()
})

test('réglages : clé TMDB refusée puis acceptée', async ({ page }) => {
  await login(page)
  await nav(page, 'Réglages')
  await expect(page.getByRole('heading', { name: 'Compte' })).toBeVisible()
  const field = page.getByPlaceholder('Colle ta clé ici')
  await field.fill('0'.repeat(32)) // le faux TMDB refuse cette clé
  await page.getByRole('button', { name: 'Vérifier et enregistrer' }).click()
  await expect(page.getByText('Clé TMDB refusée')).toBeVisible()
  await field.fill('1234567890abcdef1234567890abcdef')
  await page.getByRole('button', { name: 'Vérifier et enregistrer' }).click()
  await expect(page.getByText('Clé vérifiée et enregistrée.')).toBeVisible()
})

test('recherche par titre anglais : « The Witness » trouve « Le Témoin » grâce à TMDB', async ({ page }) => {
  await login(page)
  await nav(page, 'Réglages')
  await page.getByPlaceholder('Colle ta clé ici').fill('1234567890abcdef1234567890abcdef')
  await page.getByRole('button', { name: 'Vérifier et enregistrer' }).click()
  await expect(page.getByText('Clé vérifiée et enregistrée.')).toBeVisible()
  await page.locator('.sidebar .nav-item').first().click() // Rechercher
  await page.locator('.search-box input').fill('the witness')
  await expect(page.locator('.search-section .poster', { hasText: 'LE TÉMOIN' }).first()).toBeVisible()
  // le titre français marche toujours, sans doublon
  await page.locator('.search-box input').fill('le témoin')
  await expect(page.locator('.search-section .poster', { hasText: 'LE TÉMOIN' })).toHaveCount(1)
})

test('sans aucun compte : titre anglais, studio et acteur trouvés dans la même recherche', async ({ page }) => {
  await login(page)
  await page.locator('.sidebar .nav-item').first().click() // Rechercher
  const box = page.locator('.search-box input')
  await box.fill('the witness')
  await expect(page.locator('.search-section .poster', { hasText: 'LE TÉMOIN' }).first()).toBeVisible()
  await box.fill('le témoin') // sans doublon
  await expect(page.locator('.search-section .poster', { hasText: 'LE TÉMOIN' })).toHaveCount(1)
  // studio
  await box.fill('pixel lune')
  await page.locator('.search-section .person-card.company', { hasText: 'Pixel Lune Animation' }).click()
  await expect(page.getByRole('heading', { name: 'Pixel Lune Animation' })).toBeVisible()
  await expect(page.locator('.people .poster').first()).toBeVisible()
  await expect(page.locator('.tmdb-credit')).toHaveText('Données : Wikidata.')
  // acteur
  await page.getByRole('button', { name: 'Retour' }).first().click()
  await page.locator('.search-box input').fill('léa martin')
  await page.locator('.search-section .person-card', { hasText: 'Léa Martin' }).click()
  await expect(page.getByRole('heading', { name: 'Léa Martin' })).toBeVisible()
  await expect(page.locator('.people .poster').first()).toBeVisible()
})

test('Wikidata en panne : la recherche dans le catalogue marche toujours', async ({ page }) => {
  await page.route('**/sparql?**', (r) => r.fulfill({ status: 429, headers: { 'retry-after': '60', 'access-control-allow-origin': '*' }, body: '' }))
  await login(page)
  await page.locator('.sidebar .nav-item').first().click() // Rechercher
  await page.locator('.search-box input').fill('le témoin')
  await expect(page.locator('.search-section .poster', { hasText: 'LE TÉMOIN' })).toHaveCount(1)
  await page.locator('.search-box input').fill('zzqqxx')
  await expect(page.getByText('Rien ne correspond à « zzqqxx ».')).toBeVisible()
})

test('une seule recherche : un nom de studio trouve le studio, sans onglet à choisir', async ({ page }) => {
  await login(page)
  await nav(page, 'Réglages')
  await page.getByPlaceholder('Colle ta clé ici').fill('1234567890abcdef1234567890abcdef')
  await page.getByRole('button', { name: 'Vérifier et enregistrer' }).click()
  await expect(page.getByText('Clé vérifiée et enregistrée.')).toBeVisible()
  await page.locator('.sidebar .nav-item').first().click() // Rechercher
  await expect(page.locator('.search-tabs')).toHaveCount(0)
  await page.locator('.search-box input').fill('pixel lune')
  const studio = page.locator('.search-section .person-card.company', { hasText: 'Pixel Lune Animation' })
  await expect(studio).toBeVisible()
  await studio.click()
  await expect(page.getByRole('heading', { name: 'Pixel Lune Animation' })).toBeVisible()
})

test('recherche intelligente : vrai studio, fautes de frappe, genres, titres proches, recherches récentes', async ({ page }) => {
  await login(page)
  await nav(page, 'Réglages')
  await page.getByPlaceholder('Colle ta clé ici').fill('1234567890abcdef1234567890abcdef')
  await page.getByRole('button', { name: 'Vérifier et enregistrer' }).click()
  await expect(page.getByText('Clé vérifiée et enregistrée.')).toBeVisible()
  await page.locator('.sidebar .nav-item').first().click() // Rechercher
  await page.mouse.move(900, 700)
  const box = page.locator('.search-box input')
  // deux studios du même nom (comme « A24 ») : seul celui qui a des titres reste
  await box.fill('coco studios')
  const studios = page.locator('.search-section .person-card.company')
  await expect(studios).toHaveCount(1)
  await expect(studios).toContainText('CH')
  await expect(studios).toContainText('titres')
  // faute de frappe : « temion » trouve « Le Témoin »
  await box.fill('temion')
  const film = page.locator('.search-section .poster', { hasText: 'LE TÉMOIN' }).first()
  await expect(film).toBeVisible()
  // ouvrir un résultat garde la recherche ; elle revient quand la case est vide
  await film.click()
  await page.keyboard.press('Escape')
  await box.fill('')
  await expect(page.getByRole('heading', { name: 'Recherches récentes' })).toBeVisible()
  await page.locator('.search-chip', { hasText: 'temion' }).click()
  await expect(box).toHaveValue('temion')
  // un titre absent de la liste : les titres proches qui y sont
  await box.fill('Film absent du catalogue')
  await expect(page.getByRole('heading', { name: 'Proches de Film absent du catalogue' })).toBeVisible()
  await expect(page.getByText('Pas dans ta liste')).toBeVisible()
  // un genre : la catégorie du catalogue et les comédies populaires
  await box.fill('comédie')
  await expect(page.getByRole('heading', { name: 'Populaires en comédie' })).toBeVisible()
  await page.locator('.search-chip', { hasText: 'Comédie' }).first().click()
  await expect(page.locator('.browse-head h2')).toHaveText('Comédie')
})

test('affiches : la langue de la catégorie devant le titre (catalogue en plusieurs langues)', async ({ page }) => {
  await login(page)
  await page.locator('.sidebar .nav-item').first().click() // Rechercher
  await page.mouse.move(900, 700)
  await page.locator('.search-box input').fill('picnic')
  await expect(page.locator('.poster', { hasText: 'The Picnic' }).locator('.poster-title')).toHaveText('ENThe Picnic')
  await page.locator('.search-box input').fill('la gita')
  await expect(page.locator('.poster', { hasText: 'La Gita' }).locator('.poster-lang')).toHaveText('IT')
  // catégorie sans langue : rien
  await page.locator('.search-box input').fill('le témoin')
  await expect(page.locator('.poster', { hasText: 'Le Témoin' }).first().locator('.poster-lang')).toHaveCount(0)
})

test('bande-annonce : le lien complet du serveur ouvre YouTube', async ({ page }) => {
  // pas de vrai YouTube pendant les tests
  await page.context().route('https://www.youtube.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p>YouTube</p>' }))
  await login(page)
  await nav(page, 'Films')
  await page.locator('.poster').first().click()
  const popup = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Bande-annonce' }).click()
  expect((await popup).url()).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
})

test('TV en direct au clavier : flèches puis Entrée lance la chaîne', async ({ page }) => {
  await login(page)
  await nav(page, 'TV en direct')
  await page.locator('.channel').first().click()
  const second = (await page.locator('.channel').nth(1).locator('.ch-name').textContent())!.trim()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.channel.on .ch-name')).toHaveText(second)
  await expect(page.locator('.live-detail h2')).toHaveText(second)
  await page.keyboard.press('Enter')
  await expect(page.getByText(`Lecture avec démo : ${second}`)).toBeVisible()
})

test('catégories : nom sans préfixe de langue, boutons Tout · IT · EN', async ({ page }) => {
  await login(page)
  await nav(page, 'Films')
  const cats = page.locator('.browse-cats')
  const chips = cats.locator('.lang-chip')
  if (!(await cats.isVisible())) { // écran étroit (iPad) : la langue est une liste
    await expect(page.locator('.lang-select')).toBeVisible()
    await page.locator('.lang-select').selectOption('IT')
    await expect(page.locator('.cat-select option', { hasText: 'Commedia · Famiglia' })).toHaveCount(1)
    await expect(page.locator('.cat-select option', { hasText: 'Comedy' })).toHaveCount(0)
    return
  }
  await expect(chips).toHaveText(['Tout', 'IT', 'EN'])
  // au départ : tout est montré
  await expect(chips.filter({ hasText: 'Tout' })).toHaveClass(/on/)
  await expect(cats.getByText('Commedia · Famiglia')).toBeVisible()
  await expect(cats.getByText('|IT|', { exact: false })).toHaveCount(0)
  await page.mouse.move(900, 500)
  await chips.filter({ hasText: 'IT' }).click()
  await expect(cats.getByText('Commedia · Famiglia')).toBeVisible()
  await expect(cats.getByText('Comedy', { exact: true })).toHaveCount(0)
  await expect(cats.getByText('Action', { exact: true })).toBeVisible() // sans langue : toujours là
  // en revenant dans Films : « Tout » d'abord, chaque fois
  await nav(page, 'Accueil')
  await nav(page, 'Films')
  await expect(page.locator('.browse-cats .lang-chip.on')).toHaveText('Tout')
})

test('serveur IPTV coupé : bandeau au lancement, état dans les Réglages, puis « Réessayer » quand il revient', async ({ page, request }) => {
  await login(page)
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await request.get(`${SERVER}/__down`)
  try {
    await page.reload() // le catalogue gardé s'affiche, le serveur ne répond pas
    const banner = page.locator('.server-banner')
    await expect(banner.getByText('Serveur IPTV injoignable')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
    await page.mouse.move(900, 500)
    await nav(page, 'Réglages')
    await expect(page.locator('.settings').getByText('Injoignable', { exact: true })).toBeVisible()
    await request.get(`${SERVER}/__up`)
    await banner.getByRole('button', { name: 'Réessayer' }).click()
    await expect(banner).toHaveCount(0)
    await expect(page.getByText('Serveur de nouveau joignable')).toBeVisible()
    await expect(page.locator('.settings').getByText('Actif', { exact: true })).toBeVisible()
  } finally {
    await request.get(`${SERVER}/__up`)
  }
})

test('compte refusé par le serveur : bandeau clair, et « Actualiser » garde le catalogue', async ({ page, request }) => {
  await login(page)
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await request.get(`${SERVER}/__refuse`)
  try {
    await page.reload()
    await expect(page.locator('.server-banner').getByText('Compte refusé par le serveur')).toBeVisible()
    await page.mouse.move(900, 500)
    await nav(page, 'Réglages')
    await expect(page.locator('.settings').getByText('Refusé', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Actualiser maintenant' }).click()
    await expect(page.getByText('Réponse du serveur illisible')).toBeVisible()
    await nav(page, 'Films')
    await expect.poll(() => page.locator('.poster').count()).toBeGreaterThan(3)
  } finally {
    await request.get(`${SERVER}/__up`)
  }
})

test('changer de langue quand la catégorie choisie n’y est plus : retour à « Tout »', async ({ page }) => {
  await login(page)
  await nav(page, 'Films')
  const cats = page.locator('.browse-cats')
  if (await cats.isVisible()) {
    await page.mouse.move(900, 500)
    await cats.getByText('Comedy', { exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Comedy' })).toBeVisible()
    await cats.locator('.lang-chip', { hasText: 'IT' }).click()
    await expect(page.getByRole('heading', { name: 'Tous les films' })).toBeVisible()
  } else {
    const select = page.locator('.browse-tools .cat-select:not(.lang-select)')
    await select.selectOption({ label: 'Comedy (2)' })
    await page.locator('.lang-select').selectOption('IT')
    await expect(page.getByRole('heading', { name: 'Tous les films' })).toBeVisible()
    await expect(select).toHaveValue('__all')
  }
})

test('catégories adultes masquées par défaut, visibles si on le demande', async ({ page }) => {
  await login(page)
  await nav(page, 'Films')
  await expect(page.getByText('Action', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('XXX Adultes')).toHaveCount(0)
  await nav(page, 'Réglages')
  await page.locator('label.toggle', { hasText: 'Masquer les catégories adultes' }).click()
  await nav(page, 'Films')
  await expect(page.getByText('XXX Adultes').first()).toBeAttached()
})

test('titre adulte commencé puis masqué : absent de « Continuer à regarder », et retrouvé si on le réaffiche', async ({ page }) => {
  const hide = async () => { await nav(page, 'Réglages'); await page.locator('label.toggle', { hasText: 'Masquer les catégories adultes' }).click() }
  await login(page)
  await hide() // réglage coupé
  await nav(page, 'Films')
  await page.getByText('XXX Adultes').first().click()
  await page.locator('.poster', { hasText: 'Contenu adulte' }).first().click()
  await page.getByRole('button', { name: 'Lecture', exact: true }).click()
  await nav(page, 'Accueil')
  const resume = page.locator('.resume', { hasText: 'Contenu adulte' })
  await expect(resume).toBeVisible()
  await hide() // réglage remis
  await nav(page, 'Accueil')
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await expect(resume).toHaveCount(0)
  await hide()
  await nav(page, 'Accueil')
  await expect(resume).toBeVisible()
})

test('version Microsoft Store : catégories adultes toujours masquées, sans réglage', async ({ page }) => {
  await page.goto('/?store')
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).fill(SERVER)
  await page.getByRole('textbox', { name: 'Identifiant' }).fill('demo')
  await page.locator('input[type=password]').fill('demo')
  await page.getByRole('button', { name: /Se connecter/ }).click()
  await nav(page, 'Films')
  await expect(page.getByText('Action', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('XXX Adultes')).toHaveCount(0)
  await nav(page, 'Réglages')
  await expect(page.getByRole('button', { name: 'Actualiser maintenant' })).toBeVisible()
  await expect(page.locator('label.toggle', { hasText: 'Masquer les catégories adultes' })).toHaveCount(0)
})

test('réglages gardés après un redémarrage de l’app', async ({ page }) => {
  await login(page)
  await nav(page, 'Réglages')
  const toggle = page.locator('label.toggle', { hasText: 'Enchaîner automatiquement' }).locator('input')
  await expect(toggle).toBeChecked()
  await page.locator('label.toggle', { hasText: 'Enchaîner automatiquement' }).click()
  await expect(toggle).not.toBeChecked()
  await page.reload()
  await nav(page, 'Réglages')
  await expect(page.locator('label.toggle', { hasText: 'Enchaîner automatiquement' }).locator('input')).not.toBeChecked()
})

test('profil : retour à l’accueil sans reconnexion, puis suppression', async ({ page }) => {
  await login(page)
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await page.reload() // le dernier profil s'ouvre tout seul
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  await nav(page, 'Réglages')
  await page.getByRole('button', { name: 'Changer de profil' }).click()
  await expect(page.getByRole('heading', { name: 'Qui regarde ?' })).toBeVisible()
  await page.getByRole('button', { name: 'Gérer les comptes' }).click()
  page.once('dialog', (d) => { expect(d.message()).toContain('de cet appareil'); d.accept() })
  await page.locator('.profile-del').first().click()
  await expect(page.getByRole('heading', { name: 'Connexion à ton serveur' })).toBeVisible()
})

test('adresse de serveur invalide : message clair', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox', { name: 'Adresse du serveur' }).fill('ftp://serveur.example')
  await page.getByRole('textbox', { name: 'Identifiant' }).fill('demo')
  await page.locator('input[type=password]').fill('demo')
  await page.getByRole('button', { name: /Se connecter/ }).click()
  await expect(page.getByText('Adresse invalide')).toBeVisible()
})

test('catalogue gardé : au redémarrage, rien n’est retéléchargé (tablette, box)', async ({ page }) => {
  const lists: string[] = []
  page.on('request', (r) => { const a = new URL(r.url()).searchParams.get('action'); if (a && /_streams$|^get_series$/.test(a)) lists.push(a) })
  await login(page)
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  expect(lists.sort()).toEqual(['get_live_streams', 'get_series', 'get_vod_streams'])
  lists.length = 0
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Films ajoutés récemment' })).toBeVisible()
  expect(lists).toEqual([]) // tout vient du cache (12 h)
  // « Actualiser » redemande tout au serveur
  await nav(page, 'Réglages')
  await page.getByRole('button', { name: /Actualiser/ }).first().click()
  await expect.poll(() => lists.length).toBe(3)
})

test('serveur maison : « Continuer à regarder » partagé avec les autres appareils', async ({ page }) => {
  // faux coco-sync : il a déjà un film commencé sur un autre appareil, et garde ce que l'app lui envoie
  const sent: { body: Record<string, unknown>; key: string | null }[] = []
  const remote = { key: 'movie:999', kind: 'movie', id: '999', title: 'Film du salon', position: 1200, duration: 6000, updated: Date.now() }
  await page.route('http://192.168.1.20:8790/v1/sync', async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-Coco-Key', 'Access-Control-Allow-Methods': 'POST' } })
    const body = req.postDataJSON()
    const key = await req.headerValue('x-coco-key')
    sent.push({ body, key })
    if (key !== 'cle123abcd') return route.fulfill({ status: 401, headers: { 'Access-Control-Allow-Origin': '*' }, json: { error: 'key' } })
    await route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { instance: 'maison', rev: sent.length, progress: body.since ? [] : [remote], hidden: {} } })
  })
  await login(page)
  await nav(page, 'Réglages')
  await page.mouse.move(900, 300)
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Serveur maison' }) })
  await expect(card.getByText('Non configuré')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  await card.getByRole('textbox', { name: 'Adresse' }).fill('192.168.1.20:8790')
  await card.getByRole('textbox', { name: 'Clé' }).fill('mauvaise')
  await card.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(card.getByText('Clé refusée')).toBeVisible()
  await card.getByRole('textbox', { name: 'Clé' }).fill('cle123abcd')
  await card.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(card.getByText(/Synchronisé à/)).toBeVisible()
  // le profil ne contient pas le nom d'utilisateur en clair
  expect(String(sent.at(-1)!.body.profile)).toMatch(/^[a-f0-9]{16}$/)
  // le film regardé ailleurs est sur l'accueil
  await nav(page, 'Accueil')
  await page.mouse.move(900, 300)
  const resume = page.getByRole('heading', { name: 'Continuer à regarder' })
  const row = page.locator('.row', { has: resume })
  await expect(row.getByText('Film du salon')).toBeVisible()
  // retiré ici : le serveur maison le sait, pour le retirer des autres appareils
  const before = sent.length
  await row.locator('.resume').first().locator('.resume-remove').click({ force: true })
  await expect(resume).toBeHidden()
  await expect.poll(() => sent.slice(before).some((s) => (s.body.hidden as Record<string, number>)?.['movie:999'] > 0), { timeout: 10000 }).toBe(true)
})

test('chargement : logo, nom et barre bien visibles sur la lueur brune', async ({ page }) => {
  // catalogue lent : l'écran de chargement reste affiché le temps de le regarder
  let release!: () => void
  const slow = new Promise<void>((r) => { release = r })
  await page.route(/player_api\.php.*action=get_/, async (route) => { await slow; await route.continue() })
  await login(page)
  const screen = page.locator('.loading-screen')
  await expect(screen.locator('img.loading-logo')).toBeVisible()
  await expect(screen.locator('.loading-name')).toHaveText('Coco IPTV')
  await expect(screen.locator('.loading-bar > div')).toBeVisible()
  // fond : lueur brune, pas le noir d'avant
  expect(await screen.evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('radial-gradient')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  release()
  await expect(page.locator('.sidebar')).toBeVisible()
})

test('serveur maison : « Ma liste » et favoris passent d’un appareil à l’autre', async ({ browser }) => {
  test.setTimeout(90_000) // plusieurs appareils à la suite : long sur une machine chargée
  // faux coco-sync, partagé par les deux appareils : le dernier changement de chaque favori gagne
  const SYNC = 'http://192.168.1.20:8790'
  const favs: Record<string, { on: boolean; at: number }> = {}
  let rev = 0
  const device = async () => {
    const ctx = await browser.newContext()
    await ctx.route(`${SYNC}/v1/sync`, (r) => {
      const body = r.request().postDataJSON() as { favorites: typeof favs }
      for (const [k, f] of Object.entries(body.favorites)) if ((favs[k]?.at ?? 0) < f.at) { favs[k] = f; rev++ }
      return r.fulfill({ json: { instance: 'essai', rev, progress: [], hidden: {}, favorites: favs }, headers: { 'Access-Control-Allow-Origin': '*' } })
    })
    const page = await ctx.newPage()
    await login(page)
    return page
  }
  const connect = async (page: Page) => {
    await nav(page, 'Réglages')
    const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Serveur maison' }) })
    await card.getByRole('textbox').first().fill(SYNC)
    await card.locator('input').nth(1).fill('cle-de-test-123')
    await card.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(card.getByText(/Synchronisé à/)).toBeVisible()
  }
  const heart = (page: Page, n: number) => page.locator('.poster').nth(n).locator('.poster-fav')
  const a = await device(), b = await device()
  // chacun avait déjà sa liste avant le partage
  await nav(a, 'Films'); await heart(a, 0).dispatchEvent('click')
  await nav(b, 'Films'); await heart(b, 1).dispatchEvent('click')
  await connect(a); await connect(b)
  await nav(b, 'Ma liste')
  await expect(b.locator('.poster')).toHaveCount(2)
  // retour dans l'app sur le premier appareil : il reçoit le titre de l'autre
  await a.reload()
  await nav(a, 'Ma liste')
  await expect(a.locator('.poster')).toHaveCount(2)
  // retiré sur le premier : retiré aussi sur l'autre
  await heart(a, 0).dispatchEvent('click')
  await expect(a.locator('.poster')).toHaveCount(1)
  await expect.poll(() => Object.values(favs).filter((f) => f.on).length).toBe(1)
  await b.reload()
  await nav(b, 'Ma liste')
  await expect(b.locator('.poster')).toHaveCount(1)
  await a.context().close(); await b.context().close()
})

test('accueil : Top 10 numéroté et rangées par catégorie, celle d’un titre gardé d’abord', async ({ page }) => {
  await login(page)
  const top = page.locator('.row.top10')
  await expect(top.getByRole('heading', { name: 'Top 10 des mieux notés' })).toBeVisible()
  await expect(top.locator('.top10-rank')).toHaveText(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
  // un film d'une autre catégorie gardé dans « Ma liste » : sa catégorie passe devant les autres
  const titles = () => page.locator('.home-rows .row h2').allTextContents()
  const before = await titles()
  const first = before[before.indexOf('Nouveaux épisodes de séries') + 1]
  await nav(page, 'Films')
  const cat = page.locator('.cat', { hasText: 'Thriller' }).first()
  await cat.click()
  await page.locator('.poster').first().locator('.poster-fav').dispatchEvent('click')
  await nav(page, 'Accueil')
  await expect.poll(async () => { const l = await titles(); return l[l.indexOf('Nouveaux épisodes de séries') + 1] }).toBe('Thriller')
  expect(first).not.toBe('Thriller')
  // « Tout voir » ouvre la catégorie
  const row = page.locator('.home-rows .row', { has: page.getByRole('heading', { name: 'Thriller', exact: true }) })
  await row.getByRole('button', { name: 'Tout voir' }).click()
  await expect(page.locator('.cat.active, .cat[data-nav-current]').first()).toContainText('Thriller')
})

test('barre du haut : entière et sans rien cacher, de la petite fenêtre au grand écran', async ({ page }) => {
  await login(page)
  await expect(page.locator('.hero .btn.primary')).toBeVisible() // le film à la une arrive du serveur, après les rangées
  for (const [width, height] of [[760, 560], [768, 1024], [1000, 700], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    const bar = (await page.locator('.sidebar').boundingBox())!
    expect(bar.y, `${width}`).toBe(0)
    for (const tab of ['home', 'live', 'movies', 'series', 'mylist', 'search', 'settings'])
      await expect(page.locator(`.sidebar [data-tab="${tab}"]`), `${tab} ${width}`).toBeInViewport({ ratio: 1 })
    // accueil : les boutons du film à la une ne touchent pas la première rangée
    const [btn, row] = await page.evaluate(() => [document.querySelector('.hero .btn')!.getBoundingClientRect().bottom, document.querySelector('.home-rows .row-head h2')!.getBoundingClientRect().top])
    expect(row, `${width}`).toBeGreaterThan(btn)
  }
  // transparente sur la grande image, pleine dès que la page défile
  await expect(page.locator('.sidebar')).not.toHaveClass(/solid/)
  await page.locator('.screen:not([hidden])').evaluate((e) => { e.scrollTop = 500 })
  await expect(page.locator('.sidebar')).toHaveClass(/solid/)
  // les autres pages commencent sous la barre
  await nav(page, 'Films')
  const [bar, screen] = await page.evaluate(() => [document.querySelector('.sidebar')!.getBoundingClientRect().bottom, document.querySelector('.screen:not([hidden])')!.getBoundingClientRect().top])
  expect(screen).toBeGreaterThanOrEqual(bar)
})
