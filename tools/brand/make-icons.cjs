// Fabrique toutes les icônes de Coco IPTV à partir de build/icon.svg (carré brun, « C » blanc) :
// PC, Microsoft Store, Android (téléphone, tablette, box TV), iPad, écrans de démarrage.
// Lancement : node tools/brand/make-icons.cjs   (dessiné par le navigateur de test, police Inter incluse)
//             node tools/brand/make-icons.cjs splash   (seulement les fichiers dont le nom contient « splash »)
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

const ROOT = path.resolve(__dirname, '../..')
const at = (...p) => path.join(ROOT, ...p)
const svg = fs.readFileSync(at('build/icon.svg'), 'utf8')
const inter = 'data:font/woff2;base64,' + fs.readFileSync(at('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')).toString('base64')
const BG = '#0a0806', TAN = '#d4a373'
// fond des écrans de démarrage : lueur brune au centre, bien visible sur un projecteur ; le même que l'écran
// de chargement de l'app (.loading-screen dans src/styles.css), pour passer de l'un à l'autre sans trou noir
const GLOW = 'radial-gradient(ellipse 70% 60% at 50% 45%, #6a4426 0%, #33221a 45%, #15100c 100%)'

const img = (s) => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`
const ICON = img(svg)
// iPad : carré plein, sans coins arrondis ni transparence (iOS arrondit lui-même)
const FULL = img(svg.replace(/x="6[46]" y="6[46]" width="89[26]" height="89[26]" rx="20[68]"/g, 'x="0" y="0" width="1024" height="1024" rx="0"').replace(/<rect[^>]*stroke="#fff"[^>]*\/>/, ''))
// Android adaptatif : « C » et triangle seuls (le fond brun est dans values/ic_launcher_background.xml)
const GLYPH = img(svg.replace(/<rect[^>]*\/>/g, ''))

/** Image centrée de taille `size` sur un fond de `w` × `h`. */
const put = (src, w, h, size, bg = 'transparent') =>
  `<div style="width:${w}px;height:${h}px;background:${bg};display:grid;place-items:center"><img src="${src}" style="width:${size}px;height:${size}px"></div>`
/** Bannière de la box Android TV (320 × 180) : logo et nom. */
const banner = () => `<div style="width:320px;height:180px;background:${BG};display:flex;align-items:center;gap:14px;padding:0 22px;font-family:Inter;color:#f5f2ee">
  <img src="${ICON}" style="width:104px;height:104px;flex:none">
  <div style="font-size:34px;font-weight:800;letter-spacing:-0.03em;line-height:1.05">Coco<br><span style="font-weight:300;color:${TAN}">IPTV</span></div></div>`

const jobs = []
const add = (file, w, h, html, opaque = false) => jobs.push({ file, w, h, html, opaque })

add('build/icon.png', 1024, 1024, put(ICON, 1024, 1024, 1024))
for (const [n, s] of [['StoreLogo', 50], ['Square44x44Logo', 44], ['SmallTile', 71], ['Square150x150Logo', 150], ['LargeTile', 310]]) add(`build/appx/${n}.png`, s, s, put(ICON, s, s, s))
add('build/appx/Wide310x150Logo.png', 310, 150, put(ICON, 310, 150, 140))
add('build/appx/SplashScreen.png', 620, 300, put(ICON, 620, 300, 270))
add('build/store-screenshots/logo-300.png', 300, 300, put(ICON, 300, 300, 300))
add('build/store-screenshots/logo-1080.png', 1080, 1080, put(ICON, 1080, 1080, 1080))
for (const [d, s] of [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) {
  add(`android/app/src/main/res/mipmap-${d}/ic_launcher.png`, s, s, put(ICON, s, s, s))
  add(`android/app/src/main/res/mipmap-${d}/ic_launcher_round.png`, s, s, `<div style="width:${s}px;height:${s}px;border-radius:50%;overflow:hidden">${put(FULL, s, s, s)}</div>`)
  add(`android/app/src/main/res/mipmap-${d}/ic_launcher_foreground.png`, s * 2.25, s * 2.25, put(GLYPH, s * 2.25, s * 2.25, s * 2.25 * 0.7))
}
add('android/app/src/main/res/drawable/banner.png', 320, 180, banner(), true)
/** Écran de démarrage : logo et nom sur la lueur brune. */
const splash = (w, h) => {
  const s = Math.round(Math.min(w, h) * 0.26)
  return `<div style="width:${w}px;height:${h}px;background:${GLOW};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${Math.round(s * 0.14)}px;font-family:Inter;color:#f5f2ee">
  <img src="${ICON}" style="width:${s}px;height:${s}px">
  <div style="font-size:${Math.round(s * 0.26)}px;font-weight:800;letter-spacing:-0.02em">Coco <span style="font-weight:300;color:${TAN}">IPTV</span></div></div>`
}
add('android/app/src/main/res/drawable/splash.png', 480, 320, splash(480, 320), true)
for (const [d, a, b] of [['mdpi', 480, 320], ['hdpi', 800, 480], ['xhdpi', 1280, 720], ['xxhdpi', 1600, 960], ['xxxhdpi', 1920, 1280]]) {
  add(`android/app/src/main/res/drawable-land-${d}/splash.png`, a, b, splash(a, b), true)
  add(`android/app/src/main/res/drawable-port-${d}/splash.png`, b, a, splash(b, a), true)
}
add('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024, 1024, put(FULL, 1024, 1024, 1024), true)
for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) add(`ios/App/App/Assets.xcassets/Splash.imageset/${f}`, 2732, 2732, splash(2732, 2732), true)

;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  const only = process.argv[2]
  const todo = only ? jobs.filter((x) => x.file.includes(only)) : jobs
  for (const j of todo) {
    await page.setViewportSize({ width: Math.round(j.w), height: Math.round(j.h) })
    await page.setContent(`<style>@font-face{font-family:Inter;src:url(${inter}) format('woff2');font-weight:100 900}*{margin:0;padding:0}html,body{background:transparent}</style>${j.html}`)
    await page.evaluate(async () => { await document.fonts.load('800 34px Inter'); await Promise.all([...document.images].map((i) => i.decode())) })
    await page.screenshot({ path: at(j.file), omitBackground: !j.opaque, clip: { x: 0, y: 0, width: Math.round(j.w), height: Math.round(j.h) } })
  }
  await browser.close()
  console.log(todo.length + ' images')
})()
