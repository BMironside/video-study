// 대화 연습: realtime voice conversation with an AI partner, using the user's saved study material.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Explanation, type TalkStatus } from '../api'
import Card, { Say } from '../Card'
import { LEVELS, loadLevels, saveLevels } from '../levels'
import { connect, type Conn, type Session } from '../talkClient'
import TextSize from '../TextSize'
import { useScale } from '../fontScale'

const LANGS: [string, string][] = [['en', '영어'], ['zh', '중국어'], ['ja', '일본어'], ['it', '이탈리아어'], ['es', '스페인어'], ['fr', '프랑스어'], ['de', '독일어']]
const SCENES: [string, string][] = [
  ['free', '자유 대화'], ['review', '내 학습 내용 복습 퀴즈'], ['listening', '듣기 문제'],
  ['restaurant', '역할극: 식당'], ['travel', '역할극: 여행'], ['shopping', '역할극: 쇼핑'], ['work', '역할극: 회사'], ['doctor', '역할극: 병원·약국'],
]
const PROVIDERS: [string, string][] = [['gemini', 'Gemini Live (추천·저렴)'], ['openai-mini', 'OpenAI 실시간 mini']]
const MATERIALS: [string, string][] = [['recent', '최근 학습 기록 5개'], ['notebook', '노트 전체 (최근 40개 기록)'], ['none', '쓰지 않음']]

type Bubble = { id: string; role: 'user' | 'ai'; text: string }
type Phase = 'setup' | 'connecting' | 'live' | 'saving' | 'done'

