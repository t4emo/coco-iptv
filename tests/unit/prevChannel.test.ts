// « Chaîne précédente » (direct) : la pastille « Épisode suivant » des lecteurs sert à revenir à la dernière
// autre chaîne regardée. Le Java et le Swift ne se lancent pas ici : on vérifie le texte du code.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
const android = read('android/app/src/main/java/io/github/t4emo/novaiptv/PlayerActivity.java')
const vlc = read('ios/App/App/NovaVLCPlayer.swift')
const apple = read('ios/App/App/NovaPlayer.swift')
const osc = read('electron/mpv/nova-osc.lua')
const state = read('src/lib/state.tsx')

describe('Chaîne précédente', () => {
  it('l’application propose la dernière autre chaîne et la lance quand le lecteur la demande', () => {
    expect(state).toMatch(/prev = previousChannel\(recentLiveRef\.current, t\.stream\.stream_id, shownCatalog\.live\)/)
    expect(state).toMatch(/hasNext: !!prev/)
    expect(state).toMatch(/c\.target\.kind === 'live' && e\.next && s\.prev\) play\(\{ kind: 'live', stream: s\.prev \}\)/)
  })

  it('Android : texte et touche « chaîne précédente », le direct ne reste pas ouvert en attente', () => {
    expect(android).toMatch(/R\.string\.player_prev_channel/)
    expect(android).toMatch(/KEYCODE_LAST_CHANNEL/)
    expect(android).toMatch(/options\.hasNext && !options\.live && \(next \|\| \(eof && options\.autoNext\)\)/)
    for (const f of ['values', 'values-fr']) expect(read(`android/app/src/main/res/${f}/strings.xml`)).toMatch(/name="player_prev_channel"/)
  })

  it('iPad : pastille « Chaîne précédente » avec VLC, pas avec le lecteur d’Apple', () => {
    expect(vlc).toMatch(/nextButton\.previousChannel = options\.live/)
    expect(vlc).toMatch(/options\.hasNext && !options\.live && \(next \|\| \(eof && options\.autoNext\)\)/)
    expect(vlc).toMatch(/"prev_channel": "Chaîne précédente"/)
    expect(vlc).toMatch(/"prev_channel": "Previous channel"/)
    expect(apple).toMatch(/options\.hasNext && !options\.live \? makeNextButton\(\) : nil/)
  })

  it('PC : la pastille s’affiche en direct avec les commandes, et dit « Chaîne précédente »', () => {
    expect(osc).toMatch(/if is_live\(\) then return opts\.live == 'yes' and math\.huge or nil, 0 end/)
    expect(osc).toMatch(/L\(opts\.live == 'yes' and 'prev_channel' or 'next'\)/)
    expect(osc).toMatch(/prev_channel = 'Chaîne précédente'/)
    expect(osc).toMatch(/prev_channel = 'Previous channel'/)
  })
})
