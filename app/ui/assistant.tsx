'use client'

import Voice from './voice'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronRight, MessagesSquare, X } from 'lucide-react'

type Reply = { answer: string; bills: { id: string; label: string }[]; context: string[] }
type Turn = { question: string; reply: Reply }

export function Assistant({
  mr,
  ask,
  open
}: {
  mr: boolean
  ask: (message: string, context: string[], voice: string) => Promise<Reply>
  open: (id: string) => void
}) {
  const [voice, language] = useState(mr ? 'mr' : 'en')
  const title = mr ? 'धनोराला विचारा' : 'Ask Dhanora'
  const prompts = mr
    ? ['किती शिल्लक आहे?', 'तपासणीची बिले', '₹5,000 खर्च करू शकतो का?']
    : ['What’s left?', 'Which bills need review?', 'Can I afford ₹5,000?']
  const dialog = useRef<HTMLDialogElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [turns, pending])
  async function send(question: string) {
    if (!question.trim() || pending) return
    setPending(question)
    setError(false)
    setDraft('')
    try {
      const reply = await ask(question, turns.at(-1)?.reply.context ?? [], voice)
      setTurns((prev) => [...prev.slice(-11), { question, reply }])
    } catch {
      setError(true)
      setDraft(question)
    } finally {
      setPending('')
    }
  }
  return (
    <>
      <div className="wrap ask-entry">
        <button onClick={() => dialog.current?.showModal()}>
          <MessagesSquare size={19} />
          <b>{title}</b>
          <span>{mr ? 'बजेट व बिलांबद्दल' : 'Budget & bill questions'}</span>
          <ChevronRight size={17} />
        </button>
      </div>
      <dialog
        onClose={() => window.speechSynthesis?.cancel()}
        className="ask-dialog"
        ref={dialog}
        aria-label={title}
      >
        <div className="ask-title">
          <MessagesSquare />
          <b>{title}</b>
          <button aria-label={mr ? 'बंद करा' : 'Close assistant'} onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <div ref={feed} className="ask-feed" role="log">
          <small>{mr ? 'या आठवड्याची माहिती · फक्त वाचन' : 'This week’s sandbox ledger · Read only'}</small>
          {turns.map(({ question, reply }, i) => (
            <div key={i}>
              <p className="ask-self">{question}</p>
              <p>{reply.answer}</p>
              {reply.bills.map((bill) => (
                <button
                  key={bill.id}
                  onClick={() => {
                    dialog.current?.close()
                    open(bill.id)
                  }}
                >
                  {bill.label} <ChevronRight size={14} style={{ verticalAlign: 'middle' }} aria-hidden="true" />
                </button>
              ))}
            </div>
          ))}
          {pending && (
            <>
              <p className="ask-self">{pending}</p>
              <p>…</p>
            </>
          )}
          {error && <p role="alert">{mr ? 'पुन्हा प्रयत्न करा.' : 'Could not read your ledger. Please retry.'}</p>}
        </div>
        <div className="ask-prompts">
          {(turns.at(-1)?.reply.context.length ? [mr ? 'कारण काय?' : 'Why?', ...prompts] : prompts).map((text) => (
            <button disabled={!!pending} key={text} onClick={() => send(text)}>
              {text}
            </button>
          ))}
        </div>
        <Voice language={voice} change={language} fill={setDraft} last={turns.at(-1)?.reply.answer} />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            send(draft)
          }}
        >
          <input
            maxLength={500}
            value={draft}
            disabled={!!pending}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={mr ? 'प्रश्न विचारा…' : 'Ask about a bill or budget…'}
            aria-label={title}
          />
          <button disabled={!!pending || !draft.trim()} aria-label={mr ? 'पाठवा' : 'Send question'}>
            <ArrowRight />
          </button>
        </form>
      </dialog>
    </>
  )
}
