import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// CSP stricte dans l'application finale ; plus souple en développement
// (rechargement à chaud + aperçu navigateur qui charge les images en direct).
function csp(): Plugin {
  return {
    name: 'nova-csp',
    transformIndexHtml(html, ctx) {
      const dev = !!ctx.server
      const policy = dev
        ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: novaimg: http: https:; connect-src 'self' ws: http: https:; font-src 'self' data:"
        : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: novaimg:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'"
      return html.replace('%CSP%', policy)
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), csp()],
  server: { port: 5173, strictPort: true },
  // code compatible avec les moteurs web anciens : Android TV 11 (Chrome 90) et iPad sous iOS 15
  build: { outDir: 'dist', emptyOutDir: true, target: ['es2020', 'chrome90', 'safari15'] },
})
