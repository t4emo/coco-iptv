// Captures du Microsoft Store : 1920×1080 (fenêtre 1600×900 agrandie 1,2 fois), même faux serveur que les tests.
import path from 'node:path'
import { defineConfig } from '@playwright/test'
import base from '../../playwright.config'

export default defineConfig({
  ...base,
  testDir: '.',
  // serveurs lancés depuis la racine du projet, comme pour les tests
  webServer: [base.webServer].flat().map((s) => ({ ...s!, cwd: path.resolve(__dirname, '../..') })),
  projects: [{ name: 'store', use: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.2 } }],
})
