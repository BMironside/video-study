// One player for the whole app: AI voice (🔊) and original clips (▶ 원음).
// Pressing the playing button again stops it. The speed applies to both.
import { useSyncExternalStore } from 'react'
import { api } from './api'

let current: string | null = null // key of the button that is playing
let audio: HTMLAudioElement | null = null
let queue: Blob[] = []
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
const ttsCache = new Map<string, Blob>()

export function getRate(): number {
  return Number(localStorage.getItem('vs-rate') || '1')
}
export function setRate(r: number) {
  localStorage.setItem('vs-rate', String(r))
  if (audio) audio.playbackRate = r
  emit()
}

export function stop() {
  queue = []
  if (audio) { audio.pause(); audio = null }
  current = null
  emit()
}

function playOne(b: Blob, key: string): Promise<void> {
  return new Promise(res => {
    if (current !== key) return res()
    const a = new Audio(URL.createObjectURL(b))
    a.playbackRate = getRate()
    a.preservesPitch = true
    a.onended = () => res()
    a.onerror = () => res()
    audio = a
    a.play().catch(() => res())
  })
}

async function run(key: string, load: () => Promise<Blob[]>) {
  const again = current === key
  stop()
  if (again) return
  current = key
  emit()
  try {
    queue = await load()
    while (queue.length && current === key) await playOne(queue.shift()!, key)
  } catch { /* fall through to stop */ }
  if (current === key) stop()
}

export function sayText(text: string, key = 'tts:' + text) {
  return run(key, async () => {
    let b = ttsCache.get(text)
    if (!b) { b = await api.tts(text); ttsCache.set(text, b) }
    return [b]
  })
}

export function playClips(key: string, load: () => Promise<Blob[]>) {
  return run(key, load)
}

export function usePlaying(): string | null {
  return useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => current)
}
export function useRate(): number {
  return useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, getRate)
}
