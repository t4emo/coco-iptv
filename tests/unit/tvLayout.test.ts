// Box TV : interface plus compacte (mise en page sur 1280 de large, réduite à l'écran) — plus d'affiches visibles,
// moins d'appuis sur la télécommande. La WebView d'Android ne suit la largeur demandée qu'avec « wide viewport ».
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')

describe('Interface TV compacte', () => {
  it('main.tsx : largeur de mise en page 1280 sur une box TV seulement', () => {
    const main = read('src/main.tsx')
    expect(main).toMatch(/const TV_LAYOUT_WIDTH = 1280/)
    const tv = main.slice(main.indexOf('if (isTV) {'), main.indexOf('// fluidité'))
    expect(tv).toMatch(/meta\[name="viewport"\][^\n]*setAttribute\('content', `width=\$\{TV_LAYOUT_WIDTH\}/)
  })
  it('Android : la WebView suit la largeur demandée, sur une box TV seulement', () => {
    const java = read('android/app/src/main/java/io/github/t4emo/novaiptv/MainActivity.java')
    expect(java).toMatch(/FEATURE_LEANBACK\) && bridge != null[^\n]*\{\s+bridge\.getWebView\(\)\.getSettings\(\)\.setUseWideViewPort\(true\);\s+bridge\.getWebView\(\)\.getSettings\(\)\.setLoadWithOverviewMode\(true\);/)
  })
  it('index.html garde la largeur de l’écran pour les autres appareils', () => {
    expect(read('index.html')).toMatch(/name="viewport" content="width=device-width/)
  })
})
