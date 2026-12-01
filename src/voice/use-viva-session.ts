import { useCallback, useEffect, useRef, useState } from 'react'
import type { FindingResult } from '#/case/findings'
import { chooseFollowUp, revealFinding, revealHistory } from '#/server/case'
import { getFirebaseAuth } from '#/lib/firebase'
import { mintVoiceToken } from '#/server/voice'
import { decideEndViva, decideFollowUp } from './follow-up'
import { transcriptForServer } from './transcript-for-server'

/** Whose turn it is. Drives the indicator so the trainee always knows when to speak. */
export type Phase =
  | 'idle'
  | 'connecting'
  | 'examiner' // examiner audio is playing
  | 'trainee' // trainee is speaking
  | 'thinking' // trainee finished, waiting for the examiner
  | 'your-turn'
  | 'ended'
  | 'error'

export type Turn = { id: string; role: 'examiner' | 'trainee'; text: string; final: boolean; at: number }
export type RevealedFinding = FindingResult & { at: number }
export type LatencySample = { ms: number; at: number; kind: 'voice' | 'typed'; finding: boolean }

type ServerEvent = { type: string; [key: string]: any }

export function useVivaSession() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [turns, setTurns] = useState<Turn[]>([])
  const [revealed, setRevealed] = useState<RevealedFinding[]>([])
  const latestTurns = useRef<Turn[]>([])
  latestTurns.current = turns
  const [latency, setLatency] = useState<LatencySample[]>([])
  const [error, setError] = useState<string | null>(null)
  /** Temporary warning, e.g. an unstable connection that may recover. */
  const [notice, setNotice] = useState<string | null>(null)
  const [micName, setMicName] = useState<string | null>(null)
  const [micLevel, setMicLevel] = useState(0)
  const meterStop = useRef<(() => void) | null>(null)

  const pc = useRef<RTCPeerConnection | null>(null)
  const channel = useRef<RTCDataChannel | null>(null)
  const mic = useRef<MediaStream | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const timer = useRef<{ start: number; kind: 'voice' | 'typed'; finding: boolean } | null>(null)
  const [followUps, setFollowUps] = useState<string[]>([])
  const followUpCount = useRef(0)
  const followUpInFlight = useRef(false)
  const examinerSpeaking = useRef(false)
  const endRequested = useRef(false)
  const endFallback = useRef<number | null>(null)

  // Dev aid: the last 300 events in and out, so a stuck session can be diagnosed from a paste.
  const eventLog = useRef<string[]>([])
  const sessionStart = useRef(0)
  const logEvent = useCallback((direction: 'in' | 'out', event: { type: string; [key: string]: any }) => {
    if (event.type.endsWith('.delta')) return
    const detail = event.name ?? event.error?.message ?? event.response?.status ?? event.transcript?.slice(0, 60) ?? ''
    const t = Math.round(performance.now() - sessionStart.current)
    eventLog.current = [...eventLog.current.slice(-299), `${t}ms ${direction} ${event.type} ${detail}`.trim()]
  }, [])
  const copyDebugLog = useCallback(async () => {
    const text = eventLog.current.join('\n')
    await navigator.clipboard.writeText(text)
    return eventLog.current.length
  }, [])

  const send = useCallback((event: { type: string; [key: string]: any }): boolean => {
    logEvent('out', event)
    if (channel.current?.readyState === 'open') {
      channel.current.send(JSON.stringify(event))
      return true
    }
    logEvent('out', { type: 'DROPPED (channel not open)' })
    return false
  }, [logEvent])

  // OpenAI allows one response at a time. A tool result arrives while its response is still open,
  // so asking for the next reply must wait until that response is done.
  const responseActive = useRef(false)
  const responseQueued = useRef(false)
  const responseHadOutput = useRef(false)
  const queueWatchdog = useRef<number | null>(null)
  const lastResponseEventAt = useRef(0)
  const sendResponseCreate = useCallback(() => {
    if (queueWatchdog.current !== null) window.clearTimeout(queueWatchdog.current)
    queueWatchdog.current = null
    responseQueued.current = false
    responseActive.current = send({ type: 'response.create' })
  }, [send])
  const queueResponse = useCallback(() => {
    responseQueued.current = true
    // Safety net: if the "done" event never arrives, never leave the examiner silent for good.
    // While a reply is still streaming events, keep waiting instead of interrupting it.
    const arm = () => {
      queueWatchdog.current = window.setTimeout(() => {
        queueWatchdog.current = null
        if (!responseQueued.current) return
        if (responseActive.current && performance.now() - lastResponseEventAt.current < 4000) arm()
        else sendResponseCreate()
      }, 5000)
    }
    if (queueWatchdog.current === null) arm()
  }, [sendResponseCreate])
  const requestResponse = useCallback(() => {
    if (responseActive.current) queueResponse()
    else sendResponseCreate()
  }, [queueResponse, sendResponseCreate])

  const upsertTurn = useCallback((id: string, role: Turn['role'], update: (text: string) => string, final: boolean) => {
    setTurns((prev) => {
      const index = prev.findIndex((t) => t.id === id)
      if (index === -1) return [...prev, { id, role, text: update(''), final, at: Date.now() }]
      const next = [...prev]
      next[index] = { ...next[index], text: update(next[index].text), final: final || next[index].final }
      return next
    })
  }, [])

  const teardown = useCallback(() => {
    channel.current?.close()
    pc.current?.close()
    mic.current?.getTracks().forEach((t) => t.stop())
    audio.current?.pause()
    meterStop.current?.()
    meterStop.current = null
    if (queueWatchdog.current !== null) window.clearTimeout(queueWatchdog.current)
    queueWatchdog.current = null
    if (endFallback.current !== null) window.clearTimeout(endFallback.current)
    endFallback.current = null
    setMicLevel(0)
    channel.current = null
    pc.current = null
    mic.current = null
  }, [])

  // Bumped on every start and end, so a start still awaiting the network can tell it was cancelled.
  const sessionGen = useRef(0)
  const finish = useCallback(() => {
    sessionGen.current += 1
    teardown()
    setPhase('ended')
  }, [teardown])

  /** Every lookup goes to our server with the trainee's ID token; the browser never holds the case. */
  const idToken = useCallback(async () => {
    const user = getFirebaseAuth().currentUser
    if (!user) throw new Error('Not signed in')
    return user.getIdToken()
  }, [])

  const sendToolOutput = useCallback(
    (callId: string, output: object) => {
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(output) } })
    },
    [send],
  )

  // One response can contain several tool calls (e.g. a finding for each eye). Ask for the reply only
  // once all of their results have been sent.
  const pendingToolCalls = useRef(0)
  const replyAfterTools = useRef(false)
  const toolCallDone = useCallback(
    (wantsReply: boolean) => {
      pendingToolCalls.current = Math.max(0, pendingToolCalls.current - 1)
      if (wantsReply) replyAfterTools.current = true
      if (pendingToolCalls.current === 0 && replyAfterTools.current) {
        replyAfterTools.current = false
        requestResponse()
      }
    },
    [requestResponse],
  )

  const handleToolCall = useCallback(
    async (event: ServerEvent) => {
      const { call_id, name } = event
      const gen = sessionGen.current
      const stale = () => gen !== sessionGen.current
      let args: Record<string, unknown> = {}
      try {
        args = JSON.parse(event.arguments || '{}')
      } catch {
        // treat as no arguments
      }
      try {
        if (name === 'get_finding') {
          if (timer.current) timer.current.finding = true
          const result = await revealFinding({ data: { idToken: await idToken(), findingId: String(args.finding_id ?? 'not_in_case') } })
          if (stale()) return
          // The card shows the server's formatted result, never the model's words.
          setRevealed((prev) => [...prev, { ...result, at: Date.now() }])
          sendToolOutput(call_id, { spoken: result.spoken, available: result.available })
          toolCallDone(true)
        } else if (name === 'get_history') {
          const result = await revealHistory({ data: { idToken: await idToken(), section: String(args.section ?? '') } })
          if (stale()) return
          sendToolOutput(call_id, { spoken: result.spoken })
          toolCallDone(true)
        } else if (name === 'ask_follow_up') {
          // A follow-up already being chosen counts as asked, so a duplicate call can't add a second one.
          const decision = decideFollowUp(followUpCount.current + (followUpInFlight.current ? 1 : 0))
          if (decision.allowed) {
            followUpInFlight.current = true
            try {
              const { question } = await chooseFollowUp({ data: { idToken: await idToken(), turns: transcriptForServer(latestTurns.current) } })
              if (stale()) return
              // Counted only once a question exists: a failed call must not use up the one follow-up.
              followUpCount.current += 1
              setFollowUps((prev) => [...prev, question])
              sendToolOutput(call_id, { allowed: true, question })
            } finally {
              followUpInFlight.current = false
            }
          } else {
            send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id, output: decision.output } })
          }
          toolCallDone(true)
        } else if (name === 'end_viva') {
          const decision = decideEndViva(followUpCount.current)
          send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id, output: decision.output } })
          if (!decision.allowed) {
            toolCallDone(true) // the examiner continues and asks the follow-up first
            return
          }
          toolCallDone(false)
          endRequested.current = true
          // The goodbye audio may not have started yet; end when it stops, or after a short wait if none plays.
          if (!examinerSpeaking.current) {
            endFallback.current = window.setTimeout(() => {
              if (endRequested.current && !examinerSpeaking.current) finish()
            }, 2000)
          }
        } else {
          toolCallDone(false)
        }
      } catch (err) {
        if (stale()) return
        console.error(`${name} lookup failed`, err)
        sendToolOutput(call_id, { spoken: 'Sorry, I could not look that up. Please ask again.' })
        toolCallDone(true)
      }
    },
    [finish, idToken, send, sendToolOutput, toolCallDone],
  )

  const handleEvent = useCallback(
    (event: ServerEvent) => {
      logEvent('in', event)
      if (event.type.startsWith('response.') || event.type.startsWith('output_audio_buffer.')) {
        lastResponseEventAt.current = performance.now()
      }
      switch (event.type) {
        case 'response.created':
          responseActive.current = true
          responseHadOutput.current = false
          break
        case 'response.content_part.added':
        case 'response.function_call_arguments.delta':
          responseHadOutput.current = true
          break
        case 'response.done':
          responseActive.current = false
          // A reply with no voice and no tool call (e.g. cancelled) must not keep the timer running.
          if (!responseHadOutput.current) timer.current = null
          if (responseQueued.current) sendResponseCreate()
          break
        case 'input_audio_buffer.speech_started':
          // A new trainee turn: any timer from an unanswered earlier turn is meaningless now.
          timer.current = null
          setPhase('trainee')
          break
        case 'input_audio_buffer.speech_stopped':
          // Latency timer starts when the trainee stops speaking.
          timer.current = { start: performance.now(), kind: 'voice', finding: false }
          setPhase('thinking')
          break
        case 'input_audio_buffer.committed':
          upsertTurn(event.item_id, 'trainee', (t) => t, false)
          break
        case 'conversation.item.input_audio_transcription.delta':
          upsertTurn(event.item_id, 'trainee', (t) => t + event.delta, false)
          break
        case 'conversation.item.input_audio_transcription.completed':
          upsertTurn(event.item_id, 'trainee', () => event.transcript.trim(), true)
          break
        case 'conversation.item.input_audio_transcription.failed':
          upsertTurn(event.item_id, 'trainee', () => '(speech could not be transcribed)', true)
          break
        case 'response.output_audio_transcript.delta':
          upsertTurn(event.item_id, 'examiner', (t) => t + event.delta, false)
          break
        case 'response.output_audio_transcript.done':
          upsertTurn(event.item_id, 'examiner', () => event.transcript, true)
          break
        case 'output_audio_buffer.started': {
          // ...and stops when the examiner's audio starts playing.
          examinerSpeaking.current = true
          const t = timer.current
          if (t) {
            const sample = { ms: Math.round(performance.now() - t.start), at: Date.now(), kind: t.kind, finding: t.finding }
            setLatency((prev) => [...prev, sample])
            logEvent('in', { type: 'latency', name: `${sample.ms}ms ${sample.kind}${sample.finding ? ' finding' : ''}` })
            if (import.meta.env.DEV) console.info('[latency]', sample)
          }
          timer.current = null
          setPhase('examiner')
          break
        }
        case 'output_audio_buffer.stopped':
        case 'output_audio_buffer.cleared':
          examinerSpeaking.current = false
          if (endRequested.current) finish()
          else setPhase((p) => (p === 'examiner' ? 'your-turn' : p))
          break
        case 'response.function_call_arguments.done':
          responseHadOutput.current = true
          pendingToolCalls.current += 1
          void handleToolCall(event)
          break
        case 'error':
          console.error('Realtime error', event.error)
          if (event.error?.code === 'conversation_already_has_active_response') {
            // Another response is running: send ours when it is done (or after the safety-net delay).
            queueResponse()
          } else {
            // Most Realtime errors are about one event; the session goes on. Show them briefly.
            const message = 'The voice service had a hiccup. You can carry on.'
            setNotice(message)
            window.setTimeout(() => setNotice((current) => (current === message ? null : current)), 6000)
          }
          break
      }
    },
    [finish, handleToolCall, logEvent, queueResponse, sendResponseCreate, upsertTurn],
  )

  const start = useCallback(async () => {
    setError(null)
    setNotice(null)
    setTurns([])
    setRevealed([])
    setLatency([])
    setFollowUps([])
    followUpCount.current = 0
    followUpInFlight.current = false
    endRequested.current = false
    responseActive.current = false
    responseQueued.current = false
    pendingToolCalls.current = 0
    replyAfterTools.current = false
    const gen = ++sessionGen.current
    const cancelled = () => gen !== sessionGen.current
    eventLog.current = []
    sessionStart.current = performance.now()
    setPhase('connecting')
    try {
      const user = getFirebaseAuth().currentUser
      if (!user) throw new Error('Please sign in again.')
      const { key, model } = await mintVoiceToken({ data: { idToken: await user.getIdToken() } })
      if (cancelled()) return

      const connection = new RTCPeerConnection()
      pc.current = connection
      // A brief drop ("disconnected") often recovers by itself; "failed" does not.
      connection.onconnectionstatechange = () => {
        if (pc.current !== connection) return
        const state = connection.connectionState
        logEvent('in', { type: `connection.${state}` })
        if (state === 'disconnected') setNotice('Connection unstable. Trying to reconnect…')
        if (state === 'connected') setNotice(null)
        if (state === 'failed') {
          teardown()
          setNotice(null)
          setError('Connection lost. Your transcript so far is kept. Press Start again when you are back online.')
          setPhase('error')
        }
      }
      const player = audio.current ?? new Audio()
      player.autoplay = true
      audio.current = player
      connection.ontrack = (e) => {
        player.srcObject = e.streams[0]
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (cancelled()) {
        stream.getTracks().forEach((t) => t.stop())
        connection.close()
        return
      }
      mic.current = stream
      const closeLocal = () => {
        stream.getTracks().forEach((t) => t.stop())
        connection.close()
      }
      const micTrack = stream.getAudioTracks()[0]
      setMicName(micTrack?.label || 'Unknown microphone')
      if (micTrack?.muted) setError('Your microphone is muted by the system. Check System Settings → Privacy → Microphone.')
      meterStop.current = startMicMeter(stream, setMicLevel)
      stream.getTracks().forEach((track) => connection.addTrack(track, stream))

      const dc = connection.createDataChannel('oai-events')
      channel.current = dc
      dc.onmessage = (e) => {
        try {
          handleEvent(JSON.parse(e.data))
        } catch (err) {
          console.error('Bad Realtime event', err)
        }
      }
      dc.onopen = () => {
        // The examiner opens with the case prompt (see instructions).
        requestResponse()
        setPhase('thinking')
      }

      const offer = await connection.createOffer()
      await connection.setLocalDescription(offer)
      const answer = await fetch('https://api.openai.com/v1/realtime/calls', {
        method: 'POST',
        body: offer.sdp,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/sdp' },
        signal: AbortSignal.timeout(15_000),
      })
      if (cancelled()) return closeLocal()
      if (!answer.ok) throw new Error(`Could not connect to the voice service (${answer.status}, ${model})`)
      await connection.setRemoteDescription({ type: 'answer', sdp: await answer.text() })
      if (cancelled()) return closeLocal()
    } catch (err) {
      if (cancelled()) return
      teardown()
      setError(err instanceof Error ? err.message : 'Could not start the viva')
      setPhase('error')
    }
  }, [handleEvent, logEvent, requestResponse, teardown])

  /** Typed fallback: same conversation, no microphone needed. */
  const sendText = useCallback(
    (text: string) => {
      const message = text.trim()
      if (!message) return
      upsertTurn(`typed-${Date.now()}`, 'trainee', () => message, true)
      send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: message }] } })
      requestResponse()
      timer.current = { start: performance.now(), kind: 'typed', finding: false }
      setPhase('thinking')
    },
    [requestResponse, send, upsertTurn],
  )

  useEffect(
    () => () => {
      sessionGen.current += 1 // a start still awaiting the network stops instead of opening the mic
      teardown()
    },
    [teardown],
  )

  // The browser knows about a lost network before WebRTC does, so warn early.
  useEffect(() => {
    const offline = () => pc.current && setNotice('You are offline. Waiting for the connection to come back…')
    const online = () => setNotice(null)
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    return () => {
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
    }
  }, [])

  return {
    phase,
    turns,
    revealed,
    latency,
    followUps,
    error,
    notice,
    micName,
    micLevel,
    start,
    stop: finish,
    sendText,
    copyDebugLog,
  }
}

/** Reports the microphone input level (0–1) about ten times a second, so silence is visible. */
function startMicMeter(stream: MediaStream, onLevel: (level: number) => void): () => void {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 512
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const id = window.setInterval(() => {
    analyser.getFloatTimeDomainData(samples)
    let sum = 0
    for (const s of samples) sum += s * s
    onLevel(Math.min(1, Math.sqrt(sum / samples.length) * 8))
  }, 100)
  return () => {
    window.clearInterval(id)
    void context.close()
  }
}
