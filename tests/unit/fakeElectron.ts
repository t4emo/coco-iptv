// Les modules du moteur (electron/*.cjs) chargent « electron » : pour les tester hors de l'application,
// on leur donne un faux Electron (dossier temporaire, faux trousseau).
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const nodeRequire = createRequire(import.meta.url)

export interface FakeElectron {
  dir: string
  /** moteur du trousseau : « gnome_libsecret » (vrai chiffrement) ou « basic_text » (clé connue de tous) */
  backend: string
  available: boolean
}

/** Charge un module du moteur avec un faux Electron ; renvoie le module et les réglages du faux trousseau. */
export function loadEngine<T>(file: string): { mod: T; fake: FakeElectron } {
  const fake: FakeElectron = { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'nova-test-')), backend: 'gnome_libsecret', available: true }
  const electron = {
    app: { getPath: () => fake.dir, isPackaged: true },
    safeStorage: {
      isEncryptionAvailable: () => fake.available,
      getSelectedStorageBackend: () => fake.backend,
      // faux chiffrement réversible, mais qui ne laisse jamais le texte en clair
      encryptString: (s: string) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a),
      decryptString: (b: Buffer) => Buffer.from(b).map((x) => x ^ 0x5a).toString('utf8'),
    },
  }
  const electronPath = nodeRequire.resolve('electron')
  nodeRequire.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: electron } as never
  const target = nodeRequire.resolve(file)
  delete nodeRequire.cache[target]
  return { mod: nodeRequire(target) as T, fake }
}