const load = <T,>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') } } catch { return d } }
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export default function Talk() {
  const scale = useScale()
  const [st, setSt] = useState<TalkStatus | null>(null)
  const [form, setForm] = useState(() => {
    const f = load('vs-talk', { provider: 'gemini', lang: 'en', scene: 'free', custom: '', material: 'recent' })
    return PROVIDERS.some(([v]) => v === f.provider) ? f : { ...f, provider: 'gemini' }
  })
  const [levels, setLevels] = useState(loadLevels)
  const [phase, setPhase] = useState<Phase>('setup')
  const [voice, setVoice] = useState('')
  const [lines, setLines] = useState<Bubble[]>([])
  const [error, setError] = useState('')
  const [muted, setMuted] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [result, setResult] = useState<Explanation | null>(null)
  const sess = useRef<Session | null>(null)
  const conn = useRef<Conn | null>(null)
  const t0 = useRef(0)
  const linesRef = useRef<Bubble[]>([])
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => { api.talkStatus().then(setSt, e => setError(e.message)) }, [])
  useEffect(() => { localStorage.setItem('vs-talk', JSON.stringify(form)) }, [form])
  useEffect(() => { saveLevels(levels) }, [levels])
  useEffect(() => { linesRef.current = lines; const m = listRef.current; if (m) m.scrollTop = m.scrollHeight }, [lines])
  useEffect(() => () => sess.current?.stop(), [])

  // timer + automatic stop at the time limit
  useEffect(() => {
    if (phase !== 'live') return
    const iv = setInterval(() => {
      const s = (Date.now() - t0.current) / 1000
      setElapsed(s)
      if (conn.current && s >= conn.current.seconds) finish('시간이 다 되어 대화를 마쳤어요')
    }, 500)
    return () => clearInterval(iv)
  })

  const level = levels[form.lang] || ''
  const set = (p: Partial<typeof form>) => setForm(f => ({ ...f, ...p }))

  async function start() {
    setError(''); setLines([]); setResult(null); setElapsed(0); setMuted(false)
    setPhase('connecting')
    try {
      const c = await api.talkStart({ ...form, level })
      conn.current = c
      sess.current = await connect(c, {
        line: (id, role, text, append) => setLines(ls => {
          const i = ls.findIndex(b => b.id === id)
          if (i < 0) return [...ls, { id, role, text }]
          const n = ls.slice()
          n[i] = { ...n[i], text: append ? n[i].text + text : text }
          return n
        }),
        state: s => {
          if (s === 'live' && t0.current === 0) { t0.current = Date.now(); setPhase('live') }
          setVoice(s === 'speaking' ? 'AI가 말하는 중' : s === 'listening' ? '듣는 중 · 말해 보세요' : s === 'connecting' ? '연결 중…' : '')
        },
        error: msg => setError(msg),
        closed: () => { if (sess.current) finish() },
      })
    } catch (e) {
      const m = (e as Error).message
      setError(/Permission|NotAllowed/i.test(m) ? '마이크 사용을 허락해 주세요 (주소창 왼쪽 자물쇠 → 마이크 허용)' : m)
      sess.current?.stop(); sess.current = null
      setPhase('setup'); t0.current = 0
    }
  }

  async function finish(note = '') {
    const s = sess.current
    if (!s || !conn.current) return
    sess.current = null
    s.stop()
    const seconds = t0.current ? Math.round((Date.now() - t0.current) / 1000) : 0
    t0.current = 0
    setPhase('saving'); setVoice('')
    if (note) setError(note)
    const transcript = linesRef.current.filter(b => b.text.trim() && b.text !== '…').map(b => ({ role: b.role, text: b.text }))
    try {
      const r = await api.talkEnd(conn.current.usage_id, { seconds, lang: form.lang, level, transcript })
      if (r.saved) setResult(r)
      setPhase('done')
    } catch (e) {
      setError('대화 정리에 실패했어요: ' + (e as Error).message)
      setPhase('done')
    }
    api.talkStatus().then(setSt, () => {})
  }

  const busy = phase === 'connecting' || phase === 'live' || phase === 'saving'
  const left = st ? Math.max(0, st.left_sec - (phase === 'live' ? elapsed : 0)) : 0
  const providerOk = (p: string) => !st || (p === 'gemini' ? st.gemini : st.openai)

  return (
    <div className="page talk">
      <div className="bar">
        <h2>🎙 대화 연습</h2>
        <label>AI <select value={form.provider} disabled={busy} onChange={e => set({ provider: e.target.value })}>
          {PROVIDERS.map(([v, n]) => <option key={v} value={v} disabled={!providerOk(v)}>{n}</option>)}
        </select></label>
        <label>언어 <select value={form.lang} disabled={busy} onChange={e => set({ lang: e.target.value })}>
          {LANGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select></label>
        {LEVELS[form.lang] && <label>수준 <select value={level} disabled={busy} onChange={e => setLevels(m => ({ ...m, [form.lang]: e.target.value }))}>
          <option value="">미정</option>
          {LEVELS[form.lang].map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select></label>}
        <TextSize />
        <span className="sp" />
        {st && st.daily_min > 0 && <span className="pill">오늘 남은 시간 {mmss(left)}</span>}
      </div>

      <div className="list" ref={listRef} style={{ zoom: scale }}>
        {phase === 'setup' ? (
          <div className="talk-setup">
            <label>상황 <select value={form.scene} onChange={e => set({ scene: e.target.value })}>
              {SCENES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select></label>
            <label>하고 싶은 주제 (선택) <input value={form.custom} maxLength={300} placeholder="예: 주말에 본 드라마 이야기, 회사 면접 연습" onChange={e => set({ custom: e.target.value })} /></label>
            <label>참고할 학습 내용 <select value={form.material} onChange={e => set({ material: e.target.value })}>
              {MATERIALS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select></label>
            <p className="small">고른 언어로 해석해 둔 학습 기록의 단어·문법·대사를 AI가 대화에 섞어 써요. 대화가 끝나면 고칠 표현과 새 표현을 정리해서 학습 기록과 노트에 저장해요.</p>
            <p className="small">🎧 <b>이어폰을 쓰면</b> AI 목소리가 마이크로 다시 들어가지 않아 훨씬 잘 돼요. 처음 시작할 때 마이크 사용을 허락해 주세요.</p>
          </div>
        ) : null}

        {lines.map(b => (
          <div key={b.id} className={'bub ' + b.role}>
            <span className="who">{b.role === 'user' ? '나' : 'AI'}</span>
            <span className="tx">{b.text}</span>
            {b.role === 'ai' && phase !== 'live' && b.text.length > 1 && <Say text={b.text} />}
          </div>
        ))}

        {phase === 'saving' && <div className="note wait">대화를 정리하는 중이에요… (10~30초)</div>}
        {result && <Card data={result.data} clipKey={'talk:' + result.id} meta={<Link to="/history">학습 기록에 저장됐어요 →</Link>} />}
        {phase === 'done' && !result && lines.length > 0 && !error && <p className="empty pad">내가 한 말이 없어서 정리할 내용이 없어요.</p>}
      </div>

      <div className="bar talk-ctl">
        {error && <span className="error" role="alert">{error}</span>}
        <span className={'pill' + (phase === 'live' ? ' on' : '')} role="status">
          {phase === 'connecting' ? '연결 중…' : phase === 'live' ? `${voice || '대화 중'} · ${mmss(elapsed)}` : phase === 'saving' ? '정리 중…' : '대기'}
        </span>
        <span className="sp" />
        {phase === 'live' && <button onClick={() => { setMuted(m => { sess.current?.mute(!m); return !m }) }}>{muted ? '🔇 마이크 켜기' : '🎤 마이크 끄기'}</button>}
        {phase === 'done' && <button onClick={() => { setPhase('setup'); setLines([]); setResult(null); setError('') }}>상황 바꾸기</button>}
        {phase === 'live' || phase === 'connecting'
          ? <button className="p" onClick={() => finish()} disabled={phase === 'connecting'}>대화 끝내고 정리하기</button>
          : <button className="p" onClick={start} disabled={phase === 'saving' || !providerOk(form.provider) || (!!st && st.daily_min > 0 && st.left_sec < 30)}>
              {phase === 'done' ? '새 대화 시작' : '대화 시작'}
            </button>}
      </div>
    </div>
  )
}
