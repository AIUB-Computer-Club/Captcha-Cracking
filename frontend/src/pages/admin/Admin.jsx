import { useHashRoute } from '../../lib.js'
import Brand from '../../components/Brand.jsx'
import Icon from '../../components/Icon.jsx'
import Rounds from './Rounds.jsx'
import Teams from './Teams.jsx'
import Participants from './Participants.jsx'
import Organizers from './Organizers.jsx'
import Settings from './Settings.jsx'

export default function Admin({ user, onLogout }) {
  const isSuper = (user.admin_role || 'super') === 'super'
  const NAV = [
    { id: 'rounds', label: 'Control room', icon: 'grid' },
    { id: 'teams', label: 'Teams', icon: 'team' },
    { id: 'participants', label: 'Participants', icon: 'users' },
    ...(isSuper ? [{ id: 'organizers', label: 'Organizers', icon: 'key' }] : []),
    { id: 'settings', label: 'Settings', icon: 'monitor' },
  ]

  const route = useHashRoute()
  const current = NAV.find((n) => route.startsWith(n.id))?.id || 'rounds'

  return (
    <div className="app admin">
      <header className="topbar">
        <Brand subtitle={isSuper ? 'Super Admin portal' : 'Moderator portal'} />
        <div className="topbar__right">
          <span className="topbar__user">
            {user.name} <span className="tag tag--admin">{isSuper ? 'super' : 'mod'}</span>
          </span>
          <button className="icon-btn" onClick={onLogout} title="Log out" aria-label="Log out">
            <Icon name="logout" />
          </button>
        </div>
      </header>
      <div className="admin__body">
        <nav className="sidenav" aria-label="Admin">
          {NAV.map((n) => (
            <a key={n.id} href={`#/${n.id}`} className={current === n.id ? 'is-active' : ''}>
              <Icon name={n.icon} size={18} />
              <span>{n.label}</span>
            </a>
          ))}
        </nav>
        <main className="page page--admin">
          {current === 'rounds' && <Rounds isSuper={isSuper} />}
          {current === 'teams' && <Teams isSuper={isSuper} />}
          {current === 'participants' && <Participants isSuper={isSuper} />}
          {current === 'organizers' && isSuper && <Organizers currentUser={user} />}
          {current === 'settings' && <Settings isSuper={isSuper} />}
        </main>
      </div>
    </div>
  )
}
