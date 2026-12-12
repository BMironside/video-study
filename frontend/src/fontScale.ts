// Text size for the transcript, cards, history and notebook (가− / 가+), remembered in this browser.
import { useSyncExternalStore } from 'react'

const KEY = 'vs-text-scale'
const STEPS = [0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4]
const DEFAULT = 0.9
const subs = new Set<() => void>()

export function getScale(): number {
  const v = Number(localStorage.getItem(KEY))
  return STEPS.includes(v) ? v : DEFAULT
}
export function stepScale(dir: 1 | -1) {
  const i = STEPS.indexOf(getScale())
  const next = STEPS[Math.min(STEPS.length - 1, Math.max(0, i + dir))]
  localStorage.setItem(KEY, String(next))
  subs.forEach(f => f())
}
export function useScale(): number {
  return useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, getScale)
}
export const canShrink = (s: number) => s > STEPS[0]
export const canGrow = (s: number) => s < STEPS[STEPS.length - 1]
