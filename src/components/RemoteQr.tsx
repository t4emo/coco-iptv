// Télécommande sur le téléphone (box TV) : QR code à scanner, proposé dès l'écran de connexion (on y tape
// l'adresse du serveur et les identifiants avec le clavier du téléphone), à chaque ouverture de l'app
// et dans les Réglages.
import { useEffect, useRef, useState } from 'react'
import { App as CapApp } from '@capacitor/app'
import { Smartphone } from 'lucide-react'
import { qrSvg, startRemote } from '../lib/remote'
import { setRemoteLaunchOpen, useRemoteEnabled } from '../lib/remoteState'
import { errMsg, isAndroid } from '../lib/api'
import { t, useT } from '../lib/i18n'
import { Spinner } from './ui'

const ASKED_KEY = 'nova.remoteAsked'
const asked = () => { try { return localStorage.getItem(ASKED_KEY) === '1' } catch { return false } }
const setAsked = () => { try { localStorage.setItem(ASKED_KEY, '1') } catch { /* simple confort */ } }
// une seule proposition par lancement de l'app : l'écran de connexion compte (il la propose déjà)
let offeredThisLaunch = false
/** Durée du petit QR code des ouvertures suivantes. */
export const LAUNCH_QR_MS = 15000

/** QR code de l'adresse (le code secret n'est pas affiché en clair). */
export function RemoteQrCode({ url, hint }: { url: string; hint: string }) {
  return (
    <div className="remote-qr">
      {/* QR code fabriqué ici (qrcode-generator), à partir de l'adresse donnée par la box */}
      <div className="qr" dangerouslySetInnerHTML={{ __html: qrSvg(url) }} />
      <div>
        <p className="small">{hint}</p>
        <p className="muted small mono">{url.replace(/\?k=.*/, '')}</p>
      </div>
    </div>
  )
}

/** Active la télécommande et donne son adresse ; message d'erreur traduit sinon. */
export async function remoteUrl(): Promise<string> {
  try { return await startRemote() }
  catch (e) { throw new Error(t(errMsg(e) === 'no-network' ? 'remote.noNetwork' : 'remote.failed')) }
}

/** Écran de connexion de la box : « Utiliser ton téléphone comme télécommande ? », puis le QR code. */
export function RemotePrompt() {
  useT()
  const [url, setUrl] = useState<string | null>(null)
  const [hidden, setHidden] = useState(asked())
  offeredThisLaunch = true
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // déjà activée lors d'un lancement précédent (l'état arrive parfois après l'affichage) : QR code directement
  const enabled = useRemoteEnabled()
  useEffect(() => { if (enabled && !url) remoteUrl().then(setUrl).catch(() => {}) }, [enabled]) // eslint-disable-line
  if (hidden && !url && !enabled) return null
  const yes = async () => {
    setBusy(true); setErr(''); setAsked()
    try { setUrl(await remoteUrl()) } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  return (
    <section className="remote-prompt">
      <h3><Smartphone size={20} />{t('remote.title')}</h3>
      {url
        ? <RemoteQrCode url={url} hint={t('remote.scanLogin')} />
        : <>
            <p className="muted small">{t('remote.ask')}</p>
            {err && <p className="form-error">{err}</p>}
            <div className="btn-row">
              <button type="button" className="btn primary" onClick={yes} disabled={busy}>{busy ? <Spinner size={16} /> : t('remote.yes')}</button>
              <button type="button" className="btn glass" onClick={() => { setAsked(); setHidden(true) }}>{t('remote.no')}</button>
            </div>
          </>}
    </section>
  )
}

/**
 * Ouverture de Coco IPTV sur la box : la première fois, « Utiliser ton téléphone comme télécommande ? » ;
 * les fois suivantes, si elle est activée, son QR code dans un coin pendant 15 s. Une touche de la
 * télécommande range le QR code (elle garde son effet habituel) ; Retour ferme la question.
 */
export function RemoteLaunch() {
  useT()
  const [mode, setMode] = useState<'ask' | 'qr' | null>(() => {
    if (offeredThisLaunch) return null
    offeredThisLaunch = true
    return asked() ? 'qr' : 'ask'
  })
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const enabled = useRemoteEnabled()
  const yesRef = useRef<HTMLButtonElement>(null)
  const close = () => setMode(null)
  const closeRef = useRef(close); closeRef.current = close

  // QR code des ouvertures suivantes : seulement si la télécommande est activée (l'état arrive après l'affichage)
  useEffect(() => { if (mode === 'qr' && enabled && !url) remoteUrl().then(setUrl).catch(close) }, [mode, enabled]) // eslint-disable-line
  // affiché : un délai le range, puis une touche (sans bloquer son effet habituel)
  useEffect(() => {
    if (mode !== 'qr' || !url) return
    const timer = setTimeout(close, LAUNCH_QR_MS)
    const onKey = () => close()
    window.addEventListener('keydown', onKey, true)
    return () => { clearTimeout(timer); window.removeEventListener('keydown', onKey, true) }
  }, [mode, url])
  // question : la sélection va sur « Oui » ; Retour / Échap la ferment (elle reviendra à la prochaine ouverture)
  useEffect(() => {
    if (mode !== 'ask') return
    yesRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') { e.preventDefault(); e.stopImmediatePropagation(); close() }
    }
    window.addEventListener('keydown', onKey, true)
    const sub = isAndroid ? CapApp.addListener('backButton', () => { setTimeout(() => closeRef.current(), 0) }) : null
    return () => { window.removeEventListener('keydown', onKey, true); sub?.then((h) => h.remove()) }
  }, [mode])
  // QR code obtenu après « Oui » : comme les fois suivantes, il se range seul
  const open = mode === 'ask' || (mode === 'qr' && !!url)
  useEffect(() => { setRemoteLaunchOpen(mode === 'ask'); return () => setRemoteLaunchOpen(false) }, [mode])
  if (!open) return null

  const yes = async () => {
    setBusy(true); setErr(''); setAsked()
    try { setUrl(await remoteUrl()); setMode('qr') } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  if (mode === 'qr') return (
    <aside className="remote-launch" aria-label={t('remote.title')}>
      <RemoteQrCode url={url!} hint={t('remote.scanLaunch')} />
    </aside>
  )
  return (
    <aside className="remote-launch ask" role="dialog" aria-label={t('remote.title')}>
      <h3><Smartphone size={20} />{t('remote.title')}</h3>
      <p className="muted small">{t('remote.askLaunch')}</p>
      {err && <p className="form-error">{err}</p>}
      <div className="btn-row">
        <button ref={yesRef} type="button" className="btn primary" onClick={yes} disabled={busy}>{busy ? <Spinner size={16} /> : t('remote.yes')}</button>
        <button type="button" className="btn glass" onClick={() => { setAsked(); close() }}>{t('remote.no')}</button>
      </div>
    </aside>
  )
}
