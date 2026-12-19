import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api.js'
import Icon from '../../components/Icon.jsx'
import { useAction } from './useAction.js'

const EMPTY = { username: '', name: '', admin_role: 'operator', password: '' }

export default function Organizers({ currentUser }) {
  const [organizers, setOrganizers] = useState(null)
  const [editing, setEditing] = useState(null)

  const load = useCallback(() => api.get('/admin.php?action=organizers').then(setOrganizers), [])
  useEffect(() => {
    load()
  }, [load])
  const { busy, flash, setFlash, run } = useAction(load)

  if (!organizers) return <div className="loader" />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Organizers</h1>
          <p className="muted">
            Manage <strong>Super Admins</strong> (full control) and <strong>Moderators</strong> (floor support: unlock
            devices, reset team passwords, extend round time).
          </p>
        </div>
        <div className="page-head__actions">
          <button className="btn btn--primary btn--sm" onClick={() => setEditing('new')}>
            <Icon name="plus" size={16} /> Add organizer
          </button>
        </div>
      </div>

      {flash && <p className={`alert alert--${flash.type}`}>{flash.text}</p>}

      <div className="card">
        <div className="table-wrap">
          <table className="table table--cards">
            <thead>
              <tr>
                <th>Name</th>
                <th>Username</th>
                <th>Role</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {organizers.map((o) => {
                const isMe = o.id === currentUser.id
                return (
                  <tr key={o.id}>
                    <td>
                      <strong>{o.name}</strong>
                      {isMe && <span className="tag tag--admin">you</span>}
                    </td>
                    <td className="mono" data-label="Username">
                      {o.username}
                    </td>
                    <td data-label="Role">
                      <span className={`badge ${o.admin_role === 'super' ? 'badge--live' : 'badge--ended'}`}>
                        {o.admin_role === 'super' ? 'Super Admin' : 'Moderator'}
                      </span>
                    </td>
                    <td className="row-actions">
                      <button
                        className="icon-btn"
                        title="Edit"
                        aria-label={`Edit ${o.name}`}
                        onClick={() => setEditing(o)}
                      >
                        <Icon name="edit" size={16} />
                      </button>
                      {!isMe && (
                        <button
                          className="icon-btn icon-btn--danger"
                          title="Delete"
                          aria-label={`Delete ${o.name}`}
                          disabled={busy}
                          onClick={() =>
                            run(() => api.post('/admin.php?action=organizer-delete', { id: o.id }), {
                              confirm: `Delete organizer ${o.name} (${o.username})?`,
                              success: `${o.name} removed.`,
                            })
                          }
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <OrganizerModal
          organizer={editing === 'new' ? null : editing}
          isMe={editing !== 'new' && editing.id === currentUser.id}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null)
            setFlash({ type: 'success', text })
            load()
          }}
        />
      )}
    </>
  )
}

function OrganizerModal({ organizer, isMe, onClose, onSaved }) {
  const [f, setF] = useState(
    organizer
      ? { username: organizer.username, name: organizer.name, admin_role: organizer.admin_role, password: '' }
      : EMPTY,
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (organizer) {
        const body = { id: organizer.id, name: f.name, admin_role: f.admin_role }
        if (f.password) body.password = f.password
        await api.post('/admin.php?action=organizer-update', body)
      } else {
        await api.post('/admin.php?action=organizer-create', f)
      }
      onSaved(organizer ? `${f.name} updated.` : `Organizer ${f.name} created.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label={organizer ? `Edit ${organizer.name}` : 'Add organizer'}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal__box">
        <div className="card__head">
          <h3>{organizer ? `Edit ${organizer.name}` : 'Add organizer'}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        <form onSubmit={save} className="form-grid">
          <label className="field field--wide">
            <span className="field__label">Display name</span>
            <input value={f.name} onChange={set('name')} required autoFocus />
          </label>
          {!organizer && (
            <label className="field">
              <span className="field__label">Username</span>
              <input value={f.username} onChange={set('username')} placeholder="mod_tahmid" required />
            </label>
          )}
          <label className="field">
            <span className="field__label">Role</span>
            <select value={f.admin_role} onChange={set('admin_role')} disabled={isMe}>
              <option value="operator">Moderator (Floor Support)</option>
              <option value="super">Super Admin (Full Control)</option>
            </select>
          </label>
          <label className="field field--wide">
            <span className="field__label">{organizer ? 'New password (optional)' : 'Password'}</span>
            <input
              type="password"
              value={f.password}
              onChange={set('password')}
              required={!organizer}
              minLength={6}
              placeholder={organizer ? 'Leave blank to keep existing' : 'At least 6 characters'}
            />
          </label>
          {error && <p className="alert alert--error field--wide">{error}</p>}
          <div className="field--wide modal__actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn--primary btn--sm" disabled={busy}>
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
