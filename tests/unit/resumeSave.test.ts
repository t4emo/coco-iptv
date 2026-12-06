// Reprise des vidéos sur Android : la position est gardée à la pause, en quittant l'app et à la fermeture,
// par le lecteur lui-même ; l'app la récupère au démarrage si Android l'a fermée entre-temps.
// Le Java ne se lance pas ici : on vérifie le texte du code.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
const player = read('android/app/src/main/java/io/github/t4emo/novaiptv/PlayerActivity.java')
const plugin = read('android/app/src/main/java/io/github/t4emo/novaiptv/NovaPlayerPlugin.java')
const state = read('src/lib/state.tsx')

describe('Position enregistrée (Android)', () => {
  it('à la pause, en quittant l’app, à la fermeture et toutes les 5 s', () => {
    expect(player).toMatch(/case MediaPlayer\.Event\.Paused:[\s\S]{0,400}reportNow\(\);/)
    expect(player).toMatch(/protected void onStop\(\)[\s\S]{0,700}reportNow\(\);/)
    expect(player).toMatch(/save\(options\.sid, position, duration, true\);\s+\/\/ signalé tout de suite/)
    expect(player).toMatch(/>= 5000 && duration > 0\) report\(position, duration, false\)/)
  })
  it('rien d’enregistré avant que la vidéo ait vraiment démarré (la reprise ne repart pas de zéro)', () => {
    expect(player).toMatch(/!hasPlayed \|\| lastDuration <= 0\) return;/)
  })
  it('gardée par le lecteur, sur le disque tout de suite à la pause', () => {
    expect(player).toMatch(/if \(now\) e\.commit\(\); else e\.apply\(\);/)
    expect(plugin).toMatch(/public void takeSaved\(PluginCall call\)/)
  })
  it('l’app la récupère au démarrage (la plus récente) et l’oublie une fois reçue', () => {
    expect(state).toMatch(/api\.player\.takeSaved\?\.\(\)/)
    expect(state).toMatch(/for \(const p of \[pending, kept\]\)/)
    expect(state).toMatch(/api\.player\.takeSaved\?\.\(e\.sid\)/)
  })
})
