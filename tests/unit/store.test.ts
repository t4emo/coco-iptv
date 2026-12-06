import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadEngine } from './fakeElectron'

interface Store {
  accounts: {
    list(): { id: string; encrypted: boolean }[]
    get(id: string): { password: string }
    save(a: { name?: string; server: string; username: string; password: string }): { id: string; encrypted: boolean }
    remove(id: string): void
  }
  secrets: { get(n: string): string | null; set(n: string, v: string | null): void; isProtected(n: string): boolean }
  kv: { get(k: string): unknown; set(k: string, v: unknown): void; flush(): void }
}
const load = () => loadEngine<Store>('../../electron/store.cjs')

describe('PC : comptes et mots de passe', () => {
  it('le mot de passe n’est jamais écrit en clair sur le disque', () => {
    const { mod, fake } = load()
    const saved = mod.accounts.save({ server: 'http://s.example', username: 'moi', password: 'SuperSecret123' })
    const onDisk = fs.readFileSync(path.join(fake.dir, 'accounts.json'), 'utf8')
    expect(onDisk).not.toContain('SuperSecret123')
    expect(mod.accounts.get(saved.id).password).toBe('SuperSecret123')
    expect(saved.encrypted).toBe(true)
  })

  it('sans vrai trousseau (Linux « basic_text »), l’app ne prétend pas que c’est chiffré', () => {
    const { mod, fake } = load()
    fake.backend = 'basic_text'
    const saved = mod.accounts.save({ server: 'http://s.example', username: 'moi', password: 'x' })
    expect(saved.encrypted).toBe(false)
    expect(mod.accounts.list()[0].encrypted).toBe(false)
  })

  it('un même serveur + identifiant garde le même profil', () => {
    const { mod } = load()
    const a = mod.accounts.save({ server: 'http://s.example', username: 'moi', password: '1' })
    const b = mod.accounts.save({ server: 'http://s.example', username: 'moi', password: '2' })
    expect(b.id).toBe(a.id)
    expect(mod.accounts.list()).toHaveLength(1)
    expect(mod.accounts.get(a.id).password).toBe('2')
  })

  it('refuse un identifiant de compte qui ressemble à un chemin', () => {
    const { mod } = load()
    expect(() => mod.accounts.get('../../etc/passwd')).toThrow('Compte invalide')
    expect(() => mod.accounts.remove('..')).toThrow('Compte invalide')
  })

  it('suppression d’un compte', () => {
    const { mod } = load()
    const a = mod.accounts.save({ server: 'http://s.example', username: 'moi', password: '1' })
    mod.accounts.remove(a.id)
    expect(mod.accounts.list()).toEqual([])
  })
})

describe('PC : clé TMDB et données', () => {
  it('la clé TMDB est chiffrée et peut être retirée', () => {
    const { mod, fake } = load()
    mod.secrets.set('tmdb', 'cle-tres-secrete')
    expect(fs.readFileSync(path.join(fake.dir, 'secrets.json'), 'utf8')).not.toContain('cle-tres-secrete')
    expect(mod.secrets.get('tmdb')).toBe('cle-tres-secrete')
    expect(mod.secrets.isProtected('tmdb')).toBe(true)
    mod.secrets.set('tmdb', null)
    expect(mod.secrets.get('tmdb')).toBeNull()
  })

  it('favoris et réglages : clés contrôlées, données relues après enregistrement', () => {
    const { mod, fake } = load()
    expect(() => mod.kv.set('../x', 1)).toThrow('Clé invalide')
    mod.kv.set('playerVolume', 40)
    mod.kv.flush()
    expect(JSON.parse(fs.readFileSync(path.join(fake.dir, 'userdata.json'), 'utf8')).playerVolume).toBe(40)
  })
})
