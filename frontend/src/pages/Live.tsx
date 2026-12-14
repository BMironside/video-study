// 받아쓰기 화면: share a tab's audio, cut it into speech segments, transcribe each, and explain selected lines.
// "🪟 작은 창" moves the panel into an always-on-top Document Picture-in-Picture window (Chrome/Edge 116+).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { api, type Explanation } from '../api'
import Card from '../Card'
import { playClips, sayText, setRate, usePlaying, useRate } from '../audio'
import TextSize from '../TextSize'
import { useScale } from '../fontScale'

const MIME = 'audio/webm;codecs=opus'
const THR = 0.012, END_SILENCE = 650, MIN_SPEECH = 400, MAX_LEN = 12000
const JUNK = /^(ご視聴ありがとうございました。?|ありがとうございました。?|Thank you\.?|Thanks for watching!?|字幕.*|请不吝点赞.*|\[.*\]|\(.*\)|♪+|\.+)$/i
const LANGS: [string, string][] = [['auto', '자동 감지'], ['ja', '일본어'], ['zh', '중국어'], ['en', '영어'], ['it', '이탈리아어'], ['es', '스페인어'], ['fr', '프랑스어'], ['de', '독일어'], ['ko', '한국어']]
// learner level per language, sent with each explain request so the AI skips what the learner already knows
const CEFR: [string, string][] = [['A1', 'A1 입문'], ['A2', 'A2 초급'], ['B1', 'B1 중급'], ['B2', 'B2 중상급'], ['C1', 'C1 고급'], ['C2', 'C2 원어민급']]
const LEVELS: Record<string, [string, string][]> = {
  zh: [['HSK1', 'HSK1 입문'], ['HSK2', 'HSK2 초급'], ['HSK3', 'HSK3 초중급'], ['HSK4', 'HSK4 중급'], ['HSK5', 'HSK5 중상급'], ['HSK6', 'HSK6 고급']],
  ja: [['N5', 'N5 입문'], ['N4', 'N4 초급'], ['N3', 'N3 중급'], ['N2', 'N2 중상급'], ['N1', 'N1 고급']],
  en: CEFR, it: CEFR, es: CEFR, fr: CEFR, de: CEFR,
}
const loadLevels = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem('vs-levels') || '{}') } catch { return {} } }

type Line = { id: number; at: string; text: string; state: 'wait' | 'ok' | 'err'; marked: boolean }
type Note = { req: number; afterId: number; lineIds: number[]; state: 'wait' | 'done' | 'err'; error?: string; ex?: Explanation }
type Rec = MediaRecorder & { parts: Blob[]; t0: number; speech: number; last: number }

declare global {
  interface Window { documentPictureInPicture?: { requestWindow(o: { width: number; height: number }): Promise<Window>; window: Window | null } }
}

