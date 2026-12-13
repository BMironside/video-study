// Screens before login: 로그인, 회원가입 (email confirmation), 비밀번호 찾기, and the pages the mailed links open.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, ApiError, type User } from '../api'

type OnLogin = { onLogin: (u: User) => void }

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="login">
      <p className="brand">영상으로 외국어 공부</p>
      <h1>{title}</h1>
      {children}
    </div>
  )
}

function useSubmit() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try { await fn() } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  return { busy, error, run }
}

function ResendButton({ email }: { email: string }) {
  const [msg, setMsg] = useState('')
  const { busy, error, run } = useSubmit()
  return (
    <>
      <button type="button" disabled={busy} onClick={() => run(async () => { await api.resend(email); setMsg('확인 메일을 다시 보냈어요.') })}>
        확인 메일 다시 보내기
      </button>
      {msg && <p className="ok" role="status">{msg}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}

export function Login({ onLogin }: OnLogin) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [unverified, setUnverified] = useState(false)
  const { busy, error, run } = useSubmit()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setUnverified(false)
    run(async () => {
      try { onLogin(await api.login(email, password)) } catch (err) {
        if (err instanceof ApiError && err.status === 403) setUnverified(true)
        throw err
      }
    })
  }
  return (
    <Shell title="로그인">
      <form onSubmit={submit}>
        <label>이메일<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required autoFocus /></label>
        <label>비밀번호<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="p" disabled={busy}>{busy ? '로그인 중…' : '로그인'}</button>
      </form>
      {unverified && <ResendButton email={email} />}
      <p className="links"><Link to="/signup">회원가입</Link><Link to="/forgot">비밀번호를 잊었어요</Link></p>
      <p className="links"><Link to="/guide">처음이세요? 사용법 보기</Link></p>
    </Shell>
  )
}

export function Signup() {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [sent, setSent] = useState(false)
  const { busy, error, run } = useSubmit()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run(async () => { await api.signup(email, name, password); setSent(true) })
  }
  if (sent) {
    return (
      <Shell title="메일을 확인해 주세요">
        <p><b>{email}</b> 주소로 확인 메일을 보냈어요. 메일의 <b>"이메일 확인"</b> 버튼을 누르면 가입이 끝나고 바로 로그인돼요.</p>
        <p className="empty">메일이 안 보이면 스팸함도 확인해 주세요. 링크는 24시간 동안 쓸 수 있어요.</p>
        <ResendButton email={email} />
        <p className="links"><Link to="/">로그인 화면으로</Link></p>
      </Shell>
    )
  }
  return (
    <Shell title="회원가입">
      <form onSubmit={submit}>
        <label>이메일<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required autoFocus /></label>
        <label>이름<input autoComplete="name" value={name} onChange={e => setName(e.target.value)} required maxLength={50} /></label>
        <label>비밀번호 <span className="hint">(8자 이상)</span><input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} required minLength={8} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="p" disabled={busy}>{busy ? '보내는 중…' : '가입하기'}</button>
      </form>
      <p className="links"><Link to="/">이미 계정이 있어요</Link></p>
    </Shell>
  )
}

export function Forgot() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const { busy, error, run } = useSubmit()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run(async () => { await api.forgot(email); setSent(true) })
  }
  return (
    <Shell title="비밀번호 찾기">
      {sent ? (
        <p role="status">가입된 주소라면 <b>{email}</b>(으)로 비밀번호 재설정 메일을 보냈어요. 메일의 버튼을 눌러 새 비밀번호를 정해 주세요. 링크는 30분 동안 쓸 수 있어요.</p>
      ) : (
        <form onSubmit={submit}>
          <p className="empty">가입한 이메일 주소를 넣으면 비밀번호를 새로 정하는 링크를 보내 드려요.</p>
          <label>이메일<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required autoFocus /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="p" disabled={busy}>{busy ? '보내는 중…' : '재설정 메일 보내기'}</button>
        </form>
      )}
      <p className="links"><Link to="/">로그인 화면으로</Link></p>
    </Shell>
  )
}

/** /verify?token=… (opened from the sign-up mail): confirm and log in */
export function Verify({ onLogin }: OnLogin) {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const [error, setError] = useState('')
  const done = useRef(false)
  useEffect(() => {
    if (done.current) return // the token works once; StrictMode runs effects twice in development
    done.current = true
    api.verify(params.get('token') || '').then(u => { onLogin(u); nav('/', { replace: true }) }, e => setError((e as Error).message))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Shell title="이메일 확인">
      {error ? <p className="error" role="alert">{error}</p> : <p role="status">확인하는 중이에요…</p>}
      {error && <p className="links"><Link to="/">로그인 화면으로</Link></p>}
    </Shell>
  )
}

/** /reset?token=… (opened from the reset mail): set a new password and log in */
export function Reset({ onLogin }: OnLogin) {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const { busy, error, run } = useSubmit()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    run(async () => {
      if (pw !== pw2) throw new Error('두 번 입력한 비밀번호가 달라요')
      onLogin(await api.reset(params.get('token') || '', pw))
      nav('/', { replace: true })
    })
  }
  return (
    <Shell title="새 비밀번호 정하기">
      <form onSubmit={submit}>
        <label>새 비밀번호 <span className="hint">(8자 이상)</span><input type="password" autoComplete="new-password" value={pw} onChange={e => setPw(e.target.value)} required minLength={8} autoFocus /></label>
        <label>한 번 더<input type="password" autoComplete="new-password" value={pw2} onChange={e => setPw2(e.target.value)} required minLength={8} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="p" disabled={busy}>{busy ? '바꾸는 중…' : '비밀번호 바꾸기'}</button>
      </form>
      <p className="links"><Link to="/forgot">메일 다시 받기</Link></p>
    </Shell>
  )
}
