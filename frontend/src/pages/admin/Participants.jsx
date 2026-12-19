import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../api.js'
import Icon from '../../components/Icon.jsx'
import { parseForminatorCsv } from '../../utils/forminatorCsv.js'
import { useAction } from './useAction.js'

const EMPTY = { student_id: '', name: '', email: '', phone: '', department: '' }
const REMOVED_KEY = 'ccp_removed_participants'

function readRemoved() {
  try {
    const raw = localStorage.getItem(REMOVED_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function writeRemoved(list) {
  try {
    localStorage.setItem(REMOVED_KEY, JSON.stringify(list))
  } catch {
    // ignore
  }
}

export default function Participants({ isSuper = true }) {
  const [participants, setParticipants] = useState(null)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState(null) // participant object or 'new'
  const [viewingExtra, setViewingExtra] = useState(null)
  const [importing, setImporting] = useState(false)
  const [removedList, setRemovedList] = useState(() => readRemoved())
  const [showRemoved, setShowRemoved] = useState(false)

  const recordRemoved = (items) => {
    if (!items?.length) return
    setRemovedList((prev) => {
      const next = [...items, ...prev].slice(0, 200)
      writeRemoved(next)
      return next
    })
  }

  const clearRemoved = () => {
    setRemovedList([])
    setShowRemoved(false)
    localStorage.removeItem(REMOVED_KEY)
  }

  const load = useCallback(() => api.get('/admin.php?action=participants').then(setParticipants), [])
  useEffect(() => {
    load()
  }, [load])
  const { busy, flash, setFlash, run } = useAction(load)

  if (!participants) return <div className="loader" />
  const term = q.trim().toLowerCase()
  const unassignedCount = participants.filter((u) => !u.team_id).length
  const list = participants.filter(
    (u) =>
      !term ||
      [u.name, u.student_id, u.email, u.phone, u.department, u.team_name, u.team_code].some((v) =>
        String(v ?? '')
          .toLowerCase()
          .includes(term),
      ),
  )

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Participants</h1>
          <p className="muted">
            {participants.length} registered · {unassignedCount} unassigned
          </p>
        </div>
        <div className="page-head__actions">
          <input
            className="search"
            placeholder="Search name, ID, dept, team…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {isSuper && (
            <>
              <button className="btn btn--ghost btn--sm" onClick={() => setImporting(true)}>
                <Icon name="upload" size={16} /> Import Forminator CSV
              </button>
              <button className="btn btn--primary btn--sm" onClick={() => setEditing('new')}>
                <Icon name="plus" size={16} /> Add
              </button>
            </>
          )}
        </div>
      </div>

      {flash && <p className={`alert alert--${flash.type}`}>{flash.text}</p>}

      {removedList.length > 0 && (
        <div className="card" style={{ padding: '10px 14px', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span className="muted small">
              Removed: <strong>{removedList.length}</strong> participant{removedList.length === 1 ? '' : 's'}
            </span>
            <div className="btn-row">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowRemoved((v) => !v)}>
                {showRemoved ? 'Hide' : 'Show'}
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={clearRemoved}>
                Clear Removed
              </button>
            </div>
          </div>
          {showRemoved && (
            <ul className="chips" style={{ marginTop: 10 }}>
              {removedList.map((r, i) => (
                <li key={`${r.student_id}-${i}`} className="chip">
                  <span>
                    {r.name} <small>{r.student_id}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <div className="table-wrap">
          <table className="table table--cards users-table">
            <thead>
              <tr>
                <th>Sub #</th>
                <th>Name</th>
                <th>Student ID</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Team</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((u) => (
                <tr key={u.id}>
                  <td className="mono muted small" data-label="Sub #" title={u.extra?.['Submission Time'] || ''}>
                    {u.extra?.['Submission ID'] ? `#${u.extra['Submission ID']}` : <span className="muted">—</span>}
                  </td>
                  <td className="users-table__name">
                    <strong>{u.name}</strong>
                    {u.department && <span className="tag tag--admin">{u.department}</span>}
                  </td>
                  <td className="mono" data-label="Student ID">
                    {u.student_id}
                  </td>
                  <td data-label="Email">{u.email || <span className="muted">—</span>}</td>
                  <td data-label="Phone">{u.phone || <span className="muted">—</span>}</td>
                  <td data-label="Team">
                    {u.team_name ? (
                      <span>
                        {u.team_name} <code className="tiny">{u.team_code}</code>
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="row-actions">
                    {u.extra && Object.keys(u.extra).length > 0 && (
                      <button
                        className="icon-btn"
                        title="Forminator details"
                        aria-label={`Details for ${u.name}`}
                        onClick={() => setViewingExtra(u)}
                      >
                        <Icon name="eye" size={16} />
                      </button>
                    )}
                    {isSuper && (
                      <>
                        <button className="icon-btn" title="Edit" aria-label={`Edit ${u.name}`} onClick={() => setEditing(u)}>
                          <Icon name="edit" size={16} />
                        </button>
                        <button
                          className="icon-btn icon-btn--danger"
                          title="Delete"
                          aria-label={`Delete ${u.name}`}
                          disabled={busy}
                          onClick={() =>
                            run(
                              async () => {
                                await api.post('/admin.php?action=participant-delete', { id: u.id })
                                recordRemoved([{ student_id: u.student_id, name: u.name }])
                              },
                              { confirm: `Delete ${u.name} (${u.student_id})?` },
                            )
                          }
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && (
            <p className="empty">
              {participants.length ? 'No matching participants.' : 'No participants yet. Upload your Forminator CSV export to get started.'}
            </p>
          )}
        </div>
      </div>

      {editing && (
        <ParticipantModal
          participant={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null)
            setFlash({ type: 'success', text })
            load()
          }}
        />
      )}

      {viewingExtra && (
        <Modal title={`${viewingExtra.name} — Forminator data`} onClose={() => setViewingExtra(null)}>
          <dl className="kv">
            <div>
              <dt>Student ID</dt>
              <dd className="mono">{viewingExtra.student_id}</dd>
            </div>
            {viewingExtra.department && (
              <div>
                <dt>Department</dt>
                <dd>{viewingExtra.department}</dd>
              </div>
            )}
            {Object.entries(viewingExtra.extra || {}).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
          </dl>
        </Modal>
      )}

      {importing && (
        <ForminatorImportModal
          existing={participants}
          onClose={() => setImporting(false)}
          onDone={(summaryText, removedItems = []) => {
            if (removedItems.length) recordRemoved(removedItems)
            setImporting(false)
            setFlash({ type: 'success', text: summaryText })
            load()
          }}
        />
      )}
    </>
  )
}

function Modal({ title, onClose, children }) {
  useEffect(() => {
    const on = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [onClose])
  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal__box">
        <div className="card__head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function ParticipantModal({ participant, onClose, onSaved }) {
  const [f, setF] = useState(
    participant
      ? {
          student_id: participant.student_id || '',
          name: participant.name || '',
          email: participant.email || '',
          phone: participant.phone || '',
          department: participant.department || '',
        }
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
      if (participant) {
        await api.post('/admin.php?action=participant-update', { id: participant.id, ...f })
      } else {
        await api.post('/admin.php?action=participant-create', f)
      }
      onSaved(participant ? `${f.name} updated.` : `${f.name} added.`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={participant ? `Edit ${participant.name}` : 'Add participant'} onClose={onClose}>
      <form onSubmit={save} className="form-grid">
        <label className="field field--wide">
          <span className="field__label">Full name</span>
          <input value={f.name} onChange={set('name')} required autoFocus />
        </label>
        <label className="field">
          <span className="field__label">Student ID</span>
          <input value={f.student_id} onChange={set('student_id')} placeholder="24-12345-1" required />
        </label>
        <label className="field">
          <span className="field__label">Department</span>
          <input value={f.department} onChange={set('department')} placeholder="CSE / CS / EEE…" />
        </label>
        <label className="field">
          <span className="field__label">Email</span>
          <input type="email" value={f.email} onChange={set('email')} />
        </label>
        <label className="field">
          <span className="field__label">Phone</span>
          <input value={f.phone} onChange={set('phone')} />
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
    </Modal>
  )
}

function ForminatorImportModal({ existing, onClose, onDone }) {
  const [csv, setCsv] = useState('')
  const [fileName, setFileName] = useState('')
  const [mode, setMode] = useState('upsert')
  const [contestFilter, setContestFilter] = useState('captcha')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const preview = useMemo(() => {
    if (!csv.trim()) return null
    let parsed = parseForminatorCsv(csv, { contestFilter })
    if (
      contestFilter === 'captcha' &&
      parsed.hasContestCol &&
      parsed.contestOptions.length > 0 &&
      !parsed.contestOptions.some((c) => c.toLowerCase().includes('captcha'))
    ) {
      parsed = parseForminatorCsv(csv, { contestFilter: 'all' })
    }
    const existingIds = new Set(existing.map((p) => p.student_id.toLowerCase()))
    let newCount = 0
    let updateCount = 0
    for (const row of parsed.valid) {
      if (existingIds.has(row.student_id.toLowerCase())) updateCount++
      else newCount++
    }
    return { ...parsed, newCount, updateCount }
  }, [csv, existing, contestFilter])

  const handleFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    setCsv(await file.text())
  }

  const submit = async () => {
    if (!preview?.valid.length) return
    setBusy(true)
    setError('')
    try {
      const r = await api.post('/admin.php?action=participants-import', {
        rows: preview.valid,
        mode,
      })
      const nextIds = new Set(preview.valid.map((x) => x.student_id.toLowerCase()))
      const removedItems =
        mode === 'replace' && r.removed > 0
          ? existing
              .filter((p) => !nextIds.has(p.student_id.toLowerCase()))
              .map((p) => ({ student_id: p.student_id, name: p.name }))
          : []
      const parts = [`${r.added} added`, `${r.updated} updated`]
      if (r.removed) parts.push(`${r.removed} removed`)
      if (r.errors?.length) parts.push(`${r.errors.length} skipped`)
      onDone(`Forminator import complete: ${parts.join(', ')}.`, removedItems)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Import Forminator CSV" onClose={onClose}>
      <p className="muted small" style={{ marginBottom: 12 }}>
        Upload the CSV exported from WordPress <strong>Forminator</strong> (or paste rows below). Split{' '}
        <code>First / Last Name</code>, <code>Student ID</code>, <code>Email</code>, <code>Phone</code>, and{' '}
        <code>Contest</code> columns are detected automatically while ignoring form submission IDs.
      </p>

      <div className="btn-row" style={{ marginBottom: 12 }}>
        <label className="btn btn--ghost btn--sm" style={{ cursor: 'pointer' }}>
          <Icon name="upload" size={16} /> {fileName ? `File: ${fileName}` : 'Choose .csv file'}
          <input type="file" accept=".csv,text/csv" hidden onChange={handleFile} />
        </label>
        <select value={mode} onChange={(e) => setMode(e.target.value)} style={{ width: 'auto' }}>
          <option value="upsert">Add or update (keep existing & teams)</option>
          <option value="replace">Replace full list with this CSV</option>
        </select>
      </div>

      <textarea
        rows={6}
        value={csv}
        onChange={(e) => setCsv(e.target.value)}
        placeholder={
          'Submission ID,Submission Time,Name - First Name,Name - Last Name,ID,Email,Phone,Contest\n76,Dec 8 2026 @ 8:41 PM,Alice,Rahman,24-00001-1,alice@example.com,01700000001,Captcha Cracking'
        }
      />

      {preview?.hasContestCol && preview.contestOptions.length > 1 && (
        <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <label className="inline-field" style={{ gap: 8 }}>
            <span className="small">Contest filter:</span>
            <select
              value={contestFilter}
              onChange={(e) => setContestFilter(e.target.value)}
              style={{ width: 'auto', padding: '5px 10px', fontSize: '0.84rem' }}
            >
              <option value="captcha">Captcha Cracking (auto-match)</option>
              <option value="all">All contests</option>
              {preview.contestOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          {preview.filteredOut > 0 && (
            <span className="muted tiny">({preview.filteredOut} rows from other contests skipped)</span>
          )}
        </div>
      )}

      {preview && (
        <div style={{ marginTop: 12 }}>
          <p className="alert alert--success small">
            Ready: <strong>{preview.newCount}</strong> new · <strong>{preview.updateCount}</strong> existing updates ·{' '}
            <strong>{preview.valid.length}</strong> valid rows
          </p>
          {preview.valid.length > 0 && (
            <div
              className="small"
              style={{
                marginTop: 8,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'var(--bg)',
                border: '1px solid var(--border)',
              }}
            >
              {preview.valid.slice(0, 2).map((row) => (
                <div key={row.student_id} className="mono" style={{ fontSize: '0.8rem', lineHeight: 1.5 }}>
                  Sample detected: <strong>{row.student_id}</strong> ({row.name})
                </div>
              ))}
            </div>
          )}
          {preview.rejected.length > 0 && (
            <div className="alert alert--warn small" style={{ marginTop: 8, maxHeight: 110, overflowY: 'auto' }}>
              <strong>{preview.rejected.length} row(s) rejected:</strong>
              {preview.rejected.slice(0, 10).map((r) => (
                <div key={r.row}>
                  Row {r.row} ({r.student_id}): {r.reason}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <p className="alert alert--error" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}

      <div className="modal__actions" style={{ marginTop: 14 }}>
        <button className="btn btn--ghost btn--sm" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary btn--sm" disabled={busy || !preview?.valid.length} onClick={submit}>
          {busy ? 'Importing…' : `Import ${preview?.valid.length || 0} participants`}
        </button>
      </div>
    </Modal>
  )
}