export default function Live() {
  const [lines, setLines] = useState<Line[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [status, setStatus] = useState<{ t: string; on?: boolean }>({ t: '대기 중' })
  const [sharing, setSharing] = useState(false)
  const [lang, setLang] = useState(() => localStorage.getItem('vs-lang') || 'auto')
  const [pipWin, setPipWin] = useState<Window | null>(null)
  const rate = useRate()
  const scale = useScale()
  const playing = usePlaying()

  const langRef = useRef(lang)
  const [levels, setLevels] = useState(loadLevels)
  useEffect(() => { localStorage.setItem('vs-levels', JSON.stringify(levels)) }, [levels])
  const prevText = useRef('')
  const clips = useRef(new Map<number, Blob>()) // line id -> recorded audio (memory only)
  const eng = useRef<{ stream?: MediaStream; ac?: AudioContext; an?: AnalyserNode; rec?: Rec; iv?: number; seq: number; pending: number }>({ seq: 0, pending: 0 })
  const mainRef = useRef<HTMLElement>(null)
  const vuRef = useRef<HTMLElement>(null)
  const stick = useRef(true)

  useEffect(() => { langRef.current = lang; localStorage.setItem('vs-lang', lang) }, [lang])

  // keep scrolled to the bottom while the user is at the bottom
  const onScroll = () => { const m = mainRef.current; if (m) stick.current = m.scrollHeight - m.scrollTop - m.clientHeight < 120 }
  useLayoutEffect(() => { const m = mainRef.current; if (m && stick.current) m.scrollTop = m.scrollHeight }, [lines.length, notes.length, pipWin])

  const lastOk = useRef({ text: '', at: 0 })
  const patchLine = (id: number, p: Partial<Line>) => setLines(ls => ls.map(l => (l.id === id ? { ...l, ...p } : l)))

  async function upload(blob: Blob, id: number) {
    const e = eng.current
    setLines(ls => [...ls, { id, at: new Date().toLocaleTimeString('ko-KR', { hour12: false }), text: '받아쓰는 중…', state: 'wait', marked: false }])
    e.pending++
    setStatus({ t: '받아쓰는 중', on: true })
    clips.current.set(id, blob)
    try {
      const { text } = await api.transcribe(blob, langRef.current, prevText.current)
      const t = text.trim()
      const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
      // the same words again within 30 s is almost always the model echoing over music
      const echo = !!t && norm(t) === norm(lastOk.current.text) && Date.now() - lastOk.current.at < 30000
      if (!t || JUNK.test(t) || echo) {
        setLines(ls => ls.filter(l => l.id !== id)); clips.current.delete(id)
        if (echo) prevText.current = ''
      } else { patchLine(id, { text: t, state: 'ok' }); prevText.current = t; lastOk.current = { text: t, at: Date.now() } }
    } catch (err) {
      patchLine(id, { text: '받아쓰기 실패: ' + (err as Error).message, state: 'err' })
    }
    e.pending--
    if (e.stream) setStatus({ t: '듣는 중', on: true })
  }

  function newRec(): Rec {
    const r = new MediaRecorder(new MediaStream(eng.current.stream!.getAudioTracks()), { mimeType: MIME }) as Rec
    r.parts = []
    r.ondataavailable = ev => r.parts.push(ev.data)
    r.t0 = performance.now(); r.speech = 0; r.last = 0
    r.start()
    return r
  }
  function cut(send: boolean) {
    const e = eng.current, r = e.rec!
    e.rec = newRec()
    r.onstop = () => { if (send) upload(new Blob(r.parts, { type: 'audio/webm' }), ++e.seq) }
    r.stop()
  }
  function tick() {
    const e = eng.current
    if (!e.an || !e.rec) return
    const b = new Float32Array(e.an.fftSize)
    e.an.getFloatTimeDomainData(b)
    let q = 0
    for (const x of b) q += x * x
    const rms = Math.sqrt(q / b.length)
    if (vuRef.current) vuRef.current.style.width = Math.min(100, rms * 500) + '%'
    const now = performance.now(), r = e.rec
    if (rms > THR) { r.speech += 50; r.last = now }
    const len = now - r.t0
    if (r.speech >= MIN_SPEECH && now - r.last >= END_SILENCE) cut(true)
    else if (len >= MAX_LEN && r.speech >= MIN_SPEECH) cut(true)
    else if (r.speech < MIN_SPEECH && len >= 4000 && now - r.last > 1000) cut(false)
  }

  async function start() {
    const e = eng.current
    // in the small window, ask that window's browser API (the click happened there)
    const inPip = !!pipWin && !pipWin.closed
    const md = inPip ? pipWin!.navigator.mediaDevices : navigator.mediaDevices
    try {
      const stream = await md.getDisplayMedia({ video: true, audio: true, selfBrowserSurface: 'exclude' } as DisplayMediaStreamOptions)
      e.stream = stream
      if (!stream.getAudioTracks().length) { stopShare(); setStatus({ t: '오디오 없음: "탭 오디오도 공유"를 켜 주세요' }); return }
      e.ac = new AudioContext()
      e.an = e.ac.createAnalyser()
      e.an.fftSize = 1024
      e.ac.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(e.an)
      e.rec = newRec()
      e.iv = window.setInterval(tick, 50)
      stream.getTracks().forEach(t => t.addEventListener('ended', stopShare))
      setSharing(true)
      setStatus({ t: '듣는 중', on: true })
    } catch {
      setStatus({ t: inPip ? '공유 취소됨 · 작은 창에서 안 되면 원래 화면에서 시작해 주세요' : '공유 취소됨' })
    }
  }
  function stopShare() {
    const e = eng.current
    if (!e.stream && !e.rec) return
    clearInterval(e.iv)
    const r = e.rec
    if (r && r.state !== 'inactive') { r.onstop = () => { if (r.speech >= MIN_SPEECH) upload(new Blob(r.parts, { type: 'audio/webm' }), ++e.seq) }; r.stop() }
    e.rec = undefined
    e.stream?.getTracks().forEach(t => t.stop())
    e.stream = undefined
    e.ac?.close()
    e.ac = undefined
    e.an = undefined
    if (vuRef.current) vuRef.current.style.width = '0'
    setSharing(false)
    setStatus({ t: '멈춤' })
  }
  useEffect(() => () => stopShare(), []) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: number) => setLines(ls => ls.map(l => (l.id === id && l.state === 'ok' ? { ...l, marked: !l.marked } : l)))
  const clearMarks = () => setLines(ls => ls.map(l => ({ ...l, marked: false })))
  const marked = lines.filter(l => l.marked)

  async function ask() {
    const ok = lines.filter(l => l.state === 'ok')
    const sel = ok.filter(l => l.marked)
    if (!sel.length) return
    const i0 = ok.indexOf(sel[0])
    const context = ok.slice(Math.max(0, i0 - 2), i0).map(l => l.text)
    const req = Date.now()
    const ids = sel.map(l => l.id)
    setNotes(ns => [...ns, { req, afterId: ids[ids.length - 1], lineIds: ids, state: 'wait' }])
    clearMarks()
    const blobs = ids.map(id => clips.current.get(id)).filter((b): b is Blob => !!b)
    try {
      const ex = await api.explain(context, sel.map(l => ({ id: l.id, text: l.text })), blobs, lang === 'auto' ? levels : (levels[lang] ? { [lang]: levels[lang] } : {}))
      setNotes(ns => ns.map(n => (n.req === req ? { ...n, state: 'done', ex } : n)))
    } catch (err) {
      setNotes(ns => ns.map(n => (n.req === req ? { ...n, state: 'err', error: (err as Error).message } : n)))
    }
  }

  async function openPip() {
    const dpip = window.documentPictureInPicture
    if (!dpip) { setStatus({ t: '이 브라우저는 작은 창을 지원하지 않아요 (크롬·엣지 최신 버전 필요)' }); return }
    if (pipWin && !pipWin.closed) { pipWin.focus(); return }
    const w = await dpip.requestWindow({ width: 480, height: 680 })
    w.document.title = '받아쓰기'
    w.document.documentElement.lang = 'ko'
    // copy the CSS rules themselves: a <link href="/assets/…"> does not resolve inside the PiP document
    const css = [...document.styleSheets].map(sh => { try { return [...sh.cssRules].map(r => r.cssText).join('\n') } catch { return '' } }).join('\n')
    const style = w.document.createElement('style')
    style.textContent = css
    w.document.head.appendChild(style)
    w.document.body.className = 'pip'
    w.addEventListener('pagehide', () => setPipWin(null))
    setPipWin(w)
  }

  const localClips = (ids: number[]) => async () => ids.map(id => clips.current.get(id)).filter((b): b is Blob => !!b)

  const panel = (
    <div className="panel">
      <div className="bar">
        {!sharing ? <button className="p" onClick={start}>탭 공유 시작</button> : <button onClick={stopShare}>중지</button>}
        <div className="vu" title="소리 크기"><i ref={vuRef} /></div>
        <label>언어 <select value={lang} onChange={e => setLang(e.target.value)}>{LANGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        {LEVELS[lang] && <label>수준 <select value={levels[lang] || ''} onChange={e => setLevels(m => ({ ...m, [lang]: e.target.value }))} title="이 수준에서 아는 내용은 빼고 설명해요">
          <option value="">미정</option>
          {LEVELS[lang].map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select></label>}
        <span className={'pill' + (status.on ? ' on' : '')} role="status">{status.t}</span>
        <label>속도 <select value={rate} onChange={e => setRate(Number(e.target.value))}>
          {[0.6, 0.8, 1].map(r => <option key={r} value={r}>{r}×</option>)}
        </select></label>
        <TextSize />
        <span className="sp" />
        <button className="p" disabled={!marked.length} onClick={ask}>{marked.length ? `해석 요청 (${marked.length}줄)` : '해석 요청'}</button>
        <button onClick={clearMarks} disabled={!marked.length}>선택 지우기</button>
      </div>
      <main ref={mainRef} onScroll={onScroll} className="lines" style={{ zoom: scale }}>
        {!lines.length && (
          <p className="empty">
            "탭 공유 시작"을 누르고 공유 창에서 영상이 나오는 탭을 고른 뒤 <b>"탭 오디오도 공유"</b>를 켜 주세요. 말이 끊길 때마다 받아쓴 문장이 여기에 쌓여요.
            해석받고 싶은 줄을 누르거나 ☆를 눌러 고른 뒤 <b>"해석 요청"</b>을 누르면 그 줄 아래에 AI 해석이 붙고, 학습 기록에 저장돼요.
            <b> "🪟 작은 창으로 보기"</b>를 누르면 이 화면이 영상 위에 작게 떠요.
            <br /><Link to="/guide">처음이면 사용법을 먼저 봐 주세요 →</Link>
          </p>
        )}
        {lines.map(l => (
          <div key={l.id}>
            <div className={`ln ${l.state}${l.marked ? ' marked' : ''}`}>
              <time>{l.at}</time>
              <span className="tx" onClick={() => toggle(l.id)}>{l.text}</span>
              {l.state === 'ok' && (
                <span className="pb">
                  <button className={playing === 'line:' + l.id ? 'on' : ''} onClick={() => playClips('line:' + l.id, localClips([l.id]))} title="실제 영상 소리 다시 듣기">▶ 원음</button>
                  <button className={playing === 'tts:' + l.text ? 'on' : ''} onClick={() => sayText(l.text)} title="AI 음성으로 읽기">🔊 읽기</button>
                </span>
              )}
              {l.state === 'ok' && (
                <button className="star" onClick={() => toggle(l.id)} aria-pressed={l.marked} aria-label="해석 요청 표시">{l.marked ? '★' : '☆'}</button>
              )}
            </div>
            {notes.filter(n => n.afterId === l.id).map(n =>
              n.state === 'done' && n.ex ? (
                <Card key={n.req} data={n.ex.data} clipKey={'live:' + n.req} loadClips={localClips(n.lineIds)} repeats={n.ex.repeats} />
              ) : (
                <div key={n.req} className={'note ' + (n.state === 'err' ? 'err' : 'wait')}>
                  {n.state === 'err' ? '해석하지 못했어요: ' + n.error : 'AI가 해석하는 중이에요… (보통 10~30초)'}
                </div>
              ),
            )}
          </div>
        ))}
      </main>
    </div>
  )

  return (
    <div className="live">
      <div className="bar host">
        {pipWin
          ? <button onClick={() => pipWin.close()}>🪟 작은 창 닫기</button>
          : <button onClick={openPip} title="모든 기능을 영상 위의 작은 창으로 옮겨요 (크롬·엣지)">🪟 작은 창으로 보기</button>}
        <span className="empty">작은 창에서 탭 공유, 해석 요청, 듣기를 모두 할 수 있어요.</span>
      </div>
      {pipWin ? (
        <>
          <p className="empty pad">받아쓰기 화면이 작은 창에 떠 있어요. 작은 창을 닫으면 여기로 돌아와요.</p>
          {createPortal(panel, pipWin.document.body)}
        </>
      ) : panel}
    </div>
  )
}
