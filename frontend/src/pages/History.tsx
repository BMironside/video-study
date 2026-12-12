// 학습 기록: every saved explanation, newest first. Filter by language, search, open a card, play 🔊 / ▶ 원음.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, LANG_NAMES, type Explanation, type HistoryItem } from '../api'
import Card from '../Card'
import TextSize from '../TextSize'
import { useScale } from '../fontScale'

const fmt = (iso: string) => new Date(iso).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })
const day = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })

export default function History() {
  const scale = useScale()
  const [params, setParams] = useSearchParams()
  const [lang, setLang] = useState('')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<HistoryItem[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<Record<number, Explanation | 'loading'>>({})
  const focus = Number(params.get('id') || 0)

  async function load(reset: boolean) {
    setLoading(true)
    setError('')
    try {
      const before = reset ? 0 : items[items.length - 1]?.id || 0
      const got = await api.history({ lang, q, before_id: before })
      setItems(reset ? got : [...items, ...got])
      setMore(got.length === 30)
    } catch (e) {
      setError((e as Error).message)
    }
    setLoading(false)
  }
  useEffect(() => { const t = setTimeout(() => load(true), q ? 300 : 0); return () => clearTimeout(t) }, [lang, q]) // eslint-disable-line react-hooks/exhaustive-deps

  async function toggle(id: number) {
    if (open[id]) { const o = { ...open }; delete o[id]; setOpen(o); return }
    setOpen(o => ({ ...o, [id]: 'loading' }))
    try {
      const ex = await api.historyOne(id)
      setOpen(o => ({ ...o, [id]: ex }))
    } catch (e) {
      setError((e as Error).message)
      setOpen(o => { const c = { ...o }; delete c[id]; return c })
    }
  }
  useEffect(() => { if (focus && !open[focus]) { toggle(focus); setParams({}, { replace: true }) } }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(id: number) {
    if (!window.confirm('이 해석 기록을 지울까요? 지우면 되돌릴 수 없어요.')) return
    try {
      await api.historyDelete(id)
      setItems(items.filter(i => i.id !== id))
    } catch (e) {
      setError((e as Error).message)
    }
  }

  let lastDay = ''
  return (
    <div className="page">
      <div className="bar">
        <h2>학습 기록</h2>
        <TextSize />
        <label>언어 <select value={lang} onChange={e => setLang(e.target.value)}>
          <option value="">전체</option>
          {Object.entries(LANG_NAMES).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select></label>
        <input type="search" placeholder="검색 (원문, 번역, 단어)" value={q} onChange={e => setQ(e.target.value)} aria-label="학습 기록 검색" />
      </div>
      <div className="list" style={{ zoom: scale }}>
        {error && <p className="error" role="alert">{error}</p>}
        {!loading && !items.length && !error && <p className="empty">{q || lang ? '찾는 기록이 없어요.' : '아직 기록이 없어요. 받아쓰기 화면에서 해석을 요청하면 여기에 쌓여요.'}</p>}
        {items.map(it => {
          const d = day(it.created_at)
          const head = d !== lastDay ? <h3 className="day">{d}</h3> : null
          lastDay = d
          const ex = open[it.id]
          return (
            <section key={it.id}>
              {head}
              <button className="item" onClick={() => toggle(it.id)} aria-expanded={!!ex}>
                <span className="lang">{LANG_NAMES[it.lang] || it.lang}</span>
                <span className="title">{it.title}</span>
                <span className="prev">{it.preview}</span>
                <span className="when">{fmt(it.created_at)} · 단어 {it.vocab_count}{it.clip_ids.length ? ' · 원음 있음' : ''}</span>
              </button>
              {ex === 'loading' && <p className="empty pad">불러오는 중…</p>}
              {ex && ex !== 'loading' && (
                <Card data={ex.data} clipKey={'hist:' + ex.id}
                  loadClips={ex.clip_ids.length ? () => Promise.all(ex.clip_ids.map(api.clip)) : undefined}
                  meta={<button className="say del" onClick={() => remove(ex.id)} title="이 기록 지우기">지우기</button>} />
              )}
            </section>
          )
        })}
        {more && <button className="moreb" onClick={() => load(false)} disabled={loading}>{loading ? '불러오는 중…' : '더 보기'}</button>}
      </div>
    </div>
  )
}
