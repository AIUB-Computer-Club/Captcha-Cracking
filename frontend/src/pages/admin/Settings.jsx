import { useEffect, useState } from 'react'
import { api, API_MODE, downloadText } from '../../api.js'
import { resetAll, exportJson, importJson } from '../../local/store.js'
import { usePoll } from '../../lib.js'
import { useAction } from './useAction.js'

export default function Settings({ isSuper = true }) {
  const { data: ov, reload } = usePoll('/admin.php?action=overview', 10000)
  const { busy, flash, run } = useAction(reload)
  const [teamCfg, setTeamCfg] = useState({ default_team_size: 3, team_prefix: 'CCP-' })
  const [pw, setPw] = useState({ current: '', next: '' })
  const pwAction = useAction()

  useEffect(() => {
    if (ov?.settings) {
      setTeamCfg({
        default_team_size: ov.settings.default_team_size ?? 3,
        team_prefix: ov.settings.team_prefix ?? 'CCP-',
      })
    }
  }, [ov?.settings?.default_team_size, ov?.settings?.team_prefix])

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="muted">Configure team defaults and organizer security.</p>
        </div>
      </div>
      <div className="settings-grid">
        {isSuper && (
          <form
            className="card"
            onSubmit={(e) => {
              e.preventDefault()
              run(() => api.post('/admin.php?action=settings', teamCfg), { success: 'Team defaults updated.' })
            }}
          >
            <h3>Team generation defaults</h3>
            <p className="muted small">
              Used when creating random teams and station login IDs (e.g. <code>CCP-01</code>). You can also change
              team size directly on the Teams page.
            </p>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <label className="field">
                <span className="field__label">Default team size</span>
                <input
                  type="number"
                  min="1"
                  max="15"
                  value={teamCfg.default_team_size}
                  onChange={(e) => setTeamCfg({ ...teamCfg, default_team_size: Number(e.target.value) })}
                  required
                />
              </label>
              <label className="field">
                <span className="field__label">Team ID prefix</span>
                <input
                  value={teamCfg.team_prefix}
                  onChange={(e) => setTeamCfg({ ...teamCfg, team_prefix: e.target.value })}
                  placeholder="CCP-"
                  maxLength={12}
                  required
                />
              </label>
            </div>
            {flash && <p className={`alert alert--${flash.type}`}>{flash.text}</p>}
            <button className="btn btn--primary btn--sm" disabled={busy}>
              Save defaults
            </button>
          </form>
        )}

        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault()
            pwAction
              .run(() => api.post('/auth.php?action=password', pw), { success: 'Organizer password changed.' })
              .then(() => setPw({ current: '', next: '' }))
          }}
        >
          <h3>Change organizer password</h3>
          <label className="field">
            <span className="field__label">Current password</span>
            <input
              type="password"
              value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })}
              autoComplete="current-password"
              required
            />
          </label>
          <label className="field">
            <span className="field__label">New password</span>
            <input
              type="password"
              value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })}
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>
          {pwAction.flash && <p className={`alert alert--${pwAction.flash.type}`}>{pwAction.flash.text}</p>}
          <button className="btn btn--primary btn--sm" disabled={pwAction.busy}>
            Update password
          </button>
        </form>
        <div className="card">
          <h3>Photo captcha credits</h3>
          <p className="muted small">
            Photo Grid captchas use images from the{' '}
            <a href="https://cocodataset.org" target="_blank" rel="noreferrer">
              COCO 2017 dataset
            </a>{' '}
            (originally from Flickr), limited to CC BY, CC BY-SA and no-known-restriction licences. Annotations: CC BY
            4.0. The full per-image credits list is in <code>CREDITS.txt</code> inside the photo pack on the server.
          </p>
        </div>
        {API_MODE === 'local' && <DemoData />}
      </div>
    </>
  )
}

function DemoData() {
  const [msg, setMsg] = useState(null)
  return (
    <div className="card">
      <h3>Local demo storage (this browser)</h3>
      <p className="muted small">
        Running in <strong>local preview mode</strong> (<code>VITE_API_MODE=local</code>). Production builds
        automatically switch to the PHP + MySQL backend.
      </p>
      <div className="btn-row">
        <button
          className="btn btn--ghost btn--sm"
          onClick={() =>
            downloadText(
              `captcha-portal-backup-${new Date().toISOString().slice(0, 10)}.json`,
              exportJson(),
              'application/json',
            )
          }
        >
          Download backup
        </button>
        <label className="btn btn--ghost btn--sm">
          Restore backup
          <input
            type="file"
            accept="application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) return
              try {
                importJson(await f.text())
                setMsg({ type: 'success', text: 'Backup restored. Reloading…' })
                setTimeout(() => window.location.reload(), 600)
              } catch (err) {
                setMsg({ type: 'error', text: err.message })
              }
            }}
          />
        </label>
        <button
          className="btn btn--danger btn--sm"
          onClick={() => {
            if (!window.confirm('Erase ALL demo participants, teams and results stored in this browser?')) return
            resetAll()
            window.location.reload()
          }}
        >
          Reset demo data
        </button>
      </div>
      {msg && <p className={`alert alert--${msg.type}`}>{msg.text}</p>}
    </div>
  )
}
