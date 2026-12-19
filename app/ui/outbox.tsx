'use client'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { api } from './request'

type Pending = { key: string; iv: Uint8Array<ArrayBuffer>; payload: ArrayBuffer; expires: number }
const bytes = new TextEncoder()
async function store(slot: string, record?: Pending | null) {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const request = indexedDB.open('dhanora-inbox', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('documents')
    request.onerror = () => fail(request.error)
    request.onsuccess = () => ok(request.result)
  })
  try {
    return await new Promise<Pending | undefined>((ok, fail) => {
      const tx = db.transaction('documents', 'readwrite')
      const docs = tx.objectStore('documents')
      const request = docs.get(slot)
      let pending: Pending | undefined
      request.onsuccess = () => {
        pending = request.result
        if (pending && pending.expires < Date.now()) {
          docs.delete(slot)
          pending = undefined
        }
        if (record === null) {
          docs.delete(slot)
          pending = undefined
        } else if (record && !pending) {
          docs.add(record, slot)
          pending = record
        }
      }
      tx.oncomplete = () => ok(pending)
      tx.onabort = () => fail(tx.error)
    })
  } finally {
    db.close()
  }
}

async function identity(id: string, csrf: string) {
  const hash = async (label: string) =>
    crypto.subtle.digest('SHA-256', bytes.encode(JSON.stringify([label, id, csrf])))
  const slot = Array.from(new Uint8Array(await hash('slot'))).join('-')
  const key = await crypto.subtle.importKey('raw', await hash('inbox'), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt'
  ])
  return { slot, key }
}

// Explicit consent for one encrypted draft. Only the review inbox is retried.
export function Outbox({
  session,
  refresh
}: {
  session: { id: string; csrf: string }
  refresh: () => Promise<void>
}) {
  const { id, csrf } = session
  const [pending, setPending] = useState(false)
  const [message, tell] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const latest = useRef(refresh)
  latest.current = refresh
  async function sync(form?: FormData, discard = false) {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      const { slot, key } = await identity(id, csrf)
      let newRecord: Pending | undefined
      if (form) {
        const file = form.get('file') as File
        if (!file.size || file.size > 4000000) throw Error('Choose a file up to 4 MB.')
        const iv = crypto.getRandomValues(new Uint8Array(12))
        const metadata = bytes.encode(JSON.stringify([form.get('sender'), file.type]) + '\n')
        const contents = await new Blob([metadata, file]).arrayBuffer()
        const payload = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, contents)
        newRecord = { iv, payload, key: crypto.randomUUID(), expires: Date.now() + 3600000 }
      }
      const record = await store(slot, discard ? null : newRecord)
      setPending(!!record)
      if (!record) {
        if (discard) tell('Local draft removed.')
        return
      }
      if (newRecord && newRecord.key !== record.key) throw Error('Send or remove the earlier draft first.')
      if (!navigator.onLine) {
        tell('Offline. Saved for retry in this inbox.')
        return
      }
      const plain = new Uint8Array(
        await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, key, record.payload)
      )
      const split = plain.indexOf(10)
      const [sender, type] = JSON.parse(new TextDecoder().decode(plain.slice(0, split)))
      const body = new FormData()
      body.set('sender', sender)
      body.set('file', new Blob([plain.slice(split + 1)], { type }), 'bill')
      const result = await api<{ message: string }>('/api/v1/inbox', {
        method: 'POST',
        body,
        headers: {
          'X-Dhanora-Shop': id,
          'X-CSRF-Token': csrf,
          'Idempotency-Key': record.key
        }
      })
      await store(slot, null)
      setPending(false)
      tell(result.message)
      await latest.current()
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Could not submit. Retry from this inbox.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    const resume = () => void sync()
    resume()
    window.addEventListener('online', resume)
    return () => window.removeEventListener('online', resume)
  }, [id, csrf])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    void sync(data)
    form.reset()
  }
  return (
    <>
      {message && (
        <p className="desk-info" role="status">
          {message}
        </p>
      )}
      {pending ? (
        <div className="desk-exports">
          <button className="btn" disabled={busy} onClick={() => sync()}>
            Retry queued file
          </button>
          <button className="btn" disabled={busy} onClick={() => sync(undefined, true)}>
            Discard local file
          </button>
        </div>
      ) : (
        <details>
          <summary>
            Queue document
            <ChevronDown />
          </summary>
          <form onSubmit={submit}>
            <p>
              One encrypted local draft, valid for one hour. Reconnect with this inbox open and the same session to
              send for review.
            </p>
            <label>
              Sender email
              <input type="email" name="sender" required />
            </label>
            <input type="file" name="file" accept="image/jpeg,image/png,application/pdf" required />
            <button disabled={busy} className="btn btn-primary">
              Queue file
            </button>
          </form>
        </details>
      )}
    </>
  )
}
