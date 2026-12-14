// Calls to the FastAPI backend. Same origin (/api): Vite proxy in dev, Vercel rewrite in production.

export type User = { id: number; username: string; name: string; is_admin: boolean }
export type Sentence = { orig: string; reading: string; ko: string; uncertain: boolean }
export type Vocab = { word: string; reading: string; pos: string; meaning: string; example: string; example_reading: string; example_ko: string; level: string }
export type Grammar = { pattern: string; explain: string; in_scene: string; example: string; example_reading: string; example_ko: string }
export type ExplainData = { title: string; lang: string; sentences: Sentence[]; vocab: Vocab[]; grammar: Grammar[]; tip: string; fixes: string }
export type Explanation = { id: number; created_at: string; lang: string; title: string; clip_ids: number[]; data: ExplainData; repeats?: string[] }
export type HistoryItem = { id: number; created_at: string; lang: string; title: string; clip_ids: number[]; preview: string; vocab_count: number }
type Ref = { id: number; title: string }
export type NoteVocab = Vocab & { lang: string; count: number; last_at: string; explanations: Ref[] }
export type NoteGrammar = Grammar & { lang: string; count: number; last_at: string; explanations: Ref[] }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch('/api' + path, { credentials: 'same-origin', ...init })
  if (!r.ok) {
    let msg = `오류 (${r.status})`
    try { msg = (await r.json()).detail || msg } catch { /* not json */ }
    if (r.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('vs-logged-out'))
    throw new ApiError(r.status, msg)
  }
  const ct = r.headers.get('content-type') || ''
  return (ct.includes('json') ? r.json() : r.blob()) as Promise<T>
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export type TalkStatus = { daily_min: number; left_sec: number; session_min: number; gemini: boolean; openai: boolean }
export type TalkStartReq = { provider: string; lang: string; level: string; scene: string; custom: string; material: string }
export type TalkLine = { role: 'user' | 'ai'; text: string }

export const api = {
  me: () => req<User>('/auth/me'),
  rename: (name: string) => req<User>('/auth/me', { ...json({ name }), method: 'PATCH' }),
  login: (username: string, password: string) => req<User>('/auth/login', json({ username, password })),
  logout: () => req('/auth/logout', { method: 'POST' }),
  signup: (email: string, name: string, password: string) => req<{ ok: true }>('/auth/signup', json({ email, name, password })),
  resend: (email: string) => req<{ ok: true }>('/auth/resend', json({ email })),
  verify: (token: string) => req<User>('/auth/verify', json({ token })),
  forgot: (email: string) => req<{ ok: true }>('/auth/forgot', json({ email })),
  reset: (token: string, password: string) => req<User>('/auth/reset', json({ token, password })),
  transcribe: (audio: Blob, lang: string, prev: string) => {
    const f = new FormData()
    f.append('audio', audio, 'a.webm')
    f.append('lang', lang)
    f.append('prev', prev)
    return req<{ text: string }>('/transcribe', { method: 'POST', body: f })
  },
  explain: (context: string[], lines: { id: number; text: string }[], clips: Blob[], levels: Record<string, string> = {}) => {
    const f = new FormData()
    f.append('payload', JSON.stringify({ context, lines, levels }))
    clips.forEach((c, i) => f.append('clips', c, `${i}.webm`))
    return req<Explanation>('/explain', { method: 'POST', body: f })
  },
  history: (p: { lang?: string; q?: string; before_id?: number }) => {
    const s = new URLSearchParams()
    if (p.lang) s.set('lang', p.lang)
    if (p.q) s.set('q', p.q)
    if (p.before_id) s.set('before_id', String(p.before_id))
    return req<HistoryItem[]>('/history?' + s)
  },
  historyOne: (id: number) => req<Explanation>(`/history/${id}`),
  historyDelete: (id: number) => req(`/history/${id}`, { method: 'DELETE' }),
  clip: (id: number) => req<Blob>(`/clips/${id}`),
  notebook: (lang: string) => req<{ vocab: NoteVocab[]; grammar: NoteGrammar[] }>('/notebook' + (lang ? `?lang=${lang}` : '')),
  talkStatus: () => req<TalkStatus>('/talk/status'),
  talkStart: (b: TalkStartReq) => req<import('./talkClient').Conn>('/talk/start', json(b)),
  talkEnd: (id: number, b: { seconds: number; lang: string; level: string; transcript: TalkLine[] }) =>
    req<({ saved: false } | ({ saved: true } & Explanation))>(`/talk/${id}/end`, json(b)),
  tts: (text: string) => req<Blob>('/tts', json({ text })),
}

export const LANG_NAMES: Record<string, string> = {
  zh: '🇨🇳 중국어', ja: '🇯🇵 일본어', en: '🇺🇸 영어', it: '🇮🇹 이탈리아어', es: '🇪🇸 스페인어', fr: '🇫🇷 프랑스어', de: '🇩🇪 독일어', ko: '🇰🇷 한국어', other: '🌐 기타',
}
