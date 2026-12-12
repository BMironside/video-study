// 단어·문법 노트: vocabulary and grammar gathered from the history. Items met more than once are marked.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, LANG_NAMES, type NoteGrammar, type NoteVocab } from '../api'
import { Say } from '../Card'
import TextSize from '../TextSize'
import { useScale } from '../fontScale'

export default function Notebook() {
  const scale = useScale()
  const [tab, setTab] = useState<'vocab' | 'grammar'>('vocab')
  const [lang, setLang] = useState('')
  const [onlyRepeat, setOnlyRepeat] = useState(false)
  const [data, setData] = useState<{ vocab: NoteVocab[]; grammar: NoteGrammar[] } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    setData(null)
    setError('')
    api.notebook(lang).then(setData, e => setError((e as Error).message))
  }, [lang])

  const vocab = (data?.vocab || []).filter(v => !onlyRepeat || v.count > 1)
  const grammar = (data?.grammar || []).filter(g => !onlyRepeat || g.count > 1)
  const refs = (x: { explanations: { id: number; title: string }[] }) => (
    <div className="refs">나온 장면: {x.explanations.map((e, i) => <Link key={i} to={`/history?id=${e.id}`}>{e.title}</Link>)}</div>
  )

  return (
    <div className="page">
      <div className="bar">
        <h2>단어·문법 노트</h2>
        <TextSize />
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'vocab'} className={tab === 'vocab' ? 'p' : ''} onClick={() => setTab('vocab')}>📘 단어 {data ? `(${vocab.length})` : ''}</button>
          <button role="tab" aria-selected={tab === 'grammar'} className={tab === 'grammar' ? 'p' : ''} onClick={() => setTab('grammar')}>📐 문법 {data ? `(${grammar.length})` : ''}</button>
        </div>
        <label>언어 <select value={lang} onChange={e => setLang(e.target.value)}>
          <option value="">전체</option>
          {Object.entries(LANG_NAMES).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select></label>
        <label className="chk"><input type="checkbox" checked={onlyRepeat} onChange={e => setOnlyRepeat(e.target.checked)} /> 두 번 이상 나온 것만</label>
      </div>
      <div className="list" style={{ zoom: scale }}>
        {error && <p className="error" role="alert">{error}</p>}
        {!data && !error && <p className="empty">불러오는 중…</p>}
        {data && tab === 'vocab' && !vocab.length && <p className="empty">아직 모인 단어가 없어요.</p>}
        {data && tab === 'grammar' && !grammar.length && <p className="empty">아직 모인 문법이 없어요.</p>}
        {tab === 'vocab' && vocab.map((v, i) => (
          <div key={i} className="note vb">
            <div className="o w">{v.word} <Say text={v.word} />{v.count > 1 && <span className="again">{v.count}번 나옴</span>}</div>
            <div className="meta">{[LANG_NAMES[v.lang], v.reading, v.pos].filter(Boolean).join(' · ')}{v.level && <span className="lv">{v.level}</span>}</div>
            <div className="k">{v.meaning}</div>
            {v.example && <div className="o ex"><span className="exl">예)</span> {v.example} <Say text={v.example} /></div>}
            {v.example_reading && <div className="r">{v.example_reading}</div>}
            {v.example && <div className="k">{v.example_ko}</div>}
            {refs(v)}
          </div>
        ))}
        {tab === 'grammar' && grammar.map((g, i) => (
          <div key={i} className="note gb">
            <div className="pat">{g.pattern}{g.count > 1 && <span className="again">{g.count}번 나옴</span>}</div>
            <div className="meta">{LANG_NAMES[g.lang]}</div>
            <div className="k">{g.explain}</div>
            {g.in_scene && <div className="sc">장면 속: {g.in_scene} <Say text={g.in_scene} /></div>}
            {g.example && <div className="o ex"><span className="exl">예)</span> {g.example} <Say text={g.example} /></div>}
            {g.example_reading && <div className="r">{g.example_reading}</div>}
            {g.example && <div className="k">{g.example_ko}</div>}
            {refs(g)}
          </div>
        ))}
      </div>
    </div>
  )
}
