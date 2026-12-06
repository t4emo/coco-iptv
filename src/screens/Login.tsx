import { useState } from 'react'
import { ArrowRight, Eye, EyeOff, Link2, Plus, Server, ShieldCheck, Trash2, User, X } from 'lucide-react'
import { api, errMsg, isDemo } from '../lib/api'
import { parseXtreamLink } from '../lib/utils'
import { Spinner } from '../components/ui'
import { t, tr, useT } from '../lib/i18n'
import { remoteAvailable } from '../lib/remote'
import { RemotePrompt } from '../components/RemoteQr'
import type { Account, UserInfo } from '../types'
import logo from '../../build/icon.svg'

export function Login({ accounts, onReady, onRemoved }: { accounts: Account[]; onReady(a: Account, u: UserInfo | null): void; onRemoved(): void }) {
  const [adding, setAdding] = useState(accounts.length === 0)
  useT()
  return (
    <div className="login">
      <div className="login-bg"><div className="orb a" /><div className="orb b" /><div className="orb c" /></div>
      <div className="drag-strip" />
      <div className="login-inner">
        <div className="login-brand">
          <div className="brand-mark big">C</div>
          <h1>Coco<span>IPTV</span></h1>
        </div>
        {/* plus aucun profil (le dernier vient d'être supprimé) : directement le formulaire */}
        {adding || accounts.length === 0
          ? <div className="login-row">
              <AccountForm onCancel={accounts.length ? () => setAdding(false) : undefined} onReady={onReady} />
              {/* box TV : taper l'adresse et les identifiants avec le téléphone */}
              {remoteAvailable && <RemotePrompt />}
            </div>
          : <Profiles accounts={accounts} onPick={(a) => onReady(a, null)} onAdd={() => setAdding(true)} onRemoved={onRemoved} />}
        {isDemo && <p className="login-note">{tr('login.demoNote', { server: <code>http://localhost:8787</code> })}</p>}
      </div>
    </div>
  )
}

function Profiles({ accounts, onPick, onAdd, onRemoved }: { accounts: Account[]; onPick(a: Account): void; onAdd(): void; onRemoved(): void }) {
  const [edit, setEdit] = useState(false)
  useT()
  return (
    <div className="profiles">
      <h2>{t('login.whoIsWatching')}</h2>
      <div className="profile-list">
        {accounts.map((a) => (
          <div key={a.id} className="profile">
            {/* en mode « Gérer », toute la vignette supprime : atteignable à la télécommande comme au doigt */}
            <button className="profile-avatar" aria-label={edit ? t('login.removeAria', { name: a.name }) : a.name} onClick={async () => {
              if (!edit) return onPick(a)
              if (confirm(t('login.removeConfirm', { name: a.name }))) { await api.accounts.remove(a.id); onRemoved() }
            }}>
              {a.name.slice(0, 1).toUpperCase()}
              {edit && <span className="profile-del" aria-hidden="true"><Trash2 size={22} /></span>}
            </button>
            <div className="profile-name">{a.name}</div>
            <div className="profile-host">{new URL(a.server).hostname}</div>
          </div>
        ))}
        <div className="profile">
          <button className="profile-avatar add" onClick={onAdd} aria-label={t('login.add')}><Plus size={34} /></button>
          <div className="profile-name">{t('login.add')}</div>
        </div>
      </div>
      <button className="btn ghost small" onClick={() => setEdit(!edit)}>{edit ? t('login.done') : t('login.manage')}</button>
    </div>
  )
}

function AccountForm({ onCancel, onReady }: { onCancel?: () => void; onReady(a: Account, u: UserInfo | null): void }) {
  const [tab, setTab] = useState<'xtream' | 'link'>('xtream')
  useT()
  const [form, setForm] = useState({ name: '', server: isDemo ? 'http://localhost:8787' : '', username: '', password: '' })
  const [link, setLink] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    let data = form
    if (tab === 'link') {
      const parsed = parseXtreamLink(link)
      if (!parsed) return setError(t('login.errLink'))
      data = { ...form, ...parsed }
    }
    if (!data.server || !data.username || !data.password) return setError(t('login.errFields'))
    setBusy(true)
    try {
      const { account, userInfo } = await api.accounts.login(data)
      onReady(account, userInfo)
    } catch (err) {
      setError(errMsg(err))
    } finally { setBusy(false) }
  }

  return (
    <form className="login-card" onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel() } }}>
      {onCancel && <button type="button" className="icon-btn close" onClick={onCancel} aria-label={t('common.close')}><X size={18} /></button>}
      <h2>{t('login.title')}</h2>
      <p className="muted">{t('login.intro')}</p>
      <div className="seg">
        <button type="button" className={tab === 'xtream' ? 'on' : ''} onClick={() => setTab('xtream')}><Server size={15} />Xtream Codes</button>
        <button type="button" className={tab === 'link' ? 'on' : ''} onClick={() => setTab('link')}><Link2 size={15} />{t('login.tabLink')}</button>
      </div>
      {tab === 'xtream' ? (
        <>
          <label className="field"><span>{t('login.server')}</span>
            <input value={form.server} onChange={set('server')} placeholder={t('login.serverPlaceholder')} autoFocus spellCheck={false} />
          </label>
          {/^\s*(http:\/\/|[^:/\s]+(:\d+)?(\/|\s*$))/i.test(form.server) && form.server.trim() !== '' && (
            <p className="small warn http-warning">{t('login.httpWarning')}</p>
          )}
          <div className="field-row">
            <label className="field"><span>{t('login.username')}</span>
              <input value={form.username} onChange={set('username')} autoComplete="off" spellCheck={false} />
            </label>
            <label className="field"><span>{t('login.password')}</span>
              <div className="pw">
                <input type={show ? 'text' : 'password'} value={form.password} onChange={set('password')} autoComplete="off" />
                <button type="button" className="icon-btn" onClick={() => setShow(!show)} aria-label={t('login.showPassword')}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
            </label>
          </div>
        </>
      ) : (
        <label className="field"><span>{t('login.linkLabel')}</span>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder={t('login.linkPlaceholder')} autoFocus spellCheck={false} />
          <small>{t('login.linkHint')}</small>
        </label>
      )}
      <label className="field"><span>{t('login.profileName')} <em>{t('login.optional')}</em></span>
        <div className="with-icon"><User size={16} /><input value={form.name} onChange={set('name')} placeholder={t('login.profilePlaceholder')} maxLength={40} /></div>
      </label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="btn primary wide" disabled={busy}>
        {busy ? <Spinner size={18} /> : <>{t('login.submit')} <ArrowRight size={18} /></>}
      </button>
      <div className="secure-note"><ShieldCheck size={14} />{t('login.secure')}</div>
    </form>
  )
}

/** Écran de chargement : même logo, même nom et même lueur brune que l'écran de démarrage d'Android et de l'iPad. */
export function Loading({ step, done, total }: { step: string; done: number; total: number }) {
  return (
    <div className="loading-screen">
      <div className="drag-strip" />
      <div className="loading-brand">
        <img className="loading-logo" src={logo} alt="" />
        <div className="loading-name">Coco <span>IPTV</span></div>
      </div>
      <div className="loading-bar"><div style={{ width: `${Math.max(4, (done / total) * 100)}%` }} /></div>
      <p className="loading-step">{step}</p>
    </div>
  )
}
