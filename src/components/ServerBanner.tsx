// Serveur IPTV coupé : bandeau en haut de l'écran, avec « Réessayer ». Le catalogue gardé reste visible derrière ;
// le bandeau disparaît seul quand le serveur répond de nouveau (vérifié toutes les 2 minutes, lib/state.tsx).
import { RefreshCw, WifiOff } from 'lucide-react'
import { useApp } from '../lib/state'
import { t, useT } from '../lib/i18n'
import { Spinner } from './ui'

export function ServerBanner() {
  const { server, checkServer } = useApp()
  useT()
  // affiché quand le serveur est coupé, et pendant la nouvelle vérification lancée depuis le bandeau
  if (server.status === 'ok' || (server.status === 'checking' && !server.error)) return null
  const busy = server.status === 'checking'
  return (
    <div className="server-banner" role="alert">
      <WifiOff size={20} />
      <div className="server-banner-text">
        <b>{t(server.refused ? 'server.refused' : 'server.down')}</b>
        <span className="muted small">{t(server.refused ? 'server.refusedHint' : 'server.downHint')}</span>
      </div>
      <button className="btn glass small" onClick={() => void checkServer()} disabled={busy}>
        {busy ? <Spinner size={14} /> : <RefreshCw size={15} />}{t('common.retry')}
      </button>
    </div>
  )
}
