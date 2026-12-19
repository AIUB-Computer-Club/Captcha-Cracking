import { useCallback, useEffect, useRef, useState } from 'react'
import { api, downloadText } from '../../api.js'
import Icon from '../../components/Icon.jsx'
import { formatStudentId } from '../../utils/forminatorCsv.js'
import { useAction } from './useAction.js'
import { copyText } from '../../utils/clipboard.js'

export default function Teams({ isSuper = true }) {
  const [teams, setTeams] = useState(null)
  const [participants, setParticipants] = useState([])
  const [size, setSize] = useState(3)
  const [sizeInitialized, setSizeInitialized] = useState(false)
  const [remainderRule, setRemainderRule] = useState('distribute')
  const [teamModal, setTeamModal] = useState(null) // 'new' or team object
  const [selectedIds, setSelectedIds] = useState([])
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [restorePreview, setRestorePreview] = useState(null)
  const restoreInput = useRef(null)

  const load = useCallback(async () => {
    const [t, p, ov] = await Promise.all([
      api.get('/admin.php?action=teams'),
      api.get('/admin.php?action=participants'),
      api.get('/admin.php?action=overview'),
    ])
    setTeams(t)
    setParticipants(p)
    setSelectedIds((prev) => prev.filter((id) => t.some((x) => x.id === id)))
    if (!sizeInitialized && ov?.settings?.default_team_size) {
      setSize(ov.settings.default_team_size)
      setSizeInitialized(true)
    }
  }, [sizeInitialized])

  useEffect(() => {
    load()
  }, [load])

  const { busy, flash, setFlash, run } = useAction(load)

  if (!teams) return <div className="loader" />
  const unassigned = participants.filter((u) => !u.team_id)
  const targetSize = Math.max(1, Number(size) || 3)
  const lockedTeams = teams.filter((t) => t.device_locked)
  const allSelected = teams.length > 0 && selectedIds.length === teams.length

  const toggleSelect = (id) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const toggleSelectAll = () =>
    setSelectedIds(allSelected ? [] : teams.map((t) => t.id))

  const moveTo = (participantId, fromTeam, toTeamId) =>
    run(async () => {
      if (fromTeam) {
        await api.post('/admin.php?action=team-update', {
          id: fromTeam.id,
          member_ids: fromTeam.members.filter((m) => m.id !== participantId).map((m) => m.id),
        })
      }
      if (toTeamId) {
        const to = teams.find((t) => t.id === Number(toTeamId))
        await api.post('/admin.php?action=team-update', {
          id: to.id,
          member_ids: [...to.members.map((m) => m.id), participantId],
        })
      }
    })

  const exportLogins = () =>
    run(async () => {
      const csv = await api.get('/admin.php?action=teams-export-csv')
      downloadText('captcha-team-logins.csv', csv)
    })

  const exportBackup = () =>
    run(
      async () => {
        const data = await api.get('/admin.php?action=teams-backup-export')
        downloadText('captcha-teams-backup.json', JSON.stringify(data, null, 2), 'application/json')
      },
      { success: 'Exported teams & participants backup (.json).' },
    )

  const handleRestoreFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text())
      if (!Array.isArray(parsed?.teams) || !Array.isArray(parsed?.participants)) {
        throw new Error('Invalid backup JSON: missing teams or participants arrays.')
      }
      setRestorePreview(parsed)
    } catch (err) {
      setFlash({ type: 'error', text: err.message || 'Could not read backup JSON.' })
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Teams & Station Logins</h1>
          <p className="muted">
            {plural(teams.length, 'team')} · {unassigned.length} unassigned · {plural(lockedTeams.length, 'active device')}
          </p>
        </div>
        <div className="page-head__actions" style={{ flexWrap: 'wrap' }}>
          {isSuper && (
            <>
              <label className="inline-field">
                Team size
                <input
                  type="number"
                  min="1"
                  max="15"
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                />
              </label>
              <select
                aria-label="Remainder handling"
                value={remainderRule}
                onChange={(e) => setRemainderRule(e.target.value)}
                style={{ width: 'auto', padding: '7px 10px', fontSize: '0.82rem' }}
              >
                <option value="distribute">Distribute leftovers (±1)</option>
                <option value="separate">Smaller last team</option>
              </select>
              <button
                className="btn btn--primary btn--sm"
                disabled={busy || !unassigned.length}
                title={!unassigned.length ? 'No unassigned participants' : undefined}
                onClick={() =>
                  run(
                    () =>
                      api.post('/admin.php?action=teams-random', {
                        size: targetSize,
                        mode: 'unassigned',
                        remainder_rule: remainderRule,
                      }),
                    {
                      success: (o) =>
                        `Placed ${o.assigned} participants (${o.created} new teams${o.topped_up ? `, ${o.topped_up} added to under-sized teams` : ''}).`,
                    },
                  )
                }
              >
                <Icon name="shuffle" size={16} /> Randomize unassigned
              </button>
              <button
                className="btn btn--ghost btn--sm"
                disabled={busy || !participants.length}
                onClick={() =>
                  run(
                    () =>
                      api.post('/admin.php?action=teams-random', {
                        size: targetSize,
                        mode: 'all',
                        remainder_rule: remainderRule,
                      }),
                    {
                      confirm: `Delete ALL existing teams and randomly regroup all ${participants.length} participants into teams of ~${targetSize}? (New Team IDs and passwords will be generated.)`,
                      success: (o) => `Regrouped ${o.assigned} participants into ${o.created} teams.`,
                    },
                  )
                }
              >
                <Icon name="shuffle" size={16} /> Regroup all
              </button>
              <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => setTeamModal('new')}>
                <Icon name="plus" size={16} /> Add team
              </button>
            </>
          )}
          {teams.length > 0 && (
            <>
              <button
                className="btn btn--ghost btn--sm"
                disabled={busy}
                onClick={async () => {
                  const { exportTeamGroupingPdf } = await import('../../utils/teamGroupingPdf.js')
                  await exportTeamGroupingPdf(teams)
                  setFlash({ type: 'success', text: 'Downloaded Team Grouping PDF (Ctrl+F searchable).' })
                }}
              >
                <Icon name="download" size={16} /> Team Grouping PDF
              </button>
              <button className="btn btn--ghost btn--sm" disabled={busy} onClick={exportLogins}>
                <Icon name="download" size={16} /> Export logins CSV
              </button>
              {isSuper && (
                <button className="btn btn--ghost btn--sm" disabled={busy} onClick={exportBackup}>
                  <Icon name="download" size={16} /> Export Backup (.json)
                </button>
              )}
            </>
          )}
          {isSuper && (
            <>
              <button className="btn btn--ghost btn--sm" disabled={busy} onClick={() => restoreInput.current?.click()}>
                <Icon name="upload" size={16} /> Restore Backup (.json)
              </button>
              <input
                ref={restoreInput}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  handleRestoreFile(e)
                  e.target.value = '' // allow picking the same file again
                }}
              />
            </>
          )}
          {lockedTeams.length > 0 && (
            <button
              className="btn btn--ghost btn--sm"
              disabled={busy}
              onClick={() =>
                run(() => api.post('/admin.php?action=team-unlock', { all: true }), {
                  confirm: `Unlock all ${lockedTeams.length} active team device locks?`,
                  success: (o) => `Unlocked ${o.unlocked} team device(s).`,
                })
              }
            >
              <Icon name="unlock" size={16} /> Unlock all ({lockedTeams.length})
            </button>
          )}
        </div>
      </div>

      {flash && <p className={`alert alert--${flash.type}`}>{flash.text}</p>}

      {unassigned.length > 0 && (
        <div className="card pool">
          <div className="card__head">
            <h3>Without a team ({unassigned.length})</h3>
          </div>
          <ul className="chips">
            {unassigned.map((u) => (
              <li key={u.id} className="chip">
                <span>
                  {u.name} <small>{u.student_id}</small>
                </span>
                <select
                  aria-label={`Add ${u.name} to team`}
                  value=""
                  disabled={busy || !teams.length || !isSuper}
                  onChange={(e) => moveTo(u.id, null, e.target.value)}
                >
                  <option value="">Add to…</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.members.length})
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}

      {teams.length > 0 && isSuper && (
        <div
          className="card"
          style={{
            padding: '10px 14px',
            marginBottom: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <label className="switch switch--check" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} />
            <span className="small">
              Select All Teams ({selectedIds.length}/{teams.length})
            </span>
          </label>
          {selectedIds.length > 0 && (
            <button
              type="button"
              className="btn btn--danger btn--sm"
              disabled={busy}
              onClick={() => setBulkDeleteOpen(true)}
            >
              <Icon name="trash" size={15} /> Delete Selected ({selectedIds.length})
            </button>
          )}
        </div>
      )}

      {!teams.length ? (
        <p className="empty">
          No teams yet. Import participants from Forminator, set your team size ({targetSize}), and click “Randomize
          unassigned”.
        </p>
      ) : (
        <div className="team-grid">
          {teams.map((t) => (
            <TeamCard
              key={t.id}
              team={t}
              targetSize={targetSize}
              teams={teams}
              isSuper={isSuper}
              busy={busy}
              selected={selectedIds.includes(t.id)}
              onToggleSelect={() => toggleSelect(t.id)}
              onEdit={() => setTeamModal(t)}
              run={run}
              setFlash={setFlash}
              moveTo={moveTo}
            />
          ))}
        </div>
      )}

      {teamModal && (
        <TeamModal
          team={teamModal === 'new' ? null : teamModal}
          participants={participants}
          teams={teams}
          onClose={() => setTeamModal(null)}
          onSaved={(msg) => {
            setTeamModal(null)
            setFlash({ type: 'success', text: msg })
            load()
          }}
        />
      )}

      {bulkDeleteOpen && (
        <BulkDeleteModal
          count={selectedIds.length}
          onClose={() => setBulkDeleteOpen(false)}
          onConfirm={async () => {
            setBulkDeleteOpen(false)
            await run(() => api.post('/admin.php?action=teams-delete-bulk', { ids: selectedIds }), {
              success: (o) => `Deleted ${o.deleted} team(s); members returned to Unassigned Pool.`,
            })
            setSelectedIds([])
          }}
        />
      )}

      {restorePreview && (
        <RestoreBackupModal
          backup={restorePreview}
          onClose={() => setRestorePreview(null)}
          onConfirm={async () => {
            const payload = restorePreview
            setRestorePreview(null)
            await run(() => api.post('/admin.php?action=teams-backup-restore', payload), {
              success: (o) =>
                `Restored ${o.teams} team(s) and ${o.participants} participant(s); test progress wiped.`,
            })
          }}
        />
      )}
    </>
  )
}

function TeamCard({
  team,
  targetSize,
  teams,
  isSuper,
  busy,
  selected,
  onToggleSelect,
  onEdit,
  run,
  setFlash,
  moveTo,
}) {
  const [showPw, setShowPw] = useState(false)
  const offSize = team.members.length !== targetSize

  const copyPassword = async () => {
    const pw = team.password_plain || ''
    if (!pw) {
      setFlash({ type: 'error', text: `No stored password for ${team.name} — use Reset to generate a new one.` })
      return
    }
    const ok = await copyText(pw)
    setFlash(
      ok
        ? { type: 'success', text: `Password copied for ${team.team_code}.` }
        : { type: 'error', text: 'Could not access the clipboard — click Show and copy it manually.' },
    )
  }

  return (
    <div className="card team">
      {/* Clean non-wrapping header */}
      <div className="card__head" style={{ flexWrap: 'nowrap', gap: 8, marginBottom: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
          {isSuper && (
            <input
              type="checkbox"
              checked={selected}
              onChange={onToggleSelect}
              aria-label={`Select ${team.name}`}
              style={{ width: 16, height: 16, flexShrink: 0, cursor: 'pointer' }}
            />
          )}
          <h3 style={{ margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {team.name}
          </h3>
        </div>
        <div className="team__tools" style={{ flexShrink: 0, whiteSpace: 'nowrap', flexWrap: 'nowrap' }}>
          <span className={`pill ${offSize ? 'pill--warn' : ''}`} title={`Target team size: ${targetSize}`}>
            {team.members.length}/{targetSize}
          </span>
          {isSuper && (
            <>
              <button className="icon-btn" title="Edit team & members" aria-label="Edit team" onClick={onEdit}>
                <Icon name="edit" size={16} />
              </button>
              <button
                className="icon-btn icon-btn--danger"
                title="Delete team"
                aria-label="Delete team"
                disabled={busy}
                onClick={() =>
                  run(() => api.post('/admin.php?action=team-delete', { id: team.id }), {
                    confirm: `Delete ${team.name} (${team.team_code})? Its members will become unassigned.`,
                  })
                }
              >
                <Icon name="trash" size={16} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Dedicated Team ID & Password line below title */}
      <div className="team__creds">
        <div className="team__creds-row">
          <span className="team__creds-id">
            <code className="tiny team__code">{team.team_code}</code>
            <span className="muted tiny">PW</span>
            <code className="team__pw">{showPw ? team.password_plain || '••••••' : '••••••'}</code>
          </span>
          <span className="team__creds-actions">
          <button type="button" className="link tiny" onClick={() => setShowPw((v) => !v)}>
            {showPw ? 'Hide' : 'Show'}
          </button>
          <button type="button" className="link tiny" onClick={copyPassword} title="Copy password only">
            Copy
          </button>
          <button
            type="button"
            className="link tiny"
            disabled={busy}
            onClick={() =>
              run(() => api.post('/admin.php?action=team-update', { id: team.id, regenerate_password: true }), {
                confirm: `Generate a new password for ${team.name} and disconnect any active device?`,
                success: `New password generated for ${team.name}.`,
              })
            }
          >
            Reset
          </button>
          </span>
        </div>
        <div className="team__creds-device">
          {team.device_locked ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm team__unlock"
              disabled={busy}
              title="Device bound — click to unlock so team can switch devices"
              onClick={() =>
                run(() => api.post('/admin.php?action=team-unlock', { id: team.id }), {
                  confirm: `Unlock ${team.name}'s device session? Their current browser will be signed out so they can log in on a new device.`,
                  success: `${team.name} device unlocked.`,
                })
              }
            >
              <Icon name="unlock" size={13} /> Unlock Device
            </button>
          ) : (
            <span className="muted tiny">No device bound</span>
          )}
        </div>
      </div>

      {team.rounds.length > 0 && (
        <div className="team__rounds">
          {team.rounds.map((r) => (
            <span key={r} className="tag">
              R{r}
            </span>
          ))}
        </div>
      )}

      <ul className="members">
        {team.members.map((m) => (
          <li key={m.id}>
            <span className="avatar">{m.name.slice(0, 1).toUpperCase()}</span>
            <span className="members__name">
              <span className="members__title">{m.name}</span>
              <small>
                {m.student_id}
                {m.department ? ` · ${m.department}` : ''}
              </small>
            </span>
            {isSuper && (
              <select
                aria-label={`Move ${m.name}`}
                value=""
                disabled={busy}
                onChange={(e) => moveTo(m.id, team, e.target.value === 'none' ? null : e.target.value)}
              >
                <option value="">Move…</option>
                {teams
                  .filter((t) => t.id !== team.id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.members.length})
                    </option>
                  ))}
                <option value="none">Remove from team</option>
              </select>
            )}
          </li>
        ))}
        {!team.members.length && <li className="muted small">No members assigned</li>}
      </ul>
    </div>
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

function TeamModal({ team, participants, teams, onClose, onSaved }) {
  const [name, setName] = useState(team?.name || '')
  const [teamCode, setTeamCode] = useState(team?.team_code || '')
  const [password, setPassword] = useState('')
  const [members, setMembers] = useState(
    team?.members?.length
      ? team.members.map((m) => ({ student_id: m.student_id || '', name: m.name || '' }))
      : [{ student_id: '', name: '' }],
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const unassigned = participants.filter((p) => !p.team_id)

  const updateMember = (idx, field, val) => {
    setMembers((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row
        const next = { ...row, [field]: val }
        if (field === 'student_id') {
          const norm = formatStudentId(val).toLowerCase()
          const match = participants.find((p) => p.student_id.toLowerCase() === norm)
          if (match && !row.name.trim()) next.name = match.name
        }
        return next
      }),
    )
  }

  const pickUnassigned = (pid) => {
    const p = participants.find((x) => x.id === Number(pid))
    if (!p) return
    setMembers((prev) => {
      if (prev.some((m) => formatStudentId(m.student_id).toLowerCase() === p.student_id.toLowerCase())) return prev
      const emptyIdx = prev.findIndex((m) => !m.student_id.trim() && !m.name.trim())
      if (emptyIdx >= 0) {
        return prev.map((m, i) => (i === emptyIdx ? { student_id: p.student_id, name: p.name } : m))
      }
      return [...prev, { student_id: p.student_id, name: p.name }]
    })
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const cleaned = []
    const seen = new Set()
    for (const m of members) {
      const sid = formatStudentId(m.student_id)
      const mName = m.name.trim()
      if (!sid && !mName) continue
      if (!/^[A-Za-z0-9-]{3,32}$/.test(sid)) {
        setError(`Invalid Student ID '${sid}'.`)
        return
      }
      if (!mName) {
        setError(`Member name is required for Student ID ${sid}.`)
        return
      }
      const key = sid.toLowerCase()
      if (seen.has(key)) {
        setError(`Duplicate Student ID '${sid}' in this team.`)
        return
      }
      seen.add(key)
      const owner = teams.find(
        (t) => t.id !== team?.id && t.members.some((tm) => tm.student_id.toLowerCase() === key),
      )
      if (owner) {
        setError(`Student ID ${sid} is already assigned to ${owner.name} (${owner.team_code}).`)
        return
      }
      cleaned.push({ student_id: sid, name: mName })
    }

    setBusy(true)
    try {
      if (team) {
        const body = { id: team.id, name, team_code: teamCode, members: cleaned }
        if (password.trim()) body.password = password.trim()
        await api.post('/admin.php?action=team-update', body)
        onSaved(`Updated ${name || team.name}.`)
      } else {
        const res = await api.post('/admin.php?action=team-create', {
          name: name.trim() || null,
          password: password.trim() || null,
          members: cleaned,
        })
        onSaved(`Created ${res.name} (${res.team_code}).`)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={team ? `Edit ${team.name}` : 'Add Team'} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <label className="field">
          <span className="field__label">Team Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={team ? '' : 'Auto-generated if blank'}
            required={!!team}
          />
        </label>
        {team ? (
          <label className="field">
            <span className="field__label">Team ID</span>
            <input value={teamCode} onChange={(e) => setTeamCode(e.target.value)} required />
          </label>
        ) : (
          <label className="field">
            <span className="field__label">Password (optional)</span>
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Auto-generated if blank"
            />
          </label>
        )}

        {team && (
          <label className="field field--wide">
            <span className="field__label">New Password (leave blank to keep current)</span>
            <input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Optional" />
          </label>
        )}

        <div className="field field--wide">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span className="field__label" style={{ margin: 0 }}>
              Members (Student ID + Full Name)
            </span>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {unassigned.length > 0 && (
                <select
                  aria-label="Pick unassigned participant"
                  value=""
                  onChange={(e) => pickUnassigned(e.target.value)}
                  style={{ width: 'auto', padding: '4px 8px', fontSize: '0.78rem' }}
                >
                  <option value="">+ Pick unassigned…</option>
                  {unassigned.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.student_id})
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setMembers((prev) => [...prev, { student_id: '', name: '' }])}
              >
                <Icon name="plus" size={14} /> Add row
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
            {members.map((m, idx) => (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr auto', gap: 6 }}>
                <input
                  value={m.student_id}
                  onChange={(e) => updateMember(idx, 'student_id', e.target.value)}
                  placeholder="24-12345-1"
                  aria-label={`Member ${idx + 1} Student ID`}
                />
                <input
                  value={m.name}
                  onChange={(e) => updateMember(idx, 'name', e.target.value)}
                  placeholder="Member Full Name"
                  aria-label={`Member ${idx + 1} Name`}
                />
                <button
                  type="button"
                  className="icon-btn icon-btn--danger"
                  aria-label="Remove member row"
                  onClick={() => setMembers((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {error && <p className="alert alert--error field--wide">{error}</p>}
        <div className="field--wide modal__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary btn--sm" disabled={busy}>
            {busy ? 'Saving…' : 'Save team'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function BulkDeleteModal({ count, onClose, onConfirm }) {
  const [typed, setTyped] = useState('')
  return (
    <Modal title={`Delete ${count} Selected Team${count === 1 ? '' : 's'}?`} onClose={onClose}>
      <p className="alert alert--warn small" style={{ marginBottom: 12 }}>
        This will permanently delete <strong>{count}</strong> team{count === 1 ? '' : 's'} and any round records for
        those teams. CSV participants will be returned to the Unassigned Pool.
      </p>
      <label className="field">
        <span className="field__label">
          Type <code>DELETE</code> to confirm
        </span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="DELETE" autoFocus />
      </label>
      <div className="modal__actions" style={{ marginTop: 14 }}>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--danger btn--sm"
          disabled={typed.trim() !== 'DELETE'}
          onClick={onConfirm}
        >
          Delete {count} Team{count === 1 ? '' : 's'}
        </button>
      </div>
    </Modal>
  )
}

function RestoreBackupModal({ backup, onClose, onConfirm }) {
  return (
    <Modal title="Restore Teams Backup (.json)" onClose={onClose}>
      <p className="alert alert--warn small" style={{ marginBottom: 12 }}>
        Restoring this backup will <strong>wipe all test round progress, active captchas, and device locks</strong>,
        and restore the exact announced teams and participant pool from the file.
      </p>
      <dl className="kv" style={{ marginBottom: 12 }}>
        <div>
          <dt>Teams in backup</dt>
          <dd className="mono">{backup.teams.length}</dd>
        </div>
        <div>
          <dt>Participants in backup</dt>
          <dd className="mono">{backup.participants.length}</dd>
        </div>
        {backup.exported_at && (
          <div>
            <dt>Exported at</dt>
            <dd className="mono small">{new Date(backup.exported_at).toLocaleString()}</dd>
          </div>
        )}
      </dl>
      <div className="modal__actions">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary btn--sm" onClick={onConfirm}>
          Wipe Test Run & Restore Teams
        </button>
      </div>
    </Modal>
  )
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}
