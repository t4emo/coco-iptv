import { describe, expect, it } from 'vitest'
import { nodeRequire } from './fakeElectron'

const { isLocalHost } = nodeRequire('../../electron/netguard.cjs') as { isLocalHost(h: string): boolean }

describe('PC : images vers le réseau local refusées', () => {
  it('reconnaît les adresses locales', () => {
    for (const h of ['localhost', 'box.local', '127.0.0.1', '10.0.0.8', '192.168.1.1', '172.16.0.1', '172.31.255.1', '169.254.1.1', '0.0.0.0', '[::1]', 'fd12:3456::1', 'fe80::1', '100.64.0.1']) {
      expect(isLocalHost(h), h).toBe(true)
    }
  })
  it('laisse passer les adresses Internet', () => {
    for (const h of ['image.tmdb.org', 'fournisseur.example', '8.8.8.8', '172.32.0.1', '192.169.1.1', '2a00:1450::1']) {
      expect(isLocalHost(h), h).toBe(false)
    }
  })
})

describe('PC : adresses locales déguisées en IPv6', () => {
  it('IPv4 écrite en IPv6 (::ffff:…) reconnue, sous ses deux formes', () => {
    for (const h of ['[::ffff:192.168.0.1]', '::ffff:127.0.0.1', '[::ffff:c0a8:1]', '[::ffff:7f00:1]', '[::ffff:a00:8]']) {
      expect(isLocalHost(h), h).toBe(true)
    }
    for (const h of ['[::ffff:808:808]', '::ffff:8.8.8.8']) expect(isLocalHost(h), h).toBe(false)
  })
  it('NAT64, 6to4, multidiffusion et adresses réservées reconnus aussi', () => {
    for (const h of ['[64:ff9b::192.168.0.1]', '[64:ff9b::c0a8:1]', '[2002:c0a8:1::1]', '224.0.0.1', '255.255.255.255', '198.18.0.1']) {
      expect(isLocalHost(h), h).toBe(true)
    }
    for (const h of ['[64:ff9b::808:808]', '[2002:808:808::1]', '198.20.0.1', '223.255.255.1']) expect(isLocalHost(h), h).toBe(false)
  })
  it('vérifié sur l’adresse telle que l’écrit le navigateur', () => {
    expect(isLocalHost(new URL('http://[::ffff:192.168.0.1]/a.jpg').hostname)).toBe(true)
  })
})

const { guardedFetch } = nodeRequire('../../electron/netguard.cjs') as {
  guardedFetch(url: string, o: { allowed?: (h: string) => boolean; fetchFn: (u: string, o: unknown) => Promise<Response>; lookup: (h: string, o: unknown) => Promise<{ address: string }[]> }): Promise<Response | null>
}

describe('PC : téléchargement des affiches protégé', () => {
  const dns: Record<string, string> = { 'cdn.example': '93.184.216.34', 'evil.example': '93.184.216.35', '192-168-0-1.nip.io': '192.168.0.1' }
  const lookup = async (h: string) => (dns[h] ? [{ address: dns[h] }] : (() => { throw new Error('ENOTFOUND') })())
  const fetched: string[] = []
  const fetchFn = async (u: string) => {
    fetched.push(u)
    if (u.startsWith('http://evil.example')) return new Response(null, { status: 302, headers: { location: 'http://192.168.0.1/reboot' } })
    return new Response('img', { status: 200, headers: { 'content-type': 'image/png' } })
  }
  it('image Internet normale : téléchargée', async () => {
    expect((await guardedFetch('https://cdn.example/a.png', { fetchFn, lookup }))?.status).toBe(200)
  })
  it('redirection vers la box Internet : refusée avant toute requête vers elle', async () => {
    fetched.length = 0
    expect(await guardedFetch('http://evil.example/a.png', { fetchFn, lookup })).toBeNull()
    expect(fetched).toEqual(['http://evil.example/a.png'])
  })
  it('nom public qui pointe vers le réseau local, « localhost. » : refusés', async () => {
    expect(await guardedFetch('http://192-168-0-1.nip.io/a.png', { fetchFn, lookup })).toBeNull()
    expect(await guardedFetch('http://localhost./a.png', { fetchFn, lookup })).toBeNull()
    expect(isLocalHost('localhost.')).toBe(true)
  })
  it('serveur IPTV installé chez soi (profil enregistré) : autorisé', async () => {
    const r = await guardedFetch('http://192.168.1.20:8080/logo.png', { fetchFn, lookup, allowed: (h) => h === '192.168.1.20:8080' })
    expect(r?.status).toBe(200)
  })
})

import { isLocalHost as isLocalHostWeb } from '../../src/lib/netguard'

describe('tablette et box : même règle que le PC pour les adresses locales', () => {
  it('mêmes réponses que la version PC', () => {
    for (const h of ['localhost', 'localhost.', 'box.local', '127.0.0.1', '10.0.0.8', '192.168.1.1', '172.16.0.1', '169.254.1.1', '[::1]', 'fd12::1', '100.64.0.1', '[::ffff:c0a8:1]',
      'image.tmdb.org', '8.8.8.8', '172.32.0.1', '2a00:1450::1']) {
      expect(isLocalHostWeb(h), h).toBe(isLocalHost(h))
    }
  })
})
