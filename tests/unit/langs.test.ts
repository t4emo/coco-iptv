import { describe, expect, it } from 'vitest'
import { deviceLanguage, normalizeLang, NO_SUBS } from '../../src/lib/langs'

describe('langues par défaut', () => {
  it("audio dans la langue de l'appareil", () => {
    expect(deviceLanguage(['fr-CH', 'en'])).toBe('fr,fre,fra')
    expect(deviceLanguage(['de-DE'])).toBe('de,ger,deu')
    expect(deviceLanguage(['ja-JP', 'it-IT'])).toBe('it,ita') // première langue connue
  })
  it('anglais si la langue de l’appareil n’est pas dans la liste', () => {
    expect(deviceLanguage(['ja-JP'])).toBe('en,eng')
    expect(deviceLanguage([])).toBe('en,eng')
  })
  it('anciens réglages ramenés à la liste', () => {
    expect(normalizeLang('en,eng,fr,fre,fra', 'x')).toBe('en,eng')
    expect(normalizeLang('es,spa,fr,fre', 'x')).toBe('es,spa')
    expect(normalizeLang(NO_SUBS, 'x')).toBe(NO_SUBS)
    expect(normalizeLang('zz;rm', 'fr,fre,fra')).toBe('fr,fre,fra')
    expect(normalizeLang(undefined, 'fr,fre,fra')).toBe('fr,fre,fra')
  })
})
