import { Bookmark, Clapperboard, Home, Search, Settings, Tv, Library } from 'lucide-react'
import { useApp, useStack } from '../lib/state'
import { useT, type TKey } from '../lib/i18n'
import type { Route } from '../types'

// short : nom plus court pour les onglets en bas de l'écran d'un natel (data-short, affiché par styles.css)
const ITEMS: { route: Route; label: TKey; short?: TKey; icon: typeof Home; match: Route['name'][] }[] = [
  { route: { name: 'search' }, label: 'nav.search', short: 'nav.searchShort', icon: Search, match: ['search'] },
  { route: { name: 'home' }, label: 'nav.home', icon: Home, match: ['home'] },
  { route: { name: 'live' }, label: 'nav.live', short: 'nav.liveShort', icon: Tv, match: ['live'] },
  { route: { name: 'movies' }, label: 'nav.movies', icon: Clapperboard, match: ['movies', 'movie'] },
  { route: { name: 'series' }, label: 'nav.series', icon: Library, match: ['series', 'show'] },
  { route: { name: 'mylist' }, label: 'nav.mylist', icon: Bookmark, match: ['mylist'] },
]

export function Sidebar() {
  const { root, account } = useApp()
  const stack = useStack()
  const t = useT()
  const base = stack[0].name
  const active = (m: Route['name'][]) => m.includes(base)
  return (
    <nav className="sidebar" data-nav-group="">
      <div className="brand" title="Coco IPTV">
        <div className="brand-mark">C</div>
      </div>
      <div className="nav-items">
        {ITEMS.map(({ route, label, short, icon: Icon, match }) => (
          <button key={label} className={`nav-item ${active(match) ? 'active' : ''}`} data-tab={route.name} data-nav-current={active(match) || undefined}
            onClick={() => root(route)}>
            <Icon size={21} strokeWidth={1.8} />
            <span data-short={t(short ?? label)}>{t(label)}</span>
          </button>
        ))}
      </div>
      <div className="nav-bottom">
        <button className={`nav-item ${base === 'settings' ? 'active' : ''}`} data-tab="settings" data-nav-current={base === 'settings' || undefined}
          onClick={() => root({ name: 'settings' })}>
          <Settings size={21} strokeWidth={1.8} />
          <span data-short={t('nav.settings')}>{t('nav.settings')}</span>
        </button>
        <div className="avatar" title={account.name}>{account.name.slice(0, 1).toUpperCase()}</div>
      </div>
    </nav>
  )
}
