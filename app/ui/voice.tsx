'use client'
import { useEffect, useRef, useState } from 'react'

type Recognition = {
  lang: string
  processLocally: boolean
  start: () => void
  abort: () => void
  onresult: (event: { results: { transcript: string }[][] }) => void
  onerror: () => void
  onend: () => void
}
export default function Voice({
  language,
  change,
  fill,
  last
}: {
  language: string
  change: (s: string) => void
  fill: (s: string) => void
  last?: string
}) {
  const ref = useRef<Recognition | null>(null)
  const [status, set] = useState('')
  useEffect(
    () => () => {
      ref.current?.abort()
      window.speechSynthesis?.cancel()
    },
    []
  )
  function listen() {
    const w = window as unknown as Record<string, new () => Recognition>
    const Engine = w.SpeechRecognition || w.webkitSpeechRecognition
    const unavailable = () => set('Offline speech unavailable. Install the language pack or type your question.')
    if (!Engine) return unavailable()
    const mic = new Engine()
    if (!('processLocally' in mic)) return unavailable()
    ref.current = mic
    mic.processLocally = true
    mic.lang = language + '-IN'
    mic.onresult = (e) => {
      fill(e.results[0][0].transcript.slice(0, 500))
      set('Check the text before sending.')
    }
    mic.onerror = unavailable
    mic.onend = () => {
      ref.current = null
      set((s) => (s === 'Listening…' ? '' : s))
    }
    try {
      mic.start()
      set('Listening…')
    } catch {
      unavailable()
    }
  }
  function speak() {
    const voice = window.speechSynthesis?.getVoices().find((v) => v.localService && v.lang.startsWith(language))
    if (!voice) {
      set('Install an offline voice for this language.')
      return
    }
    set('')
    const text = new SpeechSynthesisUtterance(last)
    text.voice = voice
    text.lang = voice.lang
    speechSynthesis.cancel()
    speechSynthesis.speak(text)
  }
  return (
    <div className="voice-tools">
      <select value={language} aria-label="Voice language" onChange={(e) => change(e.target.value)}>
        <option value="en">English</option>
        <option value="hi">हिन्दी</option>
        <option value="mr">मराठी</option>
      </select>
      <button onClick={listen} disabled={status === 'Listening…'}>
        Dictate
      </button>
      {last && <button onClick={speak}>Read aloud</button>}
      {status && <small role="status">{status}</small>}
    </div>
  )
}
