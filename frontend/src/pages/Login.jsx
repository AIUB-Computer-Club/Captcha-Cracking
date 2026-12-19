import { useState } from 'react'
import { api, API_MODE } from '../api.js'
import { jarvisLogo, accLogo, aiubLogo } from '../components/Brand.jsx'
import Icon from '../components/Icon.jsx'

export default function Login({ onAuth }) {
  const [mode, setMode] = useState('team') // 'team' | 'admin'
  const [f, setF] = useState({ identifier: '', password: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const endpoint = mode === 'team' ? '/auth.php?action=team-login' : '/auth.php?action=admin-login'
      const body =
        mode === 'team'
          ? { team_code: f.identifier, password: f.password }
          : { username: f.identifier, password: f.password }
      const { user } = await api.post(endpoint, body)
      onAuth(user)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <div className="auth__art" aria-hidden="true">
        <div className="auth__grid" />
        <div className="auth__logo">
          <img src={jarvisLogo} alt="" />
        </div>
        <div className="auth__partners">
          <img src={aiubLogo} alt="" />
          <img src={accLogo} alt="" />
        </div>
      </div>

      <div className="auth__panel">
        <form className="auth__card" onSubmit={submit}>
          <span className="kicker">
            {mode === 'team' ? 'Participant station · 1 device per team' : 'Organizer portal'}
          </span>
          <h1>
            Captcha <span className="text-grad">Cracking</span>
          </h1>
          <p className="muted">
            {mode === 'team'
              ? 'Log in together on your team’s assigned device using your Team ID and password.'
              : 'Sign in to manage Forminator registrations, random teams, and live rounds.'}
          </p>

          <label className="field">
            <span className="field__label">{mode === 'team' ? 'Team ID' : 'Organizer Username'}</span>
            <input
              value={f.identifier}
              onChange={set('identifier')}
              placeholder={mode === 'team' ? 'CCP-01' : 'admin'}
              autoComplete="username"
              required
              autoFocus
            />
          </label>

          <label className="field">
            <span className="field__label">Password</span>
            <input
              type="password"
              value={f.password}
              onChange={set('password')}
              autoComplete="current-password"
              required
            />
          </label>

          {mode === 'team' && (
            <p className="muted tiny" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="lock" size={14} /> First login binds your team to this device. A second device cannot log in
              unless an organizer unlocks it.
            </p>
          )}

          {error && (
            <p className="alert alert--error" role="alert">
              {error}
            </p>
          )}

          <button className="btn btn--primary btn--block" disabled={busy}>
            {busy ? 'Signing in…' : mode === 'team' ? 'Enter Team Arena' : 'Open Control Room'}
          </button>

          {API_MODE === 'local' && (
            <p className="alert alert--warn small">
              Local preview mode — Organizer login: <code>admin</code> / <code>admin123</code> · Demo team:{' '}
              <code>CCP-01</code> / <code>team01</code>
            </p>
          )}

          <p className="auth__switch">
            {mode === 'team' ? 'Event organizer?' : 'Playing in a team?'}{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                setMode(mode === 'team' ? 'admin' : 'team')
                setF({ identifier: '', password: '' })
                setError('')
              }}
            >
              {mode === 'team' ? 'Organizer login' : 'Team station login'}
            </button>
          </p>
        </form>
      </div>
    </div>
  )
}
