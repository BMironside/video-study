// Realtime voice connections for 대화 연습. The browser talks to the provider directly with a
// short-lived token from our server; transcripts of both sides come back as text events.

export type Conn =
  | { provider: 'gemini'; url: string; setup: unknown; usage_id: number; seconds: number; has_material: boolean }
  | { provider: 'openai'; url: string; key: string; usage_id: number; seconds: number; has_material: boolean }

export type Hooks = {
  /** text for one bubble; the same id is updated as more text arrives */
  line: (id: string, role: 'user' | 'ai', text: string, append: boolean) => void
  state: (s: 'connecting' | 'live' | 'speaking' | 'listening') => void
  error: (msg: string) => void
  closed: () => void
}

export type Session = { stop: () => void; mute: (m: boolean) => void }

const MIC: MediaStreamConstraints = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }

export function connect(c: Conn, h: Hooks): Promise<Session> {
  return c.provider === 'gemini' ? gemini(c, h) : openai(c, h)
}

// ---------- Gemini Live (WebSocket, 16 kHz PCM up / 24 kHz PCM down) ----------
const WORKLET = `
class Cap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1600); this.n = 0 }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i]
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0 }
    }
    return true
  }
}
registerProcessor('pcm-capture', Cap)`

function b64FromFloat(f: Float32Array): string {
  const pcm = new Int16Array(f.length)
  for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff }
  const bytes = new Uint8Array(pcm.buffer)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

function floatFromB64(b64: string): Float32Array<ArrayBuffer> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1)
  const f = new Float32Array(pcm.length)
  for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 0x8000
  return f
}

async function gemini(c: Extract<Conn, { provider: 'gemini' }>, h: Hooks): Promise<Session> {
  h.state('connecting')
  const mic = await navigator.mediaDevices.getUserMedia(MIC)
  const inCtx = new AudioContext({ sampleRate: 16000 })
  const outCtx = new AudioContext({ sampleRate: 24000 })
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
  await inCtx.audioWorklet.addModule(url)
  URL.revokeObjectURL(url)
  const node = new AudioWorkletNode(inCtx, 'pcm-capture')
  inCtx.createMediaStreamSource(mic).connect(node)

  const ws = new WebSocket(c.url)
  let ready = false, muted = false, closed = false
  let nextAt = 0
  const playing = new Set<AudioBufferSourceNode>()
  let turn = 0, userId = '', aiId = ''

  const stopPlayback = () => { playing.forEach(s => { try { s.stop() } catch { /* already stopped */ } }); playing.clear(); nextAt = 0 }
  const cleanup = () => {
    if (closed) return
    closed = true
    stopPlayback()
    node.port.onmessage = null
    mic.getTracks().forEach(t => t.stop())
    inCtx.close(); outCtx.close()
    if (ws.readyState <= 1) ws.close()
    h.closed()
  }

  node.port.onmessage = e => {
    if (!ready || muted || ws.readyState !== 1) return
    ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64FromFloat(e.data), mimeType: 'audio/pcm;rate=16000' } } }))
  }
  ws.onopen = () => ws.send(JSON.stringify({ setup: c.setup }))
  ws.onerror = () => h.error('Gemini 연결에 문제가 생겼어요')
  ws.onclose = ev => { if (!closed && ev.code !== 1000) h.error(`연결이 끊겼어요 (${ev.code}${ev.reason ? ': ' + ev.reason : ''})`); cleanup() }
  ws.onmessage = async ev => {
    const m = JSON.parse(typeof ev.data === 'string' ? ev.data : await (ev.data as Blob).text())
    if (m.setupComplete) {
      ready = true
      h.state('live')
      // let the AI open the conversation
      ws.send(JSON.stringify({ realtimeInput: { text: '(대화를 시작해 주세요)' } }))
      return
    }
    if (m.goAway) { h.error('대화 시간이 다 되어 연결이 곧 끝나요'); return }
    const sc = m.serverContent
    if (!sc) return
    if (sc.inputTranscription?.text) {
      if (!userId) userId = `u${++turn}`
      h.line(userId, 'user', sc.inputTranscription.text, true)
    }
    if (sc.outputTranscription?.text) {
      if (!aiId) aiId = `a${++turn}`
      userId = '' // the user's turn is over once the AI answers
      h.line(aiId, 'ai', sc.outputTranscription.text, true)
    }
    for (const p of sc.modelTurn?.parts || []) {
      const d = p.inlineData
      if (!d?.data || !String(d.mimeType || '').startsWith('audio/')) continue
      const f = floatFromB64(d.data)
      const buf = outCtx.createBuffer(1, f.length, 24000)
      buf.copyToChannel(f, 0)
      const src = outCtx.createBufferSource()
      src.buffer = buf
      src.connect(outCtx.destination)
      nextAt = Math.max(nextAt, outCtx.currentTime + 0.05)
      src.start(nextAt)
      nextAt += buf.duration
      playing.add(src)
      h.state('speaking')
      src.onended = () => { playing.delete(src); if (!playing.size) h.state('listening') }
    }
    if (sc.interrupted) { stopPlayback(); h.state('listening') }
    if (sc.turnComplete) aiId = ''
  }

  return { stop: cleanup, mute: m => { muted = m } }
}

// ---------- OpenAI Realtime (WebRTC) ----------
async function openai(c: Extract<Conn, { provider: 'openai' }>, h: Hooks): Promise<Session> {
  h.state('connecting')
  const mic = await navigator.mediaDevices.getUserMedia(MIC)
  const pc = new RTCPeerConnection()
  const audio = new Audio()
  audio.autoplay = true
  pc.ontrack = e => { audio.srcObject = e.streams[0] }
  const track = mic.getAudioTracks()[0]
  pc.addTrack(track, mic)
  const dc = pc.createDataChannel('oai-events')
  let closed = false
  const cleanup = () => {
    if (closed) return
    closed = true
    try { dc.close() } catch { /* ignore */ }
    pc.close()
    mic.getTracks().forEach(t => t.stop())
    audio.srcObject = null
    h.closed()
  }
  dc.onopen = () => { h.state('live'); dc.send(JSON.stringify({ type: 'response.create' })) }
  dc.onmessage = e => {
    const m = JSON.parse(e.data)
    switch (m.type) {
      case 'input_audio_buffer.speech_started': h.line('u' + m.item_id, 'user', '…', false); h.state('listening'); break
      case 'conversation.item.input_audio_transcription.completed': h.line('u' + m.item_id, 'user', m.transcript || '(잘 안 들렸어요)', false); break
      case 'response.output_audio_transcript.delta': h.line('a' + m.response_id, 'ai', m.delta, true); h.state('speaking'); break
      case 'response.output_audio_transcript.done': h.line('a' + m.response_id, 'ai', m.transcript, false); break
      case 'response.done': h.state('listening'); break
      case 'error': h.error(m.error?.message || 'OpenAI 오류'); break
    }
  }
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { h.error('연결이 끊겼어요'); cleanup() } }

  const offer = await pc.createOffer()
  await pc.setLocalDescription(offer)
  const r = await fetch(c.url, { method: 'POST', body: offer.sdp, headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/sdp' } })
  if (!r.ok) { cleanup(); throw new Error(`OpenAI 연결 실패 (${r.status})`) }
  await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() })
  return { stop: cleanup, mute: m => { track.enabled = !m } }
}
