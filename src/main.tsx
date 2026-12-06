import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import './styles.css'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { TvKeyboard } from './components/TvKeyboard'
import { deliverRemoteText, initRemote, onRemoteNav, onRemoteText } from './lib/remote'
import { isAndroid, isNative, isTV } from './lib/api'

/** largeur de mise en page de l'interface sur une box TV (pixels CSS) */
const TV_LAYOUT_WIDTH = 1280
import { initSpatialNav } from './lib/spatialNav'
import { initUiLang } from './lib/i18n'
import { initPerf } from './lib/perf'
import { prune as pruneImages, setImageCacheLimit } from './lib/imgCache'

// réglages d'affichage propres aux apps mobiles (pas de barre de titre à glisser, zones sûres de l'écran)
const html = document.documentElement.classList
if (isNative) html.add('platform-mobile', isAndroid ? 'platform-android' : 'platform-ios')
// box Android TV : tout à la télécommande
if (isTV) {
  html.add('platform-tv'); initSpatialNav()
  // interface plus compacte : mise en page sur 1280 de large, réduite à la taille de l'écran (75 % sur une box
  // en 1080p) ; plus d'affiches par rangée, moins d'appuis (la WebView d'Android suit cette largeur, MainActivity)
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', `width=${TV_LAYOUT_WIDTH}, viewport-fit=cover`)
  // texte tapé sur le téléphone (télécommande par QR code) : champ choisi sur la box, sinon la recherche
  onRemoteText((text) => deliverRemoteText(text, () => window.dispatchEvent(new Event('nova-open-search'))))
  // onglets de la page du téléphone ; télécommande déjà activée ? (choix du clavier des champs de texte)
  onRemoteNav((to) => window.dispatchEvent(new CustomEvent('nova-nav', { detail: to })))
  void initRemote()
}
// fluidité réglée selon la puissance de l'appareil (classe perf-light / perf-normal / perf-rich sur <html>)
const small = Math.min(screen.width, screen.height) < 600
initPerf({
  tv: isTV,
  device: isTV ? 'tv' : !isNative ? 'desktop' : isAndroid ? (small ? 'phone' : 'tablet') : /iPhone|iPod/.test(navigator.userAgent) ? 'phone' : 'tablet',
  platform: isAndroid ? 'android' : isNative ? 'ios' : window.nova ? 'electron' : 'web',
})

// tablette, box : cache des affiches (plus petit sur une box, au stockage serré), rangé une fois l'app lancée
if (isNative) {
  setImageCacheLimit((isTV ? 40 : 120) * 1024 * 1024)
  setTimeout(() => { void pruneImages() }, 30_000)
}

// langue de l'interface : celle de l'appareil ou celle choisie dans les Réglages
void initUiLang()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
    {isTV && <TvKeyboard />}
  </StrictMode>,
)
