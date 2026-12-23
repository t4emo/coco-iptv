// Tests de l'interface, comme un vrai utilisateur : npm run test:e2e
// Un robot ouvre l'aperçu de l'app (même interface que sur PC et iPad) branché sur le faux serveur IPTV
// (tools/mock-server.cjs, qui imite aussi TMDB et Wikidata). Quatre cas : écran PC, iPad, box TV à la télécommande et natel.
import { defineConfig } from '@playwright/test'

// ports changeables (PW_MOCK_PORT / PW_WEB_PORT) pour lancer plusieurs copies du projet en même temps
const MOCK = Number(process.env.PW_MOCK_PORT) || 8799
const WEB = Number(process.env.PW_WEB_PORT) || 5199
const CI = !!process.env.CI

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB}`,
    locale: 'fr-FR',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node tools/mock-server.cjs',
      env: { PORT: String(MOCK) },
      url: `http://localhost:${MOCK}/player_api.php?username=test&password=test`,
      reuseExistingServer: !CI,
    },
    {
      command: `npx vite --port ${WEB} --strictPort`,
      env: { VITE_TMDB_BASE: `http://localhost:${MOCK}/3`, VITE_WIKIDATA_BASE: `http://localhost:${MOCK}/sparql` },
      url: `http://localhost:${WEB}`,
      reuseExistingServer: !CI,
    },
  ],
  projects: [
    { name: 'pc', testIgnore: /(tv|natel)\.spec/, use: { viewport: { width: 1440, height: 900 } } },
    { name: 'ipad', testIgnore: /(tv|natel)\.spec/, use: { viewport: { width: 1194, height: 834 }, hasTouch: true } },
    // box Android TV imitée (« ?tv ») : écran 1080p affiché à 960×540, tout au clavier comme à la télécommande
    { name: 'tv', testMatch: /tv\.spec/, use: { viewport: { width: 960, height: 540 } } },
    // natel Android tenu en hauteur, au doigt
    { name: 'natel', testMatch: /natel\.spec/, use: { viewport: { width: 412, height: 839 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2.625 } },
  ],
})
