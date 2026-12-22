import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { loadEngine, nodeRequire } from './fakeElectron'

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

/** relance le moteur sur le même dossier, comme après un redémarrage de Coco */
const reload = (dir: string) => {
  const target = nodeRequire.resolve('../../electron/store.cjs')
  delete nodeRequire.cache[target]
  const electron = nodeRequire('electron') as { app: { getPath(): string } }
  electron.app.getPath = () => dir
  return nodeRequire(target) as Store
}
const account = (n: number) => ({ server: `http://s${n}.example`, username: 'moi', password: `mdp${n}` })

describe('PC : fichiers abîmés (coupure de courant)', () => {
  it('profils : un fichier illisible est retrouvé grâce à sa copie, et rien n\'est écrasé', () => {
    for (const broken of ['\0'.repeat(300), '[{"id":"', '', 'null', '{}']) {
      const { mod, fake } = load()
      const a = mod.accounts.save(account(1))
      mod.accounts.save(account(2))
      fs.writeFileSync(path.join(fake.dir, 'accounts.json'), broken)
      const again = reload(fake.dir)
      expect(again.accounts.list(), JSON.stringify(broken.slice(0, 9))).toHaveLength(2)
      expect(again.accounts.get(a.id).password).toBe('mdp1')
      again.accounts.save(account(3))
      expect(reload(fake.dir).accounts.list()).toHaveLength(3)
    }
  })
  it('favoris et réglages : même protection', () => {
    const { mod, fake } = load()
    mod.kv.set('favoris', ['movie:1'])
    mod.kv.flush()
    fs.writeFileSync(path.join(fake.dir, 'userdata.json'), '{"favoris":["mo')
    const again = reload(fake.dir)
    again.kv.set('uiLang', 'fr')
    again.kv.flush()
    expect(reload(fake.dir).kv.get('favoris')).toEqual(['movie:1'])
  })
  it('sans copie valable, le fichier abîmé est mis de côté au lieu d\'être perdu', () => {
    const { mod, fake } = load()
    fs.writeFileSync(path.join(fake.dir, 'userdata.json'), '{"favoris":["movie:1"]')
    mod.kv.set('uiLang', 'fr')
    mod.kv.flush()
    expect(fs.readFileSync(path.join(fake.dir, 'userdata.json.abime'), 'utf8')).toBe('{"favoris":["movie:1"]')
  })
  it('un profil supprimé ne reste ni dans la copie ni dans un fichier mis de côté', () => {
    const { mod, fake } = load()
    const a = mod.accounts.save(account(1))
    mod.accounts.save(account(2))
    fs.writeFileSync(path.join(fake.dir, 'accounts.json.abime'), JSON.stringify([{ id: a.id }]))
    mod.accounts.remove(a.id)
    for (const f of fs.readdirSync(fake.dir)) {
      const p = path.join(fake.dir, f)
      if (fs.statSync(p).isFile()) expect(fs.readFileSync(p, 'utf8'), f).not.toContain(a.id)
    }
  })
  it('écriture impossible un instant (antivirus, disque plein) : pas de plantage, et nouvel essai plus tard', () => {
    vi.useFakeTimers()
    const { mod, fake } = load()
    mod.kv.set('playerVolume', 40)
    const real = nodeRequire('node:fs') as typeof fs
    const spy = vi.spyOn(real, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }) })
    try {
      expect(() => vi.advanceTimersByTime(500)).not.toThrow()
      expect(() => mod.kv.flush()).not.toThrow()
      mod.kv.set('autre', 1)
      expect(() => vi.advanceTimersByTime(500)).not.toThrow()
      spy.mockRestore()
      vi.advanceTimersByTime(10_000)
      expect(JSON.parse(fs.readFileSync(path.join(fake.dir, 'userdata.json'), 'utf8'))).toEqual({ playerVolume: 40, autre: 1 })
    } finally { spy.mockRestore(); vi.useRealTimers() }
  })
})
