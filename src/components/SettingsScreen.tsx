import { useState, type FormEvent } from 'react'
import { track } from '../analytics'
import { oauthEnabled, startOAuth } from '../oauth'
import type { Workspace } from '../types'
import { connectWorkspace, forgetAll, isRemembered, removeWorkspace, setRemembered } from '../workspaces'

// Connect/disconnect Linear workspaces. Doubles as onboarding when no
// workspace is connected yet.
export function SettingsScreen({
  workspaces,
  onChanged,
  initialError,
}: {
  workspaces: Workspace[]
  onChanged: () => void
  initialError: string | null
}) {
  const [apiKey, setApiKey] = useState('')
  const [label, setLabel] = useState('')
  const [remember, setRemember] = useState(isRemembered)
  const [error, setError] = useState<string | null>(initialError)
  const [busy, setBusy] = useState(false)

  async function add(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await connectWorkspace(apiKey, label)
      track('workspace-connected', { location: 'settings' })
      setApiKey('')
      setLabel('')
      onChanged()
    } catch (err) {
      track('workspace-connect-failed', { location: 'settings' })
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function connectWithLinear() {
    setError(null)
    track('oauth-started', { location: 'settings' })
    try {
      await startOAuth()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  // Run a storage change, then sync the UI with what was actually stored.
  function change(action: () => void) {
    setError(null)
    try {
      action()
    } catch (err) {
      setError((err as Error).message)
    }
    setRemember(isRemembered())
    onChanged()
  }

  function remove(w: Workspace) {
    if (!confirm(`Disconnect ${w.organization.name}? Its access will be removed from this browser.`)) return
    change(() => removeWorkspace(w.organization.id))
    track('workspace-disconnected', { total: workspaces.length - 1 })
  }

  function forget() {
    if (!confirm('Disconnect every workspace and remove their keys from this browser?')) return
    change(forgetAll)
    track('keys-forgotten')
  }

  return (
    <div className="settings">
      <section className="settings-section">
        <h2>Linear workspaces</h2>
        <p className="muted">
          {oauthEnabled && 'Connect each workspace with Linear, or paste a personal API key instead. '}
          API keys are scoped to a single workspace, so you need one for each. Create them at{' '}
          <a className="link" href="https://linear.app/settings/account/security" target="_blank" rel="noreferrer">
            Settings → Security &amp; access → Personal API keys
          </a>
          . Read permission is all it needs.
        </p>

        {workspaces.length > 0 && (
          <ul className="ws-list">
            {workspaces.map((w) => (
              <li key={w.organization.id}>
                {w.organization.logoUrl ? (
                  <img className="ws-logo" src={w.organization.logoUrl} alt="" />
                ) : (
                  <span className="ws-logo" />
                )}
                <span>{w.organization.name}</span>
                <span className="faint">
                  {w.label ? `${w.label} · ` : ''}{w.apiKey ? `key …${w.apiKey.slice(-4)}` : 'connected with Linear'}
                </span>
                <span className="spacer" />
                <button className="btn btn-ghost" onClick={() => remove(w)}>
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        )}

        {oauthEnabled && (
          <button className="btn btn-primary connect-linear" onClick={connectWithLinear}>
            Connect with Linear
          </button>
        )}
        <form className="form form-row" onSubmit={add}>
          <input
            className="input"
            type="password"
            required
            autoComplete="off"
            aria-label="Linear API key"
            placeholder="lin_api_…"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <input
            className="input input-narrow"
            aria-label="Label"
            placeholder="Label (optional)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <button className={`btn ${oauthEnabled ? '' : 'btn-primary'}`} type="submit" disabled={busy}>
            {busy ? 'Connecting…' : oauthEnabled ? 'Use API key' : 'Connect workspace'}
          </button>
        </form>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </section>

      <section className="settings-section">
        <h2>Where your access is kept</h2>
        <p className="muted">
          Your keys, access tokens and issues go straight between this browser and Linear, never
          through our server. Workspaces are forgotten when you close this tab, unless you ask to
          remember them.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => {
              const next = e.target.checked
              change(() => setRemembered(next))
            }}
          />
          Remember my workspaces on this device
        </label>
        {workspaces.length > 0 && (
          <button className="btn" onClick={forget}>
            Forget all workspaces
          </button>
        )}
      </section>
    </div>
  )
}
