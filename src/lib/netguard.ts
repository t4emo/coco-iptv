// Adresse du réseau local (box Internet, imprimante…) : une affiche « piégée » venue du serveur IPTV ne doit pas
// pouvoir y envoyer de requête depuis la tablette ou la box. Même règle que electron/netguard.cjs (PC).
export function isLocalHost(host: string): boolean {
  let h = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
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
