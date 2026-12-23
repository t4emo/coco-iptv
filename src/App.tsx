import { memo, useCallback, useEffect, useState } from 'react'
import { api, errMsg } from './lib/api'
import { AppProvider, catalogAtKey, loadCatalog, useApp, useStack } from './lib/state'
import { t, useT } from './lib/i18n'
import { Sidebar, underBar } from './components/Sidebar'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Loading, Login } from './screens/Login'
import { Home } from './screens/Home'
import { Live } from './screens/Live'
import { Browse } from './screens/Browse'
import { MovieDetail, SeriesDetail } from './screens/Details'
import { MyList, Search, SettingsScreen } from './screens/Other'
import { CompanyScreen, PersonScreen } from './screens/People'
import { DownloadsScreen } from './screens/Downloads'
import { RemoteLaunch } from './components/RemoteQr'
import { ServerBanner } from './components/ServerBanner'
import { remoteAvailable } from './lib/remote'
import type { Account, Catalog, Route, UserInfo } from './types'

type Phase =
  | { name: 'boot' }
  | { name: 'login'; accounts: Account[] }
  | { name: 'loading'; account: Account; step: string; done: number }
  | { name: 'ready'; account: Account; userInfo: UserInfo | null; catalog: Catalog }
  | { name: 'error'; account: Account; message: string }

export default function App() {
  const [phase, setPhase] = useState<Phase>({ name: 'boot' })
  useT()

  const toLogin = useCallback(async () => setPhase({ name: 'login', accounts: await api.accounts.list() }), [])
  const open = useCallback(async (account: Account, userInfo: UserInfo | null) => {
    setPhase({ name: 'loading', account, step: t('app.connecting'), done: 0 })
    try {
      const catalog = await loadCatalog(account.id, false, (step, done) => setPhase((p) => (p.name === 'loading' ? { ...p, step, done } : p)))
      await api.store.set('lastAccount', account.id)
      // première connexion de ce profil : le catalogue vient d'être téléchargé (pas d'actualisation en double)
      if (userInfo && (await api.store.get(catalogAtKey(account.id))) == null) await api.store.set(catalogAtKey(account.id), Date.now())
      setPhase({ name: 'ready', account, userInfo, catalog })
    } catch (e) {
      setPhase({ name: 'error', account, message: errMsg(e) })
    }
  }, [])

  useEffect(() => {
    (async () => {
      // profils illisibles (fichier abîmé…) : écran de connexion plutôt qu'un écran vide pour toujours
      let accounts: Account[] = []
      let last: string | null = null
      try { accounts = await api.accounts.list(); last = await api.store.get<string>('lastAccount') } catch { /* écran de connexion */ }
      const a = accounts.find((x) => x.id === last) || (accounts.length === 1 ? accounts[0] : null)
      if (a) open(a, null)
      else setPhase({ name: 'login', accounts })
    })()
  }, [open])

  switch (phase.name) {
    // pas d'écran noir pendant que les profils se lisent : le chargement s'affiche tout de suite
    case 'boot': return <Loading step="" done={0} total={6} />
    case 'login': return <Login accounts={phase.accounts} onReady={open} onRemoved={toLogin} />
    case 'loading': return <Loading step={phase.step} done={phase.done} total={6} />
    case 'error': return (
      <div className="loading-screen">
        <div className="drag-strip" />
        <div className="brand-mark big">C</div>
        <h2>{t('app.loadError')}</h2>
        <p className="muted">{phase.message}</p>
        <div className="btn-row">
          <button className="btn primary" onClick={() => open(phase.account, null)}>{t('common.retry')}</button>
          <button className="btn glass" onClick={toLogin}>{t('common.switchProfile')}</button>
        </div>
      </div>
    )
    case 'ready': return (
      <AppProvider key={phase.account.id} account={phase.account} userInfo={phase.userInfo} catalog={phase.catalog}
        onLogout={async () => { await api.store.set('lastAccount', null); toLogin() }}>
        <Shell />
      </AppProvider>
    )
  }
}

function Shell() {
  const stack = useStack()
  const { root } = useApp()
  return (
    <div className="shell">
      <div className="drag-strip" />
      <Sidebar />
      <main className="content">
        <ServerBanner />
        {/* les écrans précédents restent montés (cachés) pour garder leur défilement au retour */}
        {stack.map((r, i) => (
          <div key={`${i}-${r.name}`} className={underBar(r) ? 'screen full' : 'screen'} hidden={i !== stack.length - 1}>
            <ErrorBoundary onHome={() => root({ name: 'home' })}><Screen route={r} /></ErrorBoundary>
          </div>
        ))}
      </main>
      {/* box TV : télécommande sur le téléphone proposée à l'ouverture (question, puis petit QR code) */}
      {remoteAvailable && <RemoteLaunch />}
    </div>
  )
}

// un écran n'est redessiné que si sa propre route change (pas à chaque changement d'écran)
const Screen = memo(function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'home': return <Home />
    case 'live': return <Live initialCategory={route.categoryId} />
    case 'movies': return <Browse kind="movies" initialCategory={route.categoryId} />
    case 'series': return <Browse kind="series" initialCategory={route.categoryId} />
    case 'movie': return <MovieDetail id={route.id} />
    case 'show': return <SeriesDetail id={route.id} />
    case 'search': return <Search />
    case 'mylist': return <MyList />
    case 'downloads': return <DownloadsScreen />
    case 'settings': return <SettingsScreen />
    case 'person': return <PersonScreen id={route.id} query={route.query} />
    case 'company': return <CompanyScreen id={route.id} label={route.label} />
  }
})
