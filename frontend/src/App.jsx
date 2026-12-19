import { lazy, Suspense, useEffect, useState } from 'react'
import { api } from './api.js'
import Login from './pages/Login.jsx'
import Play from './pages/Play.jsx'

const Admin = lazy(() => import('./pages/admin/Admin.jsx'))

export default function App() {
  const [user, setUser] = useState(undefined)

  useEffect(() => {
    api
      .get('/auth.php?action=me')
      .then((d) => setUser(d.user))
      .catch(() => setUser(null))
  }, [])

  const logout = async () => {
    await api.post('/auth.php?action=logout').catch(() => {})
    window.location.hash = ''
    setUser(null)
  }

  if (user === undefined) return <div className="loader loader--page" />
  if (!user) return <Login onAuth={setUser} />
  if (user.role === 'admin') {
    return (
      <Suspense fallback={<div className="loader loader--page" />}>
        <Admin user={user} onLogout={logout} />
      </Suspense>
    )
  }
  return <Play user={user} onLogout={logout} />
}
