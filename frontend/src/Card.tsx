// Explanation card: sentences, 📘 vocabulary, 📐 grammar, tip, fixes. 🔊 on every foreign sentence, ▶ 원음 in the title.
import type { ExplainData, Vocab, Grammar } from './api'
import { LANG_NAMES } from './api'
import { playClips, sayText, usePlaying } from './audio'

export function Say({ text }: { text: string }) {
  const playing = usePlaying()
  const key = 'tts:' + text
  if (!text.trim()) return null
  return (
    <button className={'say' + (playing === key ? ' on' : '')} onClick={e => { e.stopPropagation(); sayText(text, key) }}
      title="AI 음성으로 듣기" aria-label={`AI 음성으로 듣기: ${text}`}>🔊</button>
  )
}

function Example({ x }: { x: Vocab | Grammar }) {
  if (!x.example) return null
  return (
    <>
      <div className="o ex"><span className="exl">예)</span> {x.example} <Say text={x.example} /></div>
      {x.example_reading && <div className="r">{x.example_reading}</div>}
      <div className="k">{x.example_ko}</div>
    </>
  )
}

type Props = {
  data: ExplainData
  clipKey: string
  loadClips?: () => Promise<Blob[]> // original audio of the explained lines, if any
  repeats?: string[]
  meta?: React.ReactNode
}

export default function Card({ data, clipKey, loadClips, repeats = [], meta }: Props) {
  const playing = usePlaying()
  const okey = 'orig:' + clipKey
  return (
    <article className="note">
      <h3>
        <span>{LANG_NAMES[data.lang] || ''} · {data.title}</span>
        {loadClips && (
          <button className={'say' + (playing === okey ? ' on' : '')} onClick={() => playClips(okey, loadClips)} title="해석한 줄의 실제 영상 소리">▶ 원음</button>
        )}
        {meta}
      </h3>
      {data.sentences.map((s, i) => (
        <div key={i} className="sent">
          <div className="o">{s.orig}{s.uncertain && <span title="받아쓰기를 문맥으로 고치거나 추정한 문장"> ⚠️</span>} <Say text={s.orig} /></div>
          {s.reading && <div className="r">{s.reading}</div>}
          <div className="k">{s.ko}</div>
        </div>
      ))}
      {data.vocab.length > 0 && <h4>📘 핵심 단어</h4>}
      {data.vocab.map((v, i) => (
        <div key={i} className="vb">
          <div className="o w">{v.word} <Say text={v.word} />{repeats.includes(v.word) && <span className="again">또 나왔어요</span>}</div>
          <div className="meta">{[v.reading, v.pos].filter(Boolean).join(' · ')}{v.level && <span className="lv">{v.level}</span>}</div>
          <div className="k">{v.meaning}</div>
          <Example x={v} />
        </div>
      ))}
      {data.grammar.length > 0 && <h4>📐 문법 포인트</h4>}
      {data.grammar.map((g, i) => (
        <div key={i} className="gb">
          <div className="pat">{g.pattern}</div>
          <div className="k">{g.explain}</div>
          {g.in_scene && <div className="sc">장면 속: {g.in_scene}</div>}
          <Example x={g} />
        </div>
      ))}
      {data.tip && <p className="tip">💡 {data.tip}</p>}
      {data.fixes && <p className="fix">⚠️ 받아쓰기 보정: {data.fixes}</p>}
    </article>
  )
}
