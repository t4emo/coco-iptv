// Fenêtre « Audio et sous-titres » des lecteurs : décalage du son et minuterie de veille.
// Le Java, le Swift et le Lua ne se lancent pas ici : on vérifie le texte du code (le Lua est aussi essayé dans mpv).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
const android = read('android/app/src/main/java/io/github/t4emo/novaiptv/PlayerActivity.java')
const vlc = read('ios/App/App/NovaVLCPlayer.swift')
const osc = read('electron/mpv/nova-osc.lua')

describe('Décalage du son', () => {
  it('Android : par pas de 0,1 s jusqu’à ±5 s, réappliqué quand la vidéo démarre', () => {
    expect(android).toMatch(/DELAY_STEP = 100_000, DELAY_MAX = 5_000_000/)
    expect(android).toMatch(/if \(audioDelayUs != 0\) player\.setAudioDelay\(audioDelayUs\)/)
    expect(android).toMatch(/View delay = addAudioDelay\(list\)/)
  })
  it('iPad (VLC) : même réglage, réappliqué au démarrage', () => {
    expect(vlc).toMatch(/let step = 100_000, limit = 5_000_000/)
    expect(vlc).toMatch(/if audioDelay != 0 \{ player\.currentAudioPlaybackDelay = audioDelay \}/)
    expect(vlc).toMatch(/\+ \[delayMenu\(\), sleepMenu\(\)\]/)
  })
  it('PC : propriété audio-delay de mpv, limitée à ±5 s', () => {
    expect(osc).toMatch(/clamp\(\(mp\.get_property_number\('audio-delay'\) or 0\) \+ step, -5, 5\)/)
    expect(osc).toMatch(/items\[#items \+ 1\] = \{ delay = true \}/)
  })
})

describe('Minuterie de veille', () => {
  it('mêmes choix partout : désactivée, 15, 30, 60, 90, 120 min', () => {
    expect(android).toMatch(/SLEEP_STEPS = \{0, 15, 30, 60, 90, 120\}/)
    expect(vlc).toMatch(/let steps = \[0, 15, 30, 60, 90, 120\]/)
    expect(osc).toMatch(/SLEEP_STEPS = \{ 0, 15, 30, 60, 90, 120 \}/)
  })
  it('écoulée : la lecture s’arrête et la minuterie est remise à zéro', () => {
    expect(android).toMatch(/sleepAt = 0;\s+if \(!finished\) closeForGood\(\);/)
    expect(vlc).toMatch(/NovaVLCPlayerController\.sleepAt = nil\s+if !finished \{ closeForGood\(\) \}/)
    expect(osc).toMatch(/sleep_at = nil; mp\.command\('quit'\)/)
  })
  it('Android et iPad : la minuterie continue d’une lecture à l’autre', () => {
    expect(android).toMatch(/static long sleepAt;/)
    expect(vlc).toMatch(/static var sleepAt: Date\?/)
  })
  it('textes en français et en anglais', () => {
    for (const f of ['values', 'values-fr']) {
      const x = read(`android/app/src/main/res/${f}/strings.xml`)
      for (const k of ['player_audio_delay', 'player_sleep', 'player_sleep_off', 'player_sleep_in']) expect(x).toMatch(new RegExp(`name="${k}"`))
    }
    expect(vlc).toMatch(/"sleep_in": "Arrêt dans %d min"/)
    expect(vlc).toMatch(/"sleep_in": "Stops in %d min"/)
    expect(osc).toMatch(/sleep_in = 'Arrêt dans %d min'/)
    expect(osc).toMatch(/sleep_in = 'Stops in %d min'/)
  })
})

describe('Son des films (Android)', () => {
  it('sortie OpenSL ES : le son 5.1 est ramené en stéréo (certains projecteurs sont muets avec AudioTrack)', () => {
    expect(android).toMatch(/args\.add\("--aout=opensles"\)/)
  })

  it('épisode suivant ou choisi dans la liste : lecteur VLC neuf (sinon il restait muet avec OpenSL ES)', () => {
    const load = android.slice(android.indexOf('void load(Options next)'), android.indexOf('private void dismissForGood'))
    // l'ancien lecteur est détaché de l'écran, remplacé, puis libéré sur le fil de VLC (après son arrêt dans close)
    expect(load).toMatch(/old\.setEventListener\(null\);\s*old\.detachViews\(\);\s*player = newPlayer\(\);\s*vlc\(old::release\);/)
    // … avant que le nouvel épisode démarre
    expect(load.indexOf('player = newPlayer()')).toBeLessThan(load.indexOf('startMedia(options.startAt)'))
    const close = android.slice(android.indexOf('void close(boolean eof'), android.indexOf('void closeForGood'))
    expect(close).toContain('vlc(p::stop)')
  })
})

describe('Longue pause (Android et iPad)', () => {
  it('30 s ou plus en pause : la vidéo est rouverte au même endroit à la reprise', () => {
    expect(android).toMatch(/LONG_PAUSE_MS = 30_000/)
    expect(android).toMatch(/if \(needsReconnect\) reconnect\(\);\s+else if \(pausedTooLong\(\)\) reopen\(pausedPosition\(\)\);\s+else player\.play\(\);/)
    expect(android).toMatch(/case MediaPlayer\.Event\.Paused:\s+if \(pausedSince == 0\) pausedSince = SystemClock\.elapsedRealtime\(\);/)
    expect(vlc).toMatch(/static let longPause: TimeInterval = 30/)
    expect(vlc).toMatch(/Date\(\)\.timeIntervalSince\(since\) >= NovaVLCPlayerController\.longPause \{[\s\S]{0,120}reopen\(at: position\(\) > 1 \? position\(\) : lastPosition\)/)
    expect(vlc).toMatch(/case \.paused:\s+if pausedSince == nil \{ pausedSince = Date\(\) \}/)
  })
  it('Android : rouverte avec un lecteur VLC neuf (sinon muet avec OpenSL ES), sauf pendant une diffusion', () => {
    const reopen = android.slice(android.indexOf('private void reopen(double at)'), android.indexOf('// ------------------------------------------------------------------ fin et enchaînement'))
    expect(reopen).toMatch(/castTarget == null\) \{\s+old\.setEventListener\(null\);\s+old\.detachViews\(\);\s+player = newPlayer\(\);\s+vlc\(\(\) -> \{ old\.stop\(\); old\.release\(\); \}\);/)
    expect(reopen.indexOf('player = newPlayer()')).toBeLessThan(reopen.indexOf('startMedia('))
  })
  it('réserve des films et séries : 3 s (une petite baisse du Wi-Fi ne coupe plus l’image)', () => {
    expect(android).toContain('":network-caching=" + (options.live ? 2000 : 3000)')
    expect(vlc).toContain(':network-caching=\\(options.live ? 2000 : 3000)')
  })
})
