import { canGrow, canShrink, stepScale, useScale } from './fontScale'

export default function TextSize() {
  const s = useScale()
  return (
    <span className="tsize" role="group" aria-label="글자 크기">
      <button onClick={() => stepScale(-1)} disabled={!canShrink(s)} title="글자 작게" aria-label="글자 작게">가−</button>
      <span className="tval">{Math.round(s * 100)}%</span>
      <button onClick={() => stepScale(1)} disabled={!canGrow(s)} title="글자 크게" aria-label="글자 크게">가+</button>
    </span>
  )
}
