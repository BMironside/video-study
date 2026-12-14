import { useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { api, type User } from './api'
import Live from './pages/Live'
import History from './pages/History'
import Notebook from './pages/Notebook'
import { Forgot, Login, Reset, Signup, Verify } from './pages/Auth'
import Guide from './pages/Guide'
import Talk from './pages/Talk'

export default function App() {
  return (
    <BrowserRouter>
      <Root />
    </BrowserRouter>
  )
}

function Root() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const path = useLocation().pathname
  useEffect(() => {
    api.me().then(setUser, () => setUser(null))
    const out = () => setUser(null)
    window.addEventListener('vs-logged-out', out)
    return () => window.removeEventListener('vs-logged-out', out)
  }, [])
  // logged in: the page itself never scrolls; only the transcript / list boxes inside it do
  const shell = !!user && path !== '/verify' && path !== '/reset'
  useEffect(() => {
    document.documentElement.classList.toggle('shell', shell)
    if (shell) window.scrollTo(0, 0)
  }, [shell])

  // links from the mails work whether or not someone is logged in
  if (path === '/verify') return <Verify onLogin={setUser} />
  if (path === '/reset') return <Reset onLogin={setUser} />
  if (user === undefined) return <p className="empty pad">불러오는 중…</p>
  if (!user) {
    return (
      <Routes>
        <Route path="/guide" element={<Guide loggedIn={false} />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot" element={<Forgot />} />
        <Route path="*" element={<Login onLogin={setUser} />} />
      </Routes>
    )
  }
  return (
    <>
      <nav className="top">
        <strong>영상 외국어</strong>
        <NavLink to="/" end>받아쓰기</NavLink>
        <NavLink to="/history">학습 기록</NavLink>
        <NavLink to="/notebook">단어·문법 노트</NavLink>
        <NavLink to="/talk">🎙 대화 연습</NavLink>
        <NavLink to="/guide">사용법</NavLink>
        <span className="sp" />
        <NameButton user={user} onChange={setUser} />
        <button onClick={async () => { await api.logout().catch(() => {}); setUser(null) }}>로그아웃</button>
      </nav>
      <Pages />
    </>
  )
}

// click your name to change it
function NameButton({ user, onChange }: { user: User; onChange: (u: User) => void }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(user.name)
  const [error, setError] = useState('')
  if (!editing) {
    return <button className="who" onClick={() => { setName(user.name); setError(''); setEditing(true) }} title="이름 바꾸기">{user.name} ✎</button>
  }
  const save = async (e: FormEvent) => {
    e.preventDefault()
    try { onChange(await api.rename(name)); setEditing(false) } catch (err) { setError((err as Error).message) }
  }
  return (
    <form className="rename" onSubmit={save}>
      <input value={name} onChange={e => setName(e.target.value)} maxLength={50} required autoFocus aria-label="새 이름" />
      <button className="p">저장</button>
      <button type="button" onClick={() => setEditing(false)}>취소</button>
      {error && <span className="error" role="alert">{error}</span>}
    </form>
  )
}

// the live screen stays mounted (hidden) on other pages, so tab sharing and its lines survive navigation
function Pages() {
  const onLive = useLocation().pathname === '/'
  return (
    <>
      <div className="fill" hidden={!onLive}><Live /></div>
      <Routes>
        <Route path="/" element={null} />
        <Route path="/history" element={<History />} />
        <Route path="/notebook" element={<Notebook />} />
        <Route path="/talk" element={<Talk />} />
        <Route path="/guide" element={<Guide loggedIn />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </>
  )
}
