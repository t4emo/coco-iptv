// adresse du réseau local (box, imprimante…) : une affiche « piégée » ne doit pas pouvoir y envoyer de requête
function isLocalHost(host) {
  // « localhost. » (point final) désigne la même machine que « localhost »
  let h = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  // adresse IPv4 écrite en IPv6 (« ::ffff:192.168.0.1 », que l'analyseur d'adresses réécrit « ::ffff:c0a8:1 »)
  // (aussi NAT64 « 64:ff9b::… » et 6to4 « 2002:c0a8:0001:: », qui peuvent cacher une adresse IPv4 locale)
  const mapped = h.match(/^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/)
    || h.match(/^2002:()([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/)
  if (mapped) {
    if (mapped[1]) h = mapped[1]
    else { const a = parseInt(mapped[2], 16), b = parseInt(mapped[3], 16); h = `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}` }
  }
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '0.0.0.0' || h === '::' || h === '::1') return true
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    // … et multidiffusion / réservé (224 et plus, dont 255.255.255.255), bancs de test 198.18.0.0/15
    return a === 127 || a === 10 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
      || a >= 224 || (a === 198 && (b === 18 || b === 19))
  }
  return /^(fc|fd|fe8|fe9|fea|feb)[0-9a-f]*:/.test(h)
}

/**
 * Télécharge une image d'Internet sans jamais toucher le réseau local : chaque étape d'une redirection est
 * vérifiée, et l'adresse réelle du nom (DNS) aussi (« 192-168-0-1.nip.io » pointe vers la box Internet).
 * `allowed` : hôtes autorisés malgré tout (serveur IPTV d'un profil installé chez soi). Renvoie null si refusé.
 * `headers` : en-têtes envoyés à chaque étape (téléchargements : reprise avec « Range »).
 */
async function guardedFetch(url, { allowed = () => false, fetchFn = fetch, lookup = require('node:dns').promises.lookup, signal, headers } = {}) {
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (!allowed(u.host)) {
      const name = u.hostname.replace(/^\[|\]$/g, '')
      if (isLocalHost(name)) return null
      let addrs = []
      try { addrs = await lookup(name, { all: true }) } catch { return null }
      if (addrs.some((a) => isLocalHost(a.address))) return null
    }
    const res = await fetchFn(url, { redirect: 'manual', signal, ...(headers ? { headers } : {}) })
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (!loc) return res
    try { await res.body?.cancel() } catch {}
    url = new URL(loc, url).href
  }
  return null // trop de redirections
}

module.exports = { isLocalHost, guardedFetch }
