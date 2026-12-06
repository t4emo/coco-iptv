// Une erreur pendant l'affichage d'un écran (donnée inattendue du serveur IPTV…) ne doit pas laisser un écran
// noir : un message s'affiche, avec « Réessayer » et « Accueil ».
import { Component, type ReactNode } from 'react'
import { t } from '../lib/i18n'

export class ErrorBoundary extends Component<{ children: ReactNode; onHome?: () => void }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }

  componentDidCatch(e: unknown) { console.error('Coco IPTV screen error', e) }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="error-screen" role="alert">
        <h2>{t('app.screenError')}</h2>
        <div className="btn-row">
          <button className="btn primary" onClick={() => this.setState({ failed: false })}>{t('common.retry')}</button>
          {this.props.onHome && <button className="btn glass" onClick={() => { this.setState({ failed: false }); this.props.onHome?.() }}>{t('nav.home')}</button>}
        </div>
      </div>
    )
  }
}
